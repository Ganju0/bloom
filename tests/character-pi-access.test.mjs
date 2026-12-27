import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BUILTIN_APP_IDS } from '../server/app-tools.mjs';
import { promptTools, providerMessages } from '../server/prompt.mjs';
import { fixture, call, tools, reply, results } from './app-fixture.mjs';

const web = ['pi_list_webapps', 'pi_read_webapp', 'pi_edit_webapp', 'pi_build_webapp'];
const host = ['pi_bash', 'pi_read', 'pi_write', 'pi_edit', 'pi_task'];
const names = body => (body.tools || []).map(tool => tool.function.name);
const offered = body => names(body).filter(name => name.startsWith('pi_'));
const grant = (f, options) => f.act('roomToolOptions', { room: f.room, ...options });

test('HTML Apps and host access are independent in settings, inspection, token accounting and requests', async t => {
  const f = await fixture(t);
  async function check(expected) {
    const room = f.profileRoom();
    const report = await f.act('inspect', f.prompt());
    const client = promptTools(room.memory, null, undefined, null, null, f.thread().liveView,
      null, null, {enabled:true}, f.thread().displayValues, room);
    await f.send();
    await f.done();
    const actual = f.requests.at(-1);
    assert.deepEqual(actual.messages, providerMessages(report));
    assert.deepEqual(offered(actual), expected);
    assert.deepEqual(offered(client), expected);
    assert.equal(report.toolTokens, Math.ceil(JSON.stringify(actual.tools).length / 3));
    assert.equal(!!report.piWebAppsEnabled, expected.includes('pi_build_webapp'));
    assert.equal(!!report.piHostEnabled, expected.includes('pi_task'));
    const instructions = actual.messages.filter(m => m.role === 'system').map(m => m.content).join(' ');
    assert.equal(instructions.includes('pi_build_webapp'), !!report.piWebAppsEnabled);
    assert.equal(instructions.includes('pi_bash'), !!report.piHostEnabled);
    assert.equal(names(actual).includes('canvas_edit'), false, 'no Canvas on this branch');
  }
  await check([]);
  await grant(f, {piWebApps:true});
  await grant(f, {unlimited:true, piHost:'true'});
  await f.restart();
  await check(web);
  await grant(f, {piHost:true});
  await check([...web, ...host]);
  await grant(f, {piWebApps:false});
  await f.restart();
  await check(host);
  await grant(f, {piHost:false});
  await check([]);
  assert.equal(f.profileRoom().unlimitedTools, true);
  await grant(f, {piHost:true, piWebApps:true});
  const unsupported = await f.act('inspect', {...f.prompt(), profile:{...f.profile,model:'basic'}});
  assert.ok(!unsupported.piWebAppsEnabled && !unsupported.piHostEnabled);
  assert.ok(unsupported.omissions.some(s => s.includes('HTML Apps omitted')));
  assert.ok(unsupported.omissions.some(s => s.includes('Pi Agent & shell omitted')));
});

test('new rooms and imported characters cannot supply either grant through their card', async t => {
  const f = await fixture(t);
  const options = {piWebApps:true, piHost:true};
  await grant(f, options);
  const created = await f.act('room', {name:'Pi', ...options});
  const imported = await f.act('import', Buffer.from(JSON.stringify({
    spec:'chara_card_v2', spec_version:'2.0', data:{name:'Pi', ...options, extensions:options},
  })));
  await f.restart();
  for (const id of [created.room, imported.room, f.other]) {
    const room = f.core().state().rooms.find(r => r.id === id);
    assert.equal(room.piWebApps, false);
    assert.equal(room.piHost, false);
  }
  assert.equal(f.profileRoom().piWebApps, true);
  assert.equal(f.profileRoom().piHost, true);
});

