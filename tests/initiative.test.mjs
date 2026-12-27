import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, tools, results, reply, call } from './app-fixture.mjs';
import { createInitiative, planCheck } from '../server/initiative.mjs';

function snapshot(f,fields={}) {
  return {chat:f.chat,room:f.room,leaf:f.thread().chat.leaf,device:'phone',client:randomUUID(),
    request:randomUUID(),initiative:'interactive',windows:[],...fields};
}
const called=(request,tool)=>request.tools?.some(t=>t.function.name===tool)??false;

test('an app move stays on this path and can play back without claiming a grant or firing phrase rules',async t=>{
  const calls=[];
  const f=await fixture(t,{sendAppCommand:async (client,command)=>{
    calls.push([client,command.action]); return {ok:true,value:'e5'};
  }});
  const {app}=await f.act('vaultSaveApp',{room:f.room,title:'Chess',html:'<html>Play</html>'});
  await f.grant('once');
  const prior=f.expected();
  await f.act('eventRuleCreate',{room:f.room,name:'Move',trigger:'phrase_match',pattern:'Played e4',
    effect:'add_note',effectConfig:{title:'Echo',body:'move'},callBudget:3});
  const frame={instance:randomUUID(),id:app.id,kind:'app',title:'Spoof',version:app.version,
    actions:[{name:'move',description:'Make one move'}]};
  const workspace=snapshot(f,{frames:[frame]});
  const trigger={kind:'interact',text:'Played e4',instance:frame.instance};
  const count=f.thread().turns.length;
  for(const event of [{...trigger,instance:'fake'},{...trigger,text:'x'.repeat(241)},{...trigger,text:''}])
    await assert.rejects(f.send({workspace,trigger:event}));
  await assert.rejects(f.send({workspace:{...workspace,leaf:'other'},trigger}));
  await assert.rejects(f.send({workspace,trigger,image:{}}));
  assert.equal(f.thread().turns.length,count);
  f.script(b=>results(b).length?reply:tools(call('app_action',{action:'move',args:{move:'e5'}},'a')));
  await f.send({workspace,trigger,text:'Do something else'});
  await f.done();
  assert.equal(f.requests[0].messages.at(-1).content,'[Chess · Played e4]');
  assert.ok(!called(f.requests[0],'notes_read')&&!called(f.requests[0],'check_back'));
  assert.ok(!f.requests[0].tools.some(t=>/^(pi|files|comfy|horde)_/.test(t.function.name)));
  assert.deepEqual(calls,[[workspace.client,'move']]);
  assert.deepEqual(f.expected(),prior);
  assert.equal(f.core().state().notes.some(n=>n.title==='Echo'),false);
  assert.equal(f.thread().turns.at(-2).model,'bloom:activity');
  assert.equal(f.thread().turns.at(-2).parent,workspace.leaf);
  await assert.rejects(f.send({workspace,trigger}));
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(f.send({workspace:snapshot(f,{frames:[frame]}),trigger}));
  assert.equal(f.requests.length,2);
});

test('opening an app needs Reactive, validates the open surface and cools down across devices',async t=>{
  const f=await fixture(t);
  const trigger={kind:'opened',target:'notes'};
  for(const changes of [{windows:['notes']},{initiative:'reactive',windows:['pi']},
    {initiative:'reactive',windows:['files']}]){
    await assert.rejects(f.send({workspace:snapshot(f,changes),trigger}));
  }
  const active=()=>snapshot(f,{initiative:'reactive',windows:['notes']});
  await f.send({workspace:active(),trigger});
  await f.done();
  assert.equal(f.requests[0].messages.at(-1).content,'[Desktop · Opened Notes]');
  assert.equal(called(f.requests[0],'check_back'),false);
  await assert.rejects(f.send({workspace:active(),trigger}),/recent app/);
  assert.equal(f.requests.length,1);
  await f.send({workspace:active()}); await f.done();
  assert.equal(f.requests.length,2);
});

