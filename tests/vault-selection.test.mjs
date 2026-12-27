import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';
import { canvasBridge } from '../server/canvas.mjs';

const html='<html><label><input type="checkbox" data-bloom-choice="Tern">Tern</label></html>';
const first={selected:['Tern']}, second={selected:['Lark']};
const state={private:'PRIVATE_SAVE'};
async function setup(t) {
  const f=await fixture(t);
  const {app}=await f.act('vaultSaveApp',{room:f.room,title:'Checklist',html});
  const scope=(chat=f.chat)=>{
    const {room,leaf,contextId}=f.thread(chat).chat;
    const launcher=f.core().state().rooms.find(r=>r.id===room).vaultApps.find(a=>a.id===app.id);
    return {room,appId:app.id,version:app.version,chat,leaf,contextId,
      boundChat:launcher?.chatId,branchLinked:launcher?.branchLinked,worldSaveId:launcher?.worldSaveId};
  };
  const expose=(value,previous=null,target=scope())=>f.act('vaultExpose',{...target,value,previous});
  const open=(s=scope())=>f.core().vaultApp(app.id,s.room,s.chat,s.leaf);
  return {...f,appId:app.id,scope,expose,open};
}

test('installed disclosures survive restart separately from private saves and never start a model request',async t=>{
  const f=await setup(t);
  await f.act('vaultSaveState',{...f.scope(),state});
  assert.equal(f.open().exposed,null);
  assert.deepEqual(await f.expose(first),{changed:true});
  assert.deepEqual(await f.expose(first),{changed:false});
  await assert.rejects(f.expose(second),/changed elsewhere/);
  await assert.rejects(f.expose({name:'界'.repeat(1500)},first),/4 KB/);
  await assert.rejects(f.expose([1],first),/object/);
  await f.restart();
  assert.deepEqual(f.open().exposed,first);
  assert.deepEqual(await f.act('vaultSelection',f.scope()),{exposed:first});
  assert.doesNotMatch(JSON.stringify([f.core().state(),f.thread(),await f.act('inspect',f.prompt())]),/PRIVATE_SAVE|Tern/);
  await f.expose(null,first);
  assert.equal(f.open().exposed,null);
  assert.deepEqual(JSON.parse(f.open().state),state);
  assert.equal(f.requests.length,0);
});

test('only an active, current installation may publish. Edits, pause and Trash reject stale views',async t=>{
  const f=await setup(t);
  await f.expose(first);
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(f.expose(second,first),/paused/);
  await assert.rejects(f.act('vaultSelection',f.scope()),/paused/);
  await f.act('appPause',{id:'builtin-canvas',paused:false});
  assert.deepEqual(f.open().exposed,first);
  await f.act('vaultSaveApp',{room:f.room,appId:f.appId,title:'New list',html});
  assert.equal(f.open().exposed,null);
  await assert.rejects(f.expose(second),/changed/);
  const current={...f.scope(),version:2};
  await f.expose(second,null,current);
  await f.act('vaultDeleteApp',{room:f.room,appId:f.appId});
  await assert.rejects(f.expose(first,second,current),/changed/);
  await f.act('vaultRestoreApp',{room:f.room,appId:f.appId});
  assert.deepEqual(f.open().exposed,second);
});

test('room selection follows an unbound app, binding isolates each chat including blank chats',async t=>{
  const f=await setup(t);
  await f.expose(first);
  const {chat}=await f.act('new',{room:f.room});
  const unbound=f.scope(chat);
  assert.deepEqual(f.open(unbound).exposed,first);
  const {chatId}=await f.act('vaultBindChat',{room:f.room,appId:f.appId,create:true});
  const blank=f.scope(chatId);
  assert.equal(blank.leaf,null);
  assert.equal(f.open(blank).exposed,null);
  await f.expose(second,null,blank);
  assert.deepEqual(f.open(blank).exposed,second);
  assert.equal(f.open(unbound).exposed,null);
  assert.deepEqual(await f.act('vaultSelection',unbound),{stale:true});
  await assert.rejects(f.expose(first,null,unbound),/changed/);
  await f.act('vaultBindChat',{room:f.room,appId:f.appId,chat});
  assert.equal(f.open(f.scope(chat)).exposed,null);
  assert.equal(f.open(blank).exposed,null);
  await f.act('vaultBindChat',{room:f.room,appId:f.appId});
  assert.deepEqual(f.open().exposed,first);
  await assert.rejects(f.expose(null,second,blank),/changed/);
});

