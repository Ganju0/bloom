import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentFixture } from './agent-fixture.mjs';
import { createAgents } from '../server/agents.mjs';
import { agentUsage } from '../server/agent-usage.mjs';
import { parseAgyUsage,parseCodexRateLimits } from '../server/usage.mjs';

const codex=(usedPercent,resetsAt)=>parseCodexRateLimits({rateLimits:{
  primary:{windowDurationMins:300,usedPercent,resetsAt},
  secondary:{windowDurationMins:10080,usedPercent:0},
}});

test('usage shares a cold read across devices and expires on reset or after two minutes',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000});
  let calls=0;
  const host=agentUsage(async()=>codex(++calls,61),()=>{});
  const [first,second]=await Promise.all([host.get('codex'),host.get('codex')]);
  assert.equal(calls,1);
  assert.deepEqual(first,second);
  assert.equal(first.groups[0].windows[0].resetsAt,61000);
  t.mock.timers.tick(59999);
  assert.equal((await host.get('codex')).checkedAt,1000);
  t.mock.timers.tick(1);
  assert.equal((await host.get('codex')).checkedAt,61000);
  t.mock.timers.tick(120000);
  await host.get('codex');
  assert.equal(calls,3);
  await host.get('codex',true);
  assert.equal(calls,4);
});

test('a live Codex update wins over a slow refresh and a failed check clears stale numbers',async()=>{
  let finish;
  const host=agentUsage(()=>new Promise(resolve=>{finish=resolve;}),()=>{});
  const read=host.get('codex');
  await Promise.resolve();
  host.update('codex',codex(100));
  finish(codex(20));
  assert.deepEqual((await read).groups[0].windows.map(w=>w.remainingPercent),[0,100]);
  const refresh=host.get('codex',true);
  await Promise.resolve();
  finish({available:false,error:'PRIVATE CLI OUTPUT'});
  const failed=await refresh;
  assert.equal(failed.groups.length,0);
  assert.doesNotMatch(JSON.stringify(failed),/PRIVATE/);
  assert.equal(host.revision.codex,2);
});

test('Antigravity keeps its own model groups, non-standard windows and device-local reset instants',async()=>{
  const host=agentUsage(async()=>parseAgyUsage({command:{data:{groups:[
    {name:'First',buckets:[{name:'Daily',window:'24h',remaining_fraction:0,reset_time:'2026-12-26T15:00:00Z'}]},
    {name:'Gemini',buckets:[{window:'weekly',remaining_fraction:.51,reset_time:1798297200}]},
  ]}}}),()=>{});
  const report=await host.get('agy');
  assert.deepEqual(report.groups.map(g=>g.windows[0].remainingPercent),[0,51]);
  assert.equal(report.groups[0].windows[0].label,'Daily');
  assert.equal(report.groups[1].windows[0].resetsAt,1798297200000);
  assert.equal(report.groups[0].windows[0].resetsAt,Date.parse('2026-12-26T15:00:00Z'));
  assert.equal(host.revision.codex,0);
});

test('Agents can check the host account before opening a session, without starting a thread',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'bloom-usage-'));
  const f=agentFixture(dir);
  const service=createAgents(dir,{...f.options,readUsage:true});
  t.after(()=>{service.close();rmSync(dir,{recursive:true,force:true});});
  const check=()=>service.action('usage',{provider:'codex'});
  const data=await check();
  assert.equal(data.groups[0].windows[0].remainingPercent,88);
  assert.deepEqual((await service.sync()).sessions,[]);
  assert.equal(f.calls.filter(c=>c.method==='thread/start'||c.method==='thread/resume').length,0);
  assert.equal(f.calls.filter(c=>c.method==='account/rateLimits/read').length,1);
  assert.equal((await service.sync()).usageRevision.codex,1);
  await assert.rejects(service.action('usage',{provider:'other'}),/Choose/);
});
