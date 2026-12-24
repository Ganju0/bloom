import test from 'node:test';
import { discover } from '../server/inference.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCore } from '../server/core.mjs';
import { parameters, providerName } from '../server/providers.mjs';
import { budgetStatus } from '../server/prompt.mjs';

const model = 'studio/model:latest';
const catalog = (ids) => Response.json({ data: ids.map((id) => ({ id })) });
const params = {
  temperature: 0,
  top_p: 0.8,
  max_tokens: 512,
  seed: 0,
  top_k: 40,
  min_p: 0.03,
  repeat_penalty: 1.1,
  presence_penalty: 0,
  frequency_penalty: 0.2,
  dry_multiplier: 0.3,
  nsigma: 1.5,
  reasoning_budget: 30,
  chat_template_kwargs: { enable_thinking: false, ignored: true },
  unknown: 9,
  prompt: 'not part of this request',
};

function setup(t, discover = () => catalog([model]), file = ':memory:') {
  const requests = [];
  const core = createCore(file, {
    fetcher: async (url, options) => {
      if (url.endsWith('/models')) return discover(url);
      if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
      requests.push({ url, body: JSON.parse(options.body) });
      return Response.json({ choices: [{ text: 'Hello' }] });
    },
  });
  t.after(() => core.close());
  const chat = core.state().chats[0].id;
  const connect = (provider) =>
    core.action('connect', {
      name: provider,
      provider,
      url: 'https://' + provider + '.invalid/v1',
      key: 'private-key',
    });
  const generate = (choice, mode = 'send') =>
    core.action('generate', {
      chat,
      mode,
      leaf: core.thread(chat).chat.leaf,
      text: 'Coffee?',
      profile: { ...choice, context: 16000, reserve: 512, params },
    });
  const send = async (choice, mode) => {
    await generate(choice, mode);
    // The fixture returns immediately, but the completion and checkpoint are asynchronous.
    await new Promise((resolve) => setImmediate(resolve));
    const turn = core.thread(chat).turns.at(-1);
    const { body, url } = requests.at(-1);
    const { model: requested, messages, prompt, stream, stream_options, tools, tool_choice, ...sent } = body;
    assert.equal(requested, choice.model);
    if (mode === 'continue') assert.ok(prompt.endsWith('Hello'));
    else assert.equal(prompt, undefined);
    assert.deepEqual(JSON.parse(turn.stats).params, sent);
    assert.equal(
      url,
      'https://' +
        choice.provider +
        '.invalid/v1/' +
        (mode === 'continue' ? 'completions' : 'chat/completions'),
    );
    return sent;
  };
  return { core, chat, connect, send, generate, requests };
}

test('all samplers pass through while preserving provider wire renames, including zero and false', async (t) => {
  const { core, connect, send } = setup(t);
  const allBase = {
    temperature: 0,
    top_p: 0.8,
    max_tokens: 512,
    presence_penalty: 0,
    frequency_penalty: 0.2,
    seed: 0,
    top_k: 40,
    min_p: 0.03,
    dry_multiplier: 0.3,
    nsigma: 1.5,
  };
  const template = { chat_template_kwargs: { enable_thinking: false } };
  const { max_tokens, ...allNoMax } = allBase;
  const expected = {
    compatible: { ...allBase, ...template, repeat_penalty: 1.1 },
    openai: { ...allNoMax, ...template, max_completion_tokens: max_tokens, repeat_penalty: 1.1 },
    ollama: { ...allBase, repeat_penalty: 1.1, reasoning_effort: 'none' },
    openrouter: { ...allBase, repetition_penalty: 1.1, reasoning: { enabled: false } },
    vllm: { ...allBase, ...template, repetition_penalty: 1.1 },
    sglang: { ...allBase, ...template, repetition_penalty: 1.1 },
    tabbyapi: { ...allBase, ...template, repetition_penalty: 1.1 },
    llamacpp: {
      ...allBase,
      ...template,
      repeat_penalty: 1.1,
      top_n_sigma: 1.5,
    },
    koboldcpp: {
      ...allBase,
      ...template,
      rep_pen: 1.1,
    },
  };
  delete expected.llamacpp.nsigma;
  for (const [provider, fields] of Object.entries(expected)) {
    assert.deepEqual(await send(await connect(provider)), fields, provider);
  }
  assert.doesNotMatch(JSON.stringify(core.state()), /private-key/);
  await assert.rejects(connect('unknown'), /provider/i);
});

