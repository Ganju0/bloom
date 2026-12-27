import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { call, fixture, reply, results, tools } from './app-fixture.mjs';

async function grant(f, options) {
  const name = options.files?.[0];
  const file = name && options.scope !== 'off'
    ? (await f.act('listFiles', { query: name })).items.find(item => item.name === name) : undefined;
  return f.act('fileAccess', {
    chat: f.chat, room: f.room,
    expected: f.profileRoom().fileGrants.map(g => g.revision),
    scope: 'once', mode: 'read', file, ...options,
  });
}

const fileTools = body => (body.tools || []).map(t => t.function.name).filter(name => name.startsWith('files_'));

test('one reply can read the selected Bloom HTML source in pages and the room keeps its normal text grant', async t => {
  const f = await fixture(t);
  const name = 'Island.HTM';
  const source = 'A'.repeat(1999) + '🐳<script>throw Error("inert")</script>';
  const { folder } = f.core().uploadFile(name, Buffer.from(source));
  f.core().uploadFile('another.html', Buffer.from('PRIVATE'));
  f.core().uploadFile('room.txt', Buffer.from('PRIVATE'));
  writeFileSync(join(folder, '..', name), 'HOST COPY');
  const { grants: roomGrant } = await grant(f, { scope: 'room', allFiles: true, mode: 'direct' });
  await grant(f, { files: [name] });
  assert.equal(f.profileRoom().fileGrants.length, 2);
  await f.restart();
  f.script(body => {
    const out = results(body);
    if (!out.length) return tools(call('files_list', {}, 'list'));
    const revision = out[0].files?.[0]?.revision;
    if (out.length === 1) return tools(
      call('files_read', { name, revision }, 'first'),
      call('files_read', { name: 'another.html', revision }, 'blocked'),
      call('files_read', { name: 'room.txt', revision }, 'text'),
    );
    if (out.length === 4) return tools(call('files_read', { name, revision, offset: out[1].nextOffset }, 'next'));
    return reply;
  });
  await f.send();
  await f.done();
  const first = f.requests[0];
  assert.deepEqual(fileTools(first), ['files_list', 'files_read']);
  assert.match(JSON.stringify(first.messages), /Bloom Files/);
  assert.doesNotMatch(JSON.stringify(first), /inert|another\.html|room\.txt/);
  const [listed, part, other, text, end] = results(f.requests.at(-1));
  assert.equal(listed.source, 'Bloom Files');
  assert.equal(part.source, 'Bloom Files');
  assert.deepEqual(listed.files.map(file => file.name), [name]);
  assert.equal(part.nextOffset, 1999);
  assert.equal(part.content + end.content, source);
  assert.ok(other.error && text.error);
  assert.ok(!JSON.stringify(f.requests).includes(folder));
  assert.doesNotMatch(JSON.stringify(f.requests), /PRIVATE|HOST COPY/);
  assert.doesNotMatch(JSON.stringify(f.thread().recentActions), /inert|PRIVATE/);
  assert.deepEqual(f.profileRoom().fileGrants, roomGrant);
  f.script(b => results(b).length ? reply : tools(call('files_list')));
  await f.send();
  await f.done();
  assert.ok(fileTools(f.requests.at(-1)).includes('files_write'));
  assert.deepEqual(results(f.requests.at(-1))[0].files.map(file => file.name), ['room.txt']);
});

