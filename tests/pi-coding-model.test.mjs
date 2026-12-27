import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCore } from '../server/core.mjs';
import { call, fixture, reply, tools } from './app-fixture.mjs';

const askPi = appId => tools(call('pi_build_webapp', {
  action: appId ? 'edit' : 'create', appId, title: 'Clock', goal: 'Make the clock blue.',
}, 'build'));
const submit = tools(call('webapp_propose_create', {
  title: 'Clock', html: '<!doctype html><title>Clock</title><p>Blue</p>', summary: 'Blue clock',
}, 'create'));
const isDeveloper = body => body.tools?.some(t => t.function.name === 'webapp_map');
const isResult = body => body.messages.at(-1).role === 'tool';
const receipt = body => JSON.parse(body.messages.at(-1).content);

async function eventually(check) {
  for (let i = 0; i < 400; i++) {
    const result = await check();
    if (result) return result;
    await sleep(5);
  }
  assert.fail('Timed out waiting for model progress.');
}

test('Delegated creates and updates use a per-character preset, independent of chat and device', async t => {
  const f = await fixture(t);
  const { room } = f;
  const url = 'https://coding.invalid/v1';
  const { connection } = await f.act('connect', { name: 'Coding', provider: 'openai', url, key: 'private-coder-key' });
  const { customModel } = await f.act('saveCustomModel', { name: 'Developer', model: 'two', connection,
    tuning: { max_tokens: 2048, autoReply: false, reasoning_effort: 'low', system: 'SECRET_SYSTEM',
      authorNote: 'SECRET_AUTHOR', chat_template: 'SECRET_TEMPLATE', grammar: 'SECRET_GRAMMAR' } });
  const selection = { connection, model: 'two', url, preset: customModel.id };
  const choose = (selection, expected = null) => f.act('piCodingModel', { room, selection, expected });
  await assert.rejects(choose(selection), /Enable HTML Apps/);
  await f.act('roomToolOptions', { room, piWebApps: true });
  await assert.rejects(choose({ ...selection, model: 'one' }), /Coding model unavailable/);
  await assert.rejects(choose({ connection, model: 'basic', url }), /tool support/);
  await choose({ ...selection, key: 'never-store-me', params: { temperature: 1.9 } });
  await f.act('roomToolOptions', { room, unlimited: false });
  await f.restart();
  assert.deepEqual(f.profileRoom().piCodingModel, selection);
  assert.equal(f.core().state().rooms.find(r => r.id === f.other).piCodingModel, null);
  await assert.rejects(choose(null), /another device/);

  const savedName = f.profileRoom().card.name + ' · Web Apps';
  const legacy = await f.act('piCreateSession', { title: savedName });
  const receipts = [];
  let appId;
  f.script(body => {
    if (!isDeveloper(body)) {
      if (!isResult(body)) return askPi(appId);
      receipts.push(receipt(body));
      return reply;
    }
    if (isResult(body)) return reply;
    return appId ? tools(call('webapp_patch_file', {
      path: 'index.html', edits: [{ find: '>Blue<', replace: '>Green<' }], summary: 'Green now',
    }, 'patch')) : submit;
  });
  const send = async () => {
    await f.send({ text: 'PRIVATE_CHAT_MESSAGE', profile: { ...f.profile, params: { temperature: 0.97, top_p: 0.78 } } });
    await f.done();
  };
  await send();
  assert.equal(receipts[0]?.status, 'installed', JSON.stringify(receipts));
  appId = receipts[0].appId;
  await send();
  assert.equal(receipts[1]?.version, 2, JSON.stringify(receipts));
  assert.match(f.core().vaultApp(appId).html, />Green</);
  assert.deepEqual(f.requests.map(b => b.model), ['one','two','two','one','one','two','two','one']);
  for (const body of f.requests) {
    if (isDeveloper(body)) {
      assert.equal(body.max_completion_tokens, 2048);
      assert.equal(body.reasoning_effort, 'low');
      assert.equal(body.max_tokens, undefined);
      assert.equal(body.temperature, undefined);
      assert.equal(body.top_p, undefined);
      assert.doesNotMatch(JSON.stringify(body), /SECRET_|PRIVATE_CHAT_MESSAGE|Hidden orchard/);
      assert.ok(body.tools.every(t => /^(webapp_|vault_)/.test(t.function.name)));
    } else {
      assert.equal(body.temperature, 0.97);
      assert.equal(body.max_tokens, 128);
      assert.doesNotMatch(JSON.stringify(body), /<!doctype html><title>Clock/);
    }
  }
  const pi = await f.act('piState', {});
  const used = pi.sessions.find(s => s.latestJob);
  assert.equal(used.latestJob.label, 'Developer · Coding');
  assert.equal(used.id, legacy.id, 'continue in the existing Pi session after the label change');
  assert.equal(used.title, savedName);
  assert.doesNotMatch(JSON.stringify([pi, f.core().state(), f.requests]), /private-coder-key|never-store-me/);

  await f.act('disconnect', { id: connection });
  const before = f.requests.length;
  await send();
  assert.match(receipts.at(-1).error, /Coding model unavailable/);
  assert.equal(f.requests.length, before + 2, 'No fallback completion on a missing connection');
  await choose(null, selection);
  await send();
  assert.equal(f.requests.at(-2).model, 'one');
  assert.equal(f.requests.at(-2).temperature, 0.2);
  assert.equal(f.profileRoom().piCodingModel, null);
});

