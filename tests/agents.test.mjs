import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,symlinkSync,mkdirSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createAgents } from '../server/agents.mjs';
import { agentExecutable,connectAgent } from '../server/agent-rpc.mjs';
import { app } from '../server/index.mjs';
import { agentFixture } from './agent-fixture.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'agents-test-'));
  const root=join(dir,'root');
  mkdirSync(root);
  const fixture=agentFixture(root);
  let host=createAgents(dir,fixture.options);
  t.after(()=>{host.close();rmSync(dir,{force:true,recursive:true});});
  return {
    ...fixture,dir,root,
    action:(...args)=>host.action(...args),
    sync:(...args)=>host.sync(...args),
    async create(provider='codex'){
      const {id}=await host.action('create',{provider});
      await tick();
      assert.equal((await host.sync({id})).detail.state,'Ready');
      return id;
    },
    restart(){host.close();host=createAgents(dir,fixture.options);},
  };
}

test('Agents accepts a prompt once, streams typed parts and resumes the same thread after restart',async t=>{
  const f=setup(t);
  const id=await f.create();
  const before=await f.sync({id});
  const waiting=f.sync({id,since:before.version});
  const prompt={id,text:'Check the layout',request:randomUUID()};
  const sent=await f.action('send',prompt);
  assert.equal((await waiting).detail.state,'Connecting');
  await tick();
  assert.equal((await f.sync({id})).detail.state,'Working');
  assert.ok((await f.action('send',prompt)).duplicate);
  await assert.rejects(f.action('send',{...prompt,request:randomUUID()}),/busy/);
  assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
  const peer=f.peers.at(-1);
  peer.text('Good.');
  peer.finish();
  await tick();
  const done=await f.sync({id});
  assert.equal(done.turns.length,2);
  assert.match(done.turns[1].parts.at(-1).text,/Good\.$/);
  assert.equal(done.turns[1].parts.filter(p=>p.kind==='tool').length,4);
  assert.equal(done.detail.state,'Ready');
  assert.equal(done.detail.nativeId,undefined);
  assert.equal(done.detail.path,undefined);
  f.restart();
  assert.deepEqual((await f.sync({id})).turns,done.turns);
  assert.ok((await f.action('send',prompt)).duplicate);
  const next=await f.action('send',{...prompt,text:'Now check desktop.',request:randomUUID()});
  await tick();
  assert.equal(f.calls.find(c=>c.method==='thread/resume').params.threadId,'codex-1');
  assert.equal(f.calls.find(c=>c.method==='thread/start').params.sandbox,'workspace-write');
  await assert.rejects(f.action('stop',sent),/ended/);
  await f.action('stop',next);
  await tick();
  assert.equal((await f.sync({id})).detail.state,'Stopped');
});

test('approval identity is scoped to the current session, request and run',async t=>{
  const f=setup(t);
  const id=await f.create();
  const sent=await f.action('send',{id,request:randomUUID(),text:'Review'});
  await tick();
  const peer=f.peers.at(-1);
  peer.ask();
  const {detail}=await f.sync({id});
  assert.equal(detail.state,'Needs input');
  const decision={...sent,question:detail.questions[0].id,answer:'allow'};
  await assert.rejects(f.action('answer',{...decision,answer:'always'}));
  await assert.rejects(f.action('answer',{...decision,runId:randomUUID()}));
  const results=await Promise.allSettled([f.action('answer',decision),f.action('answer',decision)]);
  assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected']);
  assert.deepEqual(f.calls.filter(c=>c.method==='reply').map(c=>c.value),[{decision:'accept'}]);
  peer.ask();
  peer.receive('serverRequest/resolved',{requestId:23});
  assert.equal((await f.sync({id})).detail.questions.length,0);
  let raw;
  peer.receive('item/tool/requestUserInput',{questions:[{id:'color',question:'Which color?'}]},ans=>{raw=ans;},25);
  const question=(await f.sync({id})).detail.questions[0].id;
  await f.action('answer',{...sent,question,answer:{color:'Blue'}});
  assert.deepEqual(raw.answers.color.answers,['Blue']);
  peer.ask();
  f.restart();
  const interrupted=await f.sync({id});
  assert.equal(interrupted.detail.state,'Interrupted');
  assert.deepEqual(interrupted.detail.questions,[]);
  assert.equal(interrupted.turns.length,2);
  await assert.rejects(f.action('answer',decision),/ended/);
});