test('HTML selection requires one safe UTF-8 upload, read-only and for one reply', async t => {
  const f = await fixture(t);
  const name = 'island.html';
  const upload = f.core().uploadFile(name, Buffer.from('<h1>Island</h1>'));
  const { folder } = upload;
  f.core().uploadFile('invalid.html', Buffer.from([0xc0, 0xff]));
  f.core().uploadFile('binary.htm', Buffer.from([0x41, 0x00]));
  f.core().uploadFile('large.html', Buffer.alloc(1024 * 1024 + 1, 'a'));
  f.core().uploadFile('data.json', Buffer.from('{}'));
  writeFileSync(join(folder, '..', name), 'outside');
  linkSync(join(folder, '..', name), join(folder, 'hard.html'));
  symlinkSync(join(folder, '..', name), join(folder, 'link.html'));
  for (const bad of ['invalid.html', 'binary.htm', 'large.html', 'data.json', 'hard.html', 'link.html', '../island.html']) {
    await assert.rejects(grant(f, { files: [bad] }));
  }
  for (const options of [{ scope: 'room' }, { scope: 'chat' }, { mode: 'propose' }, { mode: 'direct' }]) {
    await assert.rejects(grant(f, { files: [name], ...options }));
  }
  for (const file of [undefined, { ...upload, name: 'other.htm' }, { ...upload, at: 0 }, { ...upload, bytes: 0 }]) {
    await assert.rejects(grant(f, { files: [name], file }), /changed/);
  }
  assert.deepEqual(f.profileRoom().fileGrants, []);
  await assert.rejects(f.act('readFile', { name }));
  await assert.rejects(f.act('saveFile', { name, body: 'changed' }));
  await grant(f, { files: [name] });
  writeFileSync(join(folder, name), 'REPLACEMENT');
  f.script(b => results(b).length ? reply : tools(call('files_list')));
  await f.send();
  await f.done();
  const [listed] = results(f.requests.at(-1));
  assert.deepEqual(listed.files, []);
  assert.match(listed.error, /changed|unavailable/i);
  assert.doesNotMatch(JSON.stringify(f.requests), /REPLACEMENT/);
  assert.deepEqual(f.profileRoom().fileGrants, []);
});

test('room text access pages beyond 40 uploads and never grants discovery, reading or writing of HTML', async t => {
  const f = await fixture(t);
  const name = 'island.html';
  const { folder } = f.core().uploadFile(name, Buffer.from('PRIVATE'));
  for (let i = 0; i < 41; i++) writeFileSync(join(folder, i + '.png'), 'upload');
  for (let i = 0; i < 49; i++) {
    const file = join(folder, i + '.txt');
    writeFileSync(file, 'entry');
    utimesSync(file, 100 - i, 100 - i);
  }
  await grant(f, { scope: 'room', allFiles: true, mode: 'direct' });
  f.script(b => results(b).length ? reply : tools(
    call('files_list', {}, 'start'),
    call('files_list', { offset: 40 }, 'middle'),
    call('files_list', { offset: 48 }, 'end'),
    call('files_list', { query: 'island' }, 'html'),
    call('files_read', { name, revision: 'guessed' }, 'read'),
    call('files_edit', { name, revision: 'guessed', body: 'bad' }, 'edit'),
    call('files_write', { name, body: 'bad' }, 'write'),
  ));
  await f.send();
  await f.done();
  const [start, middle, end, html, read, edit, write] = results(f.requests.at(-1));
  assert.equal(start.files[0].name, '0.txt');
  assert.equal(start.nextOffset, 8);
  assert.equal(middle.files[0].name, '40.txt');
  assert.equal(middle.nextOffset, 48);
  assert.deepEqual(end.files.map(row => row.name), ['48.txt']);
  assert.equal(end.nextOffset, undefined);
  assert.deepEqual(html.files, []);
  assert.match(html.scope, /Share for next reply/);
  assert.match(read.error, /Share for next reply/);
  assert.ok(edit.error && write.error);
  assert.doesNotMatch(JSON.stringify(f.requests), /PRIVATE/);
  assert.equal(f.core().readRawFile(name).bytes.toString(), 'PRIVATE');
});

