import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, getEventListeners } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { eventStream } from '../server/events.mjs';
import { app } from '../server/index.mjs';

const command = { chat: 'thread', instance: 'lamp', action: 'set', args: { on: true }, request: 'snapshot' };

function connect(stream, client = randomUUID(), lastId = undefined) {
  const events = [];
  const res = Object.assign(new EventEmitter(), {
    writeHead() {},
    end() { this.emit('close'); },
    destroy() { this.end(); },
    write(frame) {
      const data = frame.match(/^data: (.+)$/m);
      if (data) events.push({ cursor: frame.match(/^id: (.+)$/m)?.[1], ...JSON.parse(data[1]) });
    },
  });
  stream.subscribe(lastId, res, true, client);
  return { res, events, client, ref: () => ({ client, id: events.at(-1).id }) };
}

test('only the sending tab can claim a command and deliver its result once, outside replay', async t => {
  const stream = eventStream();
  t.after(() => stream.close());
  const phone = connect(stream), laptop = connect(stream);
  const patch = { id: 'turn', job: 'job', content: 'First', thought: '' };
  stream.changed('thread', 'delta', patch);
  const first = phone.events.at(-1).cursor;
  const { signal } = new AbortController();
  const waiting = stream.sendAppCommand(phone.client, { ...command, private: 'unrelated' }, signal);
  const ref = phone.ref();
  assert.ok(ref.id);
  assert.deepEqual(phone.events.at(-1), { cursor: undefined, event: 'app-command', id: ref.id });
  assert.deepEqual(laptop.events, phone.events.slice(0, -1));
  const wrong = { ...ref, client: laptop.client };
  const result = { value: 'lit' };
  assert.deepEqual(stream.appCommand({ ...ref, result }), { ok: false });
  assert.deepEqual(stream.appCommand({ ...wrong, claim: true }), { ok: false });
  assert.deepEqual(stream.appCommand({ ...ref, claim: true }).command, command);
  assert.deepEqual(stream.appCommand({ ...ref, claim: true }), { ok: false });
  assert.deepEqual(stream.appCommand({ ...wrong, result }), { ok: false });
  assert.deepEqual(stream.appCommand({ ...ref, result }), { ok: true });
  assert.deepEqual(stream.appCommand({ ...ref, result }), { ok: false });
  assert.deepEqual(await waiting, result);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  stream.changed('thread', 'delta', { ...patch, content: 'First second' });
  assert.equal(phone.events.at(-1).patch.base, first);
  assert.deepEqual(phone.events.at(-1), laptop.events.at(-1));
  const replay = connect(stream, phone.client, first).events;
  assert.deepEqual(replay.map(e => e.event), ['delta']);
  assert.equal(replay[0].patch.content, 'First second');
});

test('Stop, timeout, disconnect and reconnect invalidate claims and late answers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stream = eventStream();
  t.after(() => stream.close());
  const phone = connect(stream);
  const ctl = new AbortController();
  const stopped = stream.sendAppCommand(phone.client, command, ctl.signal);
  const stale = phone.ref();
  ctl.abort();
  await assert.rejects(stopped, { name: 'AbortError' });
  await assert.rejects(stream.sendAppCommand(phone.client, command, ctl.signal), { name: 'AbortError' });
  assert.equal(phone.events.length, 2);
  assert.deepEqual(stream.appCommand({ ...stale, claim: true }), { ok: false });
  const laptop = connect(stream);
  const afterClaim = new AbortController();
  const mounting = stream.sendAppCommand(phone.client, command, afterClaim.signal);
  const claimed = phone.ref();
  stream.appCommand({ ...claimed, claim: true });
  afterClaim.abort();
  await assert.rejects(mounting, { name: 'AbortError' });
  assert.deepEqual(phone.events.at(-1), { cursor: undefined, event: 'app-cancel', id: claimed.id });
  assert.equal(laptop.events.length, 1);
  assert.deepEqual(stream.appCommand({ ...claimed, result: {} }), { ok: false });
  const expired = stream.sendAppCommand(phone.client, command);
  t.mock.timers.tick(6000);
  await assert.rejects(expired, /timed out/);
  assert.deepEqual(stream.appCommand({ ...phone.ref(), claim: true }), { ok: false });
  const left = stream.sendAppCommand(phone.client, command);
  const ref = phone.ref();
  assert.deepEqual(stream.appCommand({ ...ref, claim: true }).command, command);
  const awake = connect(stream, phone.client);
  await assert.rejects(left, /disconnected/);
  assert.deepEqual(stream.appCommand({ ...ref, result: {} }), { ok: false });
  phone.res.end();
  const active = stream.sendAppCommand(awake.client, command);
  awake.res.end();
  await assert.rejects(active, /disconnected/);
  await assert.rejects(stream.sendAppCommand(awake.client, command), /offline/);
});

test('invalid tab IDs, large commands and app errors fail without disclosing content', async t => {
  const stream = eventStream();
  t.after(() => stream.close());
  connect(stream, 'bad');
  await assert.rejects(stream.sendAppCommand('bad', command), /offline/);
  const phone = connect(stream);
  await assert.rejects(stream.sendAppCommand(phone.client, { ...command, args: { text: '雪'.repeat(6000) } }), /too large/);
  assert.equal(phone.events.length, 1);
  const waiting = stream.sendAppCommand(phone.client, command);
  stream.appCommand({ ...phone.ref(), claim: true });
  stream.appCommand({ ...phone.ref(), failed: true, error: 'private value' });
  await assert.rejects(waiting, { message: 'The app could not complete the command.' });
  phone.res.writableLength = 3 * 1024 * 1024;
  await assert.rejects(stream.sendAppCommand(phone.client, command), /disconnected/);
});

test('app replies require the Bloom POST header and enforce the smaller wire limit', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-command-'));
  const service = app({ directory });
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  async function post(text, headers = { 'x-bloom': '1' }) {
    const req = Object.assign(Readable.from([Buffer.from(text)]), { method: 'POST', url: '/api/app-command', headers });
    let status, body;
    await service.handle(req, {
      setHeader() {},
      writeHead(code) { status = code; },
      end(data) { body = JSON.parse(data); },
    });
    return { status, body };
  }
  assert.equal((await post('{}', {})).status, 403);
  assert.equal((await post('雪'.repeat(6000))).status, 413);
  assert.deepEqual(await post('private input'), { status: 400, body: { error: 'Invalid app response.' } });
  assert.deepEqual(await post('{}'), { status: 200, body: { ok: false } });
});

test('a check-in goes only to the sender, outside shared event history',t=>{
  const stream=eventStream();
  t.after(()=>stream.close());
  const phone=connect(stream),laptop=connect(stream);
  stream.changed('thread','done');
  const cursor=phone.events.at(-1).cursor;
  const patch={client:phone.client,key:randomUUID(),request:randomUUID(),leaf:'reply',delay:5000};
  stream.changed('thread','check-back',patch);
  assert.equal(phone.events.at(-1).patch.key,patch.key);
  assert.equal(laptop.events.at(-1).event,'done');
  assert.deepEqual(connect(stream,phone.client,cursor).events,[]);
});