test('ACP options, cancel and denial use native calls and ignore always grants',async t=>{
  const f=setup(t);
  const id=await f.create('agy');
  await f.action('send',{id,request:randomUUID(),text:'First message'});
  await tick();
  f.peers.at(-1).finish();
  await tick();
  const sent=await f.action('send',{id,request:randomUUID(),text:'Check',model:'pro'});
  await tick();
  const peer=f.peers.at(-1);
  peer.ask();
  const q=(await f.sync({id})).detail.questions[0];
  assert.deepEqual(q.options.map(o=>o.id),['ok','cancel']);
  await f.action('answer',{...sent,question:q.id,answer:'cancel'});
  assert.deepEqual(f.calls.find(c=>c.method==='reply').value,{outcome:{outcome:'cancelled'}});
  assert.equal(f.calls.find(c=>c.method==='session/set_config_option').params.value,'pro');
  await f.action('stop',sent);
  await tick();
  assert.equal((await f.sync({id})).detail.state,'Stopped');
  await f.action('send',{id,request:randomUUID(),text:'Again'});
  await tick();
  assert.equal(f.calls.find(c=>c.method==='session/resume').params.sessionId,'agy-1');
  f.peers.at(-1).disconnect('Disconnected.');
  assert.equal((await f.sync({id})).detail.state,'Failed');
  peer.text('Stale ACP reply');
  assert.doesNotMatch(JSON.stringify(await f.sync({id})),/Stale ACP/);
});

test('history tickets select only listed sessions of the chosen project and page older turns',async t=>{
  const f=setup(t);
  mkdirSync(join(f.root,'sub'));
  symlinkSync(f.dir,join(f.root,'outside'));
  const provider='codex';
  for (const folder of ['outside','..',f.dir]) await assert.rejects(f.action('create',{provider,folder}));
  await assert.rejects(f.action('create',{provider:'sh'}));
  await assert.rejects(f.action('create',{provider,ticket:'old'}));
  const list=await f.action('list',{provider});
  assert.equal(list.items[1].ticket,null);
  const ticket=list.items[0].ticket;
  await assert.rejects(f.action('create',{provider,ticket,folder:'sub'}));
  const {id}=await f.action('create',{provider,ticket});
  assert.equal((await f.action('create',{provider,ticket})).id,id);
  await tick();
  const recent=await f.sync({id});
  assert.equal(f.calls.filter(c=>c.method==='thread/turns/list').length,4);
  assert.equal(recent.turns.length,40);
  assert.ok(recent.older);
  const page=await f.sync({id,before:recent.turns[0].seq});
  assert.equal(page.turns.at(-1).seq+1,recent.turns[0].seq);
  assert.equal((await f.sync({id,before:page.turns[0].seq})).turns[0].parts[0].text,'Question 1');
  const other=await f.create();
  assert.deepEqual((await f.sync({id:other})).turns,[]);
  assert.equal((await f.sync({id})).turns.length,40);
});

test('an idle unsaved Codex thread can start again and a stopped turn never starts a late prompt',async t=>{
  const f=setup(t);
  const empty=await f.create();
  f.restart();
  assert.equal((await f.sync({id:empty})).detail,undefined);
  const id=await f.create();
  const sent=await f.action('send',{id,request:randomUUID(),text:'Fresh'});
  await tick();
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  await f.action('stop',sent);
  await tick();
  const next=await f.action('send',{id,request:randomUUID(),text:'Cancel'});
  await f.action('stop',next);
  await tick();
  assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
  assert.equal((await f.sync({id})).detail.state,'Stopped');
});

