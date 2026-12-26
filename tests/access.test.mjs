import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import {call,tools,reply,results,fixture} from './app-fixture.mjs';
import { draftPrompt,promptTools,providerMessages } from '../server/prompt.mjs';
import { notesGrant } from '../server/app-tools.mjs';

test('Notes are opt-in per chat. Inspect and the device preview match the actual send without preloading notes',async t=>{
  const f=await fixture(t);
  const {act,room,chat,grant,profileRoom,thread,prompt,send,done,requests}=f;
  const other=(await act('new',{room})).chat;
  assert.ok(!(await act('inspect',prompt())).notesEnabled);
  await assert.rejects(grant('chat',[f.foreign.id]),/this room/);
  await assert.rejects(grant('chat',[]),/Select/);
  await grant('chat');
  await assert.rejects(grant('off',[],{expected:[]}),/changed/);
  await assert.rejects(grant('chat',[f.foreign.id]),/this room/);
  assert.ok(!(await act('inspect',prompt(other))).notesEnabled);
  const report=await act('inspect',prompt());
  assert.equal(report.notesEnabled,true);
  assert.doesNotMatch(JSON.stringify(report),/Moon gate|Never share|Foreign orchard/);
  const r=profileRoom();
  const grants=promptTools(r.memory,null,undefined,notesGrant(r.noteGrants,chat),null,thread().liveView,null,null,{enabled:true},thread().displayValues);
  const device=draftPrompt(r.card,thread().chat,thread().turns,f.profile,prompt().text,false,null,null,grants.notes,null,grants.view,null,null,grants.desktop,grants.values);
  assert.equal(device.input,report.input);
  await send();await done();
  assert.deepEqual(requests[0].messages,providerMessages(report));
  assert.deepEqual(
    requests[0].tools.map(t=>t.function.name).filter(n=>n.startsWith('notes_')),
    ['notes_list','notes_read'],
  );
  assert.deepEqual(thread().appActivity,[]);
  await f.restart();
  assert.ok((await act('inspect',prompt())).notesEnabled);
  await grant('room');
  assert.ok((await act('inspect',prompt(other))).notesEnabled);
  await grant('off',[],{chat:other});
  assert.ok(!(await act('inspect',prompt())).notesEnabled);
});

test('one reply can list and read with Memory off. Redacted receipts persist and duplicates execute once',async t=>{
  const f=await fixture(t);
  await f.grant('once');
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('notes_list',{query:'gate'}));
    if(r.length===1) {
      const {id,revision}=r[0].notes[0];
      const read=call('notes_read',{id,revision},'read');
      return tools(read,read,call('notes_read',{id:f.secret.id,revision},'other'),
        call('notes_read',{id:f.foreign.id,revision},'foreign'),call('notes_list',{room:f.room},'invalid'));
    }
    return reply;
  });
  await f.act('inspect',f.prompt());
  await f.send();const job=await f.done();
  assert.equal(f.requests.length,3);
  const r=results(f.requests[2]);
  assert.equal(r[0].notes.length,1);
  assert.equal(r[1].content,'Moon gate');
  assert.deepEqual(r[1],r[2]);
  assert.ok(r[3].error && r[4].error && r[5].error);
  assert.doesNotMatch(JSON.stringify(f.requests),/Foreign orchard|Hidden orchard|Never share/);
  const report=await f.act('inspect',{...f.prompt(),job:job.id});
  assert.equal(report.appCalls.length,5);
  assert.doesNotMatch(JSON.stringify(report.appCalls),/Moon gate|Map|gate/);
  assert.deepEqual(f.expected(),[]);
  await f.restart();
  assert.equal(f.thread().appActivity.length,5);
  f.script(()=>reply);
  await f.send();await f.done();
  assert.equal(f.requests.at(-1).tools?.some(t=>t.function.name.startsWith('notes_')) ?? false,false);
});

test('a note edit invalidates the listed revision and old contents do not reach the provider',async t=>{
  const f=await fixture(t);
  await f.grant('chat');
  f.script(async body=>{
    const r=results(body);
    if(!r.length) return tools(call('notes_list'));
    if(r.length===1) {
      await f.act('note',{...f.selected,base:f.selected,body:'Changed document'});
      const {id,revision}=r[0].notes[0];
      return tools(call('notes_read',{id,revision}));
    }
    return reply;
  });
  await f.send();await f.done();
  assert.match(results(f.requests.at(-1))[1].error,/unavailable/);
  assert.doesNotMatch(JSON.stringify(f.requests),/Moon gate|Changed document/);
});

test('revoking and regranting during a reply cannot revive its previous authorization',async t=>{
  const f=await fixture(t);
  await f.grant('chat');
  f.script(async body=>{
    if(results(body).length) return reply;
    await f.grant('off');
    await f.grant('chat');
    return tools(call('notes_list'));
  });
  await f.send();await f.done();
  assert.match(results(f.requests.at(-1))[0].error,/unavailable/);
  assert.equal(f.requests.at(-1).tools?.some(t=>t.function.name.startsWith('notes_')) ?? false,false);
  assert.equal(f.thread().appActivity[0].status,'blocked');
});

test('title pages and long reads are bounded and return continuation offsets',async t=>{
  const f=await fixture(t);
  const notes=[];
  for(let i=0;i<10;i++) notes.push((await f.note('Part '+i,'x'.repeat(1999)+'🌸end')).id);
  await f.grant('chat',notes);
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('notes_list'));
    const {id,revision}=r[0].notes[0];
    if(r.length===1) return tools(call('notes_list',{offset:r[0].nextOffset}),call('notes_read',{id,revision}));
    if(r.length===3) return tools(call('notes_read',{id,revision,offset:r[2].nextOffset}));
    return reply;
  });
  await f.send();await f.done();
  const [first,next,a,b]=results(f.requests.at(-1));
  assert.equal(first.notes.length,8);
  assert.equal(next.notes.length,2);
  assert.equal(a.content.length,1999);
  assert.equal(b.content,'🌸end');
});

