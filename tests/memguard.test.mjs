import { fixture } from './app-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

test('A stale manual memory update or delete cannot replace a newer entry, even after restart', async t => {
  const f = await fixture(t);
  const room = f.room;
  const { entry } = await f.act('memoryAdd',{room,content:'Blue'});
  const stale = {room, id:entry.id, expectedUpdated:entry.updatedAt};
  const current = (await f.act('memoryUpdate',{...stale, content:'Green'})).entry;
  assert.ok(current.updatedAt > entry.updatedAt);
  await f.restart();
  await assert.rejects(f.act('memoryUpdate',{...stale, content:'Red'}),/changed/);
  await assert.rejects(f.act('memoryDelete',stale),/changed/);
  await assert.rejects(f.act('memoryDelete',{room,id:entry.id}),/changed/);
  await assert.rejects(f.act('memoryDelete',{...stale,room:f.other,expectedUpdated:current.updatedAt}),/changed/);
  assert.equal(f.core().memories(room)[0].content,'Green');
  await f.act('memoryDelete',{...stale,expectedUpdated:current.updatedAt});
  await assert.rejects(f.act('memoryUpdate',{...stale,content:'Red'}),/removed/);
  assert.equal(f.core().memories(room).length,0);
});
test('Duplicate saves advance the memory revision even when the clock does not advance', async t => {
  const f = await fixture(t);
  const room = f.room;
  const add = () => f.act('memoryAdd',{room,content:'Current text'});
  t.mock.method(Date,'now',() => 1000);
  const {entry} = await add();
  const duplicate = (await add()).entry;
  assert.equal(entry.id,duplicate.id);
  assert.ok(duplicate.updatedAt > entry.updatedAt);
  const updated = await f.act('memoryUpdate',{room,id:entry.id,expectedUpdated:duplicate.updatedAt,content:'Edited'});
  assert.ok(updated.entry.updatedAt > duplicate.updatedAt);
});
