import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCore } from '../server/core.mjs';
import { patternMatcher, patternWarning } from '../server/lore-pattern.mjs';
import { draftPrompt, providerMessages } from '../server/prompt.mjs';

function fixture(t, respond) {
  const dir = mkdtempSync(join(tmpdir(),'bloom-books-'));
  const calls = [], events = [];
  const start = () => createCore(join(dir,'test.db'), {
    changed: (...args)=>events.push(args),
    fetcher: async (url, init) => {
      if(url.endsWith('/models')) return Response.json({data:['one','two','three'].map(id=>({id}))});
      calls.push(JSON.parse(init.body));
      if (respond) return respond();
      return Response.json({choices:[{message:{content:'Finished'}}]});
    },
  });
  let core=start();
  t.after(async()=>{await core.close(); rmSync(dir,{recursive:true,force:true});});
  const {room,id:chat}=core.state().chats[0];
  function branch(id) {
    const {leaf,contextId}=core.thread(id).chat;
    return {chat:id,leaf,contextId};
  }
  const act=(...args)=>core.action(...args);
  const inspect=(id=chat,text='Moon',params={})=>act('inspect',{...branch(id),text,profile:{context:8192},...params});
  const restart=async()=>{await core.close(); core=start(); return core;};
  return {core,room,chat,branch,act,inspect,restart,calls,events};
}
const entry=(content,opts={})=>({keys:['moon'],content,...opts});
const simple={name:'Night',entries:[entry('The observatory opens.')]};
const lore=r=>r.messages.flatMap(m=>m.parts.filter(p=>p.source.startsWith('Lore')).map(p=>p.text));

test('lorebook scope is additive, deduplicated and persistent with chat deletion cleanup', async t=>{
  const {chat,room,act,inspect,restart,events}=fixture(t);
  const second=(await act('new',{room})).chat;
  const third=(await act('importChat',{card:{name:'Other'},title:'Other',messages:[{role:'user',content:'Hello'}]})).chat;
  let saved=await act('saveLorebook',{book:simple,chats:[chat]});
  assert.deepEqual(events.at(-1),['','sync']);
  assert.equal(lore(await inspect(chat)).length,1);
  assert.deepEqual(lore(await inspect(second)),[]);
  assert.deepEqual(lore(await inspect(third)),[]);
  const stale=saved;
  saved=await act('saveLorebook',{...saved,rooms:[room]});
  assert.equal(lore(await inspect(chat)).length,1);
  assert.equal(lore(await inspect(second)).length,1);
  assert.deepEqual(lore(await inspect(third)),[]);
  await assert.rejects(act('saveLorebook',stale),/another device/);
  await assert.rejects(act('deleteLorebook',stale),/another device/);
  await assert.rejects(act('saveLorebook',{...saved,chats:['missing']}),/existing chat/);
  assert.equal((await act('readLorebook',{id:saved.id})).revision,saved.revision);
  saved=await act('saveLorebook',{...saved,global:true});
  const reopened=await restart();
  assert.equal(lore(await inspect(third)).length,1);
  assert.equal(lore(await inspect(chat)).length,1);
  await act('deleteChat',{chat});
  assert.deepEqual(reopened.state().lorebooks[0].chats,[]);
  await act('deleteLorebook',saved);
  assert.deepEqual(lore(await inspect(third)),[]);
});

test('World Info conversion preserves extra fields and assignments stay out of exports',async t=>{
  const {act,inspect,chat,core}=fixture(t);
  const world={entries:{8:{uid:8,comment:'Harbor',key:['moon'],keysecondary:['sea'],
    selective:true,selectiveLogic:3,matchWholeWords:true,order:11,position:0,
    disable:false,content:'The tide rises.',unknown:{color:'blue'},extensions:{unknown:12}}}};
  const {book}=await act('importLorebook',{book:world,name:'Tides'});
  assert.equal(book.name,'Tides');
  assert.equal(core.state().lorebooks.length,0);
  const saved=await act('saveLorebook',{book,chats:[chat]});
  assert.deepEqual(lore(await inspect(chat,'moon at sea')),['The tide rises.']);
  assert.deepEqual(lore(await inspect(chat,'moonbeam at sea')),[]);
  assert.deepEqual(lore(await inspect(chat,'moon')),[]);
  const {book:output}=await act('readLorebook',{id:saved.id,format:'world'});
  assert.equal(output.chats,undefined);
  assert.equal(output.entries[8].extensions.unknown,12);
  assert.equal(output.entries[8].unknown.color,'blue');
  assert.equal(output.entries[8].selectiveLogic,3);
  assert.equal(output.entries[8].position,0);
  assert.equal(output.entries[8].comment,'Harbor');
  assert.deepEqual((await act('importLorebook',{book:output})).book.entries[0].keys,['moon']);
  for(const bad of [{}, {name:'test',entries:[null]}, {name:'bad',entries:[entry('x',{keys:1})]}])
    await assert.rejects(act('importLorebook',{book:bad}));
});

