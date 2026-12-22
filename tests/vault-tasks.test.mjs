import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { fixture } from './app-fixture.mjs';

const lastRun = f => f.core().state().installedApps.find(app=>app.id==='builtin-canvas').lastRunAt;

async function setup(t) {
  const f = await fixture(t);
  const {app} = await f.act('vaultSaveApp',{room:f.room,title:'Map',html:'<p>Private island</p>'});
  const connection=f.profile.connection;
  const {customModel} = await f.act('saveCustomModel',{connection,model:'one',name:'Island names',
    tuning:{temperature:0.34,seed:'19',system:'PRESET_PRIVATE',authorNote:'NOTE_PRIVATE',
      chat_template:'TEMPLATE_PRIVATE',reasoning_budget_message:'HIDDEN',template_values:{text:'FORBIDDEN'}}});
  const request = {room:f.room,appId:app.id,version:app.version,connection,model:'one',
    preset:customModel.id,updated:customModel.updated,provider:'compatible',url:'https://notes.invalid/v1',
    text:'Suggest a name',limit:120,id:crypto.randomUUID()};
  const state=()=>f.profileRoom().vaultApps.find(a=>a.id===app.id)?.task;
  const wait=async status=>{
    for(let i=0;i<100;i++) {
      if(state()?.status===status) return state();
      await sleep(5);
    }
    assert.fail('Expected '+status+', saw '+JSON.stringify(state()));
  };
  return {...f,request,state,wait,customModel,run:(p={})=>f.act('vaultTaskRun',{...request,...p}),
    read:(p={})=>f.act('vaultTaskResult',{...request,...p})};
}

test('task sends exactly one reviewed message and safe sampler values, keeps chat and reply channels separate',async t=>{
  const f=await setup(t);
  await f.send({text:'CHAT_PRIVATE'});
  await f.done();
  await f.grant('room');
  await f.act('vaultSaveState',{...f.request,state:{secret:'APP_PRIVATE'}});
  const before=f.thread();
  f.script(()=>({content:'<think>HIDDEN</think>Silver shore'}));
  await Promise.all([f.run({tools:['notes_read'],system:'INJECT'}),f.run()]);
  const task=await f.wait('done');
  assert.ok(task.finished);
  assert.equal(lastRun(f),task.finished);
  assert.equal(f.requests.length,2);
  const body=f.requests.at(-1);
  assert.deepEqual(body.messages,[{role:'user',content:f.request.text}]);
  assert.equal(body.model,'one');
  assert.equal(body.max_tokens,120);
  assert.equal(body.temperature,0.34);
  assert.equal(body.seed,19);
  assert.equal(body.tools,undefined);
  assert.doesNotMatch(JSON.stringify(body),/PRIVATE|INJECT|HIDDEN|FORBIDDEN|Moon gate/);
  assert.deepEqual(f.thread().turns,before.turns);
  assert.deepEqual(f.thread().runs,before.runs);
  assert.equal(f.thread().chat.leaf,before.chat.leaf);
  assert.doesNotMatch(JSON.stringify(task),/Silver shore|Suggest a name/);
  assert.deepEqual(await f.read(),{text:'Silver shore',status:'done'});
  await assert.rejects(f.run({text:'Different text'}),/approval/);
  await assert.rejects(f.read({room:f.other}),/unavailable/);
  await f.restart();
  assert.equal(lastRun(f),task.finished);
  await f.run();
  assert.equal(f.requests.length,2);
  assert.equal((await f.read()).text,'Silver shore');
  await f.act('vaultSaveApp',{room:f.room,appId:f.request.appId,expectedVersion:1,title:'Map 2',html:'new'});
  await assert.rejects(f.read(),/changed/);
  await assert.rejects(f.read({version:2}),/unavailable/);
});

test('stale models, wrong scope, bad limits and empty input fail before dispatch',async t=>{
  const f=await setup(t);
  for(const change of [{version:3},{room:f.other},{url:'https://elsewhere.invalid'},{updated:0},
    {text:' '},{text:'x'.repeat(8001)},{limit:0},{limit:4097},{model:'two'}])
    await assert.rejects(f.run(change));
  assert.equal(f.requests.length,0);
});

test('Stop, Pause, removal and shutdown cancel tasks independently without automatic retry',async t=>{
  const f=await setup(t);
  f.script(()=>new Promise(()=>{}));
  await f.run();
  await f.wait('running');
  await assert.rejects(f.run({id:crypto.randomUUID()}),/already running/);
  await f.act('vaultTaskStop',f.request);
  await f.wait('cancelled');
  assert.equal(lastRun(f),null);
  await f.run({id:crypto.randomUUID()});
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await f.wait('cancelled');
  await assert.rejects(f.run(),/paused/);
  await f.act('appPause',{id:'builtin-canvas',paused:false});
  await f.run({id:crypto.randomUUID()});
  await f.restart();
  await f.wait('interrupted');
  await f.run({id:crypto.randomUUID()});
  await f.act('vaultDeleteApp',f.request);
  await f.act('vaultRestoreApp',f.request);
  await f.wait('cancelled');
  assert.equal(f.requests.length,4);
});

test('provider errors stay out of app data and activity',async t=>{
  const f=await setup(t);
  f.script(()=>{throw Error('SECRET_PROVIDER_BODY');});
  await f.run();
  await f.wait('failed');
  await assert.rejects(f.read(),/unavailable/);
  assert.doesNotMatch(JSON.stringify(f.core().state()),/SECRET_PROVIDER_BODY/);
});
