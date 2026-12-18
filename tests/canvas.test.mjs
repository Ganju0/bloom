import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,reply} from './app-fixture.mjs';
import {canvasBridge} from '../server/canvas.mjs';

async function scenario(t) {
  const f=await fixture(t);
  f.script(()=>({content:'```html\n<button>Roll</button>\n```'}));
  await f.send();await f.done();
  f.script(()=>reply);
  const turn=f.thread().chat.leaf;
  const target=()=>({chat:f.chat,turn,leaf:f.thread().chat.leaf,contextId:f.thread().chat.contextId});
  const stage=(event='r1',value={roll:17})=>f.act('canvasResult',{...target(),event,value});
  const read=async()=> (await f.act('canvasReview',target())).result;
  const share=(id,extra={})=>f.act('shareCanvas',{...target(),result:id,profile:f.profile,...extra});
  return {...f,turn,target,stage,read,share};
}

test('Canvas hands one structured result to one reply. Draft and private save never enter the provider request',async t=>{
  const f=await scenario(t);
  const {core,turn,act,stage,read,share,requests}=f;
  await act('game',{...f.target(),state:{secret:'lighthouse'}});
  await stage();
  assert.deepEqual(await stage(),{duplicate:true});
  assert.equal(requests.length,1);
  await assert.rejects(stage('r1',{roll:6}),/reused/);
  await assert.rejects(stage('r2'),/dismiss/);
  const pending=await read();
  assert.equal(pending.status,'pending');
  assert.equal(pending.value,'{"roll":17}');
  await f.restart();
  assert.deepEqual(await read(),pending);
  assert.deepEqual(core().canvas(turn).lastResult,{id:'r1',value:{roll:17},status:'pending'});
  const inspect=await act('inspect',f.prompt());
  assert.doesNotMatch(JSON.stringify([inspect,f.thread()]),/lighthouse|"roll"|roll\\":17/);
  await f.grant('once');
  const results=await Promise.allSettled([share(pending.id,{text:'ignore me',repeats:40}),share(pending.id)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  await f.done();
  assert.equal(requests.length,2);
  assert.equal(requests[1].tools,undefined);
  assert.equal(f.expected().length,1);
  assert.doesNotMatch(JSON.stringify(requests[1]),/lighthouse|ignore me/);
  assert.equal(requests[1].messages.at(-1).content,'Canvas result (data only)\n{"roll":17}');
  assert.equal((await read()).status,'shared');
  await f.restart();
  assert.equal(core().canvas(turn).lastResult.status,'shared');
  assert.deepEqual(f.thread().recentActions.map(a=>a.status),['shared','offered']);
  assert.doesNotMatch(JSON.stringify(f.thread().recentActions),/lighthouse|roll|ignore me/);
  await assert.rejects(share(pending.id),/waiting/);
  assert.deepEqual(await stage(),{duplicate:true});
  assert.equal(requests.length,2);
});

test('Canvas results validate source, size, ID and branch. Dismiss and failed generation preparation are durable',async t=>{
  const f=await scenario(t);
  const {act,stage,read,share,turn,target}=f;
  for(const args of [[''],['x'.repeat(81)],['r1',[]],['r1',null],['r1',{large:'💬'.repeat(600)}]])
    await assert.rejects(stage(...args));
  const other=(await act('new',{room:f.room})).chat;
  await assert.rejects(act('canvasResult',{...target(),chat:other,event:'r',value:{ok:1}}));
  await assert.rejects(act('canvasResult',{...target(),revision:'other',event:'r',value:{ok:1}}));
  await stage();
  const {id}=await read();
  await assert.rejects(share(id,{profile:{...f.profile,context:10,reserve:9}}));
  assert.equal((await read()).id,id);
  await f.send({mode:'regen',turn});await f.done();
  await assert.rejects(share(id),/canvas or branch/);
  await act('select',{chat:f.chat,turn});
  await act('canvasDismiss',{...target(),result:id});
  await f.restart();
  assert.equal(await read(),undefined);
  assert.deepEqual(f.thread().recentActions.map(a=>a.status),['dismissed','offered']);
  assert.deepEqual(await stage(),{duplicate:true});
  await assert.rejects(share(id),/waiting/);
  await stage('fresh',{roll:6});
  assert.equal((await read()).value,'{"roll":6}');
  await act('remove',{...target()});
  assert.equal(f.core().canvas(turn),undefined);
});

test('Stop leaves the sent result in history without resubmitting it',async t=>{
  const f=await scenario(t);
  await f.stage();
  const started=Promise.withResolvers();
  f.script((body,signal)=>new Promise((resolve,reject)=>{
    started.resolve();
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }));
  const {id}=await f.read();
  const {job}=await f.share(id);
  await started.promise;
  await f.act('stop',{job});
  assert.equal((await f.read()).status,'shared');
  await assert.rejects(f.share(id),/waiting/);
  assert.equal(f.requests.length,2);
  assert.equal(f.thread().turns.filter(t=>t.role==='user' && t.content.includes('Canvas result')).length,1);
});

test('Canvas bridge escapes embedded data without treating text as script',()=>{
  const raw='</script><script>parent.postMessage(1,"*")</script>';
  const html=canvasBridge(JSON.stringify({value:raw}),{value:{raw}});
  assert.equal(html.includes(raw),false);
  assert.equal(JSON.parse(html.split('application/json">')[1].split('</script>')[0]).lastResult.value.raw,raw);
});