test('thinking budgets use the provider field and never accompany a raw continuation', () => {
  const values = { reasoning_budget: 512, reasoning_budget_message: 'Wrap up' };
  const expected = {
    tabbyapi: { reasoning_budget_tokens: 512, reasoning_budget_message: 'Wrap up' },
    llamacpp: { reasoning_budget_tokens: 512, reasoning_budget_message: 'Wrap up' },
    vllm: { thinking_token_budget: 512, reasoning_budget_message: 'Wrap up' },
    koboldcpp: { thinking_budget_tokens: 512, reasoning_budget_message: 'Wrap up' },
    openrouter: { reasoning: { max_tokens: 512 }, reasoning_budget_message: 'Wrap up' },
    custom: values,
  };
  for (const [engine, fields] of Object.entries(expected)) {
    assert.deepEqual(parameters(engine, values), fields, engine);
    assert.deepEqual(parameters(engine, values, true), {}, engine);
  }
});

test('neutral sampling and old presets respect provider limits', () => {
  const neutral = { temperature: 1, top_k: 0, top_p: 1, min_p: 0 };
  assert.deepEqual(parameters('sglang', neutral), { ...neutral, top_k: -1 });
  for (const engine of ['vllm', 'sglang'])
    assert.deepEqual(parameters(engine, { top_p: 0, repeat_penalty: 0 }), {});
  assert.deepEqual(parameters('tabbyapi', { presence_penalty: -1, frequency_penalty: -0.5 }), {});
});

test('raw continuation omits chat-only options and uses the completions reply limit', async (t) => {
  const { connect, send } = setup(t);
  for (const provider of ['openai', 'tabbyapi', 'llamacpp']) {
    const choice = await connect(provider);
    await send(choice);
    const raw = await send(choice, 'continue');
    assert.equal(raw.max_tokens, 512);
    assert.equal(raw.max_completion_tokens, undefined);
    assert.equal(raw.chat_template_kwargs, undefined);
    assert.equal(raw.reasoning_budget_tokens, undefined);
  }
});

test('changing a legacy API keeps its models and key, persists the provider and rejects stale sends', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-providers-'));
  const file = join(dir, 'test.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE connections(id TEXT PRIMARY KEY,name TEXT,url TEXT,key TEXT,models TEXT)');
  db.prepare('INSERT INTO connections VALUES(?,?,?,?,?)').run(
    'old',
    'Local',
    'https://custom.invalid/v1',
    'private-key',
    JSON.stringify([model]),
  );
  db.close();
  const { core, generate, requests, chat, send } = setup(t, undefined, file);
  const previous = { connection: 'old', model, provider: 'custom' };
  assert.equal(core.state().connections[0].provider, 'custom');
  assert.equal((await send(previous)).nsigma, 1.5);
  const before = core.thread(chat);
  await core.action('provider', { id: 'old', provider: 'openai' });
  await assert.rejects(generate(previous), /provider changed/);
  await assert.rejects(generate({ connection: 'old', model }), /provider changed/);
  assert.equal(requests.length, 1);
  assert.deepEqual(core.thread(chat), before);
  await assert.rejects(core.action('provider', { id: 'old', provider: 'constructor' }), /provider/);
  const reopened = createCore(file);
  assert.deepEqual(reopened.state().connections, [
    {
      id: 'old',
      name: 'Local',
      url: 'https://custom.invalid/v1',
      models: [model],
      provider: 'openai',
      hasKey: true,
    },
  ]);
  await reopened.close();
  const check = new DatabaseSync(file);
  assert.equal(check.prepare('SELECT key FROM connections').get().key, 'private-key');
  await core.action('disconnect', { id: 'old' });
  assert.equal(check.prepare('SELECT * FROM connection_providers').get(), undefined);
  check.close();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
});