test('agent endpoints require the Bloom origin and client header, Ovis is retired by default',async t=>{
  const f=setup(t);
  const service=app({directory:f.dir,starters:[],agentOptions:f.options});
  t.after(()=>service.close());
  async function request(path,headers,body) {
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{url:'/api/'+path,method:body?'POST':'GET',headers:{host:'local',...headers}});
    let status;
    const res={setHeader(){},writeHead(n){status=n;},end(){}};
    await service.handle(req,res);
    return status;
  }
  const header={'x-bloom':'1'};
  assert.equal(await request('agents/sync',{}),403);
  assert.equal(await request('agents/sync',{...header,'sec-fetch-site':'cross-site'}),403);
  assert.equal(await request('agents/create',{...header,origin:'null'},{provider:'codex'}),403);
  assert.equal(await request('agents/create',{...header,origin:'https://external'},{provider:'codex'}),403);
  assert.equal(await request('agents/sync',header),200);
  assert.equal(await request('ovis/health',header),404);
  assert.equal(await request('ovis/input',header,{}),404);
  assert.equal(f.peers.length,0);
});

test('host transport runs a fixed program and handles split JSON frames and timeouts',async t=>{
  const f=setup(t);
  const bin=join(f.dir,'simulated cli');
  writeFileSync(bin,`#!/bin/sh
    read -r line
    printf '%s' '{"id":'
    sleep 0.01
    echo '1,"result":["'"$1"'"]}'
    while read -r line; do :; done`,{mode:0o700});
  const env={BLOOM_CODEX_BIN:bin};
  assert.equal(agentExecutable('codex',env),bin);
  assert.equal(agentExecutable('codex',{BLOOM_CODEX_BIN:'relative'}),null);
  assert.equal(agentExecutable('codex',{BLOOM_CODEX_BIN:f.dir}),null);
  const rpc=connectAgent('codex',f.dir,()=>{},()=>{},{executable:()=>bin});
  t.after(()=>rpc.close());
  assert.deepEqual(await rpc.request('initialize',{},3000),['app-server']);
  await assert.rejects(rpc.request('test',{},30),/in time/);
  rpc.close();
  await delay(10);
});

test('stream updates omit large completed tool output and resync a slow reader from SQLite',async t=>{
  const f=setup(t);
  const id=await f.create();
  const sent=await f.action('send',{id,request:randomUUID(),text:'Inspect output'});
  await tick();
  const peer=f.peers.at(-1);
  peer.receive('item/completed',{item:{type:'commandExecution',id:'large',command:'check',
    aggregatedOutput:'z'.repeat(16000),status:'completed'}});
  peer.receive('item/agentMessage/delta',{itemId:'tail',delta:'one'});
  peer.ask(); // flush without a timer
  const initial=await f.sync({id});
  const after=initial.turns.at(-1).seq;
  assert.ok(JSON.stringify(initial).length>16000);
  peer.receive('item/agentMessage/delta',{itemId:'tail',delta:' two'});
  peer.receive('serverRequest/resolved',{requestId:23});
  const next=await f.sync({id,after,cursor:initial.cursor});
  assert.ok(JSON.stringify(next).length<2000);
  assert.equal(next.patch.parts.length,1);
  assert.equal(next.patch.parts[0].text,'one two');
  assert.equal((await f.sync({id,after,cursor:next.cursor})).sameTurns,true);
  peer.receive('item/agentMessage/delta',{itemId:'tail',delta:' three'});
  peer.ask();
  const slow=await f.sync({id,after,cursor:initial.cursor});
  assert.equal(slow.turns[0].parts.at(-1).text,'one two three');
  assert.equal(slow.turns[0].parts.at(-2).output.length,16000);
  await f.action('stop',sent);
});

