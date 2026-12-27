import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, reply, call, tools, results} from './app-fixture.mjs';

const initial={selected:['Lark','Tern']};
const other={selected:['Finch']};
const secret='DEMO_PRIVATE';
const html='<html><title>Checklist</title><input type="checkbox"></html>';

async function prepare(t) {
  const f=await fixture(t);
  f.script(()=>({content:html}));
  await f.send({text:'Create a checklist.'});
  await f.done();
  f.script(()=>reply);
  const turn=f.thread().chat.leaf;
  const scope=(id=turn)=>{
    const {chat}=f.thread();
    return {chat:f.chat,turn:id,leaf:chat.leaf,contextId:chat.contextId};
  };
  const expose=(value,previous=null,id=turn)=>f.act('canvasExpose',{...scope(id),value,previous});
  const read=async(args={selectionOnly:true})=>{
    f.script(body=>results(body).length ? reply : tools(call('canvas_read',args,'read')));
    await f.send({text:'What did I select?'});await f.done();
    f.script(()=>reply);
    return results(f.requests.at(-1))[0];
  };
  return {...f,turn,scope,expose,read};
}

test('a model reads only exposed rows on demand. Saves, drafts and one-click changes stay out of inference',async t=>{
  const f=await prepare(t);
  await f.act('game',{...f.scope(),state:{secret}});
  await f.expose(initial);
  assert.equal(f.requests.length,1);
  assert.deepEqual(f.core().canvas(f.turn).exposed,initial);
  assert.doesNotMatch(JSON.stringify([f.thread(),await f.act('inspect',f.prompt())]),/Lark|DEMO_PRIVATE/);
  await f.restart();
  const result=await f.read();
  assert.deepEqual(result.selection,initial);
  assert.doesNotMatch(JSON.stringify(result),/checkbox|DEMO_PRIVATE/);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-2)),/Lark|DEMO_PRIVATE/);
  assert.equal(f.requests.length,3);
  await f.expose(other,initial);
  assert.deepEqual((await f.read({})).selection,other);
  await f.expose(null,other);
  assert.equal((await f.read()).selection,null);
  assert.doesNotMatch(JSON.stringify(f.requests),/DEMO_PRIVATE/);
});

test('checkout follows the visible branch, not a sibling, edited source, different chat, or paused app',async t=>{
  const f=await prepare(t);
  const root=f.scope();
  await f.expose(initial);
  await assert.rejects(f.expose(other),/changed elsewhere/);
  await assert.rejects(f.expose({note:'界'.repeat(1500)},initial),/4 KB/);
  await assert.rejects(f.expose(['string'],initial),/object/);
  await f.act('branch',root);
  const fork=f.thread().chat.leaf;
  assert.equal(f.thread().canvasCopies[fork],f.turn);
  assert.deepEqual(f.core().canvas(fork).exposed,initial);
  await f.expose(other,initial,fork);
  await assert.rejects(f.act('canvasExpose',{...root,value:null,previous:initial}),/branch changed/);
  assert.deepEqual((await f.read()).selection,other);
  assert.match((await f.read({turnId:f.turn})).error,/branch/);
  await f.act('select',{chat:f.chat,turn:f.turn});
  assert.deepEqual(f.core().canvas(f.turn).exposed,initial);
  const {chat}=await f.act('new',{room:f.room});
  await assert.rejects(f.act('canvasExpose',{...root,chat,value:other}));
  await f.act('edit',{...root,text:html.replace('Checklist','Replacement')});
  assert.equal(f.core().canvas(f.turn).exposed,null);
  await assert.rejects(f.expose(other),/changed/);
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(f.expose(other),/paused/);
});

test('later branches inherit the selection at the fork, changes stay local and repeated event IDs work on the new path',async t=>{
  const f=await prepare(t);
  await f.expose(initial);
  await f.send();await f.done();
  const previous=f.scope();
  const stage=()=>f.act('canvasResult',{...f.scope(),event:'done',value:initial});
  await stage();
  const pending=(await f.act('canvasReview',previous)).result;
  await f.act('branch',{...previous,turn:previous.leaf});
  const fork=f.scope();
  assert.deepEqual(f.core().canvas(f.turn).exposed,initial);
  await f.expose(other,initial);
  assert.deepEqual(f.core().canvas(f.turn,previous.leaf).exposed,initial);
  assert.deepEqual(await stage(),{});
  assert.deepEqual(await stage(),{duplicate:true});
  const pendingFork=(await f.act('canvasReview',fork)).result;
  assert.notEqual(pendingFork.id,pending.id);
  await assert.rejects(f.act('shareCanvas',{...fork,result:pending.id,profile:f.profile}),/waiting/);
  await f.act('shareCanvas',{...fork,result:pendingFork.id,profile:f.profile});await f.done();
  assert.deepEqual(f.core().canvas(f.turn).exposed,other);
  await f.act('select',{chat:f.chat,turn:f.turn});
  await f.expose(null,initial);
  assert.deepEqual(f.core().canvas(f.turn,previous.leaf).exposed,initial);
  await f.act('select',{chat:f.chat,turn:previous.leaf});
  assert.deepEqual((await f.act('canvasReview',previous)).result,pending);
  assert.deepEqual((await f.read()).selection,initial);
});

test('a stopped in-flight reply cannot take an acknowledged change with it',async t=>{
  const f=await prepare(t);
  await f.expose(initial);
  f.script((_body,signal)=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }));
  await f.send();
  assert.ok(f.core().state().jobs.some(job=>job.status==='running'));
  await assert.rejects(f.expose(other,initial),/Wait for the reply/);
  await f.act('stop',{chat:f.chat});
  assert.deepEqual(f.core().canvas(f.turn).exposed,initial);
});
