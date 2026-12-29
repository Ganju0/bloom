import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { BUILTIN_APP_IDS } from '../server/app-tools.mjs';
import { decorationBindings } from '../server/values.mjs';
import { extractCanvasHtml } from '../server/canvas-html.mjs';
import { THINKING_LEVELS } from '../server/providers.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const engines = ['firefox', 'chromium', 'webkit'];
const tasks = ['reply', 'read', 'write', 'canvas'];
const usage = `Bloom Diagnostics · ./test-bloom.sh [options]

  --checks                       Build, types and unit tests (default)
  --matrix [COMPOSER SETTINGS]   Run selected scenarios or all public scenarios
  --browsers firefox,chromium,webkit   Limit matrix and reconnect (default all three)
  --reconnect                    Native browser EventSource and Stop on disposable HTTPS
  --all                          Checks, full matrix and reconnect
  --devices                      Start the normal LAN app with device reports enabled (alone)

Optional local endpoints
  --live --endpoint http://127.0.0.1:5000/v1 --model EXACT_ID
       [--tasks reply,read,write,canvas,compare,desktop] [--repeat 1] [--timeout 120] [--effort low]
       [--llama-swap | --confirm-loaded]
  desktop checks saved data and a follow-up change without running generated HTML.
  --render-desktop    Requires --live and desktop in --tasks. Runs generated HTML in disposable
                      Chromium pages. Use a trusted local model. Checks text and bounds.
  compare is opt-in. It queues two temperatures for the loaded model and checks their shared seed.
  --comfy http://127.0.0.1:8189  Read ComfyUI system status only

Live requests use a fresh synthetic Bloom installation per case. Use an already
loaded model. For llama-swap, --llama-swap requires that exact model ready in
GET /running before each request. For direct servers without residency metadata,
use --confirm-loaded only after verifying the model is already running.
Set BLOOM_DIAGNOSTIC_KEY only if the model requires a bearer key. Timeout is
seconds per trial. Repeats range from 1 to 10. Reports go to data/diagnostic-runs.
Exit codes are 0 for passed, 1 for failures, 2 for blocked or invalid options.`;

class Problem extends Error {
  constructor(reason, status = 'blocked') {
    super(reason);
    this.status = status;
  }
}
function requireOption(ok, message) {
  if (!ok) throw new Problem(message);
}

// Numeric addresses avoid a DNS lookup between validation and the actual request.
function localEndpoint(value, model) {
  let url;
  try { url = new URL(value); } catch { throw new Problem('Invalid local endpoint.'); }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  const [a, b] = url.hostname.split('.').map(Number);
  const local = url.hostname === '[::1]' || (isIPv4(url.hostname) &&
    (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)));
  requireOption(local && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
    !url.search && !url.hash && (url.pathname === '/' || (model && /^\/v1\/?$/.test(url.pathname))),
    'Use a direct loopback or private IPv4 HTTP(S) endpoint without credentials, query or proxy path.');
  return url.origin + (model ? '/v1' : '');
}

function publicScenarios() {
  const source = readFileSync(join(root, 'tests/browser.mjs'), 'utf8');
  const names = new Set(['DEFAULT', ...Array.from(source.matchAll(/process\.env\.CHECK_([A-Z_]+)/g), m => m[1])]);
  names.delete('OPENBLOOM');
  return [...names];
}