test('a check-in belongs to one model, leaf and requesting tab, expires, and cannot be repeated',()=>{
  let time=0;
  const service=createInitiative(()=>time);
  const workspace={request:'once',client:'tab',proactive:true};
  const chat={id:'here',leaf:'leaf'};
  for (const args of [{},{seconds:0},{seconds:'5'},{seconds:301},{when:'next_app',seconds:7},{when:'always'}])
    assert.ok(planCheck(args).error);
  const check=service.schedule(chat.id,chat.leaf,workspace,planCheck({seconds:5}),'one');
  const attempt=(c=chat,w=workspace,m='one')=>service.describe(c,{...w},{kind:'check',key:check.key},m);
  assert.throws(()=>attempt(),/expired/);
  time=5000;
  assert.throws(()=>attempt({...chat,leaf:'other'}));
  assert.throws(()=>attempt(chat,{...workspace,client:'elsewhere'}));
  assert.throws(()=>attempt(chat,workspace,'two'));
  assert.equal(attempt(),'[Desktop · Scheduled check-in]');
  time+=10001;
  assert.throws(()=>attempt(),/expired/);
});

test('Proactive emits one request after success. A follow-up cannot schedule itself. Stop revokes it.',async t=>{
  const notices=[];
  const f=await fixture(t,{changed:(chat,event,patch)=>{ if(event==='check-back') notices.push({chat,...patch}); }});
  const book=async()=>{
    const workspace=snapshot(f,{initiative:'proactive'});
    f.script(b=>results(b).length?reply:tools(call('check_back',{when:'next_app'},'wait'),call('check_back',{seconds:30},'again')));
    const n=f.requests.length;
    await f.send({workspace,includeTarget:true});await f.done();
    assert.ok(called(f.requests[n],'check_back'));
    assert.equal(results(f.requests[n+1])[0].when,'next_app');
    assert.match(results(f.requests[n+1])[1].error,/One check-in/);
    const pending=notices.at(-1);
    assert.equal(pending.leaf,f.thread().chat.leaf);
    assert.equal(pending.client,workspace.client);
    assert.ok(!JSON.stringify(f.requests).includes(pending.key));
    return {workspace:snapshot(f,{initiative:'proactive',client:workspace.client,windows:['files']}),
      trigger:{kind:'check',key:pending.key,target:'files'}};
  };
  const request=await book();
  assert.equal(notices.length,1);
  await assert.rejects(f.send({...request,profile:{...f.profile,model:'two'}}),/expired/);
  f.script(()=>reply);
  await f.send(request);await f.done();
  const check=f.requests.at(-1);
  assert.equal(called(check,'check_back'),false);
  assert.equal(check.messages.at(-1).content,'[Desktop · Scheduled check-in · Opened Files]');
  assert.equal(notices.length,1);
  await assert.rejects(f.send({...request,workspace:{...request.workspace,leaf:f.thread().chat.leaf}}));
  const stopped=await book();
  await f.act('stop',{});
  await assert.rejects(f.send(stopped),/expired/);
  const old=await book();
  await f.restart();
  await assert.rejects(f.send(old),/expired/);
});

test('automatic workspace titles honor existing scope, never single-use notes or note bodies',async t=>{
  for (const scope of ['once','chat']) {
    const f=await fixture(t);
    await f.grant(scope);
    const before=f.expected();
    const workspace=snapshot(f,{initiative:'reactive',windows:['notes'],note:f.selected.id});
    await f.send({workspace,trigger:{kind:'opened',target:'notes'}});
    await f.done();
    const system=f.requests[0].messages.filter(m=>m.role==='system').map(m=>m.content).join('');
    assert.equal(system.includes('"savedNote":"Map"'),scope==='chat');
    assert.doesNotMatch(system,/Moon gate|Never share|Hidden orchard/);
    assert.equal(called(f.requests[0],'notes_read'),false);
    assert.deepEqual(f.expected(),before);
  }
});
