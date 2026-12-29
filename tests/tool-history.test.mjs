import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import test from 'node:test';
import { call, fixture, reply, results, tools } from './app-fixture.mjs';
import { fitHistory, fitPiHistory, contextLimit, stoppedExchange } from '../server/tool-history.mjs';

const grant = (f, piHost) => f.act('roomToolOptions', { room: f.room, piHost });
const last = f => f.requests.at(-1).messages;
const marker = 'PARCEL-4e9d051';
async function readOnce(f, profile = f.profile) {
  const path = f.directory + '/parcel.txt';
  writeFileSync(path, marker);
  await grant(f, true);
  f.script(b => b.messages.at(-1).role === 'user'
    ? { ...tools(call('pi_read', { path }, 'file1')), content:'Checking.', reasoning:'Need evidence.' }
    : { content:'Checked.', reasoning:'Found it.' });
  await f.send({ profile, text: 'Check the parcel.' });
  await f.done();
  assert.match(last(f).at(-1).content, new RegExp(marker));
  f.script(() => reply);
  return f.prompt().leaf;
}

test('only the selected branch and model see prior Pi calls, with exact arguments, results and separate narration after restart', async t => {
  const f = await fixture(t);
  const opening = f.prompt().leaf;
  const read = await readOnce(f);
  const expected = last(f).slice(-2);
  await f.restart();
  const { job } = await f.send();
  await f.done();
  assert.deepEqual(last(f).slice(-4, -2), expected);
  assert.deepEqual(last(f).at(-2), {role:'assistant', content:'Checked.'});
  assert.equal(last(f).filter(m => m.tool_calls).length, 1);
  assert.equal(f.thread().turns.find(x => x.id === read).content, 'Checking.\n\nChecked.');
  const report = await f.act('inspect', {chat:f.chat, leaf:f.prompt().leaf, job});
  assert.equal(report.historyCalls, 1);
  assert.doesNotMatch(JSON.stringify([report, f.thread(), f.core().state()]), new RegExp(marker));
  await f.send({ profile: {...f.profile, model:'two'} });
  await f.done();
  assert.doesNotMatch(JSON.stringify(last(f)), new RegExp(marker));
  await f.act('select', { chat:f.chat, turn:opening });
  await f.send({ text:'Sibling' });
  await f.done();
  assert.doesNotMatch(JSON.stringify(last(f)), new RegExp(marker));
  await f.act('branch', { chat:f.chat, turn:read });
  await f.send();
  await f.done();
  assert.deepEqual(last(f).slice(-4, -2), expected);
  await grant(f,false);
  await f.send();
  await f.done();
  assert.doesNotMatch(JSON.stringify(last(f)), new RegExp(marker));
});

test('editing the reply or using a one-shot grant cannot restore private tool output', async t => {
  const f = await fixture(t);
  const turn = await readOnce(f);
  await f.act('edit', { chat:f.chat, turn, text:'Edited reply' });
  await f.send();
  await f.done();
  assert.equal(last(f).at(-2).content, 'Edited reply');
  assert.equal(results(f.requests.at(-1)).length, 0);
  await f.grant('once');
  await readOnce(f);
  await f.send();
  await f.done();
  assert.equal(results(f.requests.at(-1)).length, 0);
});

test('vLLM reasoning remains attached to its own step and is absent with thinking disabled', async t => {
  const f = await fixture(t);
  const {connection} = await f.act('connect', { name:'Local', provider:'vllm', url:'https://local.invalid/v1' });
  const profile = {...f.profile, connection, provider:'vllm'};
  await readOnce(f, profile);
  assert.equal(last(f).at(-2).reasoning, 'Need evidence.');
  await f.send({profile});
  await f.done();
  assert.deepEqual(last(f).filter(m=>m.reasoning).map(m=>m.reasoning), ['Need evidence.', 'Found it.']);
  await f.send({profile:{...profile,params:{chat_template_kwargs:{enable_thinking:false}}}});
  await f.done();
  assert.equal(last(f).filter(m=>m.reasoning).length, 0);
  assert.equal(results(f.requests.at(-1)).length, 1);
});