test('sharing respects chat boundaries, pause, model capabilities, concurrent grants and cancellation', async t => {
  const f = await fixture(t);
  const name = 'island.html';
  f.core().uploadFile(name, Buffer.from('PRIVATE'));
  const other = (await f.act('new', { room: f.room })).chat;
  const pause = paused => f.act('appPause', { id: 'builtin-files-tools', paused });
  const { grants: roomGrant } = await grant(f, { scope: 'room', allFiles: true, mode: 'direct' });
  await pause(true);
  await assert.rejects(grant(f, { files: [name] }), /paused/);
  await pause(false);
  const { grants } = await grant(f, { files: [name] });
  const inspect = chat => f.act('inspect', f.prompt(chat));
  assert.equal((await inspect(other)).filesMode, 'direct');
  assert.equal((await inspect(f.chat)).filesMode, 'read');
  await assert.rejects(grant(f, { expected: [], scope: 'off' }), /changed/);
  await f.send({ profile: { ...f.profile, model: 'basic' } });
  await f.done();
  assert.deepEqual(fileTools(f.requests.at(-1)), []);
  assert.deepEqual(f.profileRoom().fileGrants, grants);
  f.script(async b => {
    if (results(b).length) return reply;
    await pause(true);
    return tools(call('files_list'));
  });
  await f.send();
  await f.done();
  assert.deepEqual(fileTools(f.requests.at(-1)), []);
  assert.doesNotMatch(JSON.stringify(f.requests), /island\.html|PRIVATE/);
  assert.deepEqual(f.profileRoom().fileGrants, grants);
  await pause(false);
  await assert.rejects(grant(f, { scope: 'off', files: [name], chat: other }), /changed/);
  await assert.rejects(grant(f, { scope: 'off', files: ['different.html'] }), /changed/);
  assert.deepEqual(f.profileRoom().fileGrants, grants);
  await grant(f, { scope: 'off', files: [name] });
  await assert.rejects(grant(f, { scope: 'off', files: [name] }), /changed/);
  assert.deepEqual(f.profileRoom().fileGrants, roomGrant);
  await grant(f, { scope: 'chat', allFiles: true, mode: 'read' });
  await assert.rejects(grant(f, { files: [name] }), /already has Files access/);
});

test('revocation between a read and the next provider round prevents sending the source', async t => {
  let f, revoke, armed = false;
  f = await fixture(t, { changed(chat) {
    if (armed && chat === f.chat) {
      armed = false;
      revoke = grant(f, { scope: 'off' });
    }
  } });
  const name = 'island.html';
  f.core().uploadFile(name, Buffer.from('PRIVATE'));
  await grant(f, { files: [name] });
  f.script(b => {
    const out = results(b);
    if (!out.length) return tools(call('files_list', {}, 'list'));
    if (out.length === 1) {
      armed = true;
      return tools(call('files_read', { name, revision: out[0].files[0].revision }, 'read'));
    }
    return reply;
  });
  await f.send();
  await assert.rejects(f.done(), /Files access changed/);
  await revoke;
  assert.ok(f.thread().recentActions.some(a => a.tool === 'files_read' && a.status === 'ok'));
  assert.doesNotMatch(JSON.stringify(f.requests), /PRIVATE/);
  assert.deepEqual(f.profileRoom().fileGrants, []);
});

test('the Shared Files switch keeps pending HTML by chat and Restrict access clears all shares', async t => {
  const f = await fixture(t);
  const other = (await f.act('new', { room: f.room })).chat;
  const toggle = on => grant(f, { scope: on ? 'room' : 'off', mode: 'direct', allFiles: on, expected: undefined });
  for (const [chat, name] of [[f.chat, 'a.html'], [other, 'b.html']]) {
    f.core().uploadFile(name, Buffer.from('<p>example</p>'));
    await grant(f, { chat, files: [name] });
  }
  const pending = f.profileRoom().fileGrants;
  await toggle(true);
  assert.equal(f.profileRoom().fileGrants.length, 3);
  await toggle(false);
  assert.deepEqual(f.profileRoom().fileGrants, pending);
  await toggle(true);
  await grant(f, { scope: 'off', files: ['a.html'] });
  assert.equal((await f.act('inspect', f.prompt(other))).filesMode, 'read');
  assert.equal((await f.act('inspect', f.prompt())).filesMode, 'direct');
  await grant(f, { scope: 'off', expected: undefined });
  assert.deepEqual(f.profileRoom().fileGrants, []);
});

test('Pi host permission alone cannot create a Bloom Files grant and prompts distinguish Downloads', async t => {
  const f = await fixture(t);
  await f.act('roomToolOptions', { room: f.room, piHost: true });
  await f.send();
  await f.done();
  const host = f.requests.at(-1);
  assert.deepEqual(fileTools(host), []);
  assert.match(JSON.stringify(host.messages), /Never substitute a host file from Downloads/);
  f.core().uploadFile('island.html', Buffer.from('PRIVATE'));
  await grant(f, { files: ['island.html'] });
  await f.send();
  await f.done();
  const shared = f.requests.at(-1);
  assert.deepEqual(fileTools(shared), ['files_list', 'files_read']);
  assert.match(JSON.stringify(shared.messages), /Never substitute a host file from Downloads/);
  assert.doesNotMatch(JSON.stringify(shared), /PRIVATE/);
  assert.deepEqual(f.profileRoom().fileGrants, []);
});
