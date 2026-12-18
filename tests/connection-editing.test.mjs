import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCore } from '../server/core.mjs';

test('editConnection updates name, URL, provider, and key in place while preserving connection ID and secrets', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-conn-edit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const seenAuth = [];
  const fetcher = async (url, opts) => {
    const authHeader = opts?.headers?.Authorization || '';
    seenAuth.push([url, authHeader]);
    if (url === 'http://127.0.0.1:8080/v1/models') {
      return Response.json({ data: [{ id: 'llama-3.1-8b' }] });
    }
    if (url === 'http://127.0.0.1:8080/props') {
      return Response.json({
        model_alias: 'llama-3.1-8b',
        default_generation_settings: { n_ctx: 16384 },
      });
    }
    if (url === 'http://127.0.0.1:11434/v1/models') {
      return Response.json({ data: [{ id: 'qwen2.5:14b' }] });
    }
    if (url === 'http://127.0.0.1:11434/api/tags') {
      return Response.json({ models: [{ name: 'qwen2.5:14b' }] });
    }
    if (url === 'http://127.0.0.1:11434/api/ps') {
      return Response.json({ models: [{ name: 'qwen2.5:14b', context_length: 32768 }] });
    }
    if (url === 'http://127.0.0.1:9999/v1/models') {
      return new Response('unauthorized', { status: 401 });
    }
    return new Response('not found', { status: 404 });
  };

  const core = createCore(join(dir, 'bloom.sqlite'), { directory: dir, fetcher });
  t.after(() => core.close?.());

  // 1. Connect to direct local llama.cpp with auto detection + secret key
  const created = await core.action('connect', {
    name: 'Local llama.cpp',
    url: 'http://127.0.0.1:8080/v1',
    provider: 'auto',
    key: 'sk-secret-1',
  });
  let conn = core.state().connections.find((c) => c.id === created.connection);
  assert.equal(conn.name, 'Local llama.cpp');
  assert.equal(conn.hasKey, true);
  assert.equal(conn.key, undefined, 'raw key must never be serialized to client state');
  assert.equal(conn.engines?.['llama-3.1-8b'], 'llamacpp');
  assert.equal(conn.limits?.['llama-3.1-8b'], 16384);

  // 2. Edit name + URL to Ollama without passing key -> preserves existing secret key & connection ID
  await core.action('editConnection', {
    id: created.connection,
    name: 'Local Ollama',
    url: 'http://127.0.0.1:11434/v1',
    provider: 'auto',
  });
  conn = core.state().connections.find((c) => c.id === created.connection);
  assert.equal(conn.id, created.connection);
  assert.equal(conn.name, 'Local Ollama');
  assert.equal(conn.url, 'http://127.0.0.1:11434/v1');
  assert.equal(conn.hasKey, true);
  assert.equal(conn.engines?.['qwen2.5:14b'], 'ollama');
  assert.equal(conn.limits?.['qwen2.5:14b'], 32768);
  assert.ok(
    seenAuth.some(([u, a]) => u === 'http://127.0.0.1:11434/v1/models' && a === 'Bearer sk-secret-1'),
    'existing key must be preserved when omitted during edit',
  );

  // 3. Failed edit (bad URL) leaves existing connection untouched
  await assert.rejects(
    () =>
      core.action('editConnection', {
        id: created.connection,
        name: 'Broken',
        url: 'http://127.0.0.1:9999/v1',
        provider: 'auto',
      }),
    /Model discovery failed/,
  );
  conn = core.state().connections.find((c) => c.id === created.connection);
  assert.equal(conn.name, 'Local Ollama');
  assert.equal(conn.url, 'http://127.0.0.1:11434/v1');

  // 4. Clearing key removes stored secret
  await core.action('editConnection', {
    id: created.connection,
    name: 'Local Ollama (No Key)',
    url: 'http://127.0.0.1:11434/v1',
    provider: 'auto',
    clearKey: true,
  });
  conn = core.state().connections.find((c) => c.id === created.connection);
  assert.equal(conn.hasKey, false);
  assert.equal(conn.name, 'Local Ollama (No Key)');
});

test('direct local engine detection fails closed when conflicting engines respond', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-conn-conflict-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const fetcher = async (url) => {
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'ambiguous-model' }] });
    if (url.endsWith('/props')) return Response.json({ default_generation_settings: { n_ctx: 8192 } });
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'ambiguous-model' }] });
    return new Response('not found', { status: 404 });
  };

  const core = createCore(join(dir, 'bloom.sqlite'), { directory: dir, fetcher });
  t.after(() => core.close?.());
  const created = await core.action('connect', {
    name: 'Ambiguous',
    url: 'http://127.0.0.1:8081/v1',
    provider: 'auto',
  });
  const conn = core.state().connections.find((c) => c.id === created.connection);
  assert.equal(conn.engines?.['ambiguous-model'], undefined, 'conflicting direct-engine signatures must fail closed');
});
