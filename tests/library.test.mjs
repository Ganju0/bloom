import test from 'node:test';
import assert from 'node:assert/strict';
import {createCore} from '../server/core.mjs';

test('large import remembers its last branch, hydrates exact pages and keeps sibling revisions separate', async t => {
  const core = createCore(':memory:');
  t.after(() => core.close());
  const room = core.state().rooms[0].id;
  const messages = Array.from({length: 1200}, (_,i) => ({
    role: i%2 ? 'assistant' : 'user', content: 'line ' + i, thought: 'reason ' + i,
    model: 'local', stats: {ms:i}, at: 10000 - i,
  }));
  const {chat} = await core.action('importChat', {room, messages});
  const compact = () => core.thread(chat, {compact:true, pageSize:50});
  const {turns} = compact();
  assert.equal(turns.filter(t => t.bodyDeferred).length, 1150);
  const root = turns[0].id, leaf = turns.at(-1).id;
  assert.equal((await core.action('select', {chat, turn:root, follow:true})).leaf, leaf);
  await core.action('branch', {chat, turn:leaf});
  const fork = compact().chat;
  assert.notEqual(fork.leaf, leaf);
  assert.equal((await core.action('select', {chat, turn:root, follow:true})).leaf, fork.leaf);
  const target = turns[100].id;
  await core.action('edit', {chat, turn:target, leaf:fork.leaf, contextId:fork.contextId, text:'edited'});
  const page = leaf => core.turnBodies(chat, {leaf, before:turns[150].id, limit:50});
  const original = page(leaf);
  assert.equal(original.hasMore, true);
  assert.deepEqual(original.turns.map(x=>x.id), turns.slice(100,150).map(x=>x.id));
  assert.equal(original.nextBefore, target);
  assert.equal(original.turns[0].content, 'line 100');
  assert.equal(original.turns[0].thought, 'reason 100');
  assert.equal(original.turns[0].model, 'local');
  assert.equal(original.turns[0].at, 9900);
  assert.equal(JSON.parse(original.turns[0].stats).ms, 100);
  assert.equal(page(fork.leaf).turns[0].content, 'edited');
  const first = core.turnBodies(chat, {before:target, limit:100});
  assert.equal(first.hasMore, false);
  assert.equal(first.nextBefore, null);
  assert.equal(first.turns[0].id, root);
  const otherChat = core.state().chats.find(c => c.id !== chat);
  assert.deepEqual(core.turnBodies(chat, {before:otherChat.leaf}).turns, []);
});

test('an invalid import rolls back earlier messages and leaves the library untouched', async t => {
  const core = createCore(':memory:');
  t.after(() => core.close());
  const {rooms, chats} = core.state();
  await assert.rejects(core.action('importChat', {room:rooms[0].id, messages:[
    {role:'user', content:'Valid first message'}, {role:'assistant', content:'  '},
  ]}), /Missing or oversized/);
  assert.deepEqual(core.state().chats, chats);
});