test('a memory save alongside Pi preserves each round until its tool access changes', async t => {
  const f = await fixture(t);
  const {connection} = await f.act('connect',{name:'Local',provider:'vllm',url:'https://local.invalid/v1'});
  const profile = {...f.profile,connection,provider:'vllm',context:40960};
  const path = f.directory+'/parcel.txt';
  writeFileSync(path,marker);
  await grant(f,true);
  await f.act('memoryProfile',{room:f.room,enabled:true});
  f.script(b => {
    const n = results(b).length;
    if (!n) return {...tools(call('pi_read',{path},'read')),reasoning:'Find it.',content:'Checking.'};
    if (n===1) return {...tools(call('memory_save',{content:'Prefers blue parcels.'},'save'),
      call('pi_read',{path},'verify')),reasoning:'Save and verify.'};
    return {content:'Checked.',reasoning:'Finished checking.'};
  });
  await f.send({profile});
  await f.done();
  const snapshot = f.thread();
  const turn=snapshot.turns.find(t=>t.id===snapshot.chat.leaf);
  const expected = last(f).slice(-5);
  assert.equal(results(f.requests.at(-1)).length,3);
  await f.restart();
  f.script(()=>reply);
  await f.send({profile});
  await f.done();
  assert.deepEqual(last(f).slice(-7,-2),expected);
  assert.deepEqual(last(f).at(-2),{role:'assistant',content:'Checked.',reasoning:'Finished checking.'});
  const steps = JSON.parse(turn.stats).steps;
  assert.deepEqual(steps.map(s=>s.actions.map(a=>a.label)),[['Read host file'],['Save memory','Read host file']]);
  assert.deepEqual(steps.map(s=>s.end),[8,24]);
  assert.doesNotMatch(turn.stats,/PARCEL|parcel.txt|Prefers blue/);
  await f.act('memoryProfile',{room:f.room,enabled:false});
  await f.send({profile});
  await f.done();
  assert.equal(results(f.requests.at(-1)).length,0);
  assert.doesNotMatch(JSON.stringify(last(f)),new RegExp(marker));
});

test('a narrower Notes selection cannot inherit the previous results through Pi', async t => {
  const f = await fixture(t);
  const path = f.directory+'/parcel.txt';
  writeFileSync(path,marker);
  await grant(f,true);
  await f.grant('chat',[f.selected.id,f.secret.id]);
  f.script(b=>results(b).length ? reply : tools(
    call('notes_list',{},'list'),call('pi_read',{path},'read')));
  await f.send();
  await f.done();
  f.script(()=>reply);
  await f.send();
  await f.done();
  assert.equal(results(f.requests.at(-1)).length,2);
  await f.grant('chat',[f.selected.id]);
  await f.send();
  await f.done();
  assert.ok(f.requests.at(-1).tools.some(t=>t.function.name==='notes_list'));
  assert.equal(results(f.requests.at(-1)).length,0);
  assert.doesNotMatch(JSON.stringify(last(f)),/Never share|PARCEL/);
});

test('a stop during a batch never reports a result for the unfinished call', () => {
  const batch = tools(call('pi_read',{},'a'),call('pi_edit',{path:'pending'},'b'),call('pi_read',{},'c'));
  const assistant = {role:'assistant',...batch,reasoning:'Check.'};
  const result = {role:'tool',tool_call_id:'a',content:'Returned'};
  assert.equal(stoppedExchange([assistant]),undefined);
  const saved = stoppedExchange([assistant,result]);
  assert.deepEqual(saved[0].tool_calls,[batch.tool_calls[0]]);
  assert.equal(saved[0].reasoning,'Check.');
  assert.equal(saved[1],result);
  assert.doesNotMatch(JSON.stringify(saved),/pending/);
  assert.equal(assistant.tool_calls.length,3);
});

for (const narration of ['', 'Checking now.']) test('Stop keeps returned Pi calls '+(narration ? 'after narration' : 'without visible text'), async t => {
  const f = await fixture(t);
  await grant(f,true);
  const path = f.directory+'/example.txt';
  writeFileSync(path,marker);
  f.script(async (b,signal) => {
    if (!results(b).length) return {...tools(call('pi_read',{path},'confirmed')),content:narration};
    const job = f.core().state().jobs.find(j=>j.status==='running');
    await f.act('stop',{job:job.id});
    signal.throwIfAborted();
  });
  await f.send();
  for (let i=0;i<100 && f.core().state().jobs.some(j=>j.status==='running');i++)
    await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(f.core().state().jobs.find(j=>j.chat===f.chat).status,'stopped');
  await f.restart();
  f.script(()=>reply);
  await f.send({text:'What was the code?'});
  await f.done();
  const messages = last(f);
  assert.equal(messages.at(-4).tool_calls?.[0].id,'confirmed');
  assert.match(messages.at(-3).content,new RegExp(marker));
  assert.match(messages.at(-2).content,/stopped|interrupted/i);
  assert.doesNotMatch(JSON.stringify(f.thread()),new RegExp(marker));
});

test('a delegated task keeps its fresh context, the character receives only the task and short result on later turns', async t => {
  const f = await fixture(t);
  await grant(f,true);
  const path = f.directory + '/worker.txt';
  writeFileSync(path, marker);
  let child=0;
  f.script(b => {
    assert.equal(b.model,'one');
    const worker = b.tools.some(t => t.function.name === 'read');
    if (worker) {
      child++;
      assert.doesNotMatch(JSON.stringify(b.messages), /CHARACTER_ONLY/);
      if (b.messages.at(-1).role === 'user') return tools(call('read',{path},'child'));
      assert.match(b.messages.at(-1).content, new RegExp(marker));
      return { content:'Worker summary' };
    }
    if (b.messages.at(-1).role === 'user') return tools(call('pi_task',{goal:'Check one file'},'worker'));
    return reply;
  });
  await f.send({ text:'CHARACTER_ONLY' });
  await f.done();
  assert.equal(child,2);
  f.script(() => reply);
  await f.send();
  await f.done();
  assert.equal(results(f.requests.at(-1))[0].summary, 'Worker summary');
  assert.equal(last(f).at(-4).tool_calls[0].function.name, 'pi_task');
  assert.doesNotMatch(JSON.stringify(last(f)), new RegExp(marker));
});

