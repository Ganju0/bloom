import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './app-fixture.mjs';

test('V3 asset edits keep extra metadata, preserve order and reject incomplete records atomically', async t => {
  const f = await fixture(t);
  const original = {name:'icon',type:'icon',uri:'ccdefault:',ext:'png',custom:{nested:42}};
  const remote = {name:'Back',type:'background',uri:'https://example.invalid/image',ext:'webp'};
  const {room} = await f.act('saveCard',{version:3,fields:{name:'Assets',assets:[original,remote]}});
  const save = assets => f.act('saveCard',{room,version:3,fields:{assets}});
  const ordered = [remote,{...original,name:'main'}];
  await save(ordered);
  await assert.rejects(save([{name:'missing'}]), /assets/);
  await f.restart();
  assert.deepEqual(JSON.parse(f.core().exportCard(room)).data.assets, ordered);
  assert.equal(f.requests.length,0);
});
