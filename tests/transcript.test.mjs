import assert from 'node:assert/strict';
import test from 'node:test';
import { previewTranscript } from '../server/transcript.mjs';
import { fixture } from './app-fixture.mjs';

const preview = value => previewTranscript(JSON.stringify(value));
const first = { id:'a', parent:null, role:'user', content:'Start', at:123 };
const last = { id:'b', parent:'a', role:'assistant', content:'End', thought:'private', stats:{}, picture:true };
const chat = { title:'Copy', room:'outside', leaf:'b', system:'outside', note:'outside' };
test('Preview selects the active path and limits the fields that may reach the server', () => {
  const value = preview({chat,turns:[last, first, {...last,id:'other'}],card:{name:'Other'}});
  assert.deepEqual(value,{title:'Copy',skipped:1,messages:[
    {role:'user', content:'Start', at:123},{role:'assistant', content:'End'},
  ]});
  assert.deepEqual(preview({messages:[last]}).messages,[{role:'assistant', content:'End'}]);
});
test('Preview rejects missing ancestors, cycles, duplicates and invalid or oversized messages', () => {
  for (const turns of [[last],[last,last,first],[first,{...last,parent:'b'}],[]])
    assert.throws(() => preview({chat,turns}));
  for (const messages of [[],[null],[{...first,role:'system'}],[{...first,content:' '}],
    [{...first,content:'x'.repeat(200001)}], Array(10001).fill(first)])
    assert.throws(() => preview({messages}));
  assert.equal(preview({messages:Array(10000).fill(first)}).messages.length,10000);
  assert.throws(() => previewTranscript('['), /valid JSON/);
});
test('Repeated confirmations create independent chats without inheriting settings or grants', async t => {
  const f = await fixture(t);
  const original = f.thread();
  const {messages,title} = preview({chat,turns:[first,last]});
  const submit = () => f.act('importChat',{room:f.room,title,messages});
  const a = await submit(), b = await submit();
  assert.notEqual(a.chat,b.chat);
  await f.restart();
  for (const id of [a.chat,b.chat]) {
    const copy = f.thread(id);
    assert.equal(copy.chat.room, f.room);
    assert.ok(!copy.chat.system && !copy.chat.note);
    assert.equal(copy.turns.length,2);
    assert.equal(copy.turns[0].at,123);
    assert.equal(copy.runs.length,0);
  }
  assert.deepEqual(f.thread().turns,original.turns);
});
