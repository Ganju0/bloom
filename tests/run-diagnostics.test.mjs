import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseArgs, runDiagnostics } from '../scripts/test-bloom.mjs';

const endpoint = 'http://127.0.0.1:5000/v1';
const model = 'synthetic-id';
const live = ['--live', '--endpoint', endpoint, '--model', model];
const key = 'private-test-key';
const catalog = extra => Response.json({ data: [{ id: 'other' }, { id: model, ...extra }] });
function outputDir(t) {
  const output = mkdtempSync(join(tmpdir(), 'bloom-reports-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  return output;
}

test('Devices starts only the opted-in wrapper, with no arguments forwarded', t => {
  const cwd = outputDir(t);
  copyFileSync(new URL('../test-bloom.sh', import.meta.url), join(cwd, 'test-bloom.sh'));
  writeFileSync(join(cwd, 'start.sh'), '#!/usr/bin/env bash\necho "$BLOOM_DIAGNOSTICS $#"', { mode: 0o700 });
  const result = spawnSync('bash', ['test-bloom.sh', '--devices'], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '1 0');
});

test('Default, matrix and --all omit external services. Endpoint tests require explicit local choices.', () => {
  for (const args of [[], ['--all'], ['--matrix', 'COMPOSER']]) {
    const opts = parseArgs(args);
    assert.equal(opts.live, undefined);
    assert.equal(opts.comfy, undefined);
    assert.ok(!opts.matrix?.includes('OPENBLOOM'));
  }
  assert.deepEqual(parseArgs(['--all']).browsers, ['firefox', 'chromium', 'webkit']);
  for (const args of [live.slice(1), live.slice(0, -2), ['--live', '--model', model], ['--matrix', 'OPENBLOOM'],
    ['--devices', '--all'], [...live, '--repeat', '11'], [...live, '--llama-swap', '--confirm-loaded'],
    [...live, '--tasks', 'pi'], ['--matrix', 'COMPOSER', '--browsers', 'unknown']]) assert.throws(() => parseArgs(args));
  for (const url of ['https://public.invalid', 'https://127.0.0.1.example.org', 'http://169.254.169.254',
    'http://127.0.0.1/other', 'http://127.0.0.1?token=foo', 'http://user:pass@127.0.0.1', 'http://[::]']) {
    assert.throws(() => parseArgs(['--comfy', url]));
    assert.throws(() => parseArgs(['--live', '--model', model, '--endpoint', url]));
  }
});

test('ComfyUI is an unauthenticated GET for system readiness only', async t => {
  const seen = [];
  const result = await runDiagnostics(parseArgs(['--comfy', 'http://192.168.1.8:8189']), {
    output: outputDir(t), key, fetcher: async (url, opts) => {
      seen.push([url, opts.method, opts.headers, opts.redirect]);
      return Response.json({ system: {}, devices: [{ name: 'private' }] });
    },
  });
  assert.deepEqual(seen, [['http://192.168.1.8:8189/system_stats', 'GET', {}, 'error']]);
  assert.equal(result.results[0].devices, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|192\.168/);
});

function respond(message) {
  return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 33, completion_tokens: 7, other: key } });
}
const call = (name, args) => respond({ tool_calls: [
  { id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } },
] });

test('Real Bloom validates replies, Notes reads/writes and Canvas edits in fresh trials. Reports contain only metrics.', async t => {
  const output = outputDir(t);
  const sent = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/models')) return catalog({});
    if (url.endsWith('/model')) return Response.json({ model_name: model });
    const body = JSON.parse(options.body);
    const tools = (body.tools || []).map(t => t.function.name);
    const messages = body.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    const user = body.messages.find(m => m.role === 'user').content;
    sent.push({ url, options, body, tools, user });
    if (tools.includes('canvas_read')) {
      if (!messages.length) return call('canvas_read', {});
      if (messages.length === 1) return call('canvas_edit', { oldText: 'Waiting', newText: user.match(/with ([a-f0-9]{8})/)[1] });
      return respond({ content: 'DONE' });
    }
    if (tools.includes('notes_write')) {
      if (!messages.length) return call('notes_write', { title: 'Signal', body: user.split('\n')[0].slice(-8) });
      return respond({ content: 'SAVED' });
    }
    if (tools.includes('notes_read')) {
      if (!messages.length) return call('notes_list', {});
      if (messages.length === 1) {
        const { id, revision } = messages[0].notes[0];
        return call('notes_read', { id, revision });
      }
      return respond({ content: messages[1].content });
    }
    return respond({ content: user.slice(-8) });
  };
  const result = await runDiagnostics(parseArgs([...live, '--repeat', '2', '--effort', 'low']), { output, fetcher, key });
  assert.equal(result.status, 'passed');
  assert.equal(result.results[0].passed, 8);
  const cases = result.results[0].details;
  assert.deepEqual(cases.map(r => r.receipts), [0, 2, 1, 2, 0, 2, 1, 2]);
  assert.equal(cases[1].inputTokens, 99);
  assert.equal(cases[1].outputTokens, 21);
  assert.equal(cases[1].estimatedInput, false);
  const directory = readdirSync(output).find(s => s !== 'latest.json');
  const summary = readFileSync(join(output, 'latest.json'), 'utf8');
  assert.equal(readFileSync(join(output, directory, 'summary.json'), 'utf8'), summary);
  assert.deepEqual(JSON.parse(summary), result);
  assert.doesNotMatch(summary, /synthetic-id|private-test-key|127\.0\.0\.1|Signal|SAVED|DONE|Waiting/);
  for (const { url, options, body, tools, user } of sent) {
    assert.equal(url, endpoint + '/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    assert.equal(options.redirect, 'error');
    assert.equal(body.model, model);
    assert.equal(body.reasoning_effort, 'low');
    assert.ok(tools.every(name => ['notes_list', 'notes_read', 'notes_write', 'canvas_read', 'canvas_edit', 'canvas_install'].includes(name)));
    assert.ok(!summary.includes(user));
  }
});

