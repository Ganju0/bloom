import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCore } from '../server/core.mjs';
import { draftPrompt, providerMessages } from '../server/prompt.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'bloom-books-'));
  const calls = [], events = [];
  const start = () => createCore(join(dir,'test.db'), {
    changed: (...args)=>events.push(args),
    fetcher: async (url, init) => {
      if(url.endsWith('/models')) return Response.json({data:['one','two','three'].map(id=>({id}))});
      calls.push(JSON.parse(init.body));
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
  assert.deepEqual(providerMessages(draftPrompt(card,thread.chat,thread.turns,profile,'Moon')),providerMessages(report));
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