test('An explicit coding model respects its own context and hides provider errors', async t => {
  const f = await fixture(t);
  const { room } = f;
  const connection = f.profile.connection;
  const url = f.core().state().connections[0].url;
  const { customModel } = await f.act('saveCustomModel', { name: 'Short', connection, model: 'two',
    tuning: { autoContext: false, context: 512 } });
  await f.act('roomToolOptions', { room, piWebApps: true });
  const selection = { connection, model: 'two', url, preset: customModel.id };
  await f.act('piCodingModel', { room, selection, expected: null });
  f.script(body => {
    if (isDeveloper(body)) throw Error('sensitive-provider-text');
    return isResult(body) ? reply : askPi();
  });
  await f.send();
  await f.done();
  assert.match(receipt(f.requests.at(-1)).error, /exceeds the coding model context/);
  assert.equal(f.requests.filter(isDeveloper).length, 0);
  await f.act('piCodingModel', { room, selection: { connection, model: 'two', url }, expected: selection });
  await f.send();
  await f.done();
  assert.match(receipt(f.requests.at(-1)).error, /Coding model request failed/);
  assert.doesNotMatch(JSON.stringify([f.requests, await f.act('piState', {})]), /sensitive-provider-text/);
  assert.equal(f.profileRoom().vaultApps.length, 0);
});

test('Saved provider routing applies only to the coding model and cannot follow a redirected endpoint', async t => {
  const f = await fixture(t);
  const { room } = f;
  const url = 'https://router.invalid/v1';
  const { connection } = await f.act('connect', { name: 'Router', url, provider: 'openrouter' });
  const { customModel } = await f.act('saveCustomModel', { name: 'Developer', connection, model: 'two',
    tuning: { route_order: ['preferred-provider'], allow_fallbacks: 'off', reasoning_effort: 'minimal' } });
  await f.act('roomToolOptions', { room, piWebApps: true });
  await f.act('piCodingModel', { room, selection: { connection, model: 'two', url, preset: customModel.id }, expected: null });
  f.script(body => isResult(body) ? reply : isDeveloper(body) ? submit : askPi());
  await f.send();
  await f.done();
  assert.deepEqual(f.requests[1].provider, { order: ['preferred-provider'], allow_fallbacks: false });
  assert.deepEqual(f.requests[1].reasoning, { effort: 'minimal' });
  assert.equal(f.requests.at(-1).provider, undefined);
  await f.act('editConnection', { id: connection, name: 'Router', url: 'https://changed.invalid/v1' });
  await f.send();
  await f.done();
  assert.match(receipt(f.requests.at(-1)).error, /Coding model unavailable/);
  assert.equal(f.requests.filter(isDeveloper).length, 2);
});

test('A settings change cannot redirect a pending request or commit an unfinished build', async t => {
  const f = await fixture(t);
  const { room } = f;
  const selection = { connection: f.profile.connection, model: 'two', url: f.core().state().connections[0].url };
  await f.act('roomToolOptions', { room, piWebApps: true });
  f.script(async body => {
    if (isResult(body)) return reply;
    await f.act('piCodingModel', { room, selection, expected: null });
    return askPi();
  });
  await f.send();
  await f.done();
  assert.match(receipt(f.requests.at(-1)).error, /coding model changed/);
  assert.equal(f.requests.filter(isDeveloper).length, 0);

  f.script(async body => {
    if (!isDeveloper(body)) return isResult(body) ? reply : askPi();
    if (!isResult(body)) return submit;
    await f.act('piCodingModel', { room, selection: null, expected: selection });
    return reply;
  });
  await f.send();
  await f.done();
  assert.match(receipt(f.requests.at(-1)).error, /coding model changed/);
  assert.equal(f.profileRoom().vaultApps.length, 0);
  assert.equal(f.thread().piProposals?.length || 0, 0);
});