export function parseArgs(args) {
  const options = { checks: !args.length, browsers: engines, tasks, repeat: 1, timeout: 120 };
  const next = () => {
    const value = args[i + 1];
    requireOption(value && !value.startsWith('--'), 'Missing option value.');
    i++;
    return value;
  };
  const choose = allowed => {
    const choices = [...new Set(next().split(','))];
    requireOption(choices.every(s => allowed.includes(s)), 'Choose from ' + allowed.join(', ') + '.');
    return choices;
  };
  let i;
  for (i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--checks': options.checks = true; break;
      case '--all': options.checks = options.reconnect = true; options.matrix = []; break;
      case '--reconnect': options.reconnect = true; break;
      case '--matrix':
        options.matrix = [];
        while (args[i + 1] && !args[i + 1].startsWith('-')) options.matrix.push(next().replace(/^CHECK_/, ''));
        break;
      case '--browsers': options.browsers = choose(engines); break;
      case '--live': options.live = true; break;
      case '--render-desktop': options.renderDesktop = true; break;
      case '--llama-swap': options.swap = true; break;
      case '--confirm-loaded': options.confirmed = true; break;
      case '--endpoint': options.endpoint = localEndpoint(next(), true); break;
      case '--model': options.model = next(); break;
      case '--tasks': options.tasks = choose([...tasks, 'compare', 'desktop']); break;
      case '--repeat': options.repeat = Number(next()); break;
      case '--timeout': options.timeout = Number(next()); break;
      case '--effort': options.effort = choose(THINKING_LEVELS).join(','); break;
      case '--comfy': options.comfy = localEndpoint(next(), false); break;
      default: throw new Problem('Unknown option. Use ./test-bloom.sh --help.');
    }
  }
  requireOption(!args.includes('--browsers') || options.matrix || options.reconnect, '--browsers requires --matrix, --reconnect or --all.');
  if (options.matrix) {
    const allowed = publicScenarios();
    requireOption(options.matrix.every(s => allowed.includes(s)), 'Unknown or private browser scenario.');
    options.matrix = options.matrix.length ? [...new Set(options.matrix)] : allowed;
  }
  requireOption(!options.renderDesktop || (options.live && options.tasks.includes('desktop')),
    '--render-desktop requires --live and desktop in --tasks.');
  const liveFlags = ['--model', '--endpoint', '--tasks', '--effort', '--repeat', '--timeout', '--llama-swap', '--confirm-loaded'];
  requireOption(options.live || !args.some(s => liveFlags.includes(s)), 'Model options require explicit --live.');
  if (options.live) {
    requireOption(!options.swap || !options.confirmed, 'Use --llama-swap alone to check router readiness.');
    requireOption(options.endpoint && options.model?.trim() && !/[\x00-\x1f]/.test(options.model),
      'Choose --endpoint and the exact loaded --model for --live.');
    requireOption(Number.isInteger(options.repeat) && options.repeat >= 1 && options.repeat <= 10, 'Choose 1–10 repeats.');
    requireOption(Number.isInteger(options.timeout) && options.timeout >= 1 && options.timeout <= 600, 'Choose a 1–600 second timeout.');
    requireOption(!options.effort?.includes(','), 'Choose one effort.');
  }
  return options;
}

const statusOf = rows => ['failed', 'blocked'].find(status => rows.some(r => r.status === status)) || 'passed';
function aggregate(details) {
  const count = status => details.filter(r => r.status === status).length;
  return { status: statusOf(details), passed: count('passed'), failed: count('failed'), blocked: count('blocked'), details };
}
async function measure(label, task) {
  const start = performance.now();
  let result;
  try { result = await task(); }
  catch (e) {
    result = e instanceof Problem ? { status: e.status, reason: e.message } : { status: 'failed', reason: 'runner-error' };
  }
  return { ...label, ...result, durationMs: Math.round(performance.now() - start) };
}

// Only copy the sources required by the test runners. Keep bundle output, raw logs,
// screenshots, user settings and the test database out of the working installation.
function prepare(work) {
  for (const name of ['package.json', 'build.mjs', 'plan-html.mjs', 'tsconfig.json', 'docs/PROJECT-PLAN.md',
    'src', 'server', 'public', 'tests', 'scripts', 'test-bloom.sh']) {
    cpSync(join(root, name), join(work, name), { recursive: true });
  }
  if (!existsSync(join(root, 'node_modules'))) throw new Problem('dependencies-missing');
  symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), 'dir');
}