test('a delayed refresh cannot resurrect missing models or redirect a stale send', async (t) => {
  let discover = () => catalog([model]);
  const { core, connect, generate, chat, requests } = setup(t, () => discover());
  const choice = await connect('vllm');
  await connect('openai');
  const refresh = () => core.action('refresh', { id: choice.connection });
  let finish;
  discover = () => new Promise((resolve) => (finish = resolve));
  const old = refresh();
  discover = () => catalog(['replacement']);
  await refresh();
  finish(catalog([model]));
  await old;
  const available = () => core.state().connections.find((c) => c.id === choice.connection).models;
  assert.deepEqual(available(), ['replacement']);
  discover = () => Response.json({ message: 'Unexpected response' });
  await assert.rejects(refresh(), /model/i);
  assert.deepEqual(available(), ['replacement']);
  discover = () => catalog([]);
  await refresh();
  assert.deepEqual(available(), []);
  const before = core.thread(chat);
  await assert.rejects(generate(choice), /available model/);
  assert.deepEqual(core.thread(chat), before);
  assert.deepEqual(requests, []);
});

test('OpenRouter resolves zero, explicit thinking and inherited budgets consistently', () => {
  const settings = (thinking, reasoning_budget, continuing = false) =>
    parameters(
      'openrouter',
      {
        chat_template_kwargs: { enable_thinking: thinking },
        reasoning_budget,
      },
      continuing,
    );
  assert.deepEqual(settings(true, 0), { reasoning: { enabled: false } });
  assert.deepEqual(settings(undefined, 0), { reasoning: { enabled: false } });
  assert.deepEqual(settings(true, undefined), { reasoning: { enabled: true } });
  assert.deepEqual(settings(true, -1), { reasoning: { enabled: true } });
  assert.deepEqual(settings(true, 128), { reasoning: { max_tokens: 128 } });
  assert.deepEqual(settings(false, 128), { reasoning: { enabled: false } });
  assert.deepEqual(settings(undefined, undefined), {});
  assert.deepEqual(settings(true, 0, true), {});
  assert.deepEqual(parameters('llamacpp', { reasoning_budget: 0 }), { reasoning_budget_tokens: 0 });
});

test('discovery accepts only usable model limits and prefers matching local runtime data', async () => {
  const base = { url: 'https://local.invalid/v1', provider: 'compatible' };
  const data = [
    { id: model, context_length: 64000 },
    { id: model, max_model_len: '32768' },
    { id: '__proto__', top_provider: { context_length: 4096 } },
    {
      id: 'unknown',
      n_ctx: -2,
      context_length: 0,
      max_model_len: 1.2,
      context_window: '8k',
      meta: { n_ctx_train: 128000 },
      max_tokens: 512,
    },
  ];
  const paths = [];
  const run = (connection, rows, status) =>
    discover(async (url, options) => {
      paths.push(url);
      if (url.endsWith('/models')) return Response.json({ data: rows });
      assert.equal(options.redirect, 'error');
      return Response.json(status);
    }, connection);
  const result = await run(base, data);
  assert.deepEqual(result.limits, { [model]: 32768, ['__proto__']: 4096 });
  assert.deepEqual(paths, [base.url + '/models']);
  const llama = { ...base, provider: 'llamacpp' };
  const status = { model_alias: model, default_generation_settings: { n_ctx: 2048 } };
  assert.deepEqual((await run(llama, data.slice(0, 1), status)).limits, { [model]: 2048 });
  assert.equal(paths.at(-1), 'https://local.invalid/props');
  assert.deepEqual((await run(llama, data.slice(0, 1), { ...status, model_alias: 'other' })).limits, {
    [model]: 64000,
  });
  assert.deepEqual(
    (
      await run({ ...base, provider: 'ollama' }, data, {
        models: [
          { name: model, context_length: 8192 },
          { name: 'other', context_length: 4096 },
        ],
      })
    ).limits,
    { ...result.limits, [model]: 8192 },
  );
  assert.equal(paths.at(-1), 'https://local.invalid/api/ps');
  await run({ ...llama, url: 'https://local.invalid/proxy/v1' }, data.slice(0, 1), status);
  assert.equal(paths.at(-1), 'https://local.invalid/proxy/v1/models');
});

