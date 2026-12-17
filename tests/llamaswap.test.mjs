import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import {
  createLlamaSwapBridge,
  detectEngine,
  llamaSwapBase,
  sanitizeLogLine,
  sanitizeCommand,
  sanitizeSwapError,
  canUnloadAll,
} from '../server/llamaswap.mjs';
import { app } from '../server/index.mjs';

test('llamaSwapBase normalizes wildcard hosts and /v1 prefix; helpers detect engines & sanitize logs', () => {
  assert.equal(llamaSwapBase('http://0.0.0.0:8888/v1'), 'http://127.0.0.1:8888');
  assert.equal(llamaSwapBase('http://127.0.0.1:8888/v1/'), 'http://127.0.0.1:8888');
  assert.equal(llamaSwapBase('http://10.0.0.5:8888/proxy/v1'), 'http://10.0.0.5:8888/proxy');
  assert.equal(detectEngine('/opt/tabbyAPI/llamaswap-run.sh --port 10041'), 'TabbyAPI');
  assert.equal(detectEngine('/usr/bin/llama-server -m foo.gguf'), 'llama.cpp');
  assert.equal(detectEngine('python -m vllm.entrypoints.openai.api_server'), 'vLLM');
  assert.equal(detectEngine(''), null);
  assert.equal(sanitizeLogLine('\x1b[31mCUDA out of memory\x1b[0m\r'), 'CUDA out of memory');
  assert.match(
    sanitizeSwapError('Failed to load /tmp/models/big.gguf from http://127.0.0.1:8888'),
    /\[path\].*\[url\]/,
  );
});

test('diagnostic output redacts credentials and unload-all waits for active requests', () => {
  assert.equal(sanitizeCommand('server --api-key=secret --password secret2'), 'server --api-key=[redacted] --password [redacted]');
  assert.equal(sanitizeLogLine('Authorization: Bearer abc123 token=hunter2'), 'Authorization: Bearer [redacted] token=[redacted]');
  assert.equal(canUnloadAll(new Map([['request', {}]])), false);
  assert.equal(canUnloadAll(new Map()), true);
});

