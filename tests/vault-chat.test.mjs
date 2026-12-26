import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

async function setup(t) {
  const f = await fixture(t);
  const {app} = await f.act('vaultSaveApp',{room:f.room,title:'Reader',html:'<p>Only me</p>'});
  const target = {appId:app.id,version:app.version,room:f.room,chat:f.chat};
  const scope = () => ({...target, leaf:f.thread().chat.leaf,contextId:f.thread().chat.contextId});
  const send = () => f.act('vaultSend',{...scope(),profile:f.profile,text:'Open the door'});
  const follow = () => f.act('vaultFollow',scope());
  const read = grant => f.act('vaultReply',{...target,ticket:grant.ticket});
  return {...f,target,scope,sendApp:send,follow,read};
}

test('one reviewed app turn uses ordinary chat with no app tools or hidden output',async t=>{
  const f = await setup(t);
  await f.grant('room');
  f.script(()=>({content:'<think>secret</think>Hi {{user}}, {{char}} here! [](#private)\n```html\nprivate code\n```'}));
  const original = f.scope();
  const grant = await f.sendApp();
  await f.done();
  assert.equal(f.requests.length,1);
  assert.equal(f.requests[0].tools,undefined);
  assert.equal(f.requests[0].messages.at(-1).content,'Open the door');
  assert.equal(f.thread().chat.leaf,grant.leaf);
  assert.equal(f.thread().runs.filter(r=>r.id===grant.job).length,1);
  assert.deepEqual(await f.read(grant),{status:'done',text:'Hi '+f.thread().chat.persona+', '+f.profileRoom().card.name+' here!'});
  assert.equal((await f.read(grant)).status,'done');
  await f.act('vaultRevoke',grant);
  await assert.rejects(f.read(grant),/ended/);
  await assert.rejects(f.act('vaultSend',{...original,text:'Again',profile:f.profile}),/branch changed/i);
  const second = await f.follow();
  assert.equal((await f.read(second)).status,'done');
  assert.equal(f.requests.length,1);
});

test('reply access fails closed across scope changes, Pause, revoke and restart',async t=>{
  const f = await setup(t);
  await f.send();
  await f.done();
  await assert.rejects(f.act('vaultFollow',{...f.scope(),room:f.other}),/this room/);
  await assert.rejects(f.act('vaultFollow',{...f.scope(),version:3}),/changed/);
  const first = await f.follow();
  await assert.rejects(f.act('vaultReply',{...first,...f.target,appId:'other'}),/ended/);
  await f.act('vaultRevoke',first);
  await assert.rejects(f.read(first),/ended/);
  const second = await f.follow();
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(f.follow(),/paused/);
  await assert.rejects(f.sendApp(),/paused/);
  await f.act('appPause',{id:'builtin-canvas',paused:false});
  await assert.rejects(f.read(second),/ended/);
  const third = await f.follow();
  await f.restart();
  await assert.rejects(f.read(third),/ended/);
  const fourth = await f.follow();
  await f.send({text:'Another message'});
  await f.done();
  await assert.rejects(f.read(fourth),/ended/);
  const fifth = await f.follow();
  await f.act('vaultSaveApp',{...f.target,title:'Reader v2',html:'new',expectedVersion:1});
  await assert.rejects(f.read(fifth),/ended/);
});

test('two viewers can join a running reply, reconnect, and detach without stopping the job',async t=>{
  const f = await setup(t);
  const {promise,resolve} = Promise.withResolvers();
  f.script(()=>promise);
  const first = await f.sendApp();
  const second = await f.follow();
  try {
    assert.deepEqual(await f.read(first),{status:'running',text:''});
    await f.act('vaultRevoke',first);
    await assert.rejects(f.read(first),/ended/);
    assert.deepEqual(await f.read(second),{status:'running',text:''});
  } finally { resolve({content:'Arrived'}); }
  await f.done();
  assert.deepEqual(await f.read(second),{status:'done',text:'Arrived'});
  assert.equal(f.requests.length,1);
});

test('Pause detaches an in-flight viewer and Stop independently cancels the chat',async t=>{
  const f = await setup(t);
  const started=Promise.withResolvers();
  f.script((body,signal)=>new Promise((resolve,reject)=>{
    started.resolve();
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }));
  const first = await f.sendApp();
  await started.promise;
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(f.read(first),/ended/);
  assert.equal(f.core().state().jobs.find(j=>j.id===first.job).status,'running');
  await f.act('appPause',{id:'builtin-canvas',paused:false});
  const second=await f.follow();
  await f.act('stop',{job:first.job});
  await assert.rejects(f.read(second),/ended/);
  assert.equal(f.core().state().jobs.find(j=>j.id===first.job).status,'stopped');
  const installed=f.core().state().installedApps;
  assert.equal(installed.find(a=>a.id==='builtin-notes-tools').lastRunAt,null);
  assert.ok(installed.find(a=>a.id==='builtin-canvas').lastRunAt);
});

test('removing an app ends sharing and preserves a playable chat branch across restart',async t=>{
  const f = await setup(t);
  f.script(()=>({content:'Behind the door is a lantern.'}));
  const share = await f.sendApp();
  await f.done();
  const {appId,room} = f.target;
  await f.act('vaultDeleteApp',{appId,room});
  await f.act('vaultRestoreApp',{appId,room});
  await assert.rejects(f.read(share),/ended/);
  const restored = await f.follow();
  await f.act('vaultDeleteApp',{appId,room,permanent:true});
  await assert.rejects(f.read(restored),/ended/);
  await f.restart();
  assert.equal(f.thread().chat.leaf,share.leaf);
  assert.equal(f.thread().runs.filter(r=>r.id===share.job).length,1);
  await f.send({text:'Pick up the lantern'});
  await f.done();
  assert.deepEqual(f.requests.at(-1).messages.slice(-3).map(m=>[m.role,m.content]),[
    ['user','Open the door'],
    ['assistant','Behind the door is a lantern.'],
    ['user','Pick up the lantern'],
  ]);
  assert.equal(f.requests.length,2);
});

test('moving a chat to Trash ends one-reply sharing even after immediate restore', async t => {
  const f = await setup(t);
  const grant = await f.sendApp();
  await f.done();
  assert.equal((await f.read(grant)).status, 'done');
  await f.act('deleteChat', {chat:f.chat});
  await f.act('restoreChat', f.core().state().trashedChats[0]);
  await assert.rejects(f.read(grant), /sharing ended/i);
  const fresh = await f.follow();
  assert.equal((await f.read(fresh)).status, 'done');
});
