import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { normalizeThinkingLevels, parameters, THINKING_LEVELS } from '../server/providers.mjs';
import { complete, discover, probeThinkingLevels } from '../server/inference.mjs';

function makeDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-thinking-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a vLLM stream preserves reasoning once even with an empty or duplicate alias', async () => {
  const chunks = [
    { reasoning_content: '', reasoning: 'First' },
    { reasoning_content: ' ', reasoning: '' },
    { reasoning_content: 'second', reasoning: 'second' },
    { content: 'Reply' },
  ];
  const stream = chunks.map(delta => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n').join('');
  let thought = '', body = '';
  await complete(
    async () => new Response(stream + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }),
    { url: 'http://example.invalid/v1' }, { model: 'qwen4', params: {} }, [], false, new AbortController().signal,
    (answer, reasoning) => { body += answer; thought += reasoning; },
  );
  assert.equal(thought, 'First second');
  assert.equal(body, 'Reply');
});

test('normalizeThinkingLevels keeps the endpoint’s distinct xhigh and max levels', () => {
  assert.deepEqual(THINKING_LEVELS, ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(
    normalizeThinkingLevels(['HIGH', 'xhigh', 'low', 'unknown', 'Minimal', 'low']),
    ['minimal', 'low', 'high', 'xhigh'],
  );
  assert.deepEqual(normalizeThinkingLevels(null), []);
});

test('parameters translates all named thinking levels and enforces budget mutual exclusivity', () => {
  for (const level of THINKING_LEVELS) {
    assert.deepEqual(parameters('openrouter', { reasoning_effort: level }), {
      reasoning: { effort: level },
    });
    assert.equal(parameters('openai', { reasoning_effort: level }).reasoning_effort, level);
    assert.equal(parameters('ollama', { reasoning_effort: level }).reasoning_effort, level);
    assert.equal(parameters('vllm', { reasoning_effort: level }).reasoning_effort, level);
    assert.equal(parameters('compatible', { reasoning_effort: level }).reasoning_effort, level);
  }
  // Mutual exclusivity: reasoning_budget > 0 overrides reasoning_effort
  assert.equal(
    parameters('openai', { reasoning_effort: 'high', reasoning_budget: 256 }).reasoning_effort,
    undefined,
  );
  assert.deepEqual(
    parameters('openrouter', { reasoning_effort: 'max', reasoning_budget: 512 }),
    { reasoning: { max_tokens: 512 } },
  );
  // Ollama thinking: false sends 'none' even if effort is set
  assert.equal(
    parameters('ollama', { chat_template_kwargs: { enable_thinking: false }, reasoning_effort: 'high' })
      .reasoning_effort,
    'none',
  );
});

test('passive /models discovery captures explicit levels and supported_parameters without probing completions', async (t) => {
  const dir = makeDir(t);
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.endsWith('/models')) {
      return Response.json({
        data: [
          { id: 'gemini-pro', reasoning_efforts: ['minimal', 'low', 'medium', 'high', 'max'] },
          { id: 'claude-sonnet', supported_reasoning_efforts: ['low', 'medium', 'high', 'xhigh'] },
          { id: 'router-model', supported_parameters: ['temperature', 'reasoning'] },
          { id: 'plain-model', supported_parameters: ['temperature'] },
        ],
      });
    }
    return new Response('unexpected', { status: 500 });
  };
  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  t.after(() => core.close());
  const conn = await core.action('connect', {
    url: 'https://endpoint.invalid/v1',
    name: 'Test API',
    provider: 'openrouter',
  });
  const state = core.state().connections.find((c) => c.id === conn.connection);
  assert.deepEqual(state.thinkingLevels['gemini-pro'].levels, ['minimal', 'low', 'medium', 'high', 'max']);
  assert.equal(state.thinkingLevels['gemini-pro'].source, 'discovered');
  assert.deepEqual(state.thinkingLevels['claude-sonnet'].levels, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(state.thinkingLevels['router-model'], undefined, 'parameter names do not establish valid values');
  assert.equal(state.thinkingLevels['plain-model'], undefined);
  assert.equal(calls.filter((u) => u.includes('/chat/completions')).length, 0);
});

