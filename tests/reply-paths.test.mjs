import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';
import { continuations, indexReplies } from '../src/reply-paths.ts';

test('samples keep the original cursor, preserve history and share one reply picker with model comparisons', async t => {
  const f = await fixture(t);
  const {chat, profile} = f;
  const send = async (text, options = {}) => {
    await f.send({mode:'send', text, ...options});
    await f.done();
    return f.prompt().leaf;
  };
  const original = await send('Where is the ferry?');
  const first = f.thread().turns.find(t => t.id === original);
  const sample = async (turn, repeats) => {
    const selected = f.prompt().leaf;
    await f.send({mode:'regen', turn, repeats, preserveLeaf:true});
    assert.equal(f.prompt().leaf, selected);
    await f.done();
    assert.equal(f.prompt().leaf, selected);
    return f.thread().turns.at(-1).id;
  };
  const other = await sample(original, 1);
  await sample(original, 3);
  const bell = await send('Ring the bell twice.');
  await sample(bell, 1);
  await sample(original, 1);
  await sample(original, 2);
  await f.act('compare', {...f.prompt(), turn:original, profiles:[{...profile, model:'two'}]});
  await f.done();
  assert.equal(f.prompt().leaf, bell);
  const indexed = () => indexReplies(f.core().thread(chat, {compact:true}), f.prompt().leaf);
  const before = indexed();
  assert.equal(before.replies.get(first.parent).length, 9);
  assert.equal(before.candidates.size, 2);
  assert.ok(before.originPath.has(original));
  assert.ok(before.originPath.has(bell));
  assert.ok(!before.originPath.has(other));
  assert.deepEqual(before.endings.map(e => e.turn.id), [bell]);
  await f.act('select', {chat, turn:other});
  const river = await send('Wade across.');
  await f.restart();
  const after = indexed();
  assert.deepEqual(after.endings.map(e => e.turn.id), [bell, river]);
  assert.deepEqual(after.endings.map(e => e.prompt.content || e.prompt.preview), ['Ring the bell twice.', 'Wade across.']);
  const paths = continuations(after, first.parent);
  assert.deepEqual(paths.get(original).map(e => e.turn.id), [bell]);
  assert.deepEqual(paths.get(other).map(e => e.turn.id), [river]);
  assert.equal(paths.size, 2);
});

test('a new sample from a preview does not select that preview or its new answer', async t => {
  const f = await fixture(t);
  await f.send({mode:'send'});
  await f.done();
  const first = f.prompt();
  await f.send({mode:'regen', turn:first.leaf});
  await f.done();
  const shared = f.prompt();
  assert.notEqual(shared.leaf, first.leaf);
  for (const repeats of [1, 2]) {
    await f.act('generate', {...first, branchOrigin: shared, mode:'regen', turn:first.leaf, preserveLeaf:true, repeats});
    await f.done();
    assert.equal(f.prompt().leaf, shared.leaf);
    assert.deepEqual(indexReplies(f.thread(), shared.leaf).endings.map(e => e.turn.id), [shared.leaf]);
  }
});

test('large histories stay iterative and separate alternate answers from user forks', () => {
  const turns = Array.from({length: 10000}, (_, i) => ({
    id: String(i), parent: i ? String(i - 1) : null, role: i % 2 ? 'assistant' : 'user',
  }));
  turns.push({id:'regenerated', parent:'9998', role:'assistant'});
  turns.push({id:'fork', parent:'9997', role:'user'});
  const index = indexReplies({turns}, '9999');
  assert.deepEqual(index.endings.map(e => e.turn.id), ['9999', 'fork']);
  assert.equal(index.replies.get('9998').length, 2);
  assert.deepEqual(continuations(index, '0').get('1').map(e => e.turn.id), ['9999', 'fork']);
});