test('a saved model selection survives reconnect and a failed start is recoverable without sending text',async t=>{
  const f=setup(t);
  const make=f.options.transport;
  f.options.transport=()=>{throw Error('Sign in on the host.');};
  const {id}=await f.action('create',{provider:'codex'});
  assert.match((await f.sync({id})).detail.error,/Sign in/);
  await assert.rejects(f.action('send',{id,text:'Lost?',request:randomUUID()}),/Reconnect/);
  f.options.transport=make;
  await f.action('connect',{id});
  await tick();
  assert.deepEqual((await f.sync({id})).turns,[]);
  await f.action('settings',{id,model:'fast',effort:'high'});
  await assert.rejects(f.action('settings',{id,model:'unknown'}));
  const run=await f.action('send',{id,text:'First',request:randomUUID()});
  await tick();
  await f.action('stop',run);
  await tick();
  f.restart();
  await f.action('send',{id,text:'Ready',request:randomUUID()});
  await tick();
  const started=f.calls.filter(c=>c.method==='turn/start').at(-1);
  assert.equal(started.params.model,'fast');
  assert.equal(started.params.effort,'high');
});

test('Codex retries stay visible and an unacknowledged Stop is marked interrupted',async t=>{
  const f=setup(t);
  f.options.stopMs=20;
  const make=f.options.transport;
  f.options.transport=(...args)=>{
    const rpc=make(...args);
    const request=rpc.request;
    rpc.request=(method,params)=>method==='turn/interrupt'?Promise.resolve({}):request(method,params);
    return rpc;
  };
  const id=await f.create();
  const run=await f.action('send',{id,text:'Review',request:randomUUID()});
  await tick();
  const peer=f.peers.at(-1);
  peer.receive('error',{willRetry:true});
  assert.equal((await f.sync({id})).detail.state,'Retrying');
  peer.text('Recovered');
  assert.equal((await f.sync({id})).detail.state,'Working');
  await f.action('stop',run);
  assert.equal((await f.sync({id})).detail.state,'Stopping');
  await delay(40);
  const saved=await f.sync({id});
  assert.equal(saved.detail.state,'Interrupted');
  assert.match(saved.detail.error,/did not confirm/);
});

test('Codex ID and title search stay inside the provider list and project boundary',async t=>{
  const f=setup(t);
  const provider='codex';
  const search='12ab3456-1234-5678-9abc-abcde1234567';
  const found=await f.action('list',{provider,search:search.toUpperCase()});
  assert.equal(found.items.length,1);
  assert.equal(found.items[0].reference,'e1234567');
  assert.deepEqual(f.calls.find(c=>c.method==='thread/list').params.includedThreadIds,[search]);
  assert.equal((await f.action('list',{provider,search:randomUUID()})).items.length,0);
  const byTitle=await f.action('list',{provider,search:'Release'});
  assert.equal(byTitle.items.length,1);
  assert.equal(byTitle.items[0].ticket,null);
  assert.ok(!f.calls.some(c=>c.method==='thread/resume'));
  await assert.rejects(f.action('create',{provider,ticket:search}),/Refresh/);
});

test('changing the host root preserves the original project and keeps outside sessions read-only',async t=>{
  const f=setup(t);
  const id=await f.create();
  await f.action('send',{id,text:'Persist',request:randomUUID()});
  await tick();
  f.peers.at(-1).finish();
  await tick();
  f.options.root=f.dir;
  f.restart();
  assert.equal((await f.sync({id})).detail.folder,'root');
  await f.action('connect',{id});
  await tick();
  assert.equal(f.calls.filter(c=>c.method==='thread/start').at(-1).params.cwd,f.root);
  f.options.root=join(f.dir,'other');
  mkdirSync(f.options.root);
  f.restart();
  await assert.rejects(f.action('send',{id,text:'Review this',request:randomUUID()}),/outside/);
  await assert.rejects(f.action('connect',{id}),/outside/);
  assert.equal((await f.sync({id})).turns[0].parts[0].text,'Persist');
});