test('A success claim cannot substitute for a write or a correct Canvas. Raw provider errors stay private.', async t => {
  const options = parseArgs([...live, '--tasks', 'write,canvas,reply']);
  const result = await runDiagnostics(options, { output: outputDir(t), fetcher: async (url, init) => {
    if (url.endsWith('/models')) return catalog({ loaded: true });
    const tools = JSON.parse(init.body).tools;
    if (!tools) return new Response('private response', { status: 503 });
    if (tools.some(t=>t.function.name==='canvas_read')) return respond({ content: 'DONE' });
    return respond({ content: 'SAVED' });
  } });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.results[0].details.map(row => row.reason), ['missing-write', 'canvas-mismatch', 'http-503']);
  assert.doesNotMatch(JSON.stringify(result), /private|response|SAVED|DONE/);
});

test('No model selection fallback, cold start, or router mutation. Recheck readiness on each tool round.', async t => {
  const output = outputDir(t);
  const router = { owned_by: 'llama-swap' };
  for (const [entry, args, reason] of [[router, ['--confirm-loaded'], 'router'], [{ loaded: false }, ['--confirm-loaded'], 'model-not-loaded'],
    [{ id: 'other' }, [], 'model-missing'], [{}, [], 'residency-unknown']]) {
    let posts = 0;
    const result = await runDiagnostics(parseArgs([...live, ...args]), { output, fetcher: async (url, init) => {
      if (init.method === 'POST') posts++;
      return url.endsWith('/models') ? catalog(entry) : new Response(null, { status: 404 });
    } });
    assert.equal(result.status, 'blocked');
    assert.equal(result.results[0].reason, reason);
    assert.equal(posts, 0);
  }
  let requests = 0;
  const paths = new Set();
  const result = await runDiagnostics(parseArgs([...live, '--llama-swap', '--tasks', 'read']), {
    output, fetcher: async (url, init) => {
      const path = new URL(url).pathname;
      paths.add(init.method + ' ' + path);
      if (path === '/v1/models') return catalog(router);
      if (path === '/running') return Response.json({ running: [
        { model: 'other', state: 'ready' }, { model, state: requests ? 'loading' : 'ready' },
      ] });
      requests++;
      return call('notes_list', {});
    },
  });
  assert.equal(requests, 1);
  assert.equal(result.results[0].reason, 'model-not-ready');
  assert.deepEqual([...paths], ['GET /v1/models', 'GET /running', 'POST /v1/chat/completions']);
});

test('Explicit direct-server confirmation cannot override a different running model', async t => {
  const output = outputDir(t);
  const args = [...live, '--tasks', 'reply', '--confirm-loaded'];
  for (const active of [null, 'other']) {
    let requests = 0;
    const result = await runDiagnostics(parseArgs(args), { output, fetcher: async (url, init) => {
      if (url.endsWith('/models')) return catalog({});
      if (url.endsWith('/model')) return active ? Response.json({ id: active }) : new Response(null, { status: 404 });
      requests++;
      const user = JSON.parse(init.body).messages.find(m => m.role === 'user');
      return respond({ content: user.content.slice(-8) });
    } });
    assert.equal(requests, active ? 0 : 1);
    assert.equal(result.status, active ? 'blocked' : 'passed');
  }
});