test('probeThinkingLevels parses enum errors, probes accepted levels, and falls back cleanly on failure', async () => {
  // 1. Server returns enum list in 400 error body
  const enumFetcher = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'm-enum' }] });
    const body = JSON.parse(init.body);
    assert.equal(body.max_completion_tokens, 1);
    return new Response(
      JSON.stringify({
        error: { message: 'Invalid reasoning_effort: expected one of minimal, low, medium, high, max' },
      }),
      { status: 400 },
    );
  };
  const enumRes = await probeThinkingLevels(
    enumFetcher,
    { url: 'https://enum.invalid/v1', provider: 'openai', key: '' },
    'm-enum',
  );
  assert.equal(enumRes.source, 'probed');
  assert.deepEqual(enumRes.levels, ['minimal', 'low', 'medium', 'high', 'max']);

  // 2. Server accepts low/medium/high and rejects minimal/max
  const acceptFetcher = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'm-std' }] });
    const body = JSON.parse(init.body);
    if (['low', 'medium', 'high'].includes(body.reasoning_effort)) {
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    }
    return new Response('unsupported level', { status: 400 });
  };
  const acceptRes = await probeThinkingLevels(
    acceptFetcher,
    { url: 'https://std.invalid/v1', provider: 'compatible', key: '' },
    'm-std',
  );
  assert.equal(acceptRes.source, 'probed');
  assert.deepEqual(acceptRes.levels, ['low', 'medium', 'high']);

  // 3. Server rejects everything -> fallback with empty levels (Auto / On / Off only)
  const failFetcher = async (url) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'm-none' }] });
    return new Response('reasoning_effort is not supported for this model', { status: 400 });
  };
  const failRes = await probeThinkingLevels(
    failFetcher,
    { url: 'https://none.invalid/v1', provider: 'compatible', key: '' },
    'm-none',
  );
  assert.equal(failRes.source, 'fallback');
  assert.deepEqual(failRes.levels, []);
});

test('Qwen 4 behind llama-swap advertises xhigh via the vLLM error and can still turn thinking off', async () => {
  const fetcher = async (url, options) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'qwen4' }] });
    assert.equal(JSON.parse(options.body).reasoning_effort, 'medium');
    return Response.json({ error: {
      message: "unsupported reasoning_effort value: 'medium', expected one of ('xhigh', 'high', 'low', 'off')",
    } }, { status: 400 });
  };
  const connection = { url: 'http://example.invalid/v1', router: 'llama-swap', provider: 'custom' };
  const { levels } = await probeThinkingLevels(fetcher, connection, 'qwen4');
  assert.deepEqual(levels, ['low', 'high', 'xhigh']);
  for (const provider of ['custom', 'vllm']) {
    const params = { reasoning_effort: levels.at(-1) };
    assert.deepEqual(parameters(provider, params), { reasoning_effort: 'xhigh' });
    const off = { chat_template_kwargs: { enable_thinking: false } };
    assert.deepEqual(parameters(provider, { ...params, ...off }), off);
    assert.deepEqual(parameters(provider, params, true), {});
  }
});

test('probed and fallback thinking levels persist across restart and refresh, and reset on URL/provider change', async (t) => {
  const dir = makeDir(t);
  let mode = 'accept';
  const fetcher = async (url, init) => {
    if (url.endsWith('/models')) {
      return Response.json({ data: [{ id: 'model-a', supported_parameters: ['reasoning_effort'] }, { id: 'model-b', supported_parameters: ['reasoning'] }] });
    }
    const body = JSON.parse(init.body);
    if (mode === 'accept' && body.model === 'model-a' && ['low', 'high'].includes(body.reasoning_effort)) {
      return Response.json({ choices: [{ message: { content: '.' } }] });
    }
    if (body.model === 'model-a') return new Response('invalid value for reasoning_effort', { status: 400 });
    return new Response('reasoning_effort is not supported', { status: 400 });
  };

  let core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  const conn = await core.action('connect', {
    url: 'https://persist.invalid/v1',
    name: 'Persist API',
    provider: 'compatible',
  });

  // Probe model-a (supported: low, high) and model-b (unsupported -> fallback)
  const resA = await core.action('probeThinkingLevels', { connection: conn.connection, model: 'model-a' });
  assert.equal(resA.source, 'probed');
  assert.deepEqual(resA.levels, ['low', 'high']);

  const resB = await core.action('probeThinkingLevels', { connection: conn.connection, model: 'model-b' });
  assert.equal(resB.source, 'fallback');
  assert.deepEqual(resB.levels, []);

  // Refresh preserves explicit probed and fallback results
  await core.action('refresh', { id: conn.connection });
  let cState = core.state().connections.find((c) => c.id === conn.connection);
  assert.deepEqual(cState.thinkingLevels?.['model-a'].levels, ['low', 'high']);
  assert.equal(cState.thinkingLevels?.['model-b'].source, 'fallback');

  // Restart preserves SQLite entries
  await core.close();
  core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  t.after(() => core.close());
  cState = core.state().connections.find((c) => c.id === conn.connection);
  assert.deepEqual(cState.thinkingLevels?.['model-a'].levels, ['low', 'high']);
  assert.equal(cState.thinkingLevels?.['model-b'].source, 'fallback');

  // Changing URL via editConnection clears old probed cache
  await core.action('editConnection', {
    id: conn.connection,
    name: 'Persist API',
    url: 'https://persist-new.invalid/v1',
    provider: 'compatible',
  });
  cState = core.state().connections.find((c) => c.id === conn.connection);
  assert.equal(cState.thinkingLevels?.['model-a'], undefined);
  assert.equal(cState.thinkingLevels?.['model-b'], undefined);
});

