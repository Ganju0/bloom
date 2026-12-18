import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, reply } from './app-fixture.mjs';

test('Trash survives restart and recovers the same chats, notes and scoped permissions', async t => {
  const f = await fixture(t);
  await f.grant('chat');
  const before = f.profileRoom(), thread = f.thread();
  const move = () => f.act('trashRoom',{room:f.room,expectedRevision:before.editRevision});
  await move();
  await f.restart();
  const state = f.core().state();
  assert.equal(f.profileRoom(), undefined);
  assert.ok(!state.chats.some(c => c.room === f.room));
  assert.ok(!state.notes.some(n => n.room === f.room));
  await assert.rejects(f.send(), /Restore/);
  await assert.rejects(f.note('New','Text'), /Restore/);
  await assert.rejects(f.act('importChat',{room:before.card.name,messages:[{role:'user',content:'test'}]}), /Restore/);
  const recover = () => f.act('recoverRoom',{room:f.room,token:state.trashedRooms[0].token});
  await recover();
  assert.deepEqual(f.profileRoom(), before);
  assert.deepEqual(f.thread().turns, thread.turns);
  assert.ok(f.core().state().notes.some(n => n.id === f.selected.id));
  await move();
  await assert.rejects(recover(), /Trash changed/);
});
test('Trash rejects stale revisions, pending replies and the last active character', async t => {
  const f = await fixture(t);
  const move = r => f.act('trashRoom',{room:r.id,expectedRevision:r.editRevision});
  await assert.rejects(move({...f.profileRoom(), editRevision:'old'}), /changed/);
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  f.script(() => response);
  await f.send();
  try { await assert.rejects(move(f.profileRoom()), /jobs/); }
  finally { finish(reply); }
  await f.done();
  const rooms = f.core().state().rooms;
  while (rooms.length > 1) await move(rooms.pop());
  await assert.rejects(move(rooms[0]), /at least one/);
});
