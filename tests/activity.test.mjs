import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,call,tools,results,reply} from './app-fixture.mjs';

test('App history is scoped, redacted and independent of prompts, grants and Notes receipts',async t=>{
  const f=await fixture(t);
  const {room,chat,act,thread}=f;
  const other=(await act('new',{room})).chat;
  const foreign=f.core().state().chats.find(c=>c.room!==room).id;
  await f.grant('once');
  await act('characterAccess',{room,mode:'card',expected:null});
  await act('memoryProfile',{room,enabled:true});
  await act('viewAccess',{chat,enabled:true,expected:null});
  await act('memoryAdd',{room,content:'Private orchard'});
  const read=call('character_read',{field:'creator_notes'},'same');
  f.script(body=>results(body).length?reply:tools(
    call('notes_list',{query:'Moon'}),
    call('memory_search',{query:'orchard'}),
    call('memory_save',{content:'Private memory'}),
    read,read,
    call('view_create',{title:'Private map',blocks:[{id:'x',type:'text',text:'Private location'}]}),
    call('comfy_generate',{prompt:'Private prompt'}),
    call('view_private_tool',{token:'Private key'}),
  ));
  await f.send();const job=await f.done();
  const actions=thread().recentActions;
  assert.deepEqual(actions.map(a=>[a.tool,a.status]),[
    ['unknown','blocked'],['comfy_generate','blocked'],['view_create','saved'],
    ['character_read','ok'],['memory_save','ok'],['memory_search','ok'],['notes_list','ok'],
  ]);
  assert.ok(actions.every(a=>a.turn===thread().chat.leaf && a.job===job.id && a.reply==='done'));
  assert.doesNotMatch(JSON.stringify(actions),/private|orchard|creator|Moon|Map|location|token|prompt/i);
  assert.equal(thread().appActivity.length,1);
  await assert.rejects(act('noteReceipt',{chat,receipt:actions[2].receipt}),/unavailable/);
  assert.deepEqual(thread(other).recentActions,[]);
  assert.deepEqual(thread(foreign).recentActions,[]);
  await f.restart();
  assert.deepEqual(thread().recentActions,actions);
  assert.equal(f.expected().length,0);
  const {id}=await act('backupTree',{chat});
  const copy=await act('restoreTree',{chat,id});
  assert.deepEqual(thread(copy.chat).recentActions,[]);
  assert.equal(thread(copy.chat).liveView?.scene?.title,'Private map');
  f.script(()=>reply);
  await f.send();await f.done();
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/Unknown action|Save memory|Private memory|Private orchard|recentActions/);
  assert.deepEqual(thread().recentActions,actions);
  await act('deleteChat',{chat});
  assert.throws(()=>thread());
  assert.deepEqual(thread(other).recentActions,[]);
});

test('Shared value writes record safe activity reasons and distinguish staged, saved and discarded outcomes', async (t) => {
  const f = await fixture(t);
  await f.act('desktopDecoration', {
    scope: 'chat',
    room: f.room,
    chat: f.chat,
    html: '<p data-bloom="label">Waiting</p>',
  });
  // Blocked write: the action keeps only a safe reason, never the arguments.
  f.script((body) => results(body).length ? reply : tools(
    call('values_set', { revision: 0, set: { label: 'x'.repeat(201) } }, 'bad'),
  ));
  await f.send();
  await f.done();
  let action = f.thread().recentActions.find((a) => a.tool === 'values_set');
  assert.equal(action.status, 'blocked');
  assert.equal(action.summary, 'Set display values · invalid values');
  assert.doesNotMatch(JSON.stringify(f.thread().recentActions), /x{20}/);

  // Committed write becomes saved after the successful reply.
  f.script((body) => results(body).length ? reply : tools(
    call('values_set', { revision: 0, set: { label: 'Fine' } }, 'ok'),
  ));
  await f.send();
  await f.done();
  action = f.thread().recentActions.find((a) => a.tool === 'values_set');
  assert.equal(action.status, 'saved');
  assert.equal(action.summary, 'Set display values');
  assert.equal(f.thread().displayValues.values.label, 'Fine');

  // Pausing before the reply discards the staged write and keeps the saved value.
  f.script(async (body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 1, set: { label: 'Late' } }, 'late'));
    await f.act('appPause', { id: 'builtin-desktop-styling', paused: true });
    return reply;
  });
  await f.send();
  await f.done();
  action = f.thread().recentActions.find((a) => a.tool === 'values_set');
  assert.equal(action.status, 'discarded');
  assert.equal(action.summary, 'Set display values');
  assert.equal(f.thread().displayValues.values.label, 'Fine');
  await f.act('appPause', { id: 'builtin-desktop-styling', paused: false });
});

test('Recent actions preserve per-reply identity across siblings and cap the combined list independently',async t=>{
  const f=await fixture(t);
  await f.grant('once');
  await f.act('memoryProfile',{room:f.room,enabled:true});
  f.script(body=>results(body).length?reply:tools(call('notes_list')));
  await f.send();await f.done();
  const original=f.thread().chat.leaf;
  f.script(body=>results(body).length?reply:tools(...Array.from({length:8},()=>call('memory_search',{query:'hidden'}))));
  await f.send({mode:'regen',turn:original});await f.done();
  const sibling=f.thread().chat.leaf;
  assert.notEqual(original,sibling);
  await f.act('select',{chat:f.chat,turn:original});
  const history=f.thread().recentActions;
  assert.equal(history.at(-1).turn,original);
  assert.equal(history[0].turn,sibling);
  for(let i=0;i<3;i++){await f.send();await f.done();}
  const {recentActions,appActivity}=f.thread();
  assert.equal(recentActions.length,30);
  assert.equal(new Set(recentActions.map(a=>a.receipt)).size,30);
  assert.ok(recentActions.every(a=>a.tool==='memory_search'));
  assert.equal(appActivity.length,1);
  assert.equal(appActivity[0].turn,original);
});