test('bounded linked lore, group priority, budget, chance and depth agree across preview and send',async t=>{
  const {core,act,chat,room,inspect,branch,calls}=fixture(t);
  const {connection}=await act('connect',{name:'Test',url:'https://example.invalid/v1'});
  const profile={connection,model:'one',context:8192,reserve:128};
  await act('saveLorebook',{rooms:[room],book:{name:'Tower',recursive_scanning:true,token_budget:80,
    entries:[
      entry('The tower contains a map.',{extensions:{group:'site'},insertion_order:0}),
      entry('Hidden other site',{extensions:{group:'site'}}),
      entry('Never',{extensions:{probability:0}}),
      entry('x'.repeat(900)),
      entry('The key is silver.',{name:'Key',keys:['map'],extensions:{position:4,depth:1,role:1}}),
      entry('The moon is high.',{keys:['silver'],extensions:{position:2}}),
      entry('Darkness',{keys:['[a-z]+'],use_regex:true}),
    ]}});
  const report=await inspect(chat,'Moon',{profile});
  assert.deepEqual(lore(report),['The tower contains a map.','The moon is high.','The key is silver.']);
  assert.equal(report.messages.at(-2).role,'user');
  assert.match(report.messages.at(-2).parts[0].source,/Tower · Key .*linked/);
  for(const pattern of [/group/,/budget/,/probability/]) assert.match(report.omissions.join(' '),pattern);
  const thread=core.thread(chat);
  const card=core.state().rooms.find(r=>r.id===room).card;
  assert.deepEqual(providerMessages(draftPrompt(card,thread.chat,thread.turns,profile,'Moon',false,null,null,null,null,thread.liveView,null,null,{enabled:true},thread.displayValues)),providerMessages(report));
  await act('generate',{...branch(chat),profile,text:'Moon'});
  for(let i=0;i<100 && core.state().jobs.some(j=>j.status==='running');i++) await sleep(5);
  assert.deepEqual(calls[0].messages,providerMessages(report));
  const turn=core.thread(chat).turns.find(t=>t.role==='user');
  assert.deepEqual(lore(await inspect(chat,'',{edits:{[turn.id]:{text:'Sun'}}})),[]);
});

test('adding to an earlier comparison keeps its frozen lore after a book change',async t=>{
  const {core,act,chat,inspect,branch,calls}=fixture(t);
  const {connection}=await act('connect',{name:'Test',url:'https://example.invalid/v1'});
  const profiles=['one','two','three'].map(model=>({connection,model,context:8192,reserve:128}));
  const saved=await act('saveLorebook',{global:true,book:simple});
  const done=async()=>{
    for(let i=0;i<100 && core.thread(chat).comparison.status==='running';i++) await sleep(5);
    return core.thread(chat).comparison;
  };
  await act('compare',{...branch(chat),profiles:profiles.slice(0,2),text:'Moon'});
  const group=await done();
  await act('saveLorebook',{...saved,book:{...simple,entries:[entry('Updated')]}});
  assert.deepEqual(lore(await inspect()),['Updated']);
  await act('compare',{...branch(chat),profiles:profiles.slice(2),comparison:group.id,count:2});
  await done();
  assert.equal(calls.length,3);
  assert.match(JSON.stringify(calls[0]),/observatory/);
  assert.deepEqual(calls[2].messages,calls[0].messages);
});

test('tree recovery reconnects existing books without reviving deleted lore',async t=>{
  const {chat,branch,act,inspect}=fixture(t);
  const book=await act('saveLorebook',{book:simple,chats:[chat]});
  const backup=await act('backupTree',branch(chat));
  const {chat:copy}=await act('restoreTree',{chat,id:backup.id});
  assert.deepEqual(lore(await inspect(copy)),['The observatory opens.']);
  await assert.rejects(act('saveLorebook',book),/another device/);
  await act('deleteLorebook',await act('readLorebook',{id:book.id}));
  const {chat:after}=await act('restoreTree',{chat,id:backup.id});
  assert.deepEqual(lore(await inspect(after)),[]);
});