test('HTML Apps alone blocks unsolicited host calls, general Pi and foreign app reads', async t => {
  const f = await fixture(t);
  const {app} = await f.act('vaultSaveApp', {room:f.other, title:'Private counter',html:'<p>Hidden number 987</p>'});
  await grant(f, {piWebApps:true});
  f.script(body => results(body).length ? reply : tools(
    ...host.map(name => call(name, {}, name)),
    call('pi_list_webapps', {}, 'list'),
    call('pi_read_webapp', {appId:app.id}, 'read'),
  ));
  await f.send();
  await f.done();
  assert.equal(f.requests.length, 2);
  const response = results(f.requests[1]);
  for (const result of response.slice(0, host.length)) assert.match(result.error, /Pi Agent & shell is off/);
  assert.deepEqual(response.at(-2).webApps, []);
  assert.match(response.at(-1).error, /not found in this room/i);
  assert.doesNotMatch(JSON.stringify(response), /Private counter|Hidden number/);
  const blocked = f.thread().recentActions.filter(a => a.status === 'blocked');
  assert.deepEqual(blocked.map(a => a.tool).sort(), [...host].sort());
});

test('revoking a grant during inference blocks even a previously offered call, leaving the other grant alone', async t => {
  const f = await fixture(t);
  await grant(f, {piHost:true, piWebApps:true});
  for (const [key, remaining] of [['piHost', web], ['piWebApps', host]]) {
    f.script(async body => {
      if (results(body).length) return reply;
      await grant(f, {[key]:false});
      await grant(f, {[key]:true});
      return tools(call(key === 'piHost' ? 'pi_task' : 'pi_list_webapps', {}, 'blocked'));
    });
    await f.send();
    await f.done();
    assert.deepEqual(offered(f.requests.at(-2)), [...web, ...host]);
    assert.deepEqual(offered(f.requests.at(-1)), remaining);
    assert.match(results(f.requests.at(-1))[0].error, /off for this character/);
  }
});

test('Canvas Pause blocks HTML Apps without changing the stored choice or host access', async t => {
  const f = await fixture(t);
  await grant(f, {piHost:true, piWebApps:true});
  f.script(async body => {
    if (results(body).length) return reply;
    await f.act('appPause', {id:BUILTIN_APP_IDS.canvas, paused:true});
    return tools(call('pi_list_webapps', {}, 'paused'));
  });
  await f.send();
  await f.done();
  assert.match(results(f.requests.at(-1))[0].error, /paused/);
  assert.deepEqual(offered(f.requests.at(-1)), host);
  await f.restart();
  assert.equal(f.profileRoom().piWebApps, true);
  const paused = await f.act('inspect', f.prompt());
  assert.ok(paused.piHostEnabled && !paused.piWebAppsEnabled);
  await f.act('appPause', {id:BUILTIN_APP_IDS.canvas, paused:false});
  const resumed = await f.act('inspect', f.prompt());
  assert.ok(resumed.piHostEnabled && resumed.piWebAppsEnabled);
});

async function eventually(check) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await sleep(10);
  }
  assert.fail('Expected the job to reach its next step.');
}

for (const key of ['piWebApps','piHost']) {
  test('revoking ' + key + ' stops the matching delegation and discards unfinished work', async t => {
    const f = await fixture(t);
    await grant(f, {piHost:true, piWebApps:true});
    let waiting;
    f.script((body, signal) => {
      if (f.requests.length === 1) return tools(key === 'piHost'
        ? call('pi_task', {goal:'Wait for instructions'}, 'task')
        : call('pi_build_webapp', {goal:'Build a counter', action:'create', title:'Numbers'}, 'build'));
      if (key === 'piWebApps' && body.messages.at(-1).role !== 'tool') {
        return tools(call('webapp_write_file', {path:'index.html',content:'<!doctype html><title>Numbers</title><p>1</p>'}, 'stage'));
      }
      waiting = signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once:true}));
    });
    const {job} = await f.send();
    await eventually(() => !!waiting);
    if (key === 'piWebApps') {
      assert.equal(results(f.requests.at(-1))[0].result.status, 'staged');
      assert.ok(names(f.requests.at(-1)).every(name => /^(webapp_|vault_)/.test(name)));
    } else {
      assert.ok(names(f.requests.at(-1)).includes('bash'));
    }
    await grant(f, {[key === 'piHost' ? 'piWebApps' : 'piHost']:false});
    await grant(f, {room:f.other, [key]:false});
    assert.equal(waiting.aborted, false, 'unrelated grants leave this run intact');
    await grant(f, {[key]:false});
    await eventually(() => f.core().state().jobs.find(j => j.id === job)?.status === 'stopped');
    assert.equal(waiting.aborted, true);
    assert.equal(f.profileRoom().vaultApps.length, 0);
    assert.equal(f.thread().piProposals?.length || 0, 0);
  });
}