test('window pressure shortens older output first without splitting calls, modifying stored results or overriding the dialogue budget', () => {
  const pair = id => [{role:'assistant',content:null,tool_calls:[call('pi_read',{},id)]},
    {role:'tool',tool_call_id:id,content:id.repeat(3000)}];
  const answer = {role:'assistant',content:'Checked.'};
  const saved = [...pair('a'), ...pair('b'), answer];
  const messages = [answer,{role:'user',content:'Now what?'}];
  const input = {messages,start:2,baseTokens:80,reserve:200,limit:1900,reasoning:true,
    lookup:() => saved, tools:[{function:{name:'pi_read'}}]};
  const small = fitHistory(input);
  assert.equal(small.calls,2);
  assert.match(small.messages[1].content,/omitted/);
  assert.equal(small.messages[3].content,'b'.repeat(3000));
  assert.ok(small.input + input.reserve <= input.limit);
  const large = fitHistory({...input,limit:40000});
  assert.deepEqual(large.messages.slice(0,-1),saved);
  assert.equal(large.messages[1].content,'a'.repeat(3000));
  assert.deepEqual(fitHistory({...input,dialogue:0}).messages,messages);
  assert.deepEqual(fitHistory({...input,tools:[]}).messages,messages);
  assert.equal(contextLimit({limits:'{"one":40960}'},{model:'one',context:122880}),40960);
  const live = fitHistory({...input,messages:[...messages,...pair('c'),...pair('d')]});
  assert.match(live.messages.at(-3).content,/omitted/);
  assert.equal(live.messages.at(-1).content,'d'.repeat(3000));
  assert.equal(live.overflow,false);
});

test('Pi trims old visible exchanges at a user boundary, keeping instructions, latest request and current results', () => {
  const system = {role:'system',content:'Instructions'};
  const user = content => ({role:'user',content});
  const assistant = {role:'assistant',content:'Done'};
  const before = [system,user('old'.repeat(2000)),assistant,user('recent'),assistant,user('new')];
  const fitted = fitPiHistory(before, [], 4, () => null, {context:1024,reserve:256}, false);
  assert.deepEqual(fitted.messages, [system,...before.slice(3)]);
  assert.equal(fitted.overflow,false);
});

test('a long run keeps the newest complete round when even abbreviated earlier calls exceed the budget', () => {
  const steps = Array.from({length:35},(_,i)=>[
    {role:'assistant',content:null,tool_calls:[call('pi_read',{},'r'+i)]},
    {role:'tool',tool_call_id:'r'+i,content:'result '+i}
  ]).flat();
  const answer = {role:'assistant',content:'Done.'};
  const saved = [...steps,answer];
  const small = fitHistory({messages:[answer,{role:'user',content:'Next?'}],start:2,baseTokens:200,limit:1024,
    reserve:256,reasoning:true,lookup:()=>saved,tools:[{function:{name:'pi_read'}}]});
  assert.ok(small.calls>0 && small.calls<35);
  assert.deepEqual(small.messages.slice(0,-1),saved.slice(-1-small.calls*2));
  assert.ok(small.input+256<=1024 && small.reduced);
});

test('the last tool result has room even when old dialogue would fill the entire remaining window',async t=>{
  const f=await fixture(t);
  await f.send({text:'Old context '+Array.from({length:900},(_,i)=>'row '+i).join('\n')});
  await f.done();
  await readOnce(f);
  const draft=await f.act('inspect',f.prompt());
  await f.send({profile:{...f.profile,context:draft.input + f.profile.reserve + 10}});
  await f.done();
  assert.match(JSON.stringify(last(f)),new RegExp(marker));
  assert.doesNotMatch(JSON.stringify(last(f)),/Old context/);
  await f.send();
  await f.done();
  assert.match(JSON.stringify(last(f)),/Old context/);
});

test('truncation never promotes an incomplete tool exchange to future history',async t=>{
  const f=await fixture(t);
  await grant(f,true);
  f.script(b=>b.messages.at(-1).role==='user'
    ? tools(call('pi_read',{path:f.directory+'/unknown'},'first'))
    : {content:'Partial text',finish_reason:'length'});
  await f.send();
  await f.done();
  f.script(()=>reply);
  await f.send();
  await f.done();
  assert.equal(results(f.requests.at(-1)).length,0);
  assert.equal(last(f).at(-2).content,'Partial text');
});
