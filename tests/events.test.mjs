import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app } from '../server/index.mjs';

function installation(t, options) {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-events-'));
  const service = app({ directory, ...options });
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return service;
}

async function listen(service, lastId) {
  let wire = '';
  const responseHeaders = {};
  const res = Object.assign(new EventEmitter(), {
    setHeader() {},
    writeHead(status, headers) {
      assert.equal(status, 200);
      assert.equal(headers['Content-Type'], 'text/event-stream');
      Object.assign(responseHeaders, headers);
    },
    write(chunk) {
      wire += chunk;
      return true;
    },
    end() {
      this.emit('close');
    },
  });
  const headers = lastId === undefined ? {} : { 'last-event-id': lastId };
  await service.handle({ method: 'GET', url: '/api/events', headers }, res);
  return {
    close: () => res.end(),
    headers: responseHeaders,
    read: () =>
      wire.split('\n\n').flatMap((frame) => {
        const data = frame.match(/^data: (.+)$/m);
        return data ? [{ id: frame.match(/^id: (.+)$/m)?.[1], ...JSON.parse(data[1]) }] : [];
      }),
  };
}

test('a reconnecting phone receives just the missed events and then the live stream', async (t) => {
  const service = installation(t);
  const { core } = service;
  const chat = core.state().chats[0].id;
  const laptop = await listen(service);
  const phone = await listen(service);
  assert.equal(phone.read()[0].event, 'sync');
  await core.action('renameChat', { chat, title: 'Before sleep' });
  const last = phone.read().at(-1).id;
  phone.close();
  await core.action('plan-comment', { operation: 'add', topic: 'jobs', body: 'Private note' });
  await core.action('renameChat', { chat, title: 'While asleep' });
  const resumed = await listen(service, last);
  assert.deepEqual(
    resumed.read().map((e) => e.event),
    ['plan', 'change'],
  );
  assert.deepEqual(resumed.read(), laptop.read().slice(2));
  assert.ok(!JSON.stringify(resumed.read()).includes('Private note'));
  const caughtUp = await listen(service, resumed.read().at(-1).id);
  assert.deepEqual(caughtUp.read(), []);
  await core.action('renameChat', { chat, title: 'Awake' });
  assert.deepEqual(caughtUp.read(), laptop.read().slice(-1));
  assert.deepEqual(resumed.read(), laptop.read().slice(2));
});

test('the stream advertises no buffering and sends visible pings', async (t) => {
  const service = installation(t);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  const phone = await listen(service);
  assert.equal(phone.headers['Cache-Control'], 'no-cache, no-transform');
  assert.equal(phone.headers.Connection, 'keep-alive');
  assert.equal(phone.headers['X-Accel-Buffering'], 'no');
  assert.deepEqual(phone.read().map((e) => e.event), ['sync']);
  mock.timers.tick(10000);
  assert.deepEqual(phone.read().map((e) => e.event), ['sync', 'ping']);
  phone.close();
});

test('the initial sync allows replay and expired or foreign cursors request fresh state', async (t) => {
  const service = installation(t);
  const { core } = service;
  const chat = core.state().chats[0].id;
  const change = () => core.action('renameChat', { chat, title: 'Changed' });
  const phone = await listen(service);
  const initial = phone.read()[0].id;
  assert.ok(initial);
  const foreign = (await listen(installation(t))).read()[0].id;
  assert.deepEqual((await listen(service, foreign)).read(), [{ event: 'sync', id: initial }]);
  await change();
  const first = phone.read().at(-1).id;
  assert.deepEqual((await listen(service, initial)).read(), phone.read().slice(1));
  for (let n = 0; n < 256; n++) await change();
  assert.deepEqual((await listen(service, first)).read(), phone.read().slice(2));
  const latest = phone.read().at(-1).id;
  for (const id of [initial, 'bad', latest + '0', '']) {
    assert.deepEqual((await listen(service, id)).read(), [{ event: 'sync', id: latest }]);
  }
  await change();
  assert.deepEqual((await listen(service, latest)).read(), phone.read().slice(-1));
});

test('an oversized checkpoint goes live but forces a snapshot across the gap', async (t) => {
  // Preserve the 700,000-character, three-byte payload without simulating
  // a runaway stream of identical tokens.
  const answer = Array.from({length:7000}, (_, i) => '雪'.repeat(99) + String.fromCharCode(0x4e00 + i)).join('');
  const service = installation(t, {
    fetcher: async (url) =>
      Response.json(
        url.endsWith('/models')
          ? { data: [{ id: 'Local' }] }
          : { choices: [{ message: { content: answer } }] },
      ),
  });
  const { core } = service;
  const { id: chat, leaf } = core.state().chats[0];
  const profile = await core.action('connect', { name: 'Test', url: 'http://example.invalid' });
  const phone = await listen(service);
  const last = phone.read()[0].id;
  await core.action('generate', {
    chat,
    leaf,
    text: 'Hello',
    profile: { ...profile, context: 32000, reserve: 1024 },
  });
  for (let n = 0; n < 100 && core.state().jobs[0].status === 'running'; n++) await sleep(5);
  const live = phone.read();
  assert.equal(live.at(-1).event, 'done');
  assert.equal(live.at(-2).patch.content.length, answer.length);
  const gap = await listen(service, last);
  assert.deepEqual(gap.read().map((e) => e.event), ['sync']);
  assert.deepEqual((await listen(service, live.at(-2).id)).read(), live.slice(-1));
});

test('only consecutive checkpoints use suffixes and a sleeping reader can replay complete events',async t=>{
  const {eventStream}=await import('../server/events.mjs');
  const stream=eventStream();
  t.after(()=>stream.close());
  const connect=(append,last)=>{
    const events=[];
    const res=Object.assign(new EventEmitter(),{
      writeHead(){},end(){},destroy(){this.closed=true;},
      write(s){
        const data=s.split('data: ')[1];
        if(data) events.push({id:s.split('\n')[0].slice(4),...JSON.parse(data)});
      },
    });
    stream.subscribe(last,res,append);
    return {events,res};
  };
  const laptop=connect(false), phone=connect(true);
  const patch={id:'turn',job:'job',content:'花'.repeat(12000),thought:'Reason'};
  stream.changed('chat','delta',patch);
  const first=phone.events.at(-1);
  assert.deepEqual(first,laptop.events.at(-1));
  const newReader=connect(true,first.id);
  const next={...patch,content:patch.content+' 🌺',thought:'Reason more'};
  stream.changed('chat','delta',next);
  const delta=phone.events.at(-1);
  assert.equal(delta.event,'append');
  assert.equal(delta.id,laptop.events.at(-1).id);
  assert.deepEqual(delta.patch,{base:first.id,content:' 🌺',thought:' more'});
  assert.ok(JSON.stringify(delta).length<250);
  assert.deepEqual(newReader.events.at(-1),laptop.events.at(-1));
  assert.deepEqual(connect(true,first.id).events.at(-1),laptop.events.at(-1));
  assert.deepEqual(laptop.events.at(-1).patch,next);
  for(const [chat,replacement] of [['chat',patch],['other',next],['other',{...next,job:'new'}]]) {
    stream.changed(chat,'delta',replacement);
    assert.equal(phone.events.at(-1).event,'delta');
    assert.deepEqual(phone.events.at(-1).patch,replacement);
  }
  const last=phone.events.at(-1).id;
  phone.res.writableLength=3*1024*1024;
  stream.changed('chat','done');
  assert.ok(phone.res.closed);
  assert.equal(phone.events.at(-1).id,last);
  assert.deepEqual(connect(true,last).events.at(-1),laptop.events.at(-1));
});
