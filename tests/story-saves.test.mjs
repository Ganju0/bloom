import test from 'node:test';
import assert from 'node:assert/strict';
import { vaultSaveRevision } from '../server/canvas.mjs';
import { fixture } from './app-fixture.mjs';

async function story(t) {
  const f=await fixture(t);
  const {room,chat,act}=f;
  const {app}=await act('vaultSaveApp',{room,title:'Tank',html:'<!doctype html><title>Tank</title><p>Fish</p>'});
  const scope={room,appId:app.id,version:1};
  const point=(id=chat)=>{
    const {leaf,contextId}=f.thread(id).chat;
    return {...scope,chat:id,leaf,contextId};
  };
  const open=(s=point())=>f.core().vaultApp(app.id,s.room,s.chat,s.leaf);
  const read=(s=point())=>JSON.parse(open(s).state);
  const save=(state,s=point())=>act('vaultSaveState',{...s,state});
  const expose=(value,s=point())=>act('vaultExpose',{...s,branchLinked:true,value,previous:open(s).exposed});
  const link=(branchLinked=true)=>act('vaultSetBranchLinked',{...point(),branchLinked});
  const turn=async(overrides={})=>{await f.send(overrides);await f.done();return point();};
  const select=s=>act('select',{chat:s.chat,turn:s.leaf});
  return {...f,scope,point,open,read,save,expose,link,turn,select};
}

test('earlier changes preserve existing timelines including inherited empty saves and regens',async t=>{
  const f=await story(t);
  const start=await f.turn();
  await f.link();
  const later=await f.turn();
  await f.select(start);
  await f.save({count:1});await f.expose({count:1});
  assert.equal(f.read(later),null,'unplayed path changed retroactively');
  assert.equal(f.open(later).exposed,null);
  const first=await f.turn();
  await f.save({count:2});await f.expose({count:2});
  const regen=await f.turn({mode:'regen',turn:first.leaf});
  assert.deepEqual(f.read(regen),{count:1});
  await f.save({count:3});await f.expose({count:3});
  await f.select(start);
  await f.save({count:7});await f.expose({count:7});
  await f.restart();
  for(const [point,count] of [[start,7],[first,2],[regen,3]]) {
    assert.deepEqual(f.read(point),{count});
    assert.deepEqual(f.open(point).exposed,{count});
  }
  await f.select(regen);
  const reroll=await f.turn({mode:'regen',turn:regen.leaf});
  assert.deepEqual(f.read(reroll),{count:1},'regen should start from the same prompt');
  assert.deepEqual(f.open(reroll).exposed,{count:1});
});

test('restoring a tree remaps canvas copies, selected rows and app saves to the new chat',async t=>{
  const f=await story(t);
  f.script(()=>({content:'<html><input type="checkbox" data-bloom-choice="Koi"></html>'}));
  const initial=await f.turn();
  await f.act('canvasExpose',{...initial,turn:initial.leaf,previous:null,value:{selected:['Koi']}});
  await f.link();
  await f.save({secret:'start'});await f.expose({meals:5});
  await f.act('branch',{...initial,turn:initial.leaf});
  const fork=f.point();
  await f.save({secret:'fork'});await f.expose({meals:8});
  const backup=await f.act('backupTree',{chat:f.chat});
  await f.save({secret:'later'});await f.expose({meals:9});
  const {chat}=await f.act('restoreTree',{chat:f.chat,id:backup.id});
  const restored=f.point(chat);
  assert.deepEqual(f.read(restored),{secret:'fork'});
  assert.deepEqual(f.open(restored).exposed,{meals:8});
  assert.deepEqual(f.core().canvas(restored.leaf).exposed,{selected:['Koi']});
  const original=f.thread(chat).canvasCopies[restored.leaf];
  assert.ok(original && original!==initial.leaf);
  assert.deepEqual(f.open({...restored,leaf:original}).exposed,{meals:5});
  assert.deepEqual(f.read({...restored,leaf:original}),{secret:'start'});
  assert.deepEqual(f.open(fork).exposed,{meals:9});
  assert.equal(f.thread(chat).turns.length,f.thread().turns.length);
});

test('fork with current save uses the active story, not its room baseline',async t=>{
  const f=await story(t);
  await f.save({meals:1});await f.turn();await f.link();
  await f.save({meals:10});await f.expose({meals:10});
  const {app}=await f.act('vaultForkApp',{...f.point(),copyState:true});
  const fork=f.core().vaultApp(app.id,f.room);
  assert.deepEqual(JSON.parse(fork.state),{meals:10});
  assert.equal(fork.exposed,null);
  assert.ok(!fork.branch_linked);
});

