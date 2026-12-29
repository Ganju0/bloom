import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

const effort=level=>({thinking:'auto',reasoning_effort:level,reasoning_budget:''});

test('branch effort follows descendants, stays separate per model, survives restart and remapped tree backups',async t=>{
  const f=await fixture(t);
  const model=f.profile.connection+':one';
  const set=(level,revision=null)=>f.act('branchThinking',{...f.prompt(),model,value:effort(level),revision});
  const read=(id=f.chat)=>f.thread(id).thinking?.[model];
  const base=f.prompt();
  const extra=await set('xhigh');
  const stale=()=>set('low');
  await assert.rejects(stale,/another device/);
  assert.equal(f.thread().chat.contextId,base.contextId);
  await f.send();
  await f.done();
  const first=f.prompt().leaf;
  assert.equal(read().value.reasoning_effort,'xhigh');
  await f.act('branch',{chat:f.chat,turn:first});
  const second=f.prompt().leaf;
  assert.notEqual(first,second);
  const low=await set('low',extra.revision);
  await assert.rejects(f.act('branchThinking',{...f.prompt(),model:'custom:other',revision:null,value:effort('high')}),/no longer available/);
  const {customModel}=await f.act('saveCustomModel',{name:'Other',connection:f.profile.connection,model:'one'});
  const id='custom:'+customModel.id;
  await f.act('branchThinking',{...f.prompt(),model:id,revision:null,value:{thinking:'off',reasoning_effort:'',reasoning_budget:''}});
  assert.equal(read().value.reasoning_effort,'low');
  assert.equal(f.thread().thinking[id].value.thinking,'off');
  await f.restart();
  assert.equal(read().revision,low.revision);
  const {id:backup}=await f.act('backupTree',{chat:f.chat});
  await f.act('select',{chat:f.chat,turn:first});
  assert.equal(read().value.reasoning_effort,'xhigh');
  assert.equal(f.thread().thinking[id],undefined);
  await assert.rejects(f.act('branchThinking',{...f.prompt(),leaf:second,model,revision:low.revision,value:null}),/branch changed/);
  await f.act('branchThinking',{...f.prompt(),model,revision:extra.revision,value:null});
  assert.equal(read(),undefined);
  const restored=(await f.act('restoreTree',{chat:f.chat,id:backup})).chat;
  assert.equal(read(restored).value.reasoning_effort,'low');
  const sibling=f.thread(restored).turns.find(turn=>turn.role==='assistant' && turn.parent && turn.id!==f.thread(restored).chat.leaf);
  await f.act('select',{chat:restored,turn:sibling.id});
  assert.equal(read(restored).value.reasoning_effort,'xhigh');
  assert.equal(read(),undefined);
});

test('reject malformed effort and conflicting budgets, leave historical run settings unchanged',async t=>{
  const f=await fixture(t);
  const {job}=await f.send({profile:{...f.profile,params:{reasoning_effort:'high'}}});
  await f.done();
  const model=f.profile.connection+':one';
  const write=value=>f.act('branchThinking',{...f.prompt(),model,value,revision:null});
  for(const value of [effort('fake'),{...effort('high'),reasoning_budget:90},{...effort(''),reasoning_budget:1e9}])
    await assert.rejects(write(value),/thinking mode/);
  await write({...effort(''),reasoning_budget:512});
  assert.equal(f.thread().runs.find(r=>r.id===job).settings.params.reasoning_effort,'high');
});
