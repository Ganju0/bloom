import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { fixture, call, tools, reply } from './app-fixture.mjs';
import { guardOutput, outputGuard, RepetitionError, toolGuard } from '../server/loop-guard.mjs';
import { complete } from '../server/inference.mjs';

const passage = 'A parcel is waiting on the other side of the river. '.repeat(7).padEnd(398,'x')+'End.\n';
const loop = passage.repeat(90);
const repeating = 'A useful introduction.\n' + loop;
async function finish(f, job) {
  for (let i=0;i<200;i++) {
    const run = f.core().state().jobs.find(j => j.id === job);
    if (run && run.status !== 'running') return run;
    await sleep(5);
  }
  assert.fail('The guard did not end the request.');
}

test('long exact cycles are detected regardless of chunk size, while a chorus and a changing table survive', () => {
  assert.equal(passage.length,403);
  const stops = [1,7,128,8000,repeating.length].map(size => {
    const check = outputGuard();
    for (let i=0;i<repeating.length;i+=size) {
      const offset = check(repeating.slice(i,i+size));
      if (offset) return i+offset;
    }
  });
  assert.equal(new Set(stops).size,1);
  assert.ok(stops[0] > 2400 && stops[0] < 3500);
  assert.equal(outputGuard()(passage.repeat(5)),0);
  assert.equal(outputGuard()(Array.from({length:300},(_,i)=>'Row '+i+' · '+passage).join('')),0);
  assert.equal(outputGuard()('字'.repeat(10000)),8192);
});

test('stops reading a still-open SSE response, including a reasoning-only loop, before any action dispatch', async () => {
  for (const key of ['content','reasoning']) {
    let cancelled = false, count = 0;
    const fetcher = async () => new Response(new ReadableStream({
      start(c) {
        const data = {choices:[{delta:{ [key]:repeating, tool_calls:[call('pi_write',{},'bad')] }}]};
        c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(data)+'\n\n'));
      },
      cancel() { cancelled=true; },
    }), { headers:{'content-type':'text/event-stream'} });
    await assert.rejects(complete(fetcher,{url:'https://local.invalid/v1'}, {model:'test',params:{}},
      [],false,new AbortController().signal,(text,reasoning) => { count += (text+reasoning).length; },
      {guardOutput}),RepetitionError);
    assert.ok(cancelled);
    assert.ok(count && count < repeating.length);
  }
});

test('character loop keeps partial text, offers recovery and never retries or dispatches the pending action', async t => {
  const f = await fixture(t);
  await f.act('roomToolOptions',{room:f.room,piHost:true});
  f.script(()=>({...tools(call('pi_read',{path:f.directory},'blocked')),content:repeating}));
  const {job} = await f.send();
  const stopped = await finish(f,job);
  assert.equal(stopped.status,'stopped');
  assert.match(stopped.error,/repeating reply/);
  const thread = f.thread();
  assert.equal(thread.recovery,job);
  assert.ok(thread.turns.at(-1).content.startsWith('A useful introduction.'));
  assert.ok(thread.turns.at(-1).content.length < repeating.length);
  assert.equal(f.requests.length,1);
  assert.equal(thread.recentActions.filter(a=>a.tool==='pi_read').length,0);
  f.script(()=>reply);
  await f.send({mode:'regen',turn:thread.chat.leaf});
  await f.done();
  assert.equal(f.requests.length,2);
  assert.equal(f.requests.at(-1).messages.some(m=>m.role==='tool'),false);
});

test('thinking loop returns to the user request without inventing a visible answer', async t => {
  const f = await fixture(t);
  f.script(()=>({reasoning:loop,content:null}));
  const {job}=await f.send();
  const stopped=await finish(f,job);
  assert.equal(stopped.status,'stopped');
  assert.match(stopped.error,/thinking/);
  assert.equal(f.thread().turns.at(-1).role,'user');
  assert.equal(f.thread().recovery,job);
  assert.equal(f.requests.length,1);
});

test('unchanged actions stop before the eleventh call. Changing results, different arguments and deliberate tenfold actions work', () => {
  const guard = toolGuard();
  for (let i=0;i<10;i++) {
    assert.equal(guard.blocked('app_action',{action:'feed'}),false);
    guard.record('app_action',{action:'feed'},{ok:true});
  }
  assert.equal(guard.blocked('app_action',{action:'feed'}),true);
  assert.equal(guard.blocked('app_action',{action:'rest'}),false);
  for (let i=0;i<40;i++) {
    guard.record('app_action',{action:'feed'},{food:i});
    assert.equal(guard.blocked('app_action',{action:'feed'}),false);
  }
  for (let i=0;i<10;i++)
    guard.record('pi_bash',{command:'status '+i%2},{output:'fixed',wall_time_seconds:i});
  assert.equal(guard.blocked('pi_bash',{command:'status 0'}),true);
});

test('an unlimited character tool loop stops before dispatch, ignoring changing call IDs', async t => {
  const f = await fixture(t);
  await f.act('roomToolOptions',{room:f.room,piHost:true,unlimited:true});
  f.script(()=>tools(call('pi_read',{path:f.directory+'/missing'},'request-'+f.requests.length)));
  const {job}=await f.send();
  const stopped=await finish(f,job);
  assert.equal(stopped.status,'stopped');
  assert.match(stopped.error,/tool loop/);
  assert.equal(f.requests.length,4);
  assert.equal(f.thread().recentActions.filter(a=>a.tool==='pi_read').length,3);
  assert.equal(f.thread().recovery,job);
});

test('standalone Pi blocks a repeated failure and any further calls without starting a follow-up',async t=>{
  const f=await fixture(t);
  const sessionId=(await f.act('piState',{})).sessions[0].id;
  f.script(()=>tools(call('read',{path:f.directory+'/missing'},'request-'+f.requests.length)));
  await f.act('piSend',{...f.profile,sessionId,text:'Look for it.'});
  for(let i=0;i<200;i++){
    const data=await f.act('piState',{logSessionId:sessionId});
    const job=data.sessions.find(s=>s.id===sessionId).latestJob;
    if(['running','queued'].includes(job?.status)) { await sleep(5); continue; }
    assert.equal(job.status,'failed');
    assert.match(job.error,/tool loop/);
    assert.equal(f.requests.length,4);
    return;
  }
  assert.fail('Pi loop did not end');
});
