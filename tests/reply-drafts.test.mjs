import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';
import { advancesDraft, draftKey } from '../src/drafts.ts';

async function branches(t) {
  const f = await fixture(t);
  const {chat, leaf} = f.prompt();
  await f.act('edit', {chat, turn:leaf, text:'Original opening'});
  const original = f.prompt();
  await f.act('branch', {chat, turn:leaf});
  await f.act('edit', {chat, turn:f.prompt().leaf, text:'Other opening'});
  const shared = f.prompt();
  const origin = {leaf: shared.leaf, contextId: shared.contextId};
  const input = {...original, mode:'send', includeTarget:true, branchOrigin:origin};
  return {f, original, shared, input};
}

test('drafts are per turn, including a single linear continuation and a stopped reply', () => {
  const snapshot = (leaf, turns) => ({chat:{id:'chat', leaf}, turns});
  const opening = {id:'a', parent:null, role:'assistant'};
  const prompt = {id:'b', parent:'a', role:'user'};
  const reply = {id:'c', parent:'b', role:'assistant'};
  const from = snapshot('a',[opening]);
  const to = snapshot('c',[opening,prompt,reply]);
  assert.notEqual(draftKey('chat','a'), draftKey('chat','c'));
  assert.notEqual(draftKey('chat','a'), draftKey('different','a'));
  assert.equal(advancesDraft(from,to),true);
  assert.equal(advancesDraft({...from,turns:to.turns},to),false);
  assert.equal(advancesDraft(from,{...to,comparisons:[{parent:'b'}]}),false);
  assert.equal(advancesDraft(from,{...to,turns:[...to.turns,{...reply,id:'d'}]}),false);
  assert.equal(advancesDraft({...to,runs:[{target:'c',status:'running'}]},snapshot('b',[opening,prompt])),true);
  const unanswered = snapshot('b',[opening,prompt]);
  assert.equal(advancesDraft(unanswered,to),true);
  assert.equal(advancesDraft({...unanswered,turns:to.turns},to),false);
  assert.equal(advancesDraft(unanswered,{...to,comparisons:[{parent:'b'}]}),false);
  assert.equal(advancesDraft(unanswered,{...to,turns:[...to.turns,{...reply,id:'d'}]}),false);
});

for (const split of [false,true]) test(`send to a preview preserves the other opening (split=${split})`, async t => {
  const { f, input, shared } = await branches(t);
  const receipt = await f.act('generate',{...input,branchOrigin:{...input.branchOrigin,split}});
  await f.done();
  const thread = f.thread();
  assert.equal(thread.chat.leaf, split ? shared.leaf : receipt.leaf);
  assert.equal(thread.turns.find(t => t.id === receipt.parent).parent, input.leaf);
  assert.equal(thread.turns.find(t => t.id === receipt.leaf).parent, receipt.parent);
  assert.match(JSON.stringify(f.requests[0].messages), /Original opening/);
  assert.doesNotMatch(JSON.stringify(f.requests[0].messages), /Other opening/);
  assert.equal(f.core().thread(f.chat,shared.leaf).turns.find(t => t.id === shared.leaf).content,'Other opening');
});

test('a changed cursor, changed target, or another chat cannot redirect a preview', async t => {
  const { f, input, original, shared } = await branches(t);
  await f.act('select',{chat:f.chat,turn:original.leaf});
  await assert.rejects(f.act('generate',input),/branch changed/);
  await f.act('edit',{chat:f.chat, turn:original.leaf, text:'Revised on the phone'});
  await f.act('select',{chat:f.chat,turn:shared.leaf});
  await assert.rejects(f.act('generate',input),/branch changed/);
  await assert.rejects(f.act('compare',{...input,profiles:[f.profile,f.profile]}),/branch changed/);
  const foreign = (await f.act('new',{room:f.room})).chat;
  await assert.rejects(f.act('generate',{...input, leaf:f.prompt(foreign).leaf}),/not found/);
  assert.equal(f.prompt().leaf, shared.leaf);
  assert.equal(f.requests.length, 0);
});

test('split comparison stays on the requested branch without selecting it globally', async t => {
  const { f, input, shared } = await branches(t);
  const comparison = await f.act('compare', {
    ...input, branchOrigin:{...input.branchOrigin,split:true},
    profiles:[f.profile,{...f.profile,model:'two'}],
  });
  await f.done();
  assert.equal(f.prompt().leaf, shared.leaf);
  assert.equal(f.thread().turns.find(turn => turn.id === comparison.leaf).parent, input.leaf);
  assert.equal(f.requests.length,2);
  for (const request of f.requests) {
    assert.match(JSON.stringify(request.messages), /Original opening/);
    assert.doesNotMatch(JSON.stringify(request.messages), /Other opening/);
  }
});

test('an invalid preview request creates no turns and a failed split reply leaves the shared cursor alone', async t => {
  const {f, input, shared} = await branches(t);
  const before = f.thread().turns.map(turn => turn.id);
  await assert.rejects(f.act('generate',{...input, image:'invalid'}));
  assert.deepEqual(f.thread().turns.map(turn => turn.id),before);
  assert.equal(f.prompt().leaf,shared.leaf);
  f.script(() => { throw Error('No provider response'); });
  const receipt = await f.act('generate',{...input,branchOrigin:{...input.branchOrigin,split:true}});
  for (let i=0; i<100 && f.core().state().jobs.some(job => job.status === 'running'); i++)
    await new Promise(resolve => setTimeout(resolve,5));
  const after = f.thread();
  assert.equal(after.chat.leaf,shared.leaf);
  assert.equal(after.runs.find(run => run.id === receipt.job).status,'failed');
  assert.equal(after.turns.some(turn => turn.id === receipt.leaf),false);
  assert.equal(after.turns.find(turn => turn.id === receipt.parent).parent,input.leaf);
});