test('returning to branch mode keeps the other saved paths intact',async t=>{
  const f=await story(t);
  await f.save({meals:1});
  const original=await f.turn();await f.link();
  await f.save({meals:2});await f.expose({meals:2});
  await f.act('branch',{...original,turn:original.leaf});
  const fork=f.point();
  await f.save({meals:3});await f.expose({meals:3});
  await f.link(false);
  assert.deepEqual(f.read(),{meals:3});
  await f.save({meals:10});
  await f.link();
  assert.deepEqual(f.read(fork),{meals:10});
  assert.equal(f.open(fork).exposed,null,'old published values must not describe the new save');
  assert.deepEqual(f.read(original),{meals:2});
  assert.deepEqual(f.open(original).exposed,{meals:2});
});

test('branch mode never hijacks another room’s save or fights a shared world',async t=>{
  const f=await story(t);
  const {room,other}=f;
  const {worldSave}=await f.act('vaultCreateWorldSave',{room,name:'Sea'});
  const world=worldSaveId=>f.act('vaultLinkWorldSave',{...f.scope,worldSaveId});
  await f.turn();await f.link();
  await f.act('vaultShareApp',{...f.scope,fromRoom:room,targetRoom:other});
  await f.act('vaultSaveState',{...f.scope,room:other,state:{meals:9}});
  assert.deepEqual(JSON.parse(f.core().vaultApp(f.scope.appId,other).state),{meals:9});
  assert.equal(f.read(),null);
  await assert.rejects(world(worldSave.id),/branch/i);
  await f.link(false);
  await world(worldSave.id);
  await assert.rejects(f.link(),/world/i);
});

test('a stale window cannot replace another device’s room or branch progress',async t=>{
  const f=await story(t);
  const token=()=>vaultSaveRevision(f.open(),f.chat,f.point().leaf);
  const checked=(meals,expectedSave,s=f.point())=>f.act('vaultSaveState',{...s,expectedSave,state:{meals}});
  const phone=token();
  const first=await checked(1,phone);
  assert.equal(first.saveRevision,token());
  await assert.rejects(checked(9,phone),/changed elsewhere/);
  const start=await f.turn();
  await f.link();
  await assert.rejects(checked(9,first.saveRevision),/changed elsewhere/);
  const laptop=token();
  const second=await checked(2,laptop);
  assert.equal(token(),second.saveRevision);
  await assert.rejects(checked(9,laptop),/changed elsewhere/);
  await f.turn();
  await assert.rejects(checked(9,second.saveRevision,start),/Branch changed elsewhere/);
  await assert.rejects(checked(9,second.saveRevision),/changed elsewhere/);
  assert.deepEqual(f.read(),{meals:2});
  assert.deepEqual(f.read(start),{meals:2});
});

test('seeding another room copies the selected story once, keeping its own progress thereafter',async t=>{
  const f=await story(t);
  await f.save({meals:2});
  const first=await f.turn();await f.link();
  await f.save({meals:10});await f.expose({meals:10});
  await f.turn();
  const share=s=>f.act('vaultShareApp',{...s,copyState:true,fromRoom:f.room,targetRoom:f.other});
  await assert.rejects(share(first),/branch changed/i);
  await share(f.point());
  const copy=()=>f.core().vaultApp(f.scope.appId,f.other);
  assert.deepEqual(JSON.parse(copy().state),{meals:10});
  assert.equal(copy().exposed,null);
  await f.save({meals:11});
  await share(f.point());
  assert.deepEqual(JSON.parse(copy().state),{meals:10});
});

test('a backup remembers the initial room save inherited by unsaved paths',async t=>{
  const f=await story(t);
  await f.save({meals:2});
  const first=await f.turn();
  await f.turn();await f.link();
  await f.save({meals:10});
  const backup=await f.act('backupTree',{chat:f.chat});
  await f.link(false);
  await f.save({meals:14});
  await f.link();
  const {chat}=await f.act('restoreTree',{chat:f.chat,id:backup.id});
  assert.deepEqual(f.read(f.point(chat)),{meals:10});
  const index=f.thread(f.chat).turns.findIndex(t=>t.id===first.leaf);
  const leaf=f.thread(chat).turns[index].id;
  assert.deepEqual(f.read({...f.point(chat),leaf}),{meals:2});
});

test('a delayed share or fork cannot copy from a different save scope',async t=>{
  const f=await story(t);
  await f.turn();await f.link();
  await f.save({count:2});
  const payload=()=>({...f.point(),copyState:true,targetRoom:f.other,fromRoom:f.room,
    branchLinked:Boolean(f.open().branch_linked),worldSaveId:f.open().world_save_id});
  const storyCopy=payload();
  await f.link(false);
  await f.save({count:9});
  for (const command of ['vaultShareApp','vaultForkApp'])
    await assert.rejects(f.act(command,storyCopy),/save mode changed/i);
  const privateCopy=payload();
  const {worldSave}=await f.act('vaultCreateWorldSave',{room:f.room,name:'Sky',initialState:{count:22}});
  await f.act('vaultLinkWorldSave',{...f.scope,worldSaveId:worldSave.id});
  for (const command of ['vaultShareApp','vaultForkApp'])
    await assert.rejects(f.act(command,privateCopy),/save mode changed/i);
  assert.equal(f.core().vaultApp(f.scope.appId,f.other),null);
});