test('limits persist per API and stale Auto requests cannot mutate a branch', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-limits-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'db');
  let fields = { max_model_len: 8192 };
  const { core, connect, chat, requests } = setup(
    t,
    () => Response.json({ data: [{ id: model, ...fields }] }),
    file,
  );
  const choice = await connect('vllm');
  fields = { context_length: 4096 };
  const second = await connect('compatible');
  const other = setup(t, undefined, file).core;
  const limits = (id) => other.state().connections.find((c) => c.id === id).limits;
  assert.deepEqual(limits(choice.connection), { [model]: 8192 });
  assert.deepEqual(limits(second.connection), { [model]: 4096 });
  const profile = { ...choice, context: 8192, autoContext: true, reserve: 512, params: {} };
  const before = core.thread(chat);
  const send = () =>
    core.action('generate', {
      chat,
      mode: 'send',
      leaf: core.thread(chat).chat.leaf,
      text: 'Tea?',
      profile,
    });
  fields = {};
  await core.action('refresh', { id: choice.connection });
  assert.equal(limits(choice.connection), undefined);
  await assert.rejects(send(), /context limit changed/);
  assert.deepEqual(core.thread(chat), before);
  assert.equal(requests.length, 0);
  profile.context = 16384;
  await send();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(other.thread(chat).runs[0].settings.contextSource, 'fallback');
  profile.autoContext = false;
  profile.context = 10000;
  await send();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(other.thread(chat).runs[0].settings.contextSource, 'manual');
  await core.action('provider', { id: second.connection, provider: 'ollama' });
  assert.equal(limits(second.connection), undefined);
});

test('reported wire metadata is preserved on the connection without stripping configured samplers', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-capabilities-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'db');
  let allowed = ['temperature', 'repetition_penalty', 'reasoning', 'unknown'];
  const { core, connect, send } = setup(
    t,
    (url) =>
      Response.json({
        data: [
          { id: model, supported_parameters: url.includes('openrouter') ? allowed : undefined },
          { id: 'z-other', supported_parameters: [] },
        ],
      }),
    file,
  );
  const choice = await connect('openrouter');
  const second = await connect('vllm');
  const sent = await send(choice);
  assert.equal(sent.temperature, 0);
  assert.equal(sent.max_tokens, 512);
  assert.equal(sent.repetition_penalty, 1.1);
  assert.equal(sent.min_p, 0.03);
  assert.deepEqual(sent.reasoning, { enabled: false });
  assert.equal((await send(second)).top_k, 40);
  allowed = ['top_p'];
  await core.action('refresh', { id: choice.connection });
  const reopened = createCore(file);
  t.after(() => reopened.close());
  const connection = () => reopened.state().connections.find((c) => c.id === choice.connection);
  assert.deepEqual(connection().capabilities[model], ['top_p']);
  await reopened.action('provider', { id: choice.connection, provider: 'llamacpp' });
  assert.equal(connection().capabilities, undefined);
});

test('structured sampler fields are bounded, translated and omitted when unset', () => {
  const values = {
    stop: ['end', '\n', 'end'],
    repeat_last_n: 0,
    cache_prompt: false,
    dynatemp_range: 0.3,
    mirostat: 2,
    mirostat_tau: 5,
    grammar: 'root ::= "ok"',
    samplers: ['top_k', 'temperature'],
    dry_sequence_breakers: ['\n'],
    chat_template: '{{ messages }}',
    template_values: { style: 'brief', enable_thinking: true },
    chat_template_kwargs: { enable_thinking: false },
    reasoning_effort: 'high',
    route_order: ['one', 'two'],
    allow_fallbacks: false,
    api_key: 'no',
  };
  const stop = ['end', '\n'];
  const llamaOut = parameters('llamacpp', values);
  assert.deepEqual(llamaOut.stop, stop);
  assert.equal(llamaOut.repeat_last_n, 0);
  assert.equal(llamaOut.cache_prompt, false);
  assert.equal(llamaOut.dynatemp_range, 0.3);
  assert.equal(llamaOut.mirostat, 2);
  assert.equal(llamaOut.mirostat_tau, 5);
  assert.equal(llamaOut.grammar, values.grammar);
  assert.deepEqual(llamaOut.samplers, values.samplers);
  assert.deepEqual(llamaOut.dry_sequence_breakers, ['\n']);
  assert.deepEqual(llamaOut.chat_template_kwargs, { style: 'brief', enable_thinking: false });
  assert.equal(llamaOut.api_key, undefined);
  const orOut = parameters('openrouter', values);
  assert.deepEqual(orOut.reasoning, { enabled: false });
  assert.deepEqual(orOut.provider, { order: ['one', 'two'], allow_fallbacks: false });
  assert.equal(parameters('openai', values).reasoning_effort, 'high');
  assert.equal(parameters('vllm', values).chat_template, values.chat_template);
  assert.equal(parameters('vllm', values, true).chat_template, undefined);
  assert.deepEqual(parameters('vllm', values, true).stop, stop);
  assert.deepEqual(
    parameters('llamacpp', {
      samplers: ['unknown'],
      cache_prompt: 'yes',
      stop: [],
      mirostat: 0,
      mirostat_tau: 5,
    }),
    { mirostat: 0 },
  );
  assert.deepEqual(parameters('openrouter', { reasoning_effort: 'low', reasoning_budget: 128 }), {
    reasoning: { max_tokens: 128 },
  });
});