test('unsupported requests and comparison batches never advertise or spend a one-reply grant',async t=>{
  const f=await fixture(t);
  await f.grant('once');
  await f.send({profile:{...f.profile,model:'basic'}});await f.done();
  await f.act('compare',{...f.prompt(),profiles:[f.profile,{...f.profile,model:'two'}]});
  for(let i=0;i<200 && f.thread().comparison.status==='running';i++) await sleep(5);
  assert.equal(f.requests.length,3);
  assert.ok(f.requests.every(r=>!r.tools));
  assert.equal(f.expected().length,1);
});

test('Stop cancels outstanding lookups and spends a claimed one-reply grant',async t=>{
  const f=await fixture(t);
  await f.grant('once');
  const started=Promise.withResolvers();
  f.script((body,signal)=>new Promise((resolve,reject)=>{
    started.resolve();
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }));
  const {job}=await f.send();
  await started.promise;
  await f.act('stop',{job});
  assert.equal(f.requests.length,1);
  assert.equal(f.expected().length,0);
  assert.deepEqual(f.thread().appActivity,[]);
});

test('receipts resolve only the original note version, in the requesting chat, and expire with chat deletion',async t=>{
  const f=await fixture(t);
  await f.grant('chat');
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('notes_list'));
    if(r.length===1){
      const {id,revision}=r[0].notes[0];
      return tools(call('notes_read',{id,revision,offset:5}));
    }
    return reply;
  });
  await f.send();await f.done();
  const [read,list]=f.thread().appActivity;
  const view=(event,chat=f.chat)=>f.act('noteReceipt',{receipt:event.receipt,chat});
  assert.deepEqual(await view(read),[{title:'Map',content:'gate'}]);
  assert.deepEqual(await view(list),[{title:'Map'}]);
  const another=(await f.act('new',{room:f.room})).chat;
  await assert.rejects(view(read,another),/unavailable/);
  await f.act('note',{...f.selected,base:f.selected,body:'Newer text'});
  assert.deepEqual(await view(read),[{changed:true}]);
  await f.act('deleteChat',{chat:f.chat});
  assert.deepEqual(f.expected(),[]);
  assert.deepEqual(f.thread(another).appActivity,[]);
});

test('the Notes grant cannot run unadvertised tools, change permissions, or invoke human actions',async t=>{
  const f=await fixture(t);
  await f.grant('chat');
  const before=f.expected();
  f.script(body=>results(body).length ? reply : tools(
    call('notes_write',{body:'Changed'}),
    call('notesAccess',{scope:'room'}),
    call('readFile',{name:'private.md'}),
    call('memory_save',{content:'private'}),
    call('comfy_generate',{}),
    call('notes_list',{offset:-1}),
    call('notes_list',{query:'x'.repeat(121)}),
  ));
  await f.send();await f.done();
  const denied=results(f.requests.at(-1));
  assert.equal(denied.length,7);
  assert.ok(denied.every(r=>r.error));
  assert.deepEqual(f.expected(),before);
  assert.deepEqual(f.thread().appActivity.map(event=>event.status),['invalid','invalid','blocked']);
});

test('a new grant cannot unlock a call from a model that was offered only memory',async t=>{
  const f=await fixture(t);
  await f.act('memoryProfile',{room:f.room,enabled:true});
  f.script(async body=>{
    if(results(body).length) return reply;
    await f.grant('once');
    return tools(call('notes_list'));
  });
  await f.send();await f.done();
  assert.match(results(f.requests.at(-1))[0].error,/unavailable/);
  assert.equal(f.expected().length,1);
  assert.ok(!f.requests.some(req=>req.tools?.some(t=>t.function.name==='notes_list')));
});

test('deleting a room note hides it from notes_list, invalidates receipts, and prunes explicit grants',async t=>{
  const f=await fixture(t);
  await f.grant('chat');
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('notes_list'));
    if(r.length===1) {
      const {id,revision}=r[0].notes[0];
      return tools(call('notes_read',{id,revision}));
    }
    return reply;
  });
  await f.send();await f.done();
  const [read,list]=f.thread().appActivity;
  assert.deepEqual(await f.act('noteReceipt',{receipt:read.receipt,chat:f.chat}),[{title:'Map',content:'Moon gate'}]);
  assert.deepEqual(await f.act('noteReceipt',{receipt:list.receipt,chat:f.chat}),[{title:'Map'}]);

  await f.act('deleteNote',{id:f.selected.id,room:f.room,base:f.selected});
  assert.deepEqual(await f.act('noteReceipt',{receipt:read.receipt,chat:f.chat}),[{changed:true}]);
  assert.deepEqual(await f.act('noteReceipt',{receipt:list.receipt,chat:f.chat}),[{changed:true}]);
  assert.deepEqual(f.expected(),[]);

  await f.act('notesAccess',{room:f.room,chat:f.chat,scope:'room',allNotes:true});
  f.script(body=>results(body).length ? reply : tools(call('notes_list')));
  await f.send();await f.done();
  const listed=results(f.requests.at(-1))[0].notes;
  assert.ok(!listed.some(n=>n.id===f.selected.id));
  assert.ok(listed.some(n=>n.id===f.secret.id));
});
