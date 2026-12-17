import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { commandEngine } from '../server/engines.mjs';
import { modelProvider } from '../server/providers.mjs';
import { discover } from '../server/inference.mjs';

test('auto recognises launchers and canonical API bases, never arbitrary arguments or aliases', () => {
  for (const [cmd, id] of [
    ['env CUDA_VISIBLE_DEVICES=0 /opt/bin/llama-server -m vllm.gguf', 'llamacpp'],
    ['/opt/TabbyAPI/llamaswap-run.sh --port 9000', 'tabbyapi'],
    ['/opt/venv/bin/python3 -m vllm.entrypoints.openai.api_server --model /tmp/TabbyAPI', 'vllm'],
    ['python -m sglang.launch_server', 'sglang'],
    ['"C:\\Program Files\\KoboldCpp\\koboldcpp.exe" -m llama.cpp.gguf', 'koboldcpp'],
    ['/usr/bin/ollama serve', 'ollama'],
    ['unknown --model /tmp/llama.cpp/vllm --key tabbyapi', undefined],
    ['python run.py --engine sglang', undefined],
    [null, undefined],
  ])
    assert.equal(commandEngine(cmd), id, cmd);
  const automatic = (url) => modelProvider({ provider: 'auto', url }, 'llama-server');
  assert.equal(automatic('https://api.openai.com/v1'), 'openai');
  assert.equal(automatic('https://openrouter.ai/api/v1'), 'openrouter');
  assert.equal(automatic('https://openrouter.ai.invalid/api/v1'), 'compatible');
  assert.equal(automatic('http://unknown.invalid/v1'), 'compatible');
  assert.equal(modelProvider({ provider: 'llamacpp', engines: { x: 'vllm' } }, 'x'), 'llamacpp');
});

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-detection-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'db');
  const calls = [],
    requests = [];
  const state = {
    models: ['A', 'B', 'cold'],
    running: [
      { model: 'A', state: 'ready', cmd: 'llama-server --api-key private-token' },
      { model: 'B', state: 'ready', cmd: 'vllm serve Other' },
      { model: 'cold', state: 'starting', cmd: 'sglang' },
    ],
    fields: ['top_k', 'repeat_penalty', 'repetition_penalty', 'temperature', 'tools'],
    upstream: ['repeat_penalty', 'temperature', 'seed'],
    wait: null,
  };
  const fetcher = async (url, options) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === '/v1/models')
      return Response.json({
        data: state.models.map((id) => ({
          id,
          owned_by: 'llama-swap',
          supported_parameters: state.fields,
        })),
      });
    if (path === '/running') {
      const res = Response.json({ running: state.running });
      if (state.wait) await state.wait;
      return res;
    }
    if (path.endsWith('/props'))
      return Response.json({ default_generation_settings: { n_ctx: 8192 } });
    if (state.offline && path.endsWith('/v1/models')) return new Response(null, { status: 503 });
    if (path.endsWith('/v1/models'))
      return Response.json({
        data: [
          { id: 'unrelated', supported_parameters: [] },
          { id: 'A', supported_parameters: state.upstream },
        ],
      });
    if (path === '/v1/chat/completions') {
      requests.push(JSON.parse(options.body));
      return Response.json({ choices: [{ message: { content: 'Ready.' } }] });
    }
    throw Error(path);
  };
  const core = createCore(file, { fetcher });
  t.after(() => core.close());
  const connect = async (provider = 'auto') =>
    (
      await core.action('connect', {
        url: 'http://router.invalid/v1',
        provider,
        name: 'Test',
        key: 'private-token',
      })
    ).connection;
  const connection = () => core.state().connections[0];
  return { core, connect, connection, file, state, requests, calls };
}

test('one router can translate two engines and intersect upstream restrictions for both chat and comparison', async (t) => {
  const { core, connect, connection, state, requests, calls } = fixture(t);
  const id = await connect();
  assert.deepEqual(connection().engines, { A: 'llamacpp', B: 'vllm' });
  assert.deepEqual(connection().capabilities.A, ['repeat_penalty', 'temperature']);
  assert.deepEqual(connection().capabilities.B, state.fields);
  assert.ok(!JSON.stringify(connection()).includes('private-token'));
  assert.ok(!calls.some((path) => path.includes('cold')));
  const chat = core.state().chats[0].id;
  const { leaf, contextId } = core.thread(chat).chat;
  const profile = (model) => ({
    connection: id,
    model,
    provider: modelProvider(connection(), model),
    context: 8192,
    reserve: 100,
    params: { repeat_penalty: 1.07, top_k: 5, temperature: 0.25, seed: 100 },
  });
  const profiles = ['A', 'B'].map(profile);
  await core.action('compare', { chat, leaf, contextId, text: 'Shared input', profiles });
  for (let n = 0; n < 100 && core.thread(chat).comparison.status === 'running'; n++)
    await new Promise((r) => setTimeout(r, 5));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].repeat_penalty, 1.07);
  assert.equal(requests[0].seed, undefined);
  assert.equal(requests[0].top_k, undefined);
  assert.equal(requests[1].repetition_penalty, 1.07);
  assert.equal(requests[1].top_k, 5);
  assert.deepEqual(
    core
      .thread(chat)
      .runs.map((r) => r.settings.provider)
      .sort(),
    ['llamacpp', 'vllm'],
  );
  const before = core.thread(chat).chat.leaf;
  state.running = [{ model: 'A', state: 'ready', cmd: 'vllm serve --model example' }];
  state.upstream = ['repetition_penalty'];
  await core.action('probe', { id, model: 'A' });
  await assert.rejects(
    core.action('generate', { chat, leaf: before, profile: profiles[0], text: 'Stale' }),
    /provider changed/,
  );
  assert.equal(core.thread(chat).chat.leaf, before);
  await core.action('generate', { chat, leaf: before, profile: profile('A'), text: 'Hi' });
  await new Promise((r) => setImmediate(r));
  assert.equal(requests[2].repetition_penalty, 1.07);
  assert.equal(requests[2].temperature, undefined);
  assert.equal(requests[2].tools, undefined);
});

