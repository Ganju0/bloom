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

  // 3. Malformed input still leaves the saved connection untouched
  await assert.rejects(
    () =>
      core.action('editConnection', {
        id: created.connection,
        name: 'Broken',
        url: 'file:///bad',
        provider: 'auto',
      }),
    /HTTP API base URL/,
  );
  conn = core.state().connections.find((c) => c.id === created.connection);
  assert.equal(conn.name, 'Local Ollama');
  assert.equal(conn.url, 'http://127.0.0.1:11434/v1');

  const denied = await core.action('editConnection', {
    id: created.connection, name: 'Other', url: 'http://127.0.0.1:9999/v1', provider: 'auto',
  });
  assert.match(denied.modelWarning, /API key/);
  assert.equal(core.state().connections[0].url, 'http://127.0.0.1:9999/v1');
  assert.deepEqual(core.state().connections[0].models, []);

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

test('offline APIs persist across restart and only show models from the saved port', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-offline-'));
  const db = join(dir, 'bloom.db');
  let online = '';
  let auth;
  const fetcher = async (url, options) => {
    if (url !== online + '/models') throw new TypeError('fetch failed');
    auth = options.headers.Authorization;
    return Response.json({ data: [{ id: 'local', context_length: 4096, owned_by: 'llama-swap' }] });
  };
  let core = createCore(db, {directory:dir, fetcher});
  t.after(async () => {
    await core.close();
    rmSync(dir, {recursive:true, force:true});
  });
  const old = 'http://127.0.0.1:9000/v1';
  const next = 'http://127.0.0.1:9100/v1';
  const saved = await core.action('connect', {name:'Offline', url:old, key:'secret', provider:'auto'});
  const id = saved.connection;
  assert.match(saved.modelWarning, /refresh models/i);
  assert.equal(saved.modelCount, 0);
  assert.equal(JSON.stringify(saved).includes('secret'), false);
  const current = () => core.state().connections.find(c => c.id === id);
  assert.deepEqual(current().models, []);
  online = old;
  await core.action('refresh', {id});
  assert.equal(current().router, 'llama-swap');
  assert.equal(current().limits.local, 4096);
  await core.action('modelFavorite', {ref:id + ':local', starred:true});
  await core.action('saveCustomModel', {name:'Favorite', connection:id, model:'local'});
  online = '';
  await core.action('editConnection', {id, name:'Renamed', url:old});
  assert.deepEqual(current().models, ['local']);
  await assert.rejects(core.action('refresh', {id}), /fetch failed/);
  assert.deepEqual(current().models, ['local']);
  await core.action('editConnection', {id, name:'Corrected port', url:next});
  await core.close();
  core = createCore(db, {directory:dir, fetcher});
  assert.equal(current().url, next);
  assert.equal(current().name, 'Corrected port');
  assert.equal(current().hasKey, true);
  assert.equal(current().router, undefined);
  assert.equal(current().limits, undefined);
  assert.deepEqual(current().models, []);
  assert.deepEqual(core.state().favoriteModels, [id + ':local']);
  assert.equal(core.state().customModels[0].connection, id);
  online = next;
  auth = undefined;
  await core.action('refresh', {id});
  assert.deepEqual(current().models, ['local']);
  assert.equal(auth, 'Bearer secret');
});

test('a queued background refresh reads a corrected port after another API finishes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-queued-'));
  const requests = [];
  let waitForFirst;
  const fetcher = async (url) => {
    if (!url.endsWith('/models')) return new Response('', {status:404});
    const port = new URL(url).port;
    requests.push(port);
    if (port === '9100') throw new TypeError('offline');
    if (port === '8000') await waitForFirst;
    return Response.json({data:[{id:'model-' + port}]});
  };
  const core = createCore(join(dir, 'bloom.db'), {directory:dir, fetcher});
  t.after(async () => {
    await core.close();
    rmSync(dir, {recursive:true, force:true});
  });
  await core.action('connect', {name:'First', url:'http://localhost:8000/v1'});
  const {connection:id} = await core.action('connect', {name:'Second', url:'http://localhost:9000/v1'});
  requests.length = 0;
  let release;
  waitForFirst = new Promise(resolve => { release = resolve; });
  const refresh = core.action('refreshAll', {minAgeMs:0});
  assert.deepEqual(requests, ['8000']);
  await core.action('editConnection', {id, name:'Second', url:'http://localhost:9100/v1'});
  release();
  await refresh;
  assert.deepEqual(requests, ['8000', '9100', '9100']);
  assert.deepEqual(core.state().connections.find(c=>c.id===id).models, []);
});