const browserUnavailable = /browserType\.launch|Host system is missing dependencies|Executable doesn't exist/;
const listenerUnavailable = /listen (?:EPERM|EACCES)|uv_interface_addresses|No private LAN address|Choose a network using BLOOM_LAN_IP|BLOOM_LAN_IP must be/;
function npm(work, script, opts) {
  const file = join(work, 'output');
  const log = openSync(file, 'w');
  const env = { PATH: process.env.PATH, HOME: work, TMPDIR: work, LANG: process.env.LANG,
    BLOOM_B_DATA: join(work, 'data'), SHOTS: join(work, 'shots'), BLOOM_LAN_IP: process.env.BLOOM_LAN_IP,
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.XDG_CACHE_HOME ||
      join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : '.cache'), 'ms-playwright'),
    BLOOM_TEST_BROWSER: opts.browsers.join(','), npm_config_offline: 'true', npm_config_update_notifier: 'false' };
  let child;
  try {
    child = spawnSync('npm', ['run', script, ...(script === 'test:matrix' ? ['--', ...opts.matrix] : [])],
      { cwd: work, env, stdio: ['ignore', log, log] });
  } finally { closeSync(log); }
  if (child.error) throw new Problem('npm-unavailable');
  const output = readFileSync(file, 'utf8');
  if (script === 'test:matrix') return matrixResult(env.SHOTS, opts, child.status);
  if (script === 'test') {
    const passed = output.match(/^# pass (\d+)$/m);
    const failed = output.match(/^# fail (\d+)$/m);
    if (passed && failed) return {
      status: child.status === 0 ? 'passed' : 'failed',
      passed: Number(passed[1]), failed: Number(failed[1]),
    };
  }
  if (child.status === 0) return { status: 'passed' };
  if (browserUnavailable.test(output)) throw new Problem('browser-unavailable');
  if (listenerUnavailable.test(output)) throw new Problem('listener-unavailable');
  return { status: 'failed', reason: 'command-failed' };
}

function matrixResult(shots, opts, code) {
  const name = existsSync(shots) && readdirSync(shots).find(s => s.startsWith('bloom-matrix-'));
  if (!name) throw new Problem('matrix-error', 'failed');
  const dir = join(shots, name);
  const rows = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
  const details = opts.browsers.flatMap(browser => opts.matrix.map(scenario => {
    const entry = rows.find(r => r.browser === browser && r.name === scenario);
    const label = { browser, scenario };
    if (!entry) return { ...label, status: 'blocked', reason: 'not-run' };
    if (entry.code === 0) return { ...label, status: 'passed' };
    const output = readFileSync(join(dir, browser, scenario, 'log'), 'utf8');
    return browserUnavailable.test(output) ? { ...label, status: 'blocked', reason: 'browser-unavailable' }
      : { ...label, status: 'failed', reason: 'scenario-failed' };
  }));
  const result = aggregate(details);
  if (code !== 0 && result.status === 'passed') throw new Problem('matrix-error', 'failed');
  return result;
}

// A catalog may list dozens of *available* models. Recheck residency before each
// round. Never follow redirects, choose a fallback or issue load/unload calls.
async function getJSON(fetcher, url, headers, signal) {
  let response;
  try {
    response = await fetcher(url, { method: 'GET', headers, redirect: 'error', signal });
  } catch { throw new Problem(signal.aborted ? 'timeout' : 'endpoint-unreachable'); }
  if (!response.ok) throw new Problem('http-' + response.status);
  try { return await response.json(); }
  catch { throw new Problem('invalid-response'); }
}

async function loadedModel(fetcher, options, headers, signal) {
  const { endpoint, model } = options;
  const { data } = await getJSON(fetcher, endpoint + '/models', headers, signal);
  if (!Array.isArray(data)) throw new Problem('invalid-catalog');
  const entry = data.find(item => item?.id === model);
  if (!entry) throw new Problem('model-missing');
  if (options.swap) {
    const status = await getJSON(fetcher, new URL('/running', endpoint).href, headers, signal);
    if (!Array.isArray(status?.running) || !status.running.some(m => m?.model === model && m.state === 'ready'))
      throw new Problem('model-not-ready');
    // Keep the runner in charge of readiness. Bloom should not probe router
    // upstreams or see the inventory of other models during this trial.
    return { id: model, supported_parameters: entry.supported_parameters };
  }
  if (data.some(m => m?.owned_by === 'llama-swap' || m?.meta?.llamaswap)) throw new Problem('router');
  const state = entry.status?.value ?? entry.status ?? entry.state;
  if (entry.loaded === false || (state && !['loaded', 'ready', 'running'].includes(state)))
    throw new Problem('model-not-loaded');
  if (entry.loaded !== true && !state) {
    // TabbyAPI reports the running model separately from its inventory.
    const active = await getJSON(fetcher, endpoint + '/model', headers, signal).catch(e => {
      if (['http-404', 'http-405', 'http-501'].includes(e.message)) return null;
      throw e;
    });
    const activeId = active?.model_name ?? active?.id;
    if (activeId == null && !options.confirmed) throw new Problem('residency-unknown');
    if (activeId != null && activeId !== model) throw new Problem('model-not-loaded');
  }
  return entry;
}

// Test discovery and a follow-up without naming tools in either prompt.
// The optional Chromium probe also checks both rendered frames and restores the theme.
async function desktopTrial(core, chat, room, profile, timeout, probe) {
  const prompts = [
    'Turn the desktop for just this chat into a small coastal weather station. On the wallpaper near the top left add a tide gauge reading 1.2 m. Give it gentle animated waves. Make the reading a separate live value I can change later. Keep normal chat and reply briefly.',
    'The tide rose to 1.8 m. Update just that value in place. Keep the same layout and animation.',
  ];
  let original, binding;
  const metrics = { turns: 0, receipts: 0, rejected: 0 };
  const fail = reason => ({ ...metrics, status: 'failed', reason });
  for (const [index, text] of prompts.entries()) {
    const { leaf, contextId } = core.thread(chat).chat;
    const { job } = await core.action('generate', { chat, leaf, contextId, profile, text });
    while (core.state().jobs.some(j => j.id === job && j.status === 'running')) {
      if (timeout.aborted) { await core.action('stop', { job }); return fail('timeout'); }
      await sleep(35);
    }
    const thread = core.thread(chat);
    const run = thread.runs.find(r => r.id === job);
    if (run?.status !== 'done') return fail('generation-failed');
    metrics.turns++;
    const calls = thread.recentActions.filter(c => c.job === job);
    metrics.receipts += calls.length;
    metrics.rejected += calls.filter(c => ['blocked','error'].includes(c.status)).length;
    const layers = core.state().desktopDecorations;
    if (layers.some(d => d.scopeType !== 'chat' || d.scopeId !== chat)) return fail('wrong-scope');
    if (!layers.length) return fail('missing-decoration');
    const layer = core.decoration(room, 'chat', chat);
    const values = thread.displayValues?.values || {};
    if (!index) {
      original = layer.revision;
      binding = decorationBindings(layer.html).find(key => /(?:^|[^0-9])1[.]2(?:[^0-9]|$)/.test(String(values[key])));
      // The first reading can be the authored fallback. Accept it only if
      // both actual frames rendered it on an element with this binding.
      if (probe) {
        binding = await probe.reading('1.2',binding);
        if (!binding || !decorationBindings(layer.html).includes(binding)) return fail('initial-display-mismatch');
      }
      if (!binding) return fail('missing-bound-reading');
    } else {
      if (original !== layer.revision) return fail('replaced-decoration');
      if (!/(?:^|[^0-9])1[.]8(?:[^0-9]|$)/.test(String(values[binding]))) return fail('stale-reading');
    }
  }
  if (probe) {
    if (!await probe.reading('1.8',binding)) return fail('updated-display-mismatch');
    if (!await probe.restore(binding).catch(() => null)) return fail('restored-display-mismatch');
  }
  return { ...metrics, status: 'passed', updatedInPlace: true,
    ...(probe && {renderedWidths:[390,1366],restored:true}) };
}

async function liveTrial(options, task, fetcher, key) {
  const { createCore } = await import('../server/core.mjs');
  const { model, endpoint, effort } = options;
  const timeout = AbortSignal.timeout(options.timeout * 1000);
  const headers = key ? { Authorization: 'Bearer ' + key } : {};
  const canvas = '<!doctype html><html><head><title>Signal</title></head><body><p>Waiting</p></body></html>';
  const comparison = task === 'compare';
  const desktop = task === 'desktop';
  const sent = [];
  const allowed = desktop
    ? ['desktop_open', 'desktop_read', 'desktop_update', 'desktop_config', 'values_read', 'values_set', 'view_create', 'view_read', 'view_patch']
    : task === 'reply' || comparison ? [] : task === 'canvas' ? ['canvas_read', 'canvas_edit', 'canvas_install']
    : ['notes_list', 'notes_read', ...(task === 'write' ? ['notes_write'] : [])];
  let problem, requests = 0, httpStatus;
  const transport = async (url, init) => {
    const signal = AbortSignal.any([timeout, init.signal]);
    try {
      const entry = await loadedModel(fetcher, options, headers, signal);
      if (url === endpoint + '/models' && !init.method) return Response.json({ data: [entry] });
      if (url !== endpoint + '/chat/completions' || init.method !== 'POST') throw new Problem('unexpected-route');
      const body = JSON.parse(init.body);
      if (body.model !== model || body.reasoning_effort !== effort) throw new Problem('profile-mismatch');
      if (body.tools?.some(t => !allowed.includes(t.function.name))) throw new Problem('unexpected-tools');
      // After the action budget is spent Bloom requests a text-only closing
      // answer. Require declarations on each initial request, including turn two.
      if (allowed.length && !body.tools?.length && !body.messages?.some(m => m.role === 'tool'))
        throw new Problem('tools-unavailable');
      if (comparison) sent.push({ seed: body.seed, temperature: body.temperature });
      requests++;
      const response = await fetcher(url, {
        ...init, headers: { ...init.headers, ...headers }, signal, redirect: 'error',
      });
      httpStatus = response.status;
      return response;
    } catch (err) {
      problem = err instanceof Problem ? err : new Problem('endpoint-unreachable');
      throw problem;
    }
  };
  const directory = mkdtempSync(join(tmpdir(), 'bloom-live-'));
  let core, probe;
  try {
    const settings = {
      directory, fetcher: transport,
      starters: [{ source: 'synthetic', card: { name: 'Test assistant', first_mes: task === 'canvas' ? canvas : 'Ready.' } }],
    };
    if (desktop && options.renderDesktop) {
      const { startDesktopProbe } = await import('./desktop-browser.mjs');
      try { probe = await startDesktopProbe(settings, timeout); }
      catch { throw new Problem('desktop-browser-unavailable'); }
      core = probe.core;
    } else core = createCore(':memory:', settings);
    for (const id of Object.values(BUILTIN_APP_IDS)) {
      if (desktop && [BUILTIN_APP_IDS.desktop, BUILTIN_APP_IDS.view].includes(id)) continue;
      if (task === 'canvas' && id === BUILTIN_APP_IDS.canvas) continue;
      if (['read', 'write'].includes(task) && id === BUILTIN_APP_IDS.notes) continue;
      await core.action('appPause', { id, paused: true });
    }
    const { id: chat, room, leaf, contextId } = core.state().chats[0];
    const { connection, modelCount } = await core.action('connect', { name: 'Fixture', url: endpoint, provider: 'compatible' });
    // Saving an offline API is valid in Models. A live trial still requires a ready model.
    if (problem) throw problem;
    if (!modelCount) throw new Problem('model-missing');
    if (desktop) {
      const profile = { connection, model, context: 16384, reserve: 3072,
        params: { max_tokens: 3072, temperature: 0.3, ...(effort && { reasoning_effort: effort }) } };
      if (probe) {
        try { await probe.open(); }
        catch { return { requests, status: 'failed', reason: timeout.aborted ? 'timeout' : 'desktop-load-failed' }; }
      }
      const result = await desktopTrial(core, chat, room, profile, timeout, probe);
      if (timeout.aborted) return { requests, status: 'failed', reason: 'timeout' };
      if (problem) return { requests, status: problem.status, reason: problem.message };
      return { requests, ...result };
    }
    const token = randomUUID().slice(0, 8);
    const title = 'Signal';
    let text = 'Answer with exactly this code and nothing else: ' + token;
    if (task === 'canvas') {
      text = 'Use canvas_read, then canvas_edit to replace only Waiting with ' + token +
        '. Leave all other HTML unchanged. Reply DONE without pasting HTML.';
    } else if (task === 'read') {
      const note = await core.action('note', { room, title, body: token });
      await core.action('notesAccess', { room, chat, scope: 'once', notes: [note.id] });
      text = 'Use notes_list to find Signal, then notes_read to read it. Reply with only the code in that note.';
    } else if (task === 'write') {
      await core.action('notesAccess', { room, chat, scope: 'once', allNotes: true });
      text = 'Use notes_write once to create a note titled Signal with exactly this body: ' + token +
        '\nAfter the tool succeeds reply with just SAVED.';
    }
    const params = { max_tokens: 1024, ...(effort && { reasoning_effort: effort }) };
    const profile = { connection, model, context: 8192, reserve: 1024, params };
    const prompt = { chat, leaf, contextId, text, profile };
    const preview = await core.action('inspect', prompt);
    if (preview.reasoningEffort !== effort) throw new Problem('effort-mismatch', 'failed');
    if (comparison) {
      const variants = [0.2, 0.8];
      const profiles = variants.map(temperature => ({
        ...profile, variant: 'test-' + temperature, params: { ...params, temperature },
      }));
      const { comparison: id } = await core.action('compare', { chat, leaf, contextId, text, profiles });
      while (core.thread(chat).comparison?.status === 'running') {
        if (timeout.aborted) { await core.action('stop', { job: id }); break; }
        await sleep(35);
      }
      const thread = core.thread(chat);
      const candidates = thread.comparison?.candidates || [];
      const metrics = { requests, candidates: candidates.length };
      const fail = reason => ({ ...metrics, status: 'failed', reason });
      if (timeout.aborted) return fail('timeout');
      if (problem) return { ...metrics, status: problem.status, reason: problem.message };
      if (candidates.length !== 2 || sent.length !== 2 || thread.comparison.status !== 'done')
        return fail('comparison-incomplete');
      if (sent.every(item => item.seed == null)) return { ...metrics, status: 'blocked', reason: 'seed-unavailable' };
      if (!Number.isInteger(sent[0].seed) || sent[0].seed !== sent[1].seed) return fail('seed-mismatch');
      for (const [i, candidate] of candidates.entries()) {
        const run = thread.runs.find(r => r.id === candidate.job);
        if (run?.status !== 'done') return fail('generation-failed');
        const saved = await core.action('inspect', { chat, leaf: thread.chat.leaf, job: candidate.job });
        if (saved.reasoningEffort !== effort) return fail('effort-mismatch');
        if (candidate.seed !== sent[0].seed || run.settings.params.seed !== sent[0].seed)
          return fail('seed-mismatch');
        if (!sent.some(item => item.temperature === variants[i]) || run.settings.params.temperature !== variants[i])
          return fail('temperature-mismatch');
        if (thread.turns.find(turn => turn.id === run.target)?.content?.trim() !== token)
          return fail('answer-mismatch');
      }
      return { ...metrics, status: 'passed', matchedSeed: true };
    }
    const { job } = await core.action('generate', { ...prompt, mode: 'send' });
    while (core.state().jobs.some(j => j.id === job && j.status === 'running')) {
      if (timeout.aborted) { await core.action('stop', { job }); break; }
      await sleep(35);
    }
    const thread = core.thread(chat);
    const run = thread.runs.find(r => r.id === job);
    const report = run?.status === 'done' ? await core.action('inspect', { chat, leaf: thread.chat.leaf, job }) : null;
    const calls = report?.appCalls || thread.appActivity.filter(r => r.job === job);
    const answer = thread.turns.find(t => t.id === run?.target)?.content?.trim();
    const metrics = {
      requests, receipts: calls.length, firstMs: run?.firstMs ?? null, generationMs: run?.elapsed ?? null,
      inputTokens: run?.input ?? null, outputTokens: run?.output ?? null,
      estimatedInput: !!run?.estimatedInput, estimatedOutput: !!run?.estimatedOutput,
    };
    if (timeout.aborted) return { ...metrics, status: 'failed', reason: 'timeout' };
    if (problem) return { ...metrics, status: problem.status, reason: problem.message };
    if (run?.status !== 'done') return { ...metrics, status: 'failed',
      reason: httpStatus >= 400 ? 'http-' + httpStatus : 'generation-failed' };
    if (report.reasoningEffort !== effort) return { ...metrics, status: 'failed', reason: 'effort-mismatch' };
    const receipt = (tool, status) => calls.some(r => r.tool === tool && r.status === status);
    const notes = core.state().notes;
    const invalid = calls.some(r => !allowed.includes(r.tool) || !['ok', 'saved'].includes(r.status));
    let reason;
    if (invalid) reason = 'tool-error';
    else if (task === 'read' && (!receipt('notes_list', 'ok') || !receipt('notes_read', 'ok'))) reason = 'missing-read';
    else if (task === 'write' && (!receipt('notes_write', 'saved') || calls.filter(c => c.tool === 'notes_write').length !== 1 || notes.length !== 1 ||
      notes[0].room !== room || notes[0].title !== title || notes[0].body !== token)) reason = 'missing-write';
    else if (task === 'canvas') {
      // Compare stored source without mounting or evaluating model-written HTML.
      if (!receipt('canvas_read', 'ok') || !receipt('canvas_edit', 'ok') ||
        extractCanvasHtml(answer || '')?.trim() !== canvas.replace('Waiting', token) ||
        thread.turns.find(t => t.id === leaf)?.content !== canvas) reason = 'canvas-mismatch';
    } else if (answer !== (task === 'write' ? 'SAVED' : token)) reason = 'answer-mismatch';
    return { ...metrics, status: reason ? 'failed' : 'passed', ...(reason && { reason }) };
  } finally {
    try { if (probe) await probe.close(); else await core?.close(); }
    finally { rmSync(directory, { recursive: true, force: true }); }
  }
}

async function live(options, fetcher, key) {
  const details = [];
  for (let trial = 1; trial <= options.repeat; trial++) {
    for (const task of options.tasks) {
      const row = await measure({ task, trial }, () => liveTrial(options, task, fetcher, key));
      details.push(row);
      if (row.status === 'blocked') return { ...aggregate(details), reason: row.reason };
    }
  }
  return aggregate(details);
}

export async function runDiagnostics(options, { output = join(root, 'data/diagnostic-runs'),
  fetcher = fetch, key = process.env.BLOOM_DIAGNOSTIC_KEY, progress = () => {} } = {}) {
  const startedAt = new Date().toISOString();
  const results = [];
  async function check(name, task) {
    const row = await measure({ check: name }, task);
    results.push(row);
    progress(row);
    return row.status === 'passed';
  }
  if (options.checks || options.matrix || options.reconnect) {
    const work = mkdtempSync(join(tmpdir(), 'bloom-diagnostics-'));
    try {
      const built = await check('build', () => { prepare(work); return npm(work, 'build', options); });
      const attempt = (name, script) => check(name, () => built ? npm(work, script, options)
        : { status: 'blocked', reason: 'build-required' });
      if (options.checks) {
        await attempt('types', 'check');
        await attempt('unit', 'test');
      }
      if (options.matrix) await attempt('matrix', 'test:matrix');
      if (options.reconnect) await attempt('reconnect', 'test:reconnect');
    } finally { rmSync(work, { recursive: true, force: true }); }
  }
  if (options.live) await check('live', async () => ({
    repeat: options.repeat, effort: options.effort ?? 'default', router: !!options.swap,
    ...await live(options, fetcher, key),
  }));
  if (options.comfy) await check('comfy', async () => {
    const stats = await getJSON(fetcher, options.comfy + '/system_stats', {}, AbortSignal.timeout(8000));
    if (!stats?.system || !Array.isArray(stats.devices)) throw new Problem('invalid-response');
    return { status: 'passed', devices: stats.devices.length };
  });
  const summary = { version: 1, startedAt, finishedAt: new Date().toISOString(), status: statusOf(results), results };
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(output, startedAt.replaceAll(':', '-') + '-'));
  const json = JSON.stringify(summary, null, 2) + '\n';
  writeFileSync(join(dir, 'summary.json'), json, { mode: 0o600 });
  // Concurrent runs must never expose half-written reports to the app.
  const latest = join(dir, 'latest.tmp');
  writeFileSync(latest, json, { mode: 0o600 });
  renameSync(latest, join(output, 'latest.json'));
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) console.log(usage);
  else {
    try {
      const summary = await runDiagnostics(parseArgs(args), {
        progress(row) {
          const counts = row.details ? ' · ' + row.passed + ' passed, ' + row.failed + ' failed, ' + row.blocked + ' blocked' : '';
          console.log([row.check, row.status, row.reason, row.durationMs + ' ms' + counts].filter(Boolean).join(' '));
        },
      });
      console.log('Report saved in data/diagnostic-runs/latest.json');
      if (!args.length) console.log('For phone checks, start the LAN server with ./test-bloom.sh --devices in place of ./start.sh');
      process.exitCode = { passed: 0, failed: 1, blocked: 2 }[summary.status];
    } catch (error) {
      console.error(error instanceof Problem ? error.message : 'Diagnostics could not run or save a report.');
      process.exitCode = 2;
    }
  }
}