test('no saved session, message or native thread until first send, and no deletion actions',async t=>{
  const f=setup(t);
  const id=await f.create();
  const agy=await f.create('agy');
  const db=new DatabaseSync(join(f.dir,'agents.sqlite'),{readOnly:true});
  t.after(()=>db.close());
  const count=table=>db.prepare('SELECT count(*) AS n FROM '+table).get().n;
  await f.action('rename',{id,title:'Planned'});
  await f.action('settings',{id,model:'fast',effort:'high'});
  await assert.rejects(f.action('send',{id,request:randomUUID(),text:'  '}));
  assert.deepEqual((await f.sync()).sessions,[]);
  assert.equal(count('sessions'),0);
  assert.equal(count('messages'),0);
  assert.equal(f.calls.filter(c=>['thread/start','session/new','session/prompt','turn/start'].includes(c.method)).length,0);
  await f.action('send',{id,text:'First message',request:randomUUID()});
  await tick();
  assert.equal(count('sessions'),1);
  assert.equal((await f.sync()).sessions[0].title,'Planned');
  assert.equal(f.calls.filter(c=>c.method==='thread/start').length,1);
  f.peers[0].finish();
  await tick();
  for (const action of ['trash','restore','delete']) await assert.rejects(f.action(action,{id}));
  f.restart();
  assert.equal((await f.sync({id:agy})).detail,undefined);
  assert.equal((await f.sync({id})).turns[0].parts[0].text,'First message');
  assert.equal((await f.sync()).sessions.length,1);
});

test('saved conversations use first words across subfolders, with no out-of-root records or duplicate imports',async t=>{
  const f=setup(t);
  const provider='codex';
  const sub=join(f.root,'book');
  mkdirSync(sub);
  symlinkSync(f.dir,join(f.root,'escape'));
  const original=f.options.transport;
  f.options.transport=(...args)=>{
    const rpc=original(...args);
    const request=rpc.request;
    rpc.request=async (method,params)=>{
      if(method==='thread/list') {
        assert.equal(params.cwd,undefined);
        if (!params.cursor) return {data:[{id:'unsafe',cwd:f.dir,name:'Other project'},{id:'symlink',cwd:join(f.root,'escape'),name:'Link'}],nextCursor:'page2'};
        return {data:[{id:'nested',cwd:sub,name:'   ',preview:'  Design   a library\nwith me',updatedAt:1700000000}]};
      }
      return request(method,params);
    };
    return rpc;
  };
  const browse=()=>f.action('list',{provider,scope:'projects'});
  const page=await browse();
  assert.equal(page.items.length,1);
  const [item]=page.items;
  assert.equal(item.title,'Design a library with me');
  assert.equal(item.folder,'book');
  assert.equal(item.updated,1700000000000);
  assert.equal(f.calls.filter(c=>c.method==='thread/start'||c.method==='thread/resume').length,0);
  await assert.rejects(f.action('create',{provider,ticket:item.ticket,folder:'.'}));
  const {id}=await f.action('create',{provider,ticket:item.ticket,folder:item.folder});
  await tick();
  assert.equal((await f.sync({id})).sessions[0].link,item.link);
  assert.equal((await browse()).items.length,0);
  assert.equal((await f.action('create',{provider,ticket:item.ticket,folder:item.folder})).id,id);
});

test('the picker requests all Codex model providers and indicates filtered projects without leaking names',async t=>{
  const f=setup(t);
  f.library.codexRows=[{id:'hidden',cwd:f.dir,preview:'Outside project'}];
  const list=await f.action('list',{provider:'codex',scope:'projects'});
  assert.deepEqual(f.calls.find(c=>c.method==='thread/list').params.modelProviders,[]);
  assert.deepEqual(list.items,[]);
  assert.equal(list.outside,true);
  assert.ok(!JSON.stringify(list).includes('Outside project'));
  assert.ok(!JSON.stringify(list).includes(f.dir));
});