test('auto learns a ready model, persists exact IDs while cold and forgets removed models', async (t) => {
  const { core, connect, connection, state, calls, file } = fixture(t);
  const id = await connect();
  state.running = [{ model: 'cold', state: 'ready', cmd: 'python -m sglang.launch_server' }];
  await core.action('probe', { id, model: 'cold' });
  assert.equal(connection().engines.cold, 'sglang');
  state.running = [];
  await core.action('refresh', { id });
  const reopened = createCore(file);
  assert.equal(reopened.state().connections[0].engines.cold, 'sglang');
  await reopened.close();
  state.models = ['B'];
  await core.action('refresh', { id });
  assert.deepEqual(connection().engines, { B: 'vllm' });
  const total = calls.length;
  await core.action('probe', { id, model: 'cold' });
  assert.equal(calls.length, total);
  await core.action('disconnect', { id });
  assert.equal(core.state().connections.length, 0);
});

test('provider selection is explicit and a late discovery cannot undo a manual override', async (t) => {
  const { core, connect, connection, state, calls } = fixture(t);
  const id = await connect('tabbyapi');
  assert.equal(connection().engines, undefined);
  await core.action('provider', { id, provider: 'auto' });
  assert.equal(connection().engines.A, 'llamacpp');
  let release;
  state.wait = new Promise((r) => {
    release = r;
  });
  const total = calls.length;
  const a = core.action('probe', { id, model: 'A' });
  const b = core.action('probe', { id, model: 'A' });
  assert.equal(calls.length, total + 1);
  await core.action('provider', { id, provider: 'ollama' });
  release();
  await Promise.all([a, b]);
  assert.equal(connection().provider, 'ollama');
  assert.equal(connection().engines, undefined);
  assert.equal(connection().limits, undefined);
  assert.equal(connection().capabilities, undefined);
});

test('unrecognized and conflicting engine evidence falls back, prefixed APIs stay under their proxy', async () => {
  const seen = [];
  const fetcher = async (url) => {
    seen.push(url);
    if (url.endsWith('/running'))
      return Response.json({
        running: ['llama-server', 'vllm serve'].map((cmd) => ({
          model: 'same',
          cmd,
          state: 'ready',
        })),
      });
    return Response.json({ data: [{ id: 'same', owned_by: 'llama-swap', context_length: 8192 }] });
  };
  await discover(fetcher, { url: 'https://example.invalid/proxy/v1', provider: 'auto' });
  assert.deepEqual(seen, ['https://example.invalid/proxy/v1/models']);
  const d = await discover(fetcher, { url: 'https://example.invalid/v1', provider: 'auto' });
  assert.equal(d.runtime.same.engine, undefined);
});

test('a cold comparison keeps the frozen request when the first reply teaches Bloom its engine', async (t) => {
  const { core, connect, connection, state, requests } = fixture(t);
  const id = await connect();
  const { customModel } = await core.action('saveCustomModel', {
    name: 'Warm variant',
    connection: id,
    model: 'cold',
    tuning: { temperature: 0.75 },
  });
  state.running = [{ model: 'cold', state: 'ready', cmd: 'llama-server' }];
  const chat = core.state().chats[0].id;
  const { leaf, contextId } = core.thread(chat).chat;
  const profile = {
    connection: id,
    model: 'cold',
    provider: 'compatible',
    context: 8192,
    reserve: 128,
    params: { temperature: 0.3 },
  };
  await core.action('compare', {
    chat,
    leaf,
    contextId,
    text: 'Compare',
    profiles: [
      profile,
      {
        ...profile,
        preset: customModel.id,
        updated: customModel.updated,
        params: { temperature: 0.75, top_k: 7 },
      },
    ],
  });
  for (let n = 0; n < 100 && core.thread(chat).comparison.status === 'running'; n++)
    await new Promise((r) => setTimeout(r, 5));
  assert.equal(connection().engines.cold, 'llamacpp');
  assert.deepEqual(
    requests.map((r) => r.temperature),
    [0.3, 0.75],
  );
  assert.equal(requests[1].top_k, undefined);
});

test('a transient upstream outage preserves restrictions on the same engine', async (t) => {
  const { core, connect, connection, state } = fixture(t);
  const id = await connect();
  assert.equal(connection().capabilities.A.includes('tools'), false);
  state.offline = true;
  await core.action('probe', { id, model: 'A' });
  await core.action('refresh', { id });
  assert.deepEqual(connection().capabilities.A, ['repeat_penalty', 'temperature']);
  state.offline = false;
  state.upstream = [];
  await core.action('refresh', { id });
  assert.deepEqual(connection().capabilities.A, []);
});

test('a large ready catalog identifies every engine with bounded upstream requests', async (t) => {
  const { connect, connection, state, calls } = fixture(t);
  state.models = Array.from({ length: 100 }, (_, i) => 'ready-' + i);
  state.running = state.models.map((model) => ({
    model,
    state: 'ready',
    cmd: '/opt/bin/llama-server',
  }));
  await connect();
  assert.equal(Object.keys(connection().engines).length, 100);
  assert.equal(calls.filter((path) => path.endsWith('/props')).length, 8);
  assert.equal(
    calls.filter((path) => path.startsWith('/upstream/') && path.endsWith('/v1/models')).length,
    8,
  );
});