test('Ollama budget precedence, native xhigh and JSON-escaped/rejected enum parsing', async () => {
  // Blocker 2: Ollama must not emit reasoning_effort when reasoning_budget > 0
  const ollamaBudget = parameters('ollama', { reasoning_effort: 'high', reasoning_budget: 256 });
  assert.equal(ollamaBudget.reasoning_effort, undefined);
  assert.equal(ollamaBudget.reasoning_budget, 256);

  // An explicitly requested native effort must survive the provider mapping.
  for (const prov of ['openrouter', 'openai', 'ollama', 'vllm', 'compatible']) {
    const out = parameters(prov, { reasoning_effort: 'xhigh' });
    const val = prov === 'openrouter' ? out.reasoning?.effort : out.reasoning_effort;
    assert.equal(val, 'xhigh', `xhigh should be preserved on ${prov}`);
  }

  // Secondary 1 & 2 & 4: JSON-escaped enum, rejected value exclusion, xhigh in enum
  const escapedFetcher = async (url) => {
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'm1' }] }), { status: 200 });
    return new Response(
      JSON.stringify({
        error: { message: 'Unsupported value: "medium" for reasoning_effort. Supported values are: "low", "high", "xhigh".' },
      }),
      { status: 400 },
    );
  };
  const parsed = await probeThinkingLevels(escapedFetcher, { url: 'http://example.invalid/v1', provider: 'openai', key: '' }, 'm1');
  assert.deepEqual(parsed.levels, ['low', 'high', 'xhigh']);
  assert.equal(parsed.source, 'probed');

  // Contradictory "reasoning_effort is not supported" falls back cleanly
  const unsupportedFetcher = async (url) => {
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'm1' }] }), { status: 200 });
    return new Response('reasoning_effort is not supported; allowed values low, high', { status: 400 });
  };
  const fb = await probeThinkingLevels(unsupportedFetcher, { url: 'http://example.invalid/v1', provider: 'compatible', key: '' }, 'm1');
  assert.deepEqual(fb.levels, []);
  assert.equal(fb.source, 'fallback');
});

test('a reasoning parameter alone never claims named levels even when auto resolves OpenRouter', async () => {
  const fetcher = async (url) => {
    if (String(url).endsWith('/models')) {
      return new Response(
        JSON.stringify({
          data: [{ id: 'anthropic/claude-sonnet-4', supported_parameters: ['reasoning'] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  };
  const out = await discover(fetcher, {
    url: 'https://openrouter.ai/api/v1',
    provider: 'auto',
    key: '',
  });
  assert.equal(out.thinkingLevels['anthropic/claude-sonnet-4'], undefined);
});

test('stale probeThinkingLevels does not overwrite concurrent URL or provider edit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-thinking-stale-'));
  let releaseProbe;
  const probeGate = new Promise((r) => { releaseProbe = r; });
  const fetcher = async (url, init) => {
    const u = String(url);
    if (u.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'a' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.endsWith('/chat/completions')) {
      await probeGate;
      return new Response(
        JSON.stringify({ error: { message: 'Supported values are: "low", "high"' } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  };
  const app = createCore(join(dir, 'bloom.db'), { fetcher });
  try {
    const conn = await app.action('connect', {
      name: 'Test',
      url: 'https://old.example/v1',
      provider: 'compatible',
      key: '',
    });
    const probePromise = app.action('probeThinkingLevels', {
      connection: conn.connection,
      model: 'a',
    });
    await new Promise((r) => setTimeout(r, 20));
    await app.action('editConnection', {
      id: conn.connection,
      name: 'Test',
      url: 'https://new.example/v1',
      provider: 'compatible',
    });
    releaseProbe();
    await probePromise;
    const st = app.state();
    const row = st.connections.find((x) => x.id === conn.connection);
    assert.equal(row.url, 'https://new.example/v1');
    assert.deepEqual(row.thinkingLevels || {}, {});

    // Also verify concurrent provider change invalidates an in-flight probe
    let releaseProbe2;
    const probeGate2 = new Promise((r) => { releaseProbe2 = r; });
    const app2 = createCore(join(mkdtempSync(join(tmpdir(), 'bloom-thinking-stale2-')), 'bloom.db'), {
      fetcher: async (url) => {
        const u = String(url);
        if (u.endsWith('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'a' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        await probeGate2;
        return new Response(
          JSON.stringify({ error: { message: 'Supported values are: "low", "high"' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    try {
      const conn2 = await app2.action('connect', {
        name: 'Test2',
        url: 'https://same.example/v1',
        provider: 'compatible',
        key: '',
      });
      const p2 = app2.action('probeThinkingLevels', { connection: conn2.connection, model: 'a' });
      await new Promise((r) => setTimeout(r, 20));
      await app2.action('provider', { id: conn2.connection, provider: 'openai' });
      releaseProbe2();
      await p2;
      const row2 = app2.state().connections.find((x) => x.id === conn2.connection);
      assert.equal(row2.provider, 'openai');
      assert.deepEqual(row2.thinkingLevels || {}, {});
    } finally {
      app2.close();
    }
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