test('branch timers start once on success, survive restart, recover and stay off sibling paths',async t=>{
  const {act,chat,branch,inspect,restart,room}=fixture(t);
  const {connection}=await act('connect',{name:'Test',url:'https://example.invalid/v1'});
  const profile={connection,model:'one',context:8192,reserve:128};
  const saved=await act('saveLorebook',{chats:[chat],book:{name:'Echo',scan_depth:1,entries:[
    entry('Glow',{extensions:{sticky:2,cooldown:2}}),
    entry('Later',{keys:['dawn'],extensions:{delay:5}}),
  ]}});
  const home=branch(chat).leaf;
  assert.deepEqual(lore(await inspect()),['Glow']);
  assert.deepEqual(lore(await inspect(chat,'sun')),[]);
  assert.match((await inspect(chat,'dawn')).omissions.join(' '),/delay/);
  let core=await restart();
  const send=async(text,extra={})=>{
    await act('generate',{...branch(chat),profile,text,...extra});
    for(let i=0;i<100 && core.state().jobs.some(j=>j.status==='running');i++) await sleep(5);
    return branch(chat).leaf;
  };
  const original=await send('moon');
  const sibling=await send('',{mode:'regen',turn:original});
  assert.notEqual(original,sibling);
  assert.deepEqual(lore(await inspect(chat,'sun')),['Glow']);
  const backup=await act('backupTree',branch(chat));
  const {chat:copy}=await act('restoreTree',{chat,id:backup.id});
  core=await restart();
  assert.deepEqual(lore(await inspect(copy,'sun')),['Glow']);
  const thread=core.thread(chat);
  const card=core.state().rooms.find(r=>r.id===room).card;
  const draft=draftPrompt(card,thread.chat,thread.turns.filter(m=>m.id!==original),profile,'sun',false,null,null,null,null,thread.liveView,null,null,{enabled:true},thread.displayValues);
  assert.deepEqual(lore(draft),['Glow']);
  assert.deepEqual(providerMessages(draft),providerMessages(await inspect(chat,'sun',{profile})));
  await send('sun');
  const cooling=await inspect();
  assert.deepEqual(lore(cooling),[]);
  assert.match(cooling.omissions.join(' '),/cooldown/);
  assert.deepEqual(lore(await inspect(chat,'dawn')),['Later']);
  await send('moon');
  assert.deepEqual(lore(await inspect()),['Glow']);
  await act('select',{chat,turn:original});
  assert.deepEqual(lore(await inspect(chat,'sun')),['Glow']);
  await act('select',{chat,turn:home});
  assert.deepEqual(lore(await inspect(chat,'sun')),[]);
  assert.equal((await act('readLorebook',{id:saved.id})).book.entries[0].timingKey,undefined);
});

test('World Info patterns and weighted rules round trip. Unsupported negative keys fail closed',async t=>{
  const {act,inspect,chat}=fixture(t);
  const world={name:'Atlas',entries:{4:{uid:4,key:['/^moon(s|light)?\\s+[a-z]+\\d+$/i'],
    group:'city',groupWeight:20,groupOverride:true,sticky:2,delay:1,cooldown:5,content:'City'},
    5:{uid:5,key:['moon'],keysecondary:['/(?!sun)/'],selective:true,selectiveLogic:2,content:'Invalid'},
    6:{uid:6,key:['moon'],group:'city',groupWeight:500,content:'Other'}}};
  const {book}=await act('importLorebook',{book:world});
  const saved=await act('saveLorebook',{book,chats:[chat]});
  const preview=await inspect(chat,'MOONlight KeY10');
  assert.deepEqual(lore(preview),['City']);
  assert.match(preview.omissions.join(' '),/lookaround/);
  assert.deepEqual(lore(await inspect(chat,'moonlit')),['Other']);
  const {book:output}=await act('readLorebook',{id:saved.id,format:'world'});
  for(const k of ['groupWeight','groupOverride','sticky','delay','cooldown','key'])
    assert.deepEqual(output.entries[4][k],world.entries[4][k]);
  for (const bad of [{sticky:-1},{cooldown:0.5},{delay:10001},{group_weight:-1},{group_override:'false'}])
    await assert.rejects(act('saveLorebook',{book:{name:'Bad',entries:[entry('x',{extensions:bad})]}}));
});

test('weighted groups stay deterministic, ignore zero weights and respect multiple memberships',async t=>{
  const {act,inspect,chat}=fixture(t);
  const member=(name,group,weight)=>entry(name,{extensions:{group,group_weight:weight}});
  await act('saveLorebook',{chats:[chat],book:{name:'Map',entries:[
    member('A','city, coast',0),member('B','city',1),member('C','city',3),member('D','coast',50),
  ]}});
  const wins=[];
  for(let i=0;i<100;i++) {
    const run=()=>inspect(chat,'moon '+i);
    const first=lore(await run());
    assert.deepEqual(lore(await run()),first);
    assert.equal(first.length,2);
    assert.equal(first[1],'D');
    wins.push(first[0]);
  }
  assert.deepEqual([...new Set(wins)].sort(),['B','C']);
  assert.ok(wins.filter(x=>x==='C').length>55);
});