test('llama-swap bridge streams SSE modelStatus, logs, inflight, detects OOM load failures, and proxies actions', async (t) => {
  const sseControllers = [];
  let unloadCalls = [];
  let loadCalls = [];
  let cancelCalls = [];
  let activeProfile = null;
  let running = [
    {
      model: 'Qwen-35B',
      state: 'ready',
      cmd: '/opt/tabbyapi/llamaswap-run.sh --port 10041',
      ttl: 0,
    },
  ];
  const readyProbes = [];

  function pushSse(obj) {
    const chunk = new TextEncoder().encode(`event:message\ndata:${JSON.stringify(obj)}\n\n`);
    for (const ctrl of sseControllers) {
      try {
        ctrl.enqueue(chunk);
      } catch {}
    }
  }

  const fetcher = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/api/events')) {
      const stream = new ReadableStream({
        start(controller) {
          sseControllers.push(controller);
          const enc = new TextEncoder();
          controller.enqueue(
            enc.encode(
              `event:message\ndata:${JSON.stringify({
                type: 'modelStatus',
                data: [
                  { id: 'Qwen-35B', state: 'ready', name: '', description: '', unlisted: false },
                  { id: 'DeepSeek-V4', state: 'stopped', name: '', description: '', unlisted: false },
                ],
              })}\n\n`,
            ),
          );
          controller.enqueue(
            enc.encode(
              `event:message\ndata:${JSON.stringify({
                type: 'logData',
                data: JSON.stringify({ data: 'exllamav3 loaded OK\n', source: 'upstream' }),
              })}\n\n`,
            ),
          );
          opts.signal?.addEventListener('abort', () => {
            try {
              controller.close();
            } catch {}
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    if (u.endsWith('/running')) return Response.json({ running });
    if (u.endsWith('/api/version')) return Response.json({ version: 'v250' });
    if (u.endsWith('/api/profiles')) return Response.json({ active: activeProfile, profiles: ['fast', 'quality'] });
    if (u.endsWith('/api/profiles/active') && opts.method === 'PUT') {
      activeProfile = JSON.parse(opts.body).name;
      return Response.json({ active: activeProfile });
    }
    if (u.endsWith('/api/metrics/activity')) {
      return Response.json({
        data: [
          {
            id: 1,
            model: 'Qwen-35B',
            resp_status_code: 200,
            duration_ms: 1500,
            tokens: { input_tokens: 400, output_tokens: 80, prompt_per_second: 1800, tokens_per_second: 112.4 },
          },
        ],
      });
    }
    if (u.endsWith('/api/metrics/stats')) {
      return Response.json({
        total_requests: 1,
        total_output_tokens: 80,
        prompt_histogram: { p50: 1800 },
        gen_histogram: { p50: 112.4 },
      });
    }
    if (u.includes('/upstream/')) {
      loadCalls.push(u);
      return new Response('ok', { status: 200 });
    }
    if (u.includes('/api/models/unload/')) {
      const m = decodeURIComponent(u.split('/api/models/unload/')[1]);
      unloadCalls.push(m);
      running = running.filter((r) => r.model !== m);
      return Response.json({ ok: true });
    }
    if (u.endsWith('/api/models/unload')) {
      unloadCalls.push('*');
      running = [];
      return Response.json({ ok: true });
    }
    if (u.includes('/api/inflight/') && u.endsWith('/cancel')) {
      cancelCalls.push(u);
      return Response.json({ ok: true });
    }
    return new Response('not found', { status: 404 });
  };

  const bridge = createLlamaSwapBridge({
    getConnections: () => [
      {
        id: 'conn-1',
        name: 'Local models',
        url: 'http://0.0.0.0:8888/v1',
        key: 'secret-token',
        models: ['Qwen-35B', 'DeepSeek-V4'],
      },
    ],
    onModelReady: async (id, model) => {
      readyProbes.push({ id, model });
    },
    fetcher,
  });
  t.after(() => bridge.close());

  const st0 = await bridge.fullState('conn-1');
  assert.equal(st0.configured, true);
  assert.equal(st0.version, 'v250');
  assert.equal(st0.connected, true);
  assert.equal(st0.models.find((m) => m.id === 'Qwen-35B')?.engine, 'TabbyAPI');
  assert.equal(st0.activity.length, 1);
  assert.deepEqual(st0.profiles.list, ['fast', 'quality']);

  // Wait briefly for initial SSE frames to arrive
  await new Promise((r) => setTimeout(r, 40));
  const stLogs = await bridge.fullState('conn-1');
  assert.ok(stLogs.logs.upstream.some((l) => l.includes('exllamav3 loaded OK')));

  // Simulate cold load -> OOM crash
  pushSse({
    type: 'modelStatus',
    data: [{ id: 'DeepSeek-V4', state: 'starting' }],
  });
  pushSse({
    type: 'logData',
    data: JSON.stringify({ data: 'RuntimeError: CUDA out of memory trying to allocate 14 GiB\n', source: 'upstream' }),
  });
  pushSse({
    type: 'modelStatus',
    data: [{ id: 'DeepSeek-V4', state: 'stopped' }],
  });
  await new Promise((r) => setTimeout(r, 40));
  const afterCrash = await bridge.summary();
  assert.match(afterCrash.connections[0].lastError?.message || '', /CUDA out of memory/i);
  bridge.dismissError('conn-1');
  assert.equal((await bridge.summary()).connections[0].lastError, null);

  // Simulate successful load transition triggering onModelReady
  pushSse({ type: 'modelStatus', data: [{ id: 'DeepSeek-V4', state: 'starting' }] });
  pushSse({ type: 'modelStatus', data: [{ id: 'DeepSeek-V4', state: 'ready' }] });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(readyProbes.some((p) => p.model === 'DeepSeek-V4'));

  // Test actions: load, unload single, unload all, profile, inflight cancel, clearLogs
  await bridge.loadModel('conn-1', 'DeepSeek-V4');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(loadCalls.some((u) => u.includes('/upstream/DeepSeek-V4/')));

  await bridge.unloadModel('conn-1', 'Qwen-35B');
  assert.deepEqual(unloadCalls, ['Qwen-35B']);
  await bridge.unloadModel('conn-1');
  assert.deepEqual(unloadCalls, ['Qwen-35B', '*']);

  await bridge.setProfile('conn-1', 'quality');
  assert.equal(activeProfile, 'quality');

  pushSse({
    type: 'inflight',
    data: { operation: 'add', request: { id: 'req-99', model: 'DeepSeek-V4', path: '/v1/chat/completions' } },
  });
  await new Promise((r) => setTimeout(r, 20));
  await bridge.cancelInflight('conn-1', 'req-99');
  assert.ok(cancelCalls.some((u) => u.includes('/api/inflight/req-99/cancel')));

  bridge.clearLogs('conn-1', 'all');
  assert.equal((await bridge.fullState('conn-1')).logs.upstream.length, 0);
});

test('llama-swap actions reject a stale connection instead of using the first configured endpoint', async (t) => {
  const calls = [];
  const bridge = createLlamaSwapBridge({
    getConnections: () => [{ id: 'current', name: 'Current', url: 'http://swap.invalid:8888/v1', models: ['A'] }],
    fetcher: async (url, options) => {
      calls.push(String(url));
      if (String(url).endsWith('/running')) return Response.json({ running: [] });
      return Response.json({ ok: true });
    },
  });
  t.after(() => bridge.close());
  await assert.rejects(bridge.unloadModel('removed', 'A'), /no longer available/);
  assert.deepEqual(calls, []);
  await bridge.unloadModel('current', 'A');
  assert.ok(calls.some((url) => url.endsWith('/api/models/unload/A')));
});

test('HTTP server exposes /api/llamaswap endpoints without leaking connection keys', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-swap-http-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const service = app({
    directory: dir,
    fetcher: async (url) => {
      const u = String(url);
      if (u.endsWith('/v1/models')) {
        return Response.json({
          data: [
            { id: 'Model-A', owned_by: 'llama-swap', meta: { llamaswap: { type: 'model' } } },
            { id: 'Model-B', owned_by: 'llama-swap', meta: { llamaswap: { type: 'model' } } },
          ],
        });
      }
      if (u.endsWith('/running')) return Response.json({ running: [{ model: 'Model-A', state: 'ready', cmd: 'llama-server' }] });
      if (u.endsWith('/api/version')) return Response.json({ version: 'v250' });
      if (u.endsWith('/api/profiles')) return Response.json({ active: null, profiles: [] });
      if (u.endsWith('/api/metrics/activity')) return Response.json({ data: [] });
      if (u.endsWith('/api/metrics/stats')) return Response.json({ total_requests: 0 });
      if (u.endsWith('/api/events')) return new Response('', { status: 404 });
      if (u.endsWith('/api/models/unload/Model-A')) return Response.json({ ok: true });
      return new Response('', { status: 404 });
    },
  });
  t.after(() => service.close());

  const server = createServer(service.handle);
  let base = '';
  let request = globalThis.fetch;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    t.after(() => server.close());
    base = 'http://127.0.0.1:' + server.address().port;
  } catch (error) {
    if (error.code !== 'EPERM' || error.syscall !== 'listen') throw error;
    t.diagnostic('Socket binding denied. Exercising the same HTTP handler in process.');
    request = async (url, options = {}) => {
      const req = Object.assign(Readable.from([Buffer.from(options.body || '')]), {
        method: options.method || 'GET',
        headers: Object.fromEntries(new Headers(options.headers)),
        url,
      });
      const res = {
        setHeader() {},
        writeHead(status) { this.status = status; },
        end(body) { this.body = body; },
      };
      await service.handle(req, res);
      return new Response(res.body, { status: res.status });
    };
  }

  // Before connecting llama-swap: configured is false
  const sum0 = await (await request(base + '/api/llamaswap/summary')).json();
  assert.equal(sum0.configured, false);

  // Connect llama-swap API with a secret key
  await service.core.action('connect', {
    name: 'My Swap',
    provider: 'llamacpp',
    url: 'http://swap.invalid:8888/v1',
    key: 'super-secret-api-key',
  });

  const sum1 = await (await request(base + '/api/llamaswap/summary')).json();
  assert.equal(sum1.configured, true);
  assert.equal(sum1.connections[0].models[0].id, 'Model-A');
  assert.equal(sum1.connections[0].models[0].engine, 'llama.cpp');
  assert.ok(!JSON.stringify(sum1).includes('super-secret-api-key'));

  const full = await (await request(base + '/api/llamaswap/state')).json();
  assert.equal(full.version, 'v250');
  assert.ok(!JSON.stringify(full).includes('super-secret-api-key'));

  // POST without X-Bloom header is rejected
  const denied = await request(base + '/api/llamaswap/unload', {
    method: 'POST',
    body: JSON.stringify({ model: 'Model-A' }),
  });
  assert.equal(denied.status, 403);

  for (const id of [undefined, 'stale-id']) {
    const stale = await request(base + '/api/llamaswap/unload', {
      method: 'POST', headers: { 'X-Bloom': '1' }, body: JSON.stringify({ id }),
    });
    assert.equal(stale.status, 409);
  }
  const okUnload = await request(base + '/api/llamaswap/unload', {
    method: 'POST',
    headers: { 'X-Bloom': '1' },
    body: JSON.stringify({ id: full.selected, model: 'Model-A' }),
  });
  assert.equal(okUnload.status, 200);

  // Custom model CRUD persists cleanly in SQLite state
  const connId = service.core.state().connections[0].id;
  const saved = await service.core.action('saveCustomModel', {
    name: 'Model-A Creative',
    connection: connId,
    model: 'Model-A',
    tuning: { temperature: 1.1, thinking: 'off', system: 'Be imaginative.' },
  });
  assert.equal(saved.customModel.name, 'Model-A Creative');
  assert.equal(service.core.state().customModels.length, 1);
  assert.equal(service.core.state().customModels[0].tuning.temperature, 1.1);

  await service.core.action('deleteCustomModel', { id: saved.customModel.id, expectedUpdated: saved.customModel.updated });
  assert.equal(service.core.state().customModels.length, 0);
});