test('title and summary jobs do not inherit chat-specific template or output constraints', async (t) => {
  const { core, chat, connect, send, requests } = setup(t);
  const choice = await connect('custom');
  await send(choice);
  await send(choice);
  for (const mode of ['summary', 'title']) {
    const { leaf, contextId } = core.thread(chat).chat;
    await core.action('generate', {
      mode,
      chat,
      leaf,
      contextId,
      profile: {
        ...choice,
        context: 16384,
        reserve: 512,
        params: {
          temperature: 0.7,
          chat_template_kwargs: { enable_thinking: false },
          template_values: { style: 'secret' },
          chat_template: 'secret',
          grammar: 'secret',
          stop: ['secret'],
        },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    const { body } = requests.at(-1);
    assert.equal(body.temperature, 0.7);
    assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
    assert.doesNotMatch(JSON.stringify(body), /secret/);
  }
});

test('auto reply limit omits max_tokens for chat, continuations and summaries while capping titles', async (t) => {
  const { core, chat, connect, requests } = setup(t);
  const choice = await connect('openai');
  const sendAuto = async (mode, extra = {}) => {
    const { leaf, contextId } = core.thread(chat).chat;
    await core.action('generate', {
      mode,
      chat,
      leaf,
      contextId,
      profile: { ...choice, context: 16384, reserve: 0, params: { temperature: 0.7 } },
      ...extra,
    });
    await new Promise((resolve) => setImmediate(resolve));
    return requests.at(-1).body;
  };
  const reply = await sendAuto('send', { text: 'First turn' });
  assert.equal(reply.max_tokens, undefined);
  assert.equal(reply.max_completion_tokens, undefined);
  assert.equal(reply.temperature, 0.7);
  assert.equal(core.thread(chat).runs[0].settings.reserve, 0);
  assert.equal(core.thread(chat).runs[0].settings.params.max_completion_tokens, undefined);
  const cont = await sendAuto('continue', { turn: core.thread(chat).chat.leaf });
  assert.equal(cont.max_tokens, undefined);
  assert.equal(cont.max_completion_tokens, undefined);
  await sendAuto('send', { text: 'Second turn' });
  const recap = await sendAuto('summary');
  assert.equal(recap.max_tokens, undefined);
  assert.equal(recap.max_completion_tokens, undefined);
  const title = await sendAuto('title');
  assert.equal(title.max_completion_tokens, 512);
  assert.equal(budgetStatus({ context: 1000, input: 849, reserve: 0, trimmed: 0 }).warning, '');
  assert.equal(budgetStatus({ context: 1000, input: 850, reserve: 0, trimmed: 0 }).warning, 'near');
  assert.equal(budgetStatus({ context: 1000, input: 1000, reserve: 0, trimmed: 0 }).warning, 'over');
});

test('llama-swap detects loaded model limits without loading unloaded models and learns new limits after swaps', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-swap-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let ready = ['tabby-model'];
  let catalogModels = ['tabby-model', 'vllm-model', 'unloaded-model'];
  const upstreamCalls = [];
  const fetcher = async (url) => {
    if (url.endsWith('/v1/models') && !url.includes('/upstream/'))
      return Response.json({
        data: catalogModels.map((id) => ({
          id,
          owned_by: 'llama-swap',
          meta: { llamaswap: { type: 'model' } },
          status: { value: ready.includes(id) ? 'loaded' : 'unloaded' },
        })),
      });
    if (url.endsWith('/running'))
      return Response.json({ running: ready.map((model) => ({ model, state: 'ready' })) });
    if (url.includes('/upstream/')) {
      upstreamCalls.push(url);
      if (url.endsWith('/upstream/tabby-model/props'))
        return Response.json({ default_generation_settings: { n_ctx: 204800 } });
      if (url.endsWith('/upstream/vllm-model/props')) return new Response('not found', { status: 404 });
      if (url.endsWith('/upstream/vllm-model/v1/models'))
        return Response.json({ data: [{ id: 'vllm-upstream', max_model_len: 131072 }] });
      return new Response('not found', { status: 404 });
    }
    if (url.endsWith('/chat/completions')) {
      ready = ['vllm-model'];
      return Response.json({ choices: [{ message: { content: 'Loaded!' }, finish_reason: 'stop' }] });
    }
    return new Response('not found', { status: 404 });
  };
  const core = createCore(join(directory, 'db'), { fetcher });
  t.after(() => core.close());
  const conn = await core.action('connect', {
    name: 'Swap',
    url: 'http://127.0.0.1:8888/v1',
    provider: 'custom',
  });
  const limits = () => core.state().connections.find((c) => c.id === conn.connection)?.limits;
  assert.deepEqual(limits(), { 'tabby-model': 204800 });
  assert.ok(!upstreamCalls.some((u) => u.includes('unloaded-model') || u.includes('vllm-model')));
  // Generating against an unloaded model loads it in llama-swap and learns its context automatically.
  const chat = core.state().chats[0].id;
  await core.action('generate', {
    mode: 'send',
    chat,
    leaf: core.thread(chat).chat.leaf,
    text: 'Hello vLLM',
    profile: {
      connection: conn.connection,
      model: 'vllm-model',
      provider: 'custom',
      context: 16384,
      autoContext: true,
      reserve: 0,
      params: {},
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(limits(), { 'tabby-model': 204800, 'vllm-model': 131072 });
  // Refresh preserves limits for currently unloaded models and drops removed models.
  catalogModels = ['tabby-model', 'vllm-model'];
  await core.action('refresh', { id: conn.connection });
  assert.deepEqual(limits(), { 'tabby-model': 204800, 'vllm-model': 131072 });
  // Selecting a ready llama-swap model probes its live limit without touching unloaded models.
  ready = ['vllm-model'];
  const callsBefore = upstreamCalls.length;
  assert.deepEqual(await core.action('probe', { id: conn.connection, model: 'tabby-model' }), {});
  assert.equal(upstreamCalls.length, callsBefore);
  assert.deepEqual(await core.action('probe', { id: conn.connection, model: 'vllm-model' }), {
    limit: 131072,
  });
  // Direct TabbyAPI /v1/models uses meta.n_ctx and ignores training-only n_ctx_train.
  const direct = await discover(
    async () =>
      Response.json({
        data: [
          { id: 'loaded', meta: { n_ctx: 65536, n_ctx_train: 1048576 } },
          { id: 'unloaded', meta: { n_ctx: null, n_ctx_train: 1048576 } },
        ],
      }),
    { url: 'http://127.0.0.1:5000/v1', provider: 'tabbyapi', key: '' },
  );
  assert.deepEqual(direct.limits, { loaded: 65536 });
});
test('providerName resolves known IDs and preserves raw connection labels safely', () => {
  assert.equal(providerName('openai'), 'OpenAI');
  assert.equal(providerName('Aes'), 'Aes');
  assert.equal(providerName('Local models'), 'Local models');
  assert.equal(providerName('constructor'), 'constructor');
  assert.equal(providerName(null, 'Previous API'), 'Previous API');
  assert.equal(providerName('', 'Previous API'), 'Previous API');
});