test('pattern matching stays bounded, and old standalone books default to literal slash keys',async t=>{
  const {act,inspect,chat}=fixture(t);
  const keys=['/moon/i'];
  await act('saveLorebook',{chats:[chat],book:{name:'Literal',entries:[
    entry('literal',{keys}),entry('pattern',{keys,extensions:{bloom_patterns:true}}),
    entry('slow',{keys:['/^(a+)+b$/'],extensions:{bloom_patterns:true}}),
  ]}});
  assert.deepEqual(lore(await inspect()),['pattern']);
  assert.deepEqual(lore(await inspect(chat,'/moon/i')),['literal','pattern']);
  assert.deepEqual(lore(await inspect(chat,'a'.repeat(10000))),[]);
  assert.match((await inspect(chat,'a'.repeat(200000))).omissions.join(' '),/scan limit/);
});

test('failed replies do not trigger sticky rules and a successful retry starts one',async t=>{
  let fail=true;
  const {core,chat,act,branch,inspect}=fixture(t,()=>fail ? new Response('Unavailable',{status:400}) :
    Response.json({choices:[{message:{content:'Finished'}}]}));
  const {connection}=await act('connect',{name:'Test',url:'https://example.invalid/v1'});
  const profile={connection,model:'one',context:8192,reserve:128};
  await act('saveLorebook',{global:true,book:{name:'Weather',scan_depth:1,entries:[
    entry('Fog',{extensions:{sticky:2,group:'sky'}}),
    entry('Wind',{keys:['sun'],extensions:{group:'sky',group_override:true}}),
  ]}});
  const run=async args=>{
    await act('generate',{...branch(chat),profile,...args});
    for(let i=0;i<100 && core.state().jobs.some(j=>j.status==='running');i++) await sleep(5);
  };
  await run({text:'moon'});
  assert.equal(core.state().jobs.at(-1).status,'failed');
  assert.deepEqual(lore(await inspect(chat,'sun')),['Wind']);
  fail=false;
  await run({mode:'retry',turn:branch(chat).leaf});
  assert.deepEqual(lore(await inspect(chat,'sun')),['Fog']);
});

test('comparison candidates inherit independent timers from the same frozen input',async t=>{
  const {core,chat,act,branch,inspect}=fixture(t);
  const {connection}=await act('connect',{name:'Test',url:'https://example.invalid/v1'});
  const profiles=['one','two','three'].map(model=>({connection,model,context:8192,reserve:128}));
  await act('saveLorebook',{global:true,book:{name:'Weather',scan_depth:1,entries:[
    entry('Fog',{extensions:{sticky:2}}),
  ]}});
  await act('compare',{...branch(chat),profiles:profiles.slice(0,2),text:'moon'});
  const wait=async()=>{
    for(let i=0;i<100 && core.thread(chat).comparison.status==='running';i++) await sleep(5);
    return core.thread(chat).comparison;
  };
  const group=await wait();
  await act('compare',{...branch(chat),profiles:profiles.slice(2),comparison:group.id,count:2});
  await wait();
  const answers=core.thread(chat).turns.filter(t=>t.content==='Finished');
  assert.equal(answers.length,3);
  for(const answer of answers) {
    await act('select',{chat,turn:answer.id});
    assert.deepEqual(lore(await inspect(chat,'sun')),['Fog']);
  }
});

test('bounded pattern syntax handles word boundaries, escapes, unicode and invalid forms',()=>{
  const prepare=patternMatcher();
  for(const [key,yes,no] of [
    ['/\\b(?:moon|sun)\\b/i','the Moon rises','moons'],
    ['/^[^ab]+$/','山😺','cat'],
    ['/^(fire|rain)*storm$/','firerainstorm','hailstorm'],
    ['/gate\\.\\d+$/','north gate.42','gate.x'],
    ['/^(a?)*b$/','ab','aba'],
    ['/^[A-Z]\\w?\\S$/i','Ax!','bx '],
    ['/🌊.岸/u','🌊🌕岸','🌊岸'],
  ]) {
    assert.equal(prepare(key)(yes),true,key);
    assert.equal(prepare(key)(no),false,key);
  }
  for(const key of ['/(a)\\1/','/(?=a)/','/[a-/','/[z-a]/','/a/g','/a{3}/','/x|/','/u**/',
    '/'+ 'a'.repeat(260) +'/']) {
    assert.match(patternWarning([key]),/Pattern/);
    assert.throws(()=>prepare(key),/Pattern/);
  }
});
