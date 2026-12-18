import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

test('Compact threads defer settings without losing metrics or restored generations', async t => {
  const f = await fixture(t);
  await f.send();
  await f.done();
  const {id} = await f.act('backupTree',{chat:f.chat});
  const restored = await f.act('restoreTree',{chat:f.chat,id});
  for (const chat of [f.chat, restored.chat]) {
    const original = f.thread(chat);
    const index = f.core().thread(chat,true);
    assert.ok(index.pagedSettings);
    assert.ok(original.runs[0].settings);
    assert.ok(!index.runs[0].settings);
    assert.equal(index.runs[0].output, original.runs[0].output);
    assert.deepEqual(index.turns, original.turns);
    const ids = [index.runs[0].id];
    assert.deepEqual(await f.act('runPage',{chat,ids}), original.runs);
    assert.deepEqual(await f.act('runPage',{chat:chat === f.chat ? restored.chat : f.chat,ids}), []);
  }
});
test('Generation pages enforce a bounded selection within the requested chat', async t => {
  const f = await fixture(t);
  for (const ids of [[], null, [42], Array(21).fill('a')])
    await assert.rejects(f.act('runPage',{chat:f.chat,ids}), /1 to 20/);
  assert.deepEqual(await f.act('runPage',{chat:f.chat, ids:Array(20).fill('absent')}), []);
});