test('cross-folder reading grants no launch outside the root, and continuing requires an explicit destination',async t=>{
  const f=setup(t);
  const provider='codex',scope='library';
  f.library.codexRows=[{id:'parent',cwd:f.dir,preview:'Across folders'}];
  assert.deepEqual((await f.action('list',{provider,scope})).items,[]);
  f.options.history='all';
  f.restart();
  const [item]=(await f.action('list',{provider,scope})).items;
  assert.equal(item.title,'Across folders');
  assert.equal(item.external,true);
  const ticket=item.ticket;
  const page=await f.action('preview',{ticket});
  assert.equal(page.turns.length,24);
  assert.ok(page.cursor);
  assert.ok((await f.action('preview',{ticket,cursor:page.cursor})).turns.length);
  assert.deepEqual((await f.sync()).sessions,[]);
  assert.equal(f.calls.filter(c=>['thread/resume','thread/start','turn/start'].includes(c.method)).length,0);
  await assert.rejects(f.action('create',{provider,ticket,folder:'..',continueHere:true}));
  await assert.rejects(f.action('create',{provider,ticket}));
  await assert.rejects(f.action('preview',{ticket:'parent'}));
  const {id}=await f.action('create',{provider,ticket,continueHere:true});
  await tick();
  assert.equal((await f.sync({id})).detail.state,'Ready');
  assert.equal(f.calls.find(c=>c.method==='thread/resume').params.cwd,f.root);
  assert.equal(f.calls.filter(c=>c.method==='turn/start').length,0);
  assert.equal((await f.sync({id})).detail.original,undefined);
});

test('Agents sends text once per cursor and repairs stale readers and provider replacements',async t=>{
  const f=setup(t);
  const id=await f.create();
  const sent=await f.action('send',{id,request:randomUUID(),text:'Long message'});
  await tick();
  const peer=f.peers.at(-1);
  const add=delta=>peer.receive('item/agentMessage/delta',{itemId:'tail',delta});
  const initialText='Initial 🌺'.repeat(1200);
  add(initialText);
  peer.ask();
  const initial=await f.sync({id});
  const after=initial.turns.at(-1).seq;
  const query={id,after,cursor:initial.cursor,textDelta:'1'};
  add(' two');
  add(' three');
  peer.receive('serverRequest/resolved',{requestId:23});
  add(' four'); // Not yet published. Neither client should see it at this cursor.
  const next=await f.sync(query);
  assert.equal(next.patch.prefix,initialText.length);
  assert.equal(next.patch.parts[0].text,' two three');
  assert.ok(JSON.stringify(next).length<2000);
  const legacy=await f.sync({...query,textDelta:undefined});
  assert.equal(legacy.patch.prefix,undefined);
  assert.equal(legacy.patch.parts[0].text,initialText+' two three');
  peer.ask();
  const slow=await f.sync(query);
  assert.equal(slow.turns.at(-1).parts.at(-1).text,initialText+' two three four');
  const caughtUp=await f.sync({...query,cursor:next.cursor});
  assert.equal(caughtUp.patch.prefix,(initialText+' two three').length);
  assert.equal(caughtUp.patch.parts[0].text,' four');
  add(' draft');
  peer.receive('item/completed',{item:{type:'agentMessage',id:'tail',text:'Replaced.'}});
  peer.receive('serverRequest/resolved',{requestId:23});
  const replaced=await f.sync({...query,cursor:slow.cursor});
  assert.equal(replaced.patch.prefix,undefined);
  assert.equal(replaced.patch.parts[0].text,'Replaced.');
  await f.action('stop',sent);
});

test('the session list is reused only until another device changes a saved conversation',async t=>{
  const f=setup(t);
  const id=await f.create();
  const draft=await f.sync({id});
  assert.deepEqual(draft.sessions,[]);
  const sent=await f.action('send',{id,request:randomUUID(),text:'Check the project'});
  await tick();
  const live=await f.sync({id,list:draft.listRevision});
  assert.equal(live.sessions[0].title,'Check the project');
  const list=live.listRevision;
  f.peers.at(-1).text('In progress.');
  const updated=await f.sync({id,list,since:live.version});
  assert.equal(updated.sessions,undefined);
  assert.equal(updated.listRevision,list);
  assert.equal((await f.sync({id})).sessions.length,1);
  await f.action('rename',{id,title:'New name'});
  const renamed=await f.sync({id,list});
  assert.equal(renamed.sessions[0].title,'New name');
  assert.notEqual(renamed.listRevision,list);
  await f.action('stop',sent);
  await tick();
  const stopped=await f.sync({id,list:renamed.listRevision});
  assert.equal(stopped.sessions[0].state,'Stopped');
  f.restart();
  assert.equal((await f.sync({id,list:stopped.listRevision})).sessions[0].title,'New name');
});