test('Deadline stops an unfinished generation and reports only its timing and error category', async t => {
  const args = [...live, '--tasks', 'reply', '--timeout', '1'];
  let aborted = false;
  const result = await runDiagnostics(parseArgs(args), { output: outputDir(t), fetcher: async (url, init) => {
    if (url.endsWith('/models')) return catalog({ loaded: true });
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => {
      aborted = true;
      reject(Error('private error'));
    }));
  } });
  assert.ok(aborted);
  assert.equal(result.status, 'failed');
  assert.equal(result.results[0].details[0].reason, 'timeout');
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('Opt-in same-model comparison checks both persisted answers, shared seed and sampler variants', async t => {
  const options = parseArgs([...live, '--llama-swap', '--tasks', 'compare', '--effort', 'low']);
  for (const wrong of [false, true]) {
    const sent = [];
    let checks = 0;
    const result = await runDiagnostics(options, { output: outputDir(t), fetcher: async (url, init) => {
      if (url.endsWith('/models')) return catalog({ owned_by: 'llama-swap' });
      if (url.endsWith('/running')) {
        checks++;
        return Response.json({ running: [{ model, state: 'ready' }] });
      }
      const body = JSON.parse(init.body);
      sent.push(body);
      const token = body.messages.find(m => m.role === 'user').content.slice(-8);
      return respond({ content: wrong && sent.length === 2 ? 'wrong' : token });
    }});
    const row = result.results[0].details[0];
    assert.equal(row.status, wrong ? 'failed' : 'passed', JSON.stringify(row));
    if (wrong) assert.equal(row.reason, 'answer-mismatch');
    else assert.equal(row.matchedSeed, true);
    assert.ok(checks >= 3);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].seed, sent[1].seed);
    assert.ok(Number.isInteger(sent[0].seed));
    assert.deepEqual(sent.map(s => s.temperature), [0.2, 0.8]);
    assert.deepEqual(sent[0].messages, sent[1].messages);
    assert.ok(sent.every(s => !s.tools && s.model === model && s.reasoning_effort === 'low'));
    assert.doesNotMatch(JSON.stringify(result), /synthetic-id|private-test-key|127\.0\.0\.1|Signal|wrong/);
  }
});

test('rendering model HTML requires two explicit opt-ins and a desktop task', () => {
  assert.throws(() => parseArgs(['--render-desktop']));
  assert.throws(() => parseArgs([...live, '--render-desktop']));
  assert.equal(parseArgs([...live, '--tasks', 'desktop']).renderDesktop, undefined);
  assert.equal(parseArgs([...live, '--tasks', 'desktop', '--render-desktop']).renderDesktop, true);
});

test('desktop trials require the same bound reading to change across two real generations', async t => {
  assert.equal(parseArgs(live).tasks.includes('desktop'), false);
  assert.deepEqual(parseArgs(['--reconnect', '--browsers', 'webkit']).browsers, ['webkit']);
  const render = process.env.BLOOM_TEST_DESKTOP_RENDER === '1';
  const options = parseArgs([...live, '--tasks', 'desktop', ...(render ? ['--render-desktop'] : [])]);
  for (const stale of [false, true]) {
    const fetcher = async (url, options) => {
      if (url.endsWith('/models')) return catalog({});
      if (url.endsWith('/model')) return Response.json({ model_name: model });
      const body = JSON.parse(options.body);
      const users = body.messages.filter(m => m.role === 'user');
      assert.doesNotMatch(users.at(-1).content, /values_set|desktop_update/);
      const results = body.messages.filter(m => m.role === 'tool');
      if (users.length === 1) {
        if (!results.length) return call('desktop_update', { scope: 'chat', decoration: '<b data-bloom="tide">—</b>' });
        if (results.length === 1) return call('values_set', { revision: 0, set: { tide: '1.2 m' } });
        // Exhaust all four tool rounds. The closing response has no declarations.
        if (!stale && results.length < 4) return call('desktop_read', {});
        if (!stale) assert.equal(body.tools, undefined);
      } else if (!results.length && !stale) {
        return call('values_set', { revision: 1, set: { tide: 1.8 } });
      }
      return respond({ content: 'I updated your gauge.' });
    };
    const result = await runDiagnostics(options, { output: outputDir(t), fetcher });
    const row = result.results[0].details[0];
    assert.equal(row.status, stale ? 'failed' : 'passed', JSON.stringify(row));
    assert.equal(row.turns, 2);
    if (stale) assert.equal(row.reason, 'stale-reading');
    else {
      assert.equal(row.receipts, 5);
      if (render) {
        assert.deepEqual(row.renderedWidths, [390, 1366]);
        assert.equal(row.restored, true);
      }
    }
    assert.doesNotMatch(JSON.stringify(result), /weather station|data-bloom|tide|updated your gauge/);
  }
});