test('branch-linked disclosures inherit at the fork, reject stale branches and preserve continuations after a clear',async t=>{
  const f=await setup(t);
  await f.send();
  await f.done();
  await f.act('vaultBindChat',{room:f.room,appId:f.appId,chat:f.chat});
  await f.act('vaultSetBranchLinked',{...f.scope(),branchLinked:true});
  const start=f.scope();
  await f.expose(first);
  await f.act('branch',{...start,turn:start.leaf});
  const fork=f.scope();
  assert.deepEqual(f.open().exposed,first);
  await f.expose(second,first);
  assert.deepEqual(await f.act('vaultSelection',start),{stale:true});
  await assert.rejects(f.expose(null,first,start),/branch changed/);
  assert.deepEqual(f.open(start).exposed,first);
  await f.send();
  await f.done();
  const later=f.scope();
  assert.deepEqual(f.open().exposed,second);
  await f.act('select',{chat:f.chat,turn:fork.leaf});
  await f.expose(null,second);
  assert.equal(f.open().exposed,null);
  assert.deepEqual(f.open(later).exposed,second);
  await f.restart();
  assert.deepEqual(f.open(start).exposed,first);
  assert.deepEqual(f.open(later).exposed,second);
  assert.equal(f.open().exposed,null);
});

test('sharing code and a world never copies selections, including after unshare and a fresh share',async t=>{
  const f=await setup(t);
  await f.expose(first);
  const {chat}=await f.act('new',{room:f.other});
  const share=()=>f.act('vaultShareApp',{appId:f.appId,fromRoom:f.room,targetRoom:f.other});
  await share();
  assert.equal(f.open(f.scope(chat)).exposed,null);
  await assert.rejects(f.expose(second,null,{...f.scope(),room:f.other}),/in this room/);
  await f.expose(second,null,f.scope(chat));
  assert.deepEqual(f.open().exposed,first);
  const {worldSave}=await f.act('vaultCreateWorldSave',{room:f.room,name:'Private',initialState:state});
  const old=f.scope();
  await f.act('vaultLinkWorldSave',{room:f.room,appId:f.appId,worldSaveId:worldSave.id});
  assert.equal(f.open(f.scope(chat)),null);
  assert.equal(f.open().exposed,null);
  await assert.rejects(f.expose(second,null,old),/changed/);
  await f.act('vaultShareWorldSave',{room:f.room,targetRoom:f.other,worldSaveId:worldSave.id});
  await f.expose(first);
  assert.equal(f.open(f.scope(chat)).exposed,null);
  await f.expose(second,null,f.scope(chat));
  assert.deepEqual(f.open().exposed,first);
  assert.deepEqual(JSON.parse(f.open().state),state);
  await f.act('vaultUnshareApp',{appId:f.appId,room:f.other});
  await share();
  assert.equal(f.open(f.scope(chat)).exposed,null);
});

test('a shared branch-linked app never falls back to the home room save or choices',async t=>{
  const f=await setup(t);
  await f.send();
  await f.done();
  await f.act('vaultSaveState',{...f.scope(),state});
  await f.act('vaultSetBranchLinked',{...f.scope(),branchLinked:true});
  await f.expose(first);
  await f.act('vaultShareApp',{appId:f.appId,fromRoom:f.room,targetRoom:f.other});
  const {chat}=await f.act('new',{room:f.other});
  const target=f.scope(chat);
  assert.equal(f.open(target).state,null);
  assert.equal(f.open(target).exposed,null);
  assert.equal(f.open({...f.scope(),room:f.other}).state,null);
  assert.equal(f.open({...f.scope(),room:f.other}).exposed,null);
  assert.deepEqual(f.open().exposed,first);
  assert.deepEqual(JSON.parse(f.open().state),state);
});

test('only opted-in bridge documents get the action registry, selections use inert JSON',()=>{
  assert.doesNotMatch(canvasBridge(null,null),/window\.bloom\.action=|expose\(value\)/);
  const exposed={text:'</script><script>never()</script>'};
  const injected=canvasBridge(null,null,exposed);
  assert.match(injected,/window\.bloom\.action=/);
  assert.match(injected,/bloom:selection-ready/);
  assert.ok(!injected.includes(exposed.text));
  const data=JSON.parse(injected.match(/type="application\/json">([^<]+)</)[1]);
  assert.deepEqual(data.exposed,exposed);
});