async function localModels(t, sameEndpoint = false) {
  const active = new Map([['a.invalid', 'chat'], ['b.invalid', 'developer']]);
  const order = [];
  let respond = () => reply;
  const fetcher = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    const loaded = active.get(hostname);
    if (pathname === '/v1/models') return Response.json({
      data: ['chat', 'developer'].map(id => ({ id, owned_by: 'llama-swap' })),
    });
    if (pathname === '/running') return Response.json({ running: [{ model: loaded, state: 'ready' }] });
    if (pathname.endsWith('/props')) return Response.json({ default_generation_settings: { n_ctx: 32768 } });
    const load = pathname.match(/^\/upstream\/([^/]+)\/$/);
    if (load) {
      order.push('load ' + load[1]);
      active.set(hostname, load[1]);
      return new Response(null, { status: 204 });
    }
    if (pathname !== '/v1/chat/completions') throw Error('Unexpected request ' + pathname);
    const body = JSON.parse(init.body);
    order.push([hostname, body.model, loaded, init.headers.Authorization]);
    const message = await respond(body, init.signal);
    return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
  };
  const core = createCore(':memory:', { fetcher });
  t.after(() => core.close());
  const act = (type, p) => core.action(type, p);
  const connect = async (name, model) => {
    const url = 'http://' + name + '.invalid/v1';
    const { connection } = await act('connect', { name, url, provider: 'llamacpp', key: 'key-' + name });
    return { connection, model, url };
  };
  const chatModel = await connect('a', 'chat');
  const coder = sameEndpoint ? { ...chatModel, model: 'developer' } : await connect('b', 'developer');
  const { id: chat, room } = core.state().chats[0];
  await act('roomToolOptions', { room, piWebApps: true });
  await act('piCodingModel', { room, selection: coder, expected: null });
  const send = (id = chat, selection = chatModel) => {
    const { leaf, contextId } = core.thread(id).chat;
    return act('generate', { chat: id, text: 'Build it', leaf, contextId,
      profile: { ...selection, context: 32768, reserve: 256, provider: 'llamacpp' } });
  };
  const done = () => eventually(() => core.state().jobs.every(j => j.status !== 'running'));
  const delegated = async () => (await act('piState', {})).sessions.find(s => s.latestJob?.targetRoom === room)?.latestJob;
  return { core, act, chat, room, coder, chatModel, order, send, done, delegated, script: fn => { respond = fn; } };
}

test('A single llama-swap slot warms the coding base, then the original chat base', async t => {
  const f = await localModels(t, true);
  f.script(body => isResult(body) ? reply : isDeveloper(body) ? submit : askPi());
  await f.send();
  await f.done();
  const a = model => ['a.invalid', model, model, 'Bearer key-a'];
  assert.deepEqual(f.order, [a('chat'), 'load developer', a('developer'), a('developer'), 'load chat', a('chat')]);
  assert.equal((await f.delegated()).status, 'done');
});

test('Two characters can delegate in opposite directions across local endpoints without deadlock', async t => {
  const f = await localModels(t);
  const { id: other, room } = f.core.state().chats.find(ch => ch.room !== f.room);
  await f.act('roomToolOptions', { room, piWebApps: true });
  await f.act('piCodingModel', { room, selection: f.chatModel, expected: null });
  const gate = Promise.withResolvers();
  let chats = 0;
  f.script(async body => {
    if (isResult(body)) return reply;
    if (isDeveloper(body)) return submit;
    if (++chats === 2) gate.resolve();
    await gate.promise;
    return askPi();
  });
  await Promise.all([f.send(), f.send(other, f.coder)]);
  await f.done();
  assert.equal(f.order.length, 8);
  for (const [host, model, loaded, auth] of f.order) {
    assert.equal(model, loaded);
    assert.equal(auth, host === 'a.invalid' ? 'Bearer key-a' : 'Bearer key-b');
  }
  for (const id of [other, f.chat]) assert.equal(f.core.thread(id).piProposals[0].status, 'applied');
});

test('Chat Stop cancels queued and running coding requests and leaves both endpoints reusable', async t => {
  const f = await localModels(t);
  const stopped = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  f.script((body, signal) => body.model === 'developer' ? stopped(signal) : askPi());
  const blocker = await f.act('piSend', { ...f.coder, text: 'Occupy the coding endpoint.', provider: 'llamacpp' });
  await eventually(() => f.order.length);
  const queued = await f.send();
  await eventually(async () => (await f.delegated())?.status === 'queued');
  await f.act('stop', { job: queued.job });
  assert.equal((await f.delegated()).status, 'cancelled');
  assert.equal(f.order.length, 2);
  await f.act('piStop', blocker);
  const running = await f.send();
  await eventually(() => f.order.length === 4);
  await f.act('stop', { job: running.job });
  assert.equal((await f.delegated()).status, 'cancelled');
  assert.equal(f.core.thread(f.chat).piProposals?.length || 0, 0);
  f.script(body => isResult(body) ? reply : isDeveloper(body) ? submit : askPi());
  await f.send();
  await f.done();
  assert.equal((await f.delegated()).status, 'done');
});
