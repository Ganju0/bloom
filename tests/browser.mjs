import { openMobileApp } from './mobile-launcher.mjs';
import { activityReply, checkActivity } from './activity.mjs';
import { checkViews, viewReply } from './views.mjs';
import { checkValues, valuesReply } from './shared-values.mjs';
import { canvasReply, checkCanvas } from './canvas.mjs';
import { canvasVaultReply, checkCanvasVault } from './canvas-vault.mjs';
import { checkCharacter, characterReply } from './character.mjs';
import { checkAccess, notesReply } from './access.mjs';
import { checkCompare, checkRegens } from './compare.mjs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lanAddress, lanServer } from '../server/lan.mjs';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { snapshot } from '../server/openbloom.mjs';
import { app } from '../server/index.mjs';
import { createOvisBridge } from '../server/ovis.mjs';
import { readPlan } from '../server/plan.mjs';
import { branchReply, checkBranches } from './branches.mjs';
import assert from 'node:assert/strict';
import { checkSamplers } from './samplers.mjs';
import { checkRecovery } from './recovery.mjs';
import { checkComposer, storyProvider } from './composer.mjs';
import { checkMemory, memoryReply } from './memory.mjs';
import { checkComfy, comfyFetch } from './comfy.mjs';
import { checkHorde, hordeFetch } from './horde.mjs';
import { checkDiagnostics, diagnosticsFetch } from './diagnostics.mjs';
import { checkSettingsApps } from './settings-apps.mjs';
import { checkLlamaSwap, llamaSwapFetch } from './llamaswap.mjs';
const require = createRequire(import.meta.url);
const browserName = process.env.BLOOM_TEST_BROWSER || 'firefox';
if (!['firefox', 'chromium', 'webkit'].includes(browserName)) {
  throw new Error('BLOOM_TEST_BROWSER must be firefox, chromium or webkit');
}
const browserType = require('playwright')[browserName];
// The interrupted batch scenario uses the Studio provider, touch setup and approval flow.
if (process.env.CHECK_OUTPUTS) process.env.CHECK_COMFY = '1';
const directory = mkdtempSync(tmpdir() + '/bloom-a-');
const shots = process.env.SHOTS || directory;
mkdirSync(shots, { recursive: true });
const videoDir = process.env.RECORD_VIDEO
  ? process.env.VIDEO_DIR || (process.env.SHOTS ? shots + '/video' : mkdtempSync(tmpdir() + '/bloom-a-video-'))
  : null;
if (videoDir) mkdirSync(videoDir, { recursive: true });
const requests = [];
const story = storyProvider();
const tuningCatalog = {};
const destinations = [];
let catalog = ['studio/chat:latest'];
let seq = 0;
const fixture = JSON.parse(readFileSync(new URL('../server/starters.json', import.meta.url)))[0];
const reports = directory + '/reports';
mkdirSync(reports);
const ovisLog = [];
let ovisAgyCalls = 0;
let ovisCodexCalls = 0;
let ovisWorkspaceSeq = 1;
let ovisPaneSeq = 2;
const ovisSnapshot = {
  workspaces: [
    {
      workspace_id: 'w1',
      label: 'Project',
      number: 1,
      focused: true,
      active_tab_id: 'w1:t1',
      agent_status: 'done',
      pane_count: 2,
      tab_count: 1,
    },
  ],
  tabs: [
    {
      tab_id: 'w1:t1',
      workspace_id: 'w1',
      label: 'main',
      number: 1,
      agent_status: 'done',
    },
  ],
  panes: [
    {
      pane_id: 'p1',
      workspace_id: 'w1',
      tab_id: 'w1:t1',
      agent: 'omp',
      agent_status: 'done',
      cwd: '/work',
      terminal_title_stripped: 'omp > Project',
      focused: true,
    },
      {
        pane_id: 'p2',
        workspace_id: 'w1',
        tab_id: 'w1:t1',
        agent: null,
        agent_status: 'unknown',
        cwd: '/work/project',
        terminal_title_stripped: 'vi@ai: /work/project',
        focused: false,
      },
  ],
};
const ovisMachines = [
  {
    id: 'local',
    name: 'ai',
    kind: 'local',
    enabled: true,
    state: 'connected',
    error: null,
    snapshot: { workspaces: [{}] },
  },
  {
    id: 'remote-1',
    name: 'n100',
    kind: 'ssh',
    enabled: true,
    state: 'connected',
    error: null,
    snapshot: { workspaces: [{}] },
  },
  {
    id: 'remote-2',
    name: 'storm10x',
    kind: 'ssh',
    enabled: false,
    state: 'disconnected',
    error: null,
    snapshot: { workspaces: [] },
  },
];
const ovisConversations = {
  p1: {
    source: 'omp-transcript',
    turns: [
      ...Array.from({ length: 24 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        ts: null,
        parts: [{ kind: 'text', text: 'Conversation line ' + index + '\nsecond line' }],
      })),
      {
        role: 'assistant',
        ts: null,
        parts: [
          {
            kind: 'text',
            text: '## Result\n\nDone **already** with `code`.\n\n- one\n- two\n\n1. first\n2. second\n\n> quoted\n\n```js\nconst x = 1;\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n[link](https://example.com)',
          },
        ],
      },
      { role: 'user', ts: null, parts: [{ kind: 'text', text: 'Build it' }] },
      { role: 'assistant', ts: null, parts: [{ kind: 'text', text: 'Done already.' }] },
    ],
    metadata: { model: 'test', reasoning_effort: null },
  },
  p2: { source: 'scrollback', turns: [] },
};
let agentScreen = 'agent terminal';
const ovisTerminal = Array.from({ length: 80 }, (_, index) => 'terminal line ' + index).join('\n') + '\n$ ready';
const ovisRemoteSnapshot = {
  workspaces: [
    {
      workspace_id: 'rw1',
      label: 'Remote project',
      number: 1,
      focused: true,
      active_tab_id: 'rw1:t1',
      agent_status: 'working',
      pane_count: 1,
      tab_count: 1,
    },
  ],
  tabs: [
    {
      tab_id: 'rw1:t1',
      workspace_id: 'rw1',
      label: 'main',
      number: 1,
      agent_status: 'working',
    },
  ],
  panes: [
    {
      pane_id: 'rp1',
      workspace_id: 'rw1',
      tab_id: 'rw1:t1',
      agent: 'omp',
      agent_status: 'working',
      cwd: '/srv/app',
      terminal_title_stripped: 'π > Remote task',
      focused: true,
    },
  ],
};
const ovisBridge = createOvisBridge({
  settings: () => ({ url: 'http://ovis.test', token: 'test-token', herdrSocket: '/tmp/ovis-test.sock' }),
  agyUsage: async () => {
    ovisAgyCalls += 1;
    return {
      available: true,
      fetchedAt: Date.now(),
      summary: { weekly: 42, fiveHour: 80 },
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              percent: 42,
              resetTime: new Date(Date.now() + 5 * 86400000).toISOString(),
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              percent: 80,
              resetTime: new Date(Date.now() + 3 * 3600000).toISOString(),
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              percent: 50,
              resetTime: new Date(Date.now() + 2 * 86400000).toISOString(),
            },
            {
              id: '3p-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              percent: 100,
              resetTime: null,
            },
          ],
        },
      ],
    };
  },
  codexUsage: async () => {
    ovisCodexCalls += 1;
    const used = ovisCodexCalls === 1 ? 0 : 12;
    return {
      available: true,
      fetchedAt: Date.now(),
      planType: 'plus',
      ordinaryUsageAllowed: true,
      credits: { hasCredits: false, unlimited: false, balance: '0' },
      limits: [
        {
          id: 'codex',
          name: 'Codex',
          model: null,
          planType: 'plus',
          rateLimitReached: null,
          windows: [
            {
              label: '5h',
              windowMins: 300,
              usedPercent: used,
              remainingPercent: 100 - used,
              resetsAt: Date.now() + 4 * 3600000,
            },
            {
              label: 'Weekly',
              windowMins: 10080,
              usedPercent: 95,
              remainingPercent: 5,
              resetsAt: Date.now() + 3 * 86400000,
            },
          ],
        },
      ],
    };
  },
  fetch: async (url, init) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (path === '/api/session') return Response.json({ snapshot: ovisSnapshot });
    if (path === '/api/pane/conversation') {
      const pane = parsed.searchParams.get('pane_id') || '';
      return Response.json(ovisConversations[pane] || { source: 'scrollback', turns: [] }, {
        headers: { ETag: 'W/"' + JSON.stringify(ovisConversations[pane] || {}).length + '"' },
      });
    }
    if (path === '/api/pane/prompt')
      return Response.json({ prompt: null, suggestion: null, restored: null, outcomes: [] });
    if (path === '/api/machines' && init?.method !== 'PATCH')
      return Response.json({ machines: ovisMachines });
    if (path.startsWith('/api/machines/') && init?.method === 'PATCH') {
      const id = decodeURIComponent(path.split('/').pop() || '');
      const body = JSON.parse(init?.body || '{}');
      ovisLog.push({ path, body });
      const machine = ovisMachines.find((item) => item.id === id);
      if (machine && typeof body.enabled === 'boolean') {
        machine.enabled = body.enabled;
        machine.state = body.enabled ? 'connected' : 'disconnected';
      }
      return Response.json({ ok: true });
    }
    if (path === '/api/machines/remote-1/session')
      return Response.json({ snapshot: ovisRemoteSnapshot });
    if (path === '/api/machines/remote-1/pane/conversation')
      return Response.json(
        {
          source: 'omp-transcript',
          turns: [
            {
              role: 'assistant',
              ts: null,
              parts: [{ kind: 'text', text: 'Remote reply.' }],
            },
          ],
          metadata: { model: 'remote-model', reasoning_effort: null },
        },
        { headers: { ETag: 'W/"remote"' } },
      );
    if (path === '/api/machines/remote-1/pane/prompt')
      return Response.json({ prompt: null, suggestion: null, restored: null, outcomes: [] });
    if (path === '/api/machines/remote-1/pane/read')
      return Response.json({ read: { text: 'remote terminal' } });
    if (
      path === '/api/machines/remote-1/pane/input' ||
      path === '/api/machines/remote-1/pane/keys' ||
      path === '/api/machines/remote-1/pane/prompt/answer'
    ) {
      ovisLog.push({ path, body: JSON.parse(init?.body || '{}') });
      return Response.json({ ok: true });
    }
    if (path === '/api/workspace/create' && init?.method === 'POST') {
      const body = JSON.parse(init?.body || '{}');
      ovisLog.push({ path, body });
      const workspaceId = 'w' + ++ovisWorkspaceSeq;
      const paneId = 'p' + ++ovisPaneSeq;
      const label = body.label || 'New workspace';
      ovisSnapshot.workspaces.push({
        workspace_id: workspaceId,
        label,
        number: ovisSnapshot.workspaces.length + 1,
        focused: false,
        active_tab_id: workspaceId + ':t1',
        agent_status: 'idle',
        pane_count: 1,
        tab_count: 1,
      });
      ovisSnapshot.tabs.push({
        tab_id: workspaceId + ':t1',
        workspace_id: workspaceId,
        label: 'main',
        number: 1,
        agent_status: 'idle',
      });
      ovisSnapshot.panes.push({
        pane_id: paneId,
        workspace_id: workspaceId,
        tab_id: workspaceId + ':t1',
        agent: 'omp',
        agent_status: 'idle',
        cwd: body.cwd || '/work',
        terminal_title_stripped: label,
        focused: false,
      });
      ovisConversations[paneId] = { source: 'scrollback', turns: [] };
      return Response.json({ workspace_id: workspaceId, pane_id: paneId });
    }
    if (path === '/api/workspace/rename' && init?.method === 'POST') {
      const body = JSON.parse(init?.body || '{}');
      ovisLog.push({ path, body });
      const target = ovisSnapshot.workspaces.find(
        (item) => item.workspace_id === body.workspace_id,
      );
      if (target) target.label = body.label;
      return Response.json({ ok: true });
    }
    if (path === '/api/workspace/close' && init?.method === 'POST') {
      const body = JSON.parse(init?.body || '{}');
      ovisLog.push({ path, body });
      ovisSnapshot.workspaces = ovisSnapshot.workspaces.filter(
        (item) => item.workspace_id !== body.workspace_id,
      );
      ovisSnapshot.tabs = ovisSnapshot.tabs.filter(
        (item) => item.workspace_id !== body.workspace_id,
      );
      ovisSnapshot.panes = ovisSnapshot.panes.filter(
        (item) => item.workspace_id !== body.workspace_id,
      );
      return Response.json({ ok: true });
    }
    if (path === '/api/pane/read')
      return Response.json({
        read: { text: parsed.searchParams.get('pane_id') === 'p2' ? ovisTerminal : agentScreen },
      });
    if (path === '/api/pane/input' || path === '/api/pane/keys' || path === '/api/pane/prompt/answer') {
      ovisLog.push({ path, body: JSON.parse(init?.body || '{}') });
      return Response.json({ ok: true });
    }
    if (path === '/api/health') return Response.json({ ok: true });
    return Response.json({ error: { code: 'not_found', message: 'unknown' } }, { status: 404 });
  },
  herdrCall: async (method, params) => {
    ovisLog.push({ method, params });
    if (method === 'agent.prompt' && params.target === 'p1')
      ovisConversations.p1 = {
        ...ovisConversations.p1,
        turns: [
          ...ovisConversations.p1.turns,
          { role: 'user', ts: null, parts: [{ kind: 'text', text: params.text }] },
          { role: 'assistant', ts: null, parts: [{ kind: 'text', text: 'Working on it.' }] },
        ],
      };
    return { ok: true };
  },
});
const agents = process.env.CHECK_AGENTS || process.env.CHECK_AGENTS_TYPING ? (await import('./agent-fixture.mjs')).agentFixture(directory) : null;
const service = app({
  readSystem: () => ({cpu:'Fixture CPU', load:0.1, free:4e9, total:8e9, uptime:3600, gpu:[]}),
  diagnostics: process.env.CHECK_DEVICE ? directory + '/device-runs' : false,
  reports,
  ovis: agents ? undefined : ovisBridge,
  agentOptions: agents?{...agents.options,history:'all'}:undefined,
  starters: process.env.CHECK_OPENBLOOM
    ? JSON.parse(readFileSync(snapshot)).sort((a, b) => a.source.localeCompare(b.source))
    : [
        {
          ...fixture,
          ...(process.env.CHECK_CHARACTER ? {portrait:null}:{}),
          style: process.env.CHECK_BUBBLES ? fixture.style : { configured: false },
          live: null,
          card: { name: 'Sakura', first_mes: process.env.CHECK_BLOOM_B
            ? 'The last ferry pulls away from the dock. A single light glows in the engine room.\n\n*I slip you a weathered notebook.* Do you still have that map?'
            : 'Welcome to Bloom.' },
        },
      ],
  directory,
  fetcher: async (url, options) => {
    if (process.env.CHECK_CONNECTIONS && url.startsWith('https://test.invalid:9100/'))
      throw new TypeError('fetch failed');
    if (process.env.CHECK_DIAGNOSTICS) return diagnosticsFetch(url, options);
    if (process.env.CHECK_COMFY && url.includes('comfy-browser.invalid'))
      return comfyFetch(url, options);
    if (process.env.CHECK_HORDE && url.includes('horde-browser.invalid'))
      return hordeFetch(url, options);
    if (process.env.CHECK_LLAMASWAP && url.includes('llamaswap-browser.invalid'))
      return llamaSwapFetch(url, options);
    if (process.env.CHECK_SAMPLERS && url.endsWith('/models'))
      return Response.json({
        data: [{ id: 'Qwen-27B', supported_parameters: tuningCatalog.supported, reasoning_efforts: tuningCatalog.efforts }],
      });
    if (process.env.CHECK_PROMPT && url.endsWith('/models'))
      return Response.json({ data: [{ id: 'Qwen-27B', reasoning_efforts: ['low', 'high', 'xhigh'] }] });
    if (process.env.CHECK_SUMMARY && url.endsWith('/models'))
      return Response.json({ data: [{ id: 'Qwen-27B', context_length: 8192 }] });
    if (process.env.CHECK_LIMITS && url.endsWith('/models'))
      return Response.json({
        data: [
          { id: 'Short', max_model_len: 4096 },
          { id: 'Large', context_length: 1048576 },
          { id: 'Unknown' },
        ],
      });
    if (url.endsWith('/props') || url.endsWith('/api/ps')) return Response.json({});
    if (process.env.CHECK_PROVIDERS && url.endsWith('/models'))
      return Response.json({ data: catalog.map((id) => ({ id })) });
    if (url.endsWith('/models'))
      return Response.json({
        data: process.env.CHECK_FEATURES || process.env.CHECK_FAVORITES
          ? Array.from({ length: 44 }, (_, i) => ({ id: 'Model ' + (i + 1) }))
          : (process.env.CHECK_COMPOSER || process.env.CHECK_CHAT_READING)
            ? [{ id: 'Qwen4-35B-A3B-Instruct-2507-Q8_0-MTP' }]
            : [{ id: 'Qwen-27B' }],
      });
    if (process.env.CHECK_ATMOSPHERE) return (await import('./atmosphere.mjs')).desktopReply(JSON.parse(options.body));
    if (process.env.CHECK_BRANCHES) return branchReply(JSON.parse(options.body));
    if (process.env.CHECK_VIEWS) return viewReply(JSON.parse(options.body),requests);
    if (process.env.CHECK_VALUES) return valuesReply(JSON.parse(options.body),requests);
    if (process.env.CHECK_CANVAS) return canvasReply(JSON.parse(options.body),requests);
    if (process.env.CHECK_LINKS) {
      requests.push(JSON.parse(options.body));
      return Response.json({choices:[{message:{content:'The ferry is waiting.'}}]});
    }
    if (process.env.CHECK_PI) {
      const body = JSON.parse(options.body || '{}');
      const msgs = body.messages || [];
      const last = msgs[msgs.length - 1];
      const toolNames = (body.tools || []).map((t) => t.function?.name);
      const toolMsgs = msgs.filter((m) => m.role === 'tool');

      const workspaceReply = (await import('./pi-agent-browser.mjs')).piWorkspaceReply(body);
      if (workspaceReply) return workspaceReply;
      if (last?.role === 'user' && String(last.content || '').includes('SLOW_PI_TASK')) {
        return new Promise((_, reject) =>
          options.signal?.addEventListener('abort', () => reject(options.signal.reason || new Error('Aborted'))),
        );
      }

      if (last?.role === 'user' && String(last.content || '').includes('6 * 7')) {
        return Response.json({
          choices: [{ message: { content: 'Answer: 42.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 15, completion_tokens: 6 },
        });
      }

      // Main chat character turn delegating to Pi
      if (toolNames.includes('pi_build_webapp')) {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'chat_pi_1',
                  type: 'function',
                  function: {
                    name: 'pi_build_webapp',
                    arguments: JSON.stringify({
                      action: 'create',
                      title: 'Radio Deck',
                      goal: 'Create a 2-file retro radio deck web app.',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'I asked Pi to build Radio Deck—preview or install it below.' }, finish_reason: 'stop' }],
        });
      }

      // Create-mode Pi turn (delegated by character or focused room create)
      if (toolNames.includes('webapp_propose_create') && !toolNames.includes('rooms_list')) {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'pi_create_1',
                  type: 'function',
                  function: {
                    name: 'webapp_propose_create',
                    arguments: JSON.stringify({
                      title: 'Radio Deck',
                      summary: 'Built 2-file retro radio deck',
                      html: '<!doctype html><html><head><title>Radio Deck</title></head><body><h1 id="deckTitle">Radio Deck</h1><script src="deck.js"></script></body></html>',
                      files: [{ path: 'deck.js', content: 'document.getElementById("deckTitle").dataset.ready = "1";' }],
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Staged Radio Deck for review.' }, finish_reason: 'stop' }],
        });
      }

      const hasTools = toolNames.length > 0;
      if (!hasTools) {
        return Response.json({
          choices: [{ message: { content: 'Answer: 42.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 15, completion_tokens: 6 },
        });
      }
      if (last?.role === 'user') {
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{ id: 'pi_tc_1', type: 'function', function: { name: 'vault_inspect_app', arguments: '{}' } }],
            },
            finish_reason: 'tool_calls',
          }],
        });
      }
      if (toolMsgs.length === 1) {
        const fixedHtml = '<!doctype html><html><head><title>Dice Fixed</title></head><body><button>Roll Fixed</button></body></html>';
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: 'pi_tc_2',
                type: 'function',
                function: {
                  name: 'vault_propose_edit',
                  arguments: JSON.stringify({
                    title: 'Dice Fixed',
                    summary: 'Fixed Roll button click handler and restored layout.',
                    html: fixedHtml,
                  }),
                },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        });
      }
      return Response.json({
        choices: [{ message: { content: 'Staged v2 for your review.' }, finish_reason: 'stop' }],
      });
    }
    if (process.env.CHECK_CANVAS_VAULT) return canvasVaultReply(JSON.parse(options.body));
    if (process.env.CHECK_CHARACTER) return characterReply(JSON.parse(options.body));
    if (process.env.CHECK_ACTIVITY) return activityReply(JSON.parse(options.body),requests,options.signal);
    if (process.env.CHECK_ACCESS) return notesReply(JSON.parse(options.body));
    if (process.env.CHECK_MEMORY) return memoryReply(JSON.parse(options.body));
    if (process.env.CHECK_COMFY) return comfyFetch(url, options);
    const body = JSON.parse(options.body);
    requests.push(body);
    if (process.env.CHECK_STAGE)
      return Response.json({choices:[{message:{content:'The lantern sways in a loop.'},finish_reason:'stop'}]});
    if (process.env.CHECK_POPUP && body.messages?.[0].content.startsWith('You are the Bloom help assistant.'))
      return (await import('./popup-assistant.mjs')).popupReply(body, options.signal);
    if (process.env.CHECK_BLOOM_B) {
      if (requests.length===1 || requests.length===4) return story.response(options.signal);
      return Response.json({ choices:[{ message:{content:requests.length===2
        ? 'Under the stairs, by the old radio.' : 'Look for a loose board near the blue lantern.'} }] });
    }
    if (process.env.CHECK_REGEN) {
      if (requests.length === 16) return story.response(options.signal);
      await new Promise(resolve => setTimeout(resolve, requests.length === 10 ? 700 : 95));
      return Response.json({choices:[{message:{content:'Result ' + requests.length}}]});
    }
    if (process.env.CHECK_COMPARE) {
      if (requests.length >= 8) return new Response('Model unavailable', {status:503});
      if ([1,7].includes(requests.length)) return story.response(options.signal);
      if (requests.length > 2) return Response.json({choices:[{message:{content:'Attempt ' + requests.length}}]});
      await new Promise((resolve) => setTimeout(resolve, 400));
      return Response.json({choices:[{message:{reasoning:'Check the river level.',content:'The river had swallowed a whole street, lamps and all.'}}],
        usage:{prompt_tokens:305,completion_tokens:15,cost:0.0002}});
    }
    if (process.env.CHECK_RECOVERY) {
      if (body.messages?.at(-1).content === 'Check the repeated reply')
        return Response.json({ choices: [{ message: {content: 'The same lantern passed the window again. '.repeat(1000)} }] });
      if (body.messages?.at(-1).content === 'Check repeated thinking')
        return Response.json({ choices: [{ message: {reasoning: 'Check the previous calculation. '.repeat(1000)} }] });
      if (requests.length <= 2) return story.response(options.signal);
      if (requests.length === 3) return Response.json({ choices: [{ text: ' above the lake.' }] });
      return new Response('data: {"choices":[{"delta":{"content":"The owl turned"}}]}\n\n');
    }
    if (process.env.CHECK_STREAM_PERF || process.env.CHECK_CHAT_READING) return story.response(options.signal);
    if (process.env.CHECK_COMPOSER && requests.length === 1) return story.response(options.signal);
    if (process.env.CHECK_SSE) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 3000);
        options.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(options.signal.reason || new Error('aborted'));
          },
          { once: true },
        );
      });
      return new Response(
        'data: {"choices":[{"delta":{"content":"Buffered reply."}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    if (process.env.CHECK_SUMMARY && body.messages?.[0]?.content.startsWith('Suggest a specific'))
      return Response.json({ choices: [{ message: { content: 'The Blue Notebook' } }] });
    if (process.env.CHECK_SUMMARY && body.messages?.[0]?.content.startsWith('Summarize the supplied'))
      return Response.json({
        choices: [
          {
            message: {
              content:
                'At the station, Sakura found a smoke-scented letter with fresh ink in a blue notebook.',
            },
          },
        ],
      });
    if (body.prompt) return Response.json({ choices: [{ text: ' Another cup?' }] });
    destinations.push(url);
    if (body.messages?.at(-1).content === 'Keep writing')
      return new Promise((_, reject) =>
        options.signal.addEventListener('abort', () => reject(options.signal.reason)),
      );
    const answer =
      body.messages.at(-1).content === 'Run a game'
        ? '```html\n<title>Counter</title><button id="play">Play</button><script>play.onclick=()=>window.bloom.save({score:8})</script>\n```'
        : ++seq === 1
          ? 'Welcome back. *Sakura waves.*'
          : 'My second reply.';
    return new Response(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: process.env.CHECK_PROMPT ? { content: answer } : { reasoning_content: 'Consider the scene.', content: answer } }],
          ...(process.env.CHECK_PROMPT && { usage: { completion_tokens_details: { reasoning_tokens: 0 } } }),
        }) +
        '\n\ndata: [DONE]\n\n',
    );
  },
});
// Give each worker a disposable HTTPS origin. File uploads, blob URLs and
// browser downloads must travel through the browser's own network stack.
// The fixture accepts only this browser context and never shares the live DB.
const key = randomUUID();
const ip = lanAddress(process.env.BLOOM_LAN_IP);
const {server} = lanServer(directory, (req, res) => {
  if (req.headers['x-test-device'] !== key && req.headers.cookie !== 'bloom-fixture=' + key)
    return res.writeHead(404).end();
  if (process.env.CHECK_COMPOSER && req.url === '/api/generate') {
    const end = res.end.bind(res);
    res.end = (...args) => {
      void story.acknowledge().then(() => end(...args));
      return res;
    };
  }
  return service.handle(req, res);
}, ip);
server.listen(0, '0.0.0.0');
await once(server, 'listening');
const origin = 'https://' + ip + ':' + server.address().port;
const browser = await browserType.launch({executablePath:process.env.BLOOM_TEST_EXECUTABLE || undefined});
console.log('Testing', browserName, browser.version());
const browserContext = await browser.newContext({
  baseURL: origin,
  extraHTTPHeaders: {'X-Test-Device': key},
  ignoreHTTPSErrors: true,
  viewport: { width: 1366, height: 820 },
  ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } } } : {}),
  hasTouch: !!(
    process.env.CHECK_COMPARE ||
    process.env.CHECK_REGEN ||
    process.env.CHECK_MENUS ||
    process.env.CHECK_SAMPLERS ||
    process.env.CHECK_RECOVERY ||
    process.env.CHECK_CHAT_READING ||
    process.env.CHECK_COMPOSER ||
    process.env.CHECK_REPLY_DRAFTS ||
    process.env.CHECK_SUMMARY ||
    process.env.CHECK_LIMITS ||
    process.env.CHECK_CONTEXT ||
    process.env.CHECK_PROMPT ||
    process.env.CHECK_POPUP ||
    process.env.CHECK_PROVIDERS ||
    process.env.CHECK_BRANCHES ||
    (process.env.CHECK_VIEWS && !process.env.VIEW_MOUSE) || process.env.CHECK_VALUES || process.env.CHECK_CANVAS || process.env.CHECK_CANVAS_VAULT || process.env.CHECK_LINKS || process.env.CHECK_CHARACTER || process.env.CHECK_ACCESS ||
    process.env.CHECK_ACTIVITY ||
    process.env.CHECK_CHAT_TRASH ||
    process.env.CHECK_MEMORY ||
    process.env.CHECK_PERSONAS ||
    process.env.CHECK_FILES ||
    process.env.CHECK_LORE ||
    process.env.CHECK_STAGE ||
    process.env.CHECK_COMFY ||
    process.env.CHECK_HORDE ||
    process.env.CHECK_DIAGNOSTICS ||
    process.env.CHECK_APPS ||
    process.env.CHECK_LLAMASWAP ||
    process.env.CHECK_ATMOSPHERE ||
    process.env.CHECK_DESKTOP_APPEARANCE ||
    process.env.CHECK_GRID ||
    process.env.CHECK_PI
  ),
});
// WebKit transfers downloads to its own network process without extra headers.
await browserContext.addCookies([{name:'bloom-fixture',value:key,url:origin,secure:true,httpOnly:true}]);
const p = await browserContext.newPage();
const errors = [];
p.setDefaultTimeout(4000);
p.on('pageerror', (e) => {
  errors.push(e.message);
  console.error(e);
});
p.on('console', (m) => {
  if (m.type() === 'error') console.error(m.text().slice(0, 220));
});
const events = Object.assign(new EventEmitter(), {
  setHeader() {},
  writeHead() {},
  end() {},
  write(line) {
    const value = line.split('data: ')[1]?.trim();
    if (value) void p.evaluate((v) => window.bloomEvent?.(v), value).catch(() => {});
  },
});
await service.handle({ url: '/api/events', method: 'GET' }, events);
await p.addInitScript((bufferEvents) => {
  window.EventSource = class extends EventTarget {
    constructor(url) {
      super();
      if (String(url).startsWith('/api/events')) {
        const connected = () => {
          this.onopen?.();
          if (!bufferEvents) this.onmessage?.({ data: '{"event":"sync"}' });
        };
        window.bloomEvent = (message) => {
          if (!bufferEvents) this.onmessage?.({ data: message });
        };
        setTimeout(connected, 40);
      }
    }
    close() {}
  };
}, !!process.env.CHECK_SSE);
await browserContext.route(url => url.origin !== origin && !['blob:', 'data:'].includes(url.protocol), route => {
  const url = new URL(route.request().url());
  if (url.port === '7318') return route.fulfill({
    contentType: 'text/html',
    headers: { 'content-security-policy': "frame-ancestors 'self' " + origin },
    body: 'Ovis test window',
  });
  return route.abort();
});
p.on('response', res => {
  if (res.status() >= 400) console.log(new URL(res.url()).pathname, res.status());
});
async function shot(name) {
  await p.waitForTimeout(300);
  if (process.env.CHECK_SUMMARY)
    writeFileSync(
      shots + '/' + name + '.json',
      JSON.stringify(
        await p.evaluate(() =>
          [
            ...document.querySelectorAll(
              '.contextWarning button,.summaryDivider,.recap :is(button,summary,textarea,.recapText,.budget,p)',
            ),
          ]
            .filter((e) => e.offsetWidth)
            .map((e) => [
              e.innerText || e.tagName,
              ...['x', 'y', 'width', 'height'].map((k) => Math.round(e.getBoundingClientRect()[k])),
            ]),
        ),
      ),
    );
  if (process.env.CHECK_CHAT_READING || process.env.CHECK_CHAT_TRASH || process.env.CHECK_DESKTOP_APPEARANCE || process.env.CHECK_STAGE || process.env.CHECK_AGENTS || process.env.CHECK_VIEWS || process.env.CHECK_VALUES || process.env.CHECK_CANVAS || process.env.CHECK_CHARACTER || process.env.CHECK_ACCESS || process.env.CHECK_FILES || process.env.CHECK_LORE || process.env.CHECK_PERSONAS || process.env.CHECK_COMPARE || process.env.CHECK_REGEN || process.env.CHECK_LLAMASWAP || process.env.CHECK_COMFY || process.env.CHECK_HORDE || process.env.CHECK_DIAGNOSTICS || process.env.CHECK_APPS) {
    const boxes = await p.evaluate(() => [...document.querySelectorAll(':is(.window,.pop,.comparison,.chat,.composer,.game,.canvasResult,.liveView) :is(button, input, label, select, textarea, summary, strong, h3)')].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width && r.height && !el.closest('[inert]') && r.left < innerWidth && r.right > 0 && r.top < innerHeight && r.bottom > 0;
    }).map(el => {
      const {x, y, width, height} = el.getBoundingClientRect();
      return [el.getAttribute('aria-label') || el.innerText || el.tagName, ...[x,y,width,height].map(Math.round)];
    }));
    writeFileSync(shots + '/' + name + '.json', JSON.stringify(boxes));
  }
  await p.screenshot({ path: shots + '/' + name + '.png', timeout: 3500 });
  console.log(name);
}
// Measure rendered backgrounds under visible lines of white conversation text.
// Keep layout unchanged and ignore the extra contrast from the text shadow.
async function proseContrast(selector = '.body > .prose') {
  await p.evaluate((selector) => {
    const stream = document.querySelector('.stream');
    if (!stream) return;
    const sr = stream.getBoundingClientRect();
    const nodes = [...document.querySelectorAll(selector)];
    const hasVisible = nodes.some((n) => {
      const r = n.getBoundingClientRect();
      return r.height > 0 && r.bottom > sr.top + 4 && r.top < sr.bottom - 4;
    });
    if (!hasVisible && nodes.length) {
      nodes.at(-1).scrollIntoView({ block: 'center' });
    }
  }, selector);
  const hide = await p.addStyleTag({ content: '.prose { visibility: hidden }' });
  const png = (await p.screenshot()).toString('base64');
  await hide.evaluate((el) => el.remove());
  const ratio = await p.evaluate(async ({data,selector}) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const stream = document.querySelector('.stream').getBoundingClientRect();
    const linear = Array.from({ length: 256 }, (_, i) =>
      i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
    );
    let max = -1;
    for (const node of document.querySelectorAll(selector)) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        for (
          let y = Math.ceil(Math.max(line.top, stream.top));
          y < Math.min(line.bottom, stream.bottom);
          y++
        ) {
          for (let x = Math.ceil(line.left); x < line.right; x++) {
            const i = (y * canvas.width + x) * 4;
            max = Math.max(
              max,
              0.2126 * linear[pixels[i]] +
                0.7152 * linear[pixels[i + 1]] +
                0.0722 * linear[pixels[i + 2]],
            );
          }
        }
      }
    }
    const [r, g, b] = getComputedStyle(document.querySelector(selector))
      .color.match(/\d+/g)
      .map(Number);
    return (0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b] + 0.05) / (max + 0.05);
  }, {data:png,selector});
  console.log('Prose contrast', ratio.toFixed(2));
  assert.ok(ratio >= 4.5, 'Insufficient contrast behind chat text');
}
const click = (name) => p.getByRole('button', { name, exact: true }).first().click();
const chat = p.locator('.composer textarea').last();
async function checkSummary() {
  const { core } = service;
  const c = await core.action('connect', {
    url: 'http://example.invalid/v1',
    name: 'Studio',
    provider: 'compatible',
  });
  const chatId = core.state().chats[0].id;
  const read = () => core.thread(chatId);
  for (const text of [
    'Can you remember what happened at the station? Sakura found a letter in a blue notebook. The ink was still wet, and the envelope had a faint smell of smoke.',
    'What do we know so far?',
  ]) {
    await core.action('generate', {
      chat: chatId,
      mode: 'send',
      profile: { ...c, context: 8192, reserve: 2048, params: {} },
      leaf: read().chat.leaf,
      text,
    });
    await new Promise((resolve) => setImmediate(resolve));
  }
  const before = read();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  const dialog = p.getByRole('dialog');
  const input = dialog.getByRole('textbox', { name: 'Summary for this branch' });
  const draft =
    'Private draft ' +
    'scene '.repeat(1900) +
    'The conductor waves from the window. Keep the blue notebook sealed until Sakura meets the stationmaster.';
  await chat.fill(draft);
  const summarize = p.getByRole('button', { name: 'Summarize first half', exact: true });
  await summarize.waitFor();
  await shot('summary-warning');
  await summarize.tap();
  await dialog.getByText(/Source messages · #2–3/).click();
  await dialog.getByText(/Can you remember/).waitFor();
  assert.doesNotMatch(await dialog.textContent(), /Private draft|What do we know/);
  await shot('summary-source');
  assert.equal(requests.length, 2);
  await click('Generate preview');
  await input.waitFor();
  assert.equal(requests.length, 3);
  assert.doesNotMatch(
    JSON.stringify(requests.at(-1)),
    /Private draft|What do we know|Welcome to Bloom|Canvas instructions/,
  );
  assert.deepEqual(read().turns, before.turns);
  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [390, 844],
    [768, 844],
    [1280, 850],
    [1920, 1080],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(150);
    if (!(await input.isVisible())) {
      await p.getByRole('button', { name: 'Review summary', exact: true }).first().click();
      await input.waitFor();
    }
    assert.ok(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          [...el.querySelectorAll('button,textarea,.recap')].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
      ),
    );
    await shot('summary-preview-' + width);
  }
  await click('Dismiss');
  assert.equal(await chat.inputValue(), draft);
  await p.reload();
  await click('Review summary');
  await input.waitFor();
  await input.fill('A sealed letter was tucked inside the notebook.');
  await click('Apply summary');
  const divider = p.locator('.summaryDivider');
  await divider.waitFor();
  assert.equal(await divider.count(), 1);
  assert.equal(read().chat.summaries[0].text, 'A sealed letter was tucked inside the notebook.');
  assert.deepEqual(read().turns, before.turns);
  await divider.scrollIntoViewIfNeeded();
  await shot('summary-applied');
  await click('Inspect prompt');
  await dialog
    .getByText(/Summary · #2–3/)
    .first()
    .waitFor();
  await click('Branch summaries');
  await dialog.getByText('A sealed letter was tucked inside the notebook.').waitFor();
  await shot('summary-history');
  await click('Undo summary');
  await divider.waitFor({ state: 'hidden' });
  assert.equal(read().chat.summaries.length, 0);
  assert.deepEqual(read().turns, before.turns);
  assert.equal(requests.length, 3);
  await click('Inspect prompt');
  await dialog.getByRole('button', { name: 'Summarize first half' }).click();
  await click('Generate preview');
  await input.waitFor();
  await click('Discard');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(!read().summaryPreview);
  assert.equal(read().chat.summaries.length, 0);
  await click('Recent chats');
  await click('Open chat manager');
  await click('Manage & stats');
  await waitForPage('Manage & stats');
  const title = p.getByLabel('Chat title', { exact: true });
  await click('Suggest title');
  await p.waitForFunction(
    () => document.querySelector('[aria-label="Chat title"]')?.value === 'The Blue Notebook',
  );
  assert.equal(read().chat.title, before.chat.title);
  assert.equal(await p.locator('.toast').count(), 0);
  await shot('chat-title');
  await p.setViewportSize({ width: 320, height: 568 });
  await shot('chat-title-320');
  assert.ok(await title.evaluate((el) => el.form.scrollWidth <= el.form.clientWidth));
  await title.fill('The Blue Notebook at Noon');
  await click('Rename');
  await p.waitForTimeout(300);
  assert.equal(read().chat.title, 'The Blue Notebook at Noon');
  assert.deepEqual(read().turns, before.turns);
}

async function checkLimits() {
  const { core } = service;
  await core.action('connect', {
    url: 'http://example.invalid/v1',
    name: 'Library',
    provider: 'llamacpp',
  });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  const dialog = p.getByRole('dialog');
  const warning = p.locator('.contextWarning');
  const send = p.getByRole('button', { name: 'Send', exact: true });
  const toggle = dialog.getByRole('checkbox', { name: 'Auto context' });
  const manual = dialog.getByRole('spinbutton', { name: 'Context value' });
  const settings = async () => {
    await click('Chat menu');
    await click('Samplers');
    await dialog.getByRole('button', { name: 'Token limits' }).click();
    await toggle.scrollIntoViewIfNeeded();
  };
  const swap = async (id) => {
    await p.getByRole('button',{ name:/^Switch model ·/ }).click();
    await dialog.locator('.modelPick').filter({ hasText: id }).tap();
  };
  await swap('Short');
  await settings();
  assert.ok(await toggle.isChecked());
  assert.equal(await manual.count(), 0);
  const replyLimit = dialog.getByRole('spinbutton', { name: 'Reply limit value' });
  assert.equal(await replyLimit.inputValue(), '');
  await dialog.getByText('Context · 4,096', { exact: false }).waitFor();
  await shot('context-auto');
  await toggle.uncheck();
  assert.equal(await manual.inputValue(), '4096');
  const slider = dialog.getByRole('slider', { name: 'Context', exact: true });
  await slider.press('ArrowRight');
  assert.ok(Number(await manual.inputValue()) > 4096 && Number(await manual.inputValue()) < 8192);
  await manual.fill('8192');
  await manual.scrollIntoViewIfNeeded();
  await shot('context-manual');
  await click('Dismiss');
  await p.reload();
  await settings();
  assert.equal(await manual.inputValue(), '8192');
  await toggle.check();
  await click('Dismiss');
  const draft =
    'How does this story end? ' +
    // Leave room for the current default desktop and view tool definitions.
    'scene '.repeat(200) +
    'The train pulls away, leaving a single envelope on the bench. Sakura recognizes the handwriting. Tell me what she does next, and leave the letter sealed for now.';
  const posted = [];
  p.on('request', (req) => {
    if (req.method() === 'POST') posted.push(req.url());
  });
  await chat.fill(draft);
  await p.locator('[data-level=near]').waitFor();
  await shot('context-near');
  assert.equal(requests.length, 0);
  assert.deepEqual(posted, []);
  await send.tap();
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].max_tokens, undefined);
  const question = 'What happened next? ' + 'story '.repeat(200).trimEnd();
  await chat.fill(question);
  await p.locator('[data-level=trim]').waitFor();
  await shot('context-trim');
  await click('Inspect prompt');
  await dialog.getByText(/omitted to fit the context/).waitFor();
  assert.doesNotMatch(await dialog.textContent(), /How does this story end/);
  await click('Dismiss');
  assert.equal(await chat.inputValue(), question);
  await send.tap();
  await p.getByText('My second reply.', { exact: true }).waitFor();
  assert.equal(requests.length, 2);
  assert.doesNotMatch(
    JSON.stringify(requests.at(-1)),
    /How does this story end|autoContext|contextSource/,
  );
  assert.match(JSON.stringify(requests.at(-1)), /What happened next/);
  const thread = core.thread(core.state().chats[0].id);
  assert.equal(thread.turns[1].content, draft.trim());
  assert.equal(thread.runs[0].settings.context, 4096);
  assert.equal(thread.runs[0].settings.contextSource, 'reported');
  assert.equal(thread.runs[0].settings.reserve, 0);
  const huge = 'too long '.repeat(1500).trimEnd();
  await chat.fill(huge);
  await p.locator('[data-level=over]').waitFor();
  assert.ok(await send.isDisabled());
  await chat.press('Enter');
  assert.equal(await chat.inputValue(), huge + '\n');
  await chat.fill(huge);
  assert.equal(requests.length, 2);
  for (const [width, height] of [
    [320, 568],
    [360, 390],
    [768, 844],
    [1280, 800],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    assert.ok(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await shot('context-over-' + width);
    if (width === 1280) {
      await chat.press('Enter');
      assert.equal(await chat.inputValue(), huge);
      assert.equal(requests.length, 2);
    }
  }
  await click('Limits');
  await toggle.waitFor();
  assert.ok(
    await toggle.evaluate((el) => {
      const page = el.closest('.page').getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return b.top >= page.top && b.bottom <= page.bottom;
    }),
  );
  await toggle.uncheck();
  assert.equal(await manual.inputValue(), '8192');
  await click('Dismiss');
  assert.equal(await chat.inputValue(), huge);
  assert.ok(await send.isEnabled());
  await swap('Large');
  await settings();
  assert.ok(await toggle.isChecked());
  await dialog.getByText(/Context · 1,048,576/).waitFor();
  await click('Dismiss');
  await swap('Unknown');
  await settings();
  await dialog.getByText(/Fallback/).waitFor();
  await dialog.getByText(/Context · 16,384/).waitFor();
  await click('Dismiss');
  await swap('Short');
  await settings();
  assert.equal(await manual.inputValue(), '8192');
  // Migrate the same settings saved by a browser before the Auto fields existed.
  await p.evaluate(() => {
    const profiles = JSON.parse(localStorage.getItem('bloom-a.tuning'));
    const id = localStorage.getItem('bloom-a.model');
    delete profiles[JSON.parse(id)].autoContext;
    delete profiles[JSON.parse(id)].autoReply;
    profiles[JSON.parse(id)].max_tokens = 2048;
    localStorage.setItem('bloom-a.tuning', JSON.stringify(profiles));
  });
  await p.reload();
  await settings();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await manual.inputValue(), '8192');
  assert.equal(await replyLimit.inputValue(), '');
  // A deliberate manual 2048 set after migration stays 2048 across reloads.
  await replyLimit.fill('2048');
  await p.reload();
  await settings();
  assert.equal(await replyLimit.inputValue(), '2048');
  assert.equal(requests.length, 2);
}

async function checkContextEditor() {
  const { core } = service;
  const selected = core.state().chats[0];
  const id = selected.id;
  const profile = {
    ...(await core.action('connect', { name: 'Example', url: 'http://example.invalid/v1' })),
    context: 16384,
    reserve: 2048,
    params: {},
  };
  await core.action('generate', {
    chat: id,
    leaf: selected.leaf,
    text: 'Tell me about baseball.',
    profile,
  });
  while (core.state().jobs.some((j) => j.status === 'running')) await p.waitForTimeout(10);
  const inspector = p.getByRole('dialog');
  const preview = () => inspector.getByText('Proposed context', { exact: true }).waitFor();
  const noOverflow = async () =>
    assert.ok(
      await inspector.locator('.interior').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  const open = async () => {
    await click('Inspect prompt');
  };
  const save = async () => {
    await click('Save to branch');
    await inspector.getByRole('button', { name: 'Edit context' }).waitFor();
  };
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  await chat.fill('Explain it again');
  await open();
  await click('Edit context');
  await inspector.getByRole('searchbox').fill('baseball');
  await shot('context-list');
  await inspector.getByRole('button', { name: /baseball/ }).tap();
  await inspector.getByLabel('Send to the model').selectOption('replace');
  await inspector.getByLabel('Replacement text').fill('Tell me about basketball.');
  await inspector.getByLabel('Insert a message').selectOption('before');
  await inspector.getByLabel('Inserted text').fill('The reader is new to sports.');
  for (const [width, height] of [
    [320, 568],
    [360, 740],
    [768, 844],
    [1280, 800],
    [1920, 1080],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await noOverflow();
    await shot('context-edit-' + width);
  }
  await click('Preview');
  await preview();
  assert.equal(requests.length, 1);
  assert.equal(core.thread(id).chat.edits, undefined);
  assert.doesNotMatch(await inspector.innerText(), /baseball/);
  const proposed = await inspector.locator('.promptMessage').evaluateAll((items) =>
    items.map((el) => ({
      role: el.dataset.role,
      content: [...el.querySelectorAll('.promptText')].map((e) => e.textContent).join('\n\n'),
    })),
  );
  assert.ok(proposed.some((m) => m.content.includes('basketball')));
  assert.ok(proposed.some((m) => m.content.includes('new to sports')));
  await shot('context-preview');
  await click('Back');
  assert.equal(
    await inspector.getByLabel('Replacement text').inputValue(),
    'Tell me about basketball.',
  );
  assert.equal(
    await inspector.getByLabel('Inserted text').inputValue(),
    'The reader is new to sports.',
  );
  await click('Preview');
  await preview();
  await save();
  await inspector.getByText('1 edited message').waitFor();
  await click('Dismiss');
  await p.getByText('Tell me about baseball.', { exact: true }).first().waitFor();
  await p.getByText('Model sees different text · Context added before').waitFor();
  await shot('message-markers');
  assert.equal(await chat.inputValue(), 'Explain it again');
  await click('Send');
  await p.getByText('My second reply.', { exact: true }).waitFor();
  assert.deepEqual(requests.at(-1).messages, proposed);
  await p.locator('.stream article').nth(2).getByRole('button',{name:'Message actions'}).click();
  await click('Message details');
  await p.getByRole('dialog',{name:'Message details #3'}).waitFor();
  await inspector.getByText('Sent prompt').waitFor();
  assert.equal(await inspector.getByRole('button', { name: 'Edit context' }).count(), 0);
  assert.match(await inspector.textContent(), /baseball/);
  await click('Dismiss');
  await open();
  await click('Edit context');
  await click('Edited · 1');
  await inspector.getByRole('button', { name: /basketball/ }).tap();
  await inspector.getByLabel('Send to the model').selectOption('exclude');
  await inspector.getByLabel('Exclude through message').fill('3');
  await click('Preview');
  await preview();
  await save();
  await inspector.getByText(/Messages #2–3 excluded/).waitFor();
  await click('Edit context');
  await click('Edited · 2');
  await inspector.getByRole('button', { name: /#2 ·/ }).tap();
  await click('Reset message');
  await preview();
  await save();
  await inspector.getByText(/Message #3 excluded/).waitFor();
  await click('Edit context');
  await click('Edited · 1');
  await inspector.getByRole('button', { name: /#3 ·/ }).tap();
  await inspector.getByLabel('Send to the model').selectOption('include');
  await click('Preview');
  await preview();
  await save();
  await inspector.getByText('This branch only').waitFor();
  // Verify pinning, role override, and reordering in UI + 320px phone layout.
  await click('Edit context');
  await inspector.getByRole('button', { name: /#2 ·/ }).tap();
  await inspector.getByLabel(/Pin to context/).check();
  await inspector.getByLabel('Role for model').selectOption('system');
  await inspector.getByLabel('Context position').selectOption('1');
  await p.setViewportSize({ width: 320, height: 568 });
  await noOverflow();
  await p.setViewportSize({ width: 390, height: 844 });
  await click('Preview');
  await preview();
  const reorderedMsgs = await inspector.locator('.promptMessage').evaluateAll((items) =>
    items.map((el) => ({
      role: el.dataset.role,
      summary: el.querySelector('summary')?.textContent || '',
    })),
  );
  const pinnedIdx = reorderedMsgs.findIndex((m) => m.summary.includes('#2') && m.summary.includes('pinned'));
  const greetingIdx = reorderedMsgs.findIndex((m) => m.summary.includes('#1'));
  assert.ok(pinnedIdx > 0 && greetingIdx > pinnedIdx, 'reordered #2 should precede #1 in preview');
  assert.equal(reorderedMsgs[pinnedIdx].role, 'system', 'overridden role should show as system');
  await save();
  await click('Dismiss');
  await p.getByText('Pinned to context · Model role: system · Reordered for model').waitFor();
  await open();
  await click('Edit context');
  await click('Reset order');
  await preview();
  await save();
  await click('Edit context');
  await inspector.getByRole('button', { name: /#2 ·/ }).tap();
  await click('Reset message');
  await preview();
  await save();
  await inspector.getByText('This branch only').waitFor();
  await click('Edit context');
  await inspector.getByRole('button', { name: /#2 ·/ }).tap();
  await core.action('context', { chat: id, persona: 'Alex', note: 'Device update' });
  await inspector
    .getByRole('alert')
    .filter({ hasText: /branch changed/ })
    .waitFor();
  assert.equal(requests.length, 2);
  await click('Dismiss');
  const rows = p.locator('.stream article');
  const edit = async (index=1) => {
    await rows.nth(index).getByRole('button', { name: 'Message actions' }).tap();
    await click('Edit message');
  };
  const field = inspector.locator('textarea[name=text]');
  const leaf = core.thread(id).chat.leaf;
  await edit();
  await field.fill('Tell me about basketball.');
  await click('Save');
  await rows.nth(1).getByText('Edited', { exact: true }).waitFor();
  assert.equal(await rows.count(), 5);
  assert.equal(core.thread(id).chat.leaf, leaf);
  await edit();
  await field.fill('A draft I want to keep.');
  await click('Version history');
  await inspector.getByLabel('Version history').waitFor();
  assert.equal(await field.inputValue(), 'Tell me about baseball.');
  for (const [width, height] of [
    [320, 568],
    [360, 740],
    [768, 844],
    [1280, 800],
    [1920, 1080],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await noOverflow();
    await shot('message-version-' + width);
  }
  await click('Back to draft');
  assert.equal(await field.inputValue(), 'A draft I want to keep.');
  await inspector.getByLabel('Version history').selectOption('1');
  await click('Restore version');
  await rows.nth(1).getByText('Tell me about baseball.', { exact: true }).waitFor();
  const opening = rows.first();
  const counter = opening.getByRole('button',{name:/Openings ·/});
  assert.equal(await counter.count(), 0);
  await edit(0);
  await field.fill('Here is my revised greeting.');
  await click('Save');
  await opening.getByText('Here is my revised greeting.', { exact: true }).waitFor();
  assert.equal(await counter.count(), 0);
  assert.equal(await rows.count(), 5);
  await edit(2);
  await field.fill('An edited reply.');
  await inspector.locator('textarea[name=thought]').fill('A different thought.');
  await click('Save');
  await rows.nth(2).getByText('An edited reply.', { exact: true }).waitFor();
  assert.equal(core.thread(id).turns[2].thought, 'A different thought.');
  assert.equal(core.thread(id).chat.leaf, leaf);
  await edit();
  await core.action('edit', { chat: id, turn: core.thread(id).turns[1].id, text: 'Another device' });
  await inspector
    .getByRole('alert')
    .filter({ hasText: /branch changed/ })
    .waitFor();
  assert.equal(await inspector.getByRole('button', { name: 'Save' }).isDisabled(), true);
  assert.equal(requests.length, 2);
}

async function checkPrompt() {
  const { core } = service;
  await core.action('connect', { name: 'Local', url: 'http://example.invalid/v1' });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  const hamburger = p.getByRole('button', { name: 'Chat menu', exact: true });
  const inspect = p.getByRole('button', { name: 'Inspect prompt', exact: true });
  assert.equal(await inspect.count(), 1);
  assert.equal(await p.locator('.chatTokens').innerText(), 'Inspect prompt');
  assert.match(await p.locator('.bBudget').getAttribute('title'), /^~[0-9,]+ tok · <?[0-9]+% · Estimated input/);
  const dialog = p.getByRole('dialog');
  const draft = 'A coffee, please.';
  await chat.fill(draft);
  await shot('draft');
  await hamburger.tap();
  const chooseEffort=dialog.getByLabel('Thinking level', { exact: true });
  const saved=p.waitForResponse(r=>r.url().endsWith('/api/branchThinking'));
  await chooseEffort.selectOption('level:xhigh');
  assert.equal((await saved).ok(),true);
  await shot('effort-branch');
  const active=core.state().chats[0].id;
  assert.equal(Object.values(core.thread(active).thinking)[0].value.reasoning_effort,'xhigh');
  assert.doesNotMatch(await p.evaluate(()=>localStorage.getItem('bloom-a.tuning')||''),/"reasoning_effort":"xhigh"/);
  await click('Dismiss');
  await inspect.tap();
  await dialog.getByText('Draft preview').waitFor();
  await dialog.getByText('Qwen-27B').waitFor();
  const effort = dialog.getByText('Reasoning effort · Extra high', { exact: true });
  await effort.waitFor();
  await dialog.locator('summary').last().tap();
  await dialog.getByText(draft, { exact: true }).waitFor();
  await shot('preview');
  await dialog.locator('summary').first().tap();
  await dialog.getByText('Canvas instructions').waitFor();
  await shot('sources');
  // A laptop can edit context without moving the phone's selected message.
  const selected = core.state().chats[0];
  const note = 'A note added from the laptop';
  const updateNote = (note) => core.action('context', { chat: selected.id, persona: 'You', note });
  await updateNote(note);
  await dialog.getByText(note, { exact: true }).waitFor({ state: 'attached' });
  const scenario = 'A new setting from the laptop';
  await core.action('card', { room: selected.room, scenario });
  await dialog.getByText(scenario, { exact: true }).waitFor({ state: 'attached' });
  assert.equal(core.thread(selected.id).chat.leaf, selected.leaf);
  const preview = await dialog.locator('.promptMessage').evaluateAll((items) =>
    items.map((item) => ({
      role: item.dataset.role,
      content: [...item.querySelectorAll('.promptText')].map((part) => part.textContent).join('\n\n'),
    })),
  );
  assert.equal(requests.length, 0);
  await click('Dismiss');
  assert.equal(await chat.inputValue(), draft);
  await click('Send');
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  assert.deepEqual(preview, requests[0].messages);
  assert.equal(requests[0].reasoning_effort, 'xhigh');
  await updateNote('');
  await p.locator('.stream article').nth(2).getByRole('button',{name:'Message actions'}).click();
  await click('Message details');
  await p.getByRole('dialog',{name:'Message details #3'}).waitFor();
  await dialog.getByText('Sent prompt').waitFor();
  await effort.waitFor();
  await dialog.locator('.promptMessage summary').last().tap();
  await dialog.getByText(draft, { exact: true }).waitFor();
  await dialog.getByText(note, { exact: true }).waitFor({ state: 'attached' });
  await dialog.getByText('Provider reported 0 reasoning tokens.').waitFor();
  await dialog.getByText('Bloom recorded 0 tool calls.').waitFor();
  await shot('sent');
  await click('Dismiss');
  await p.locator('.stream').getByRole('button', {name:'Message actions'}).last().tap();
  await p.getByRole('button', { name: 'Continue', exact: true }).last().tap();
  await p.getByText('Another cup?', { exact: false }).waitFor();
  await p.locator('.stream article').nth(2).getByRole('button',{name:'Message actions'}).click();
  await click('Message details');
  await p.getByRole('dialog',{name:'Message details #3'}).waitFor();
  await dialog.getByText(/Text continuation/).waitFor();
  assert.equal(requests[1].reasoning_effort, undefined);
  assert.equal(await dialog.getByText(/Provider reported/).count(), 0);
  assert.equal(await effort.count(), 0);
  assert.equal(await dialog.locator('.promptMessage').count(), 4);
  await dialog.getByLabel('Generation').selectOption({ index: 1 });
  await dialog.getByText('Sent prompt').waitFor();
  await effort.waitFor();
  assert.equal(await dialog.locator('.promptMessage').count(), 4);
  await click('Dismiss');
  await p.route(
    '**/api/inspect',
    (route) => route.fulfill({ status: 409, json: { error: 'Chat changed' } }),
    { times: 1 },
  );
  await inspect.tap();
  await dialog.getByRole('alert').filter({ hasText: 'Chat changed' }).waitFor();
  await click('Try again');
  await dialog.getByText('Current context').waitFor();
  await click('Dismiss');
  const long = 'Long draft ' + 'word'.repeat(350);
  await chat.fill(long);
  for (const [width, height] of [
    [320, 568],
    [360, 390],
    [768, 844],
    [1280, 800],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height });
    const short = height === 390;
    await p.locator('.bInputMeta').waitFor({state:short?'hidden':'visible'});
    await p.locator('.bChatHead .chatMenuButton').waitFor();
    if (short) {
      await hamburger.press('Enter');
      await dialog.getByRole('button',{name:'Prompt inspector'}).press('Enter');
    } else await inspect.press('Enter');
    const last = dialog.locator('summary').last();
    await last.waitFor();
    await p.keyboard.press('Tab');
    // Firefox also focuses the scrolling region when the dialog is short.
    if (await dialog.locator('.interior:focus').count()) await p.keyboard.press('Tab');
    assert.ok(
      await dialog
        .getByRole('button', { name: 'Edit context' })
        .evaluate((el) => el === document.activeElement),
    );
    await p.keyboard.press('Tab');
    const summarize = dialog.getByRole('button', { name: 'Summarize first half' });
    assert.equal(await summarize.count(), 1);
    assert.ok(await summarize.evaluate((el) => el === document.activeElement));
    await p.keyboard.press('Tab');
    const memBtn = dialog.getByRole('button', { name: /^Memory ·/ });
    assert.equal(await memBtn.count(), 1);
    assert.ok(await memBtn.evaluate((el) => el === document.activeElement));
    await p.keyboard.press('Tab');
    const voice = dialog.getByRole('button', { name: 'Voice & continuity' });
    assert.ok(await voice.evaluate((el) => el === document.activeElement));
    await p.keyboard.press('Tab');
    assert.ok(
      await dialog
        .locator('summary')
        .first()
        .evaluate((el) => el === document.activeElement),
    );
    await last.press('Enter');
    await dialog.getByText(long, { exact: true }).waitFor();
    await shot('prompt-' + width);
    assert.ok(await dialog.locator('.interior').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await (short ? hamburger : inspect).evaluate((el) => el === document.activeElement));
    assert.equal(await chat.inputValue(), long);
  }
  await click('Side by side');
  await p.getByLabel('Second chat', { exact: true }).getByRole('button', { name: 'Inspect prompt' }).click();
  await dialog.getByText('Current context').waitFor();
  assert.ok(!(await dialog.textContent()).includes(long));
  await shot('prompt-split');
  assert.equal(requests.length, 2);
}
async function checkMenus() {
  const core = service.core;
  if (process.env.CHECK_OPENBLOOM) core.importProfiles(JSON.parse(readFileSync(snapshot, 'utf8')));
  const {
    rooms: [room],
  } = core.state();
  const first = core.state().chats.find((c) => c.room === room.id);
  await core.action('connect', {
    name: 'Local router',
    provider: 'llamacpp',
    url: 'http://example.invalid/v1',
  });
  for (let i = 1; i <= 125; i++) {
    await core.action('room', { name: 'Traveler ' + i, tags: ['arc-' + i] });
    const { chat: id } = await core.action('new', { room: room.id });
    await core.action('renameChat', { chat: id, title: 'Journey ' + i });
  }
  for (let i = 1; i <= 220; i++) {
    await core.action('branch', { chat: first.id, turn: first.leaf });
    const turn = core.state().chats.find((c) => c.id === first.id).leaf;
    await core.action('edit', { chat: first.id, turn, text: 'Alternative ' + i });
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  const dismiss = () => click('Dismiss');
  for (const [width, height] of [
    [320, 568],
    [1280, 800],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await p
      .locator(width > 820 ? '.desktop' : '.phone')
      .first()
      .waitFor();
    await click('Chat menu');
    const menu = p.locator('.menuRows');
    await menu.waitFor();
    assert.equal(await menu.getByRole('button', { name: 'Attach file' }).count(), 0);
    assert.equal(await menu.getByRole('button', { name: 'Appearance' }).count(), 1);
    assert.equal(await p.locator('.composer [aria-label="Appearance"]').count(), 0);
    assert.equal(await p.locator('.composer [aria-label="Attach file"] + textarea').count(), 1);
    await shot(width === 390 ? 'chat-menu' : 'chat-menu-' + width);
    const sizes = await menu.evaluate((el) => ({
      height: el.offsetHeight,
      available: el.closest('.interior').clientHeight,
      rows: [...el.querySelectorAll('button, input, select')].map((row) => row.offsetHeight),
      overflow: el.scrollWidth > el.clientWidth,
    }));
    console.log('Chat menu', width, JSON.stringify(sizes));
    assert.equal(sizes.overflow, false);
    // All commands must fit in the available menu and retain touch-size targets.
    assert.ok(sizes.height <= sizes.available);
    assert.ok(sizes.rows.every((h) => h >= (width > 820 ? 32 : 44)));
    if (width !== 390) {
      await menu.getByRole('button', { name: 'Appearance' }).tap();
      await p.getByRole('dialog', { name: /Appearance/ }).waitFor();
      assert.equal(await p.getByRole('dialog').count(), 1);
      if (width > 820) {
        await click('Chat menu');
        await menu.waitFor();
        assert.equal(await p.getByRole('dialog').count(), 1);
      }
      await dismiss();
    }
  }
  await click('Samplers');
  await shot('sampling');
  await p.getByLabel('Temperature value').fill('0.67');
  await p.locator('details.samplerSection summary').filter({ hasText: 'DRY' }).click();
  await p.getByLabel('DRY multiplier value').fill('0.5');
  await dismiss();
  await p.getByRole('button',{ name:/^Switch model ·/ }).click();
  await shot('switch');
  const searchModels = p.getByRole('searchbox', { name: 'Search models' });
  await searchModels.fill('Qwen-27B');
  await searchModels.press('ArrowDown');
  assert.equal(await p.locator('.modelPick:focus').count(), 1);
  await p.keyboard.press('ArrowUp');
  assert.equal(await searchModels.evaluate(el => el === document.activeElement), true);
  await searchModels.press('Enter');
  await p.locator('.modelSwitcher').waitFor({ state: 'hidden' });
  await click('Chat menu');
  await click('System prompt & author’s note');
  await p.getByLabel('Author’s note', { exact: true }).fill('A lantern');
  await click('Save');
  await p.locator('.pop').waitFor({ state: 'hidden' });
  assert.equal(core.thread(first.id).chat.note, 'A lantern');
  await click('Recent chats');
  await shot('recent-chats');
  await click('Open chat manager');
  await click('Branches');
  await p.waitForTimeout(450);
  await shot('branches');
  await p.getByPlaceholder('Search branches').fill('Alternative 75');
  await p.locator('.treeRow',{hasText:'Alternative 75'}).getByRole('button',{name:'Jump to message #76'}).click();
  await p.getByRole('button', {name: /^Openings ·/}).click();
  await shot('alternatives');
  await p.getByLabel('Search replies').fill('Alternative 218');
  assert.equal(await p.locator('.replySheet .replyChoice').count(), 1);
  await dismiss();
  await openMobileApp(p, 'System tools', 'Settings');
  await shot('apps-settings');
  await click('Find a setting');
  await p.getByLabel('Search settings').fill('Reduce motion');
  await p.getByLabel('Search settings').press('Enter');
  await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Reduce motion');
  await p.waitForTimeout(400);
  await shot('theme-settings');
  await p.getByRole('button', {name: 'Theme', exact: true}).press('ArrowRight');
  await p.getByLabel('Message page size').waitFor();
  await p.waitForTimeout(350);
  await shot('chat-defaults');
  await click('Close Settings');
  await openMobileApp(p, 'Workspace', 'Characters');
  assert.equal(await p.locator('.gallery .cover').count(), 24);
  await shot('many');
  await click('Personas');
  await click('New persona');
  await p.getByLabel('Persona name').fill('Rin');
  await p.getByLabel('Description', { exact: true }).fill('A travelling scholar');
  await click('Save persona');
  await p.getByRole('button', { name: /Rin A travelling scholar/ }).click();
  await p.getByText('Chatting as Rin').waitFor();
  await shot('personas');
  await click('Characters');
  await p.waitForFunction(
    () => document.querySelector('.library').closest('.pageTrack').scrollLeft === 0,
  );
  await p.getByRole('searchbox', { name: 'Search characters or tags' }).fill('arc-125');
  assert.equal(await p.locator('.gallery .cover').count(), 1);
  await click('Favorite Traveler 125');
  await click('Open Traveler 125');
  await p.getByPlaceholder('Message Traveler 125…').waitFor();
  await p.getByRole('button', {name: 'Switch model · Qwen-27B'}).waitFor();
  assert.equal((await p.locator('nav.mobile').boundingBox()).height, 58);
  const inputHeight = (await p.locator('.composer textarea').boundingBox()).height;
  assert.ok(inputHeight >= 44 && inputHeight <= 52);
  await click('Recents');
  await p.getByText('No open apps').waitFor();
  await click('Dismiss');
  const chooser = p.waitForEvent('filechooser');
  await p.getByRole('button', { name: 'Attach file' }).tap();
  const picker = await chooser;
  await picker.setFiles({
    name: 'dot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await p.getByAltText('Image preview').waitFor();
  await shot('attachment');
  await click('Send');
  await p.getByAltText('Attached image').waitFor();
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  assert.equal(requests.at(-1).messages.at(-1).content[1].type, 'image_url');
  assert.equal(requests.at(-1).temperature, 0.67);
  assert.equal(requests.at(-1).dry_multiplier, 0.5);
  await p.setViewportSize({ width: 320, height: 568 });
  await click('Chat menu');
  await click('Samplers');
  await shot('narrow');
  assert.ok(
    await p
      .locator('.pop .page')
      .first()
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await dismiss();
  await p.setViewportSize({ width: 1280, height: 800 });
  await click('Settings');
  await shot('desktop-settings');
}

async function checkOpenBloom() {
  const entries = JSON.parse(readFileSync(snapshot, 'utf8'));
  service.core.importProfiles(entries);
  const count = service.core.state().rooms.length;
  assert.equal(service.core.importProfiles(entries), 0);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  await shot('openbloom-mobile');
  await proseContrast();
  await p.setViewportSize({ width: 1366, height: 820 });
  await shot('openbloom-desktop');
  await proseContrast();
  await p.setViewportSize({ width: 390, height: 844 });
  for (const entry of entries) {
    await openMobileApp(p, 'Workspace', 'Characters');
    await p.locator('.gallery').waitFor();
    assert.equal(await p.locator('.gallery .cover').count(), count);
    if (entry === entries[0]) await shot('characters');
    await click('Open ' + entry.card.name);
    await p.getByPlaceholder('Message ' + entry.card.name + '…').waitFor();
    if (entry.live)
      await p.frameLocator('iframe.wall').locator('body > canvas, body > div').first().waitFor();
    await shot('room-' + entry.source);
    if (entry.style.configured) {
      assert.equal(await p.locator('main').getAttribute('data-glass'), 'openbloom');
      assert.equal(
        await p.locator('main').evaluate((el) => Number(el.style.getPropertyValue('--bubble'))),
        entry.style.look.bubble / 100,
      );
      await click('Chat menu');
      await click('Appearance');
      assert.equal(await p.locator('.glass-options').count(), 0);
      assert.equal(await p.locator('main').getAttribute('data-glass'), 'openbloom');
      await shot('settings-' + entry.source);
      await click('Dismiss');
    }
  }
}
async function checkCodex() {
  const pane = ovisSnapshot.panes[0];
  // Herdr may have no agent label until after the initial pane read.
  pane.agent = null;
  pane.agent_status = 'working';
  const native = {...ovisConversations.p1, source: 'codex-transcript'};
  agentScreen = [
    'OpenAI Codex (v0.100)', '› Which model is ready?', '• Ran ls', '  └ hidden-tool-output',
    '─ Worked for 3s ─────────', '• The **local model** is ready.', '  You can send a prompt.',
    '', '› Write tests for @filename', '  gpt · 42% left',
  ].join('\n');
  ovisConversations.p1 = {source:'scrollback',turns:[
    {role:'assistant',ts:null,parts:[{kind:'text',text:'Unstructured terminal dump'}]},
  ]};
  let resume;
  const gate = new Promise(resolve=>{resume=resolve;});
  await p.route('**/api/ovis/read?pane_id=p1*',async route=>{await gate; await route.fulfill({json:{text:agentScreen}});},{times:1});
  await p.setViewportSize({width:390,height:844});
  await p.goto('/');
  await chat.waitFor();
  await openMobileApp(p, 'System tools', 'Ovis');
  try {
    await p.getByText('Identifying pane…').waitFor();
    assert.equal(await p.locator('.ovisTerminal, .ovisComposer textarea').count(),0);
  } finally { resume(); }
  await p.locator('.ovisBubble').getByText('Which model is ready?').waitFor();
  assert.doesNotMatch(await p.locator('.ovisChat').textContent(),/Unstructured terminal dump/);
  pane.agent = 'codex';
  await p.locator('.ovisTurn.assistant strong').getByText('local model').waitFor();
  assert.doesNotMatch(await p.locator('.ovisChat').textContent(), /OpenAI Codex|Ran ls|hidden-tool|Write tests|42%|Worked for/);
  await p.locator('.ovisStatusQuota').getByText('Codex · 5h 100% · Weekly 5% left').waitFor();
  await shot('codex-phone');
  // The same reply can remain in a smaller recent-text snapshot after scrolling.
  // Refresh should visibly confirm which source returned, even for the same data.
  const deeper = p.waitForRequest(req=>req.url().includes('/ovis/read?') &&
    new URL(req.url()).searchParams.get('lines')==='1000',{timeout:5000});
  await click('Refresh Ovis');
  await Promise.all([deeper,p.locator('.ovisRefreshInline').getByText('Refreshed').waitFor()]);
  assert.ok(await p.locator('.ovisStatusQuota').isVisible());
  await shot('codex-refresh');
  agentScreen = '› Which model is ready?\n• The **local model** is ready.\n  You can send a prompt.\n› Where?\n• Here.';
  await click('Refresh Ovis');
  await p.locator('.ovisTurn.assistant').getByText('Here.').waitFor();
  agentScreen = '› Where?\n• Here.\n› Another test?\n• Done.';
  await click('Refresh Ovis');
  await p.locator('.ovisTurn.assistant').getByText('Done.',{exact:true}).waitFor();
  assert.equal(await p.locator('.ovisBubble').getByText('Which model is ready?').count(),1);
  assert.equal(await p.locator('.ovisBubble').getByText('Where?').count(),1);
  // After the header scrolls away, missing agent metadata still can't put
  // the follow-up in a shell. Keep the agent route bound to this pane.
  agentScreen = '› Which model is ready?\n• The local model is ready.';
  await click('Refresh Ovis');
  await p.locator('.ovisTurn.assistant').getByText('The local model is ready.').waitFor();
  await p.setViewportSize({width:1280,height:800});
  await shot('codex-desktop');
  ovisConversations.p1 = native;
  await click('Refresh Ovis');
  await p.getByText('Done already.').waitFor();
  const editor = p.locator('.ovisComposer textarea');
  await editor.fill('Follow up');
  pane.agent_status = 'done';
  const transcript = ovisConversations.p1;
  ovisConversations.p1 = { source: 'scrollback', turns: [] };
  const next = p.waitForResponse('**/api/ovis/conversation?*');
  await click('Refresh Ovis');
  await next;
  await shot('completion');
  assert.equal(await p.locator('.ovisTerminal').count(), 0);
  await p.getByText('Done already.').waitFor();
  pane.agent = null;
  const session = p.waitForResponse('**/api/ovis/session?*', { timeout: 7000 });
  await session;
  await p.waitForTimeout(100);
  assert.equal(await editor.inputValue(), 'Follow up');
  assert.match(await editor.getAttribute('placeholder'), /codex/i);
  ovisConversations.p1 = transcript;
  await p.locator('.ovisComposer button.primary').click();
  await p.getByText('Working on it.').waitFor();
  assert.deepEqual(ovisLog.find((x) => x.method === 'agent.prompt')?.params,
    { target: 'p1', text: 'Follow up' });
  assert.ok(!ovisLog.some((x) => x.path === '/api/pane/input'));
  await click('Show terminal');
  await p.locator('.ovisTerminal').waitFor();
  await click('Show chat');
  await p.getByText('Working on it.').waitFor();
  await shot('after');
  const { checkOvisHistory } = await import('./ovis-history.mjs');
  agentScreen = '› Draft suggestion';
  await checkOvisHistory(p, click, shot, ovisSnapshot, ovisRemoteSnapshot, ovisConversations);
}

async function checkSseFallback() {
  await service.core.action('connect', {
    url: 'http://example.invalid/v1',
    name: 'Buffered',
    provider: 'compatible',
  });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  await chat.fill('hi');
  await p.getByRole('button', { name: 'Send', exact: true }).first().click();
  await p.getByText('Waiting for the model', { exact: false }).waitFor();
  await p.getByText('Buffered reply.', { exact: true }).waitFor({ timeout: 12000 });
  await p.getByRole('button', { name: 'Stop reply' }).waitFor({ state: 'hidden' });
  await shot('sse-fallback');
}

async function checkDefault() {
  await p.goto('/');
  await chat.waitFor();
  await shot('desktop');
  await click('Apps');
  await shot('apps');
  await p.locator('.bLauncher .appgrid').getByRole('button', { name: 'Ovis', exact: true }).click();
  await p.getByText('Done already.').waitFor();
  assert.equal(await p.locator('.ovisChat h2.proseHeading').innerText(), 'Result');
  assert.equal(await p.locator('.ovisChat strong').first().innerText(), 'already');
  assert.equal(await p.locator('.ovisChat code').first().innerText(), 'code');
  assert.equal(await p.locator('.ovisChat ul.proseList li').count(), 2);
  assert.equal(await p.locator('.ovisChat ol.proseList li').count(), 2);
  assert.equal(await p.locator('.ovisChat blockquote').count(), 1);
  assert.equal(await p.locator('.ovisChat .proseCode code').innerText(), 'const x = 1;');
  assert.equal(await p.locator('.ovisChat table td').count(), 2);
  assert.equal(await p.locator('.ovisChat a[href="https://example.com"]').count(), 1);
  await shot('ovis-markdown');
  assert.equal(await p.locator('.ovisPaneBar').count(), 0);
  await p.locator('.ovisTopActions').getByRole('button', { name: 'Refresh Ovis' }).waitFor();
  await p.locator('.ovisTopActions').getByRole('button', { name: 'Show terminal' }).waitFor();
  assert.equal(await p.locator('.ovisHeaderQuota').count(), 0, 'OMP has no local quota provider');
  assert.equal(ovisCodexCalls, 0);
  assert.ok(
    await p.locator('.ovisChat').evaluate(
      (el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 40,
    ),
    'Ovis chat should start scrolled to the bottom',
  );
  const ovisSend = p.locator('.ovisComposer button.primary');
  assert.equal((await ovisSend.textContent()).trim(), '');
  assert.equal(await ovisSend.getAttribute('aria-label'), 'Send');
  const grip = p.getByRole('separator', { name: 'Resize prompt' });
  const editor = p.locator('.ovisDraftWrap textarea');
  const initialBox = await editor.boundingBox();
  const gripBox = await grip.boundingBox();
  assert.ok(Math.abs(gripBox.y + gripBox.height / 2 - initialBox.y) < 3);
  await p.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await p.mouse.down();
  await p.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y - 53, { steps: 6 });
  await p.mouse.up();
  const taller = await editor.boundingBox();
  assert.ok(taller.height >= initialBox.height + 45);
  assert.ok(Math.abs(taller.y + taller.height - initialBox.y - initialBox.height) < 3);
  await shot('ovis-resize');
  await grip.dblclick();
  await p.locator('.ovisComposer .ovisDraftExpand').click();
  const ovisPop = p.locator('.ovisDraftPop');
  await ovisPop.waitFor();
  const popEditor = ovisPop.getByLabel('Prompt editor');
  assert.ok((await popEditor.boundingBox()).height > 180);
  await popEditor.fill('Line one\nLine two');
  await shot('ovis-composer-pop');
  await ovisPop.getByRole('button', { name: 'Dismiss' }).click();
  await ovisPop.waitFor({ state: 'hidden' });
  assert.equal(await p.locator('.ovisComposer textarea').inputValue(), 'Line one\nLine two');
  await p.locator('.ovisComposer .ovisDraftExpand').click();
  await popEditor.fill('Next step');
  assert.equal((await ovisPop.locator('button.primary').textContent()).trim(), '');
  await ovisPop.locator('button.primary').click();
  await ovisPop.waitFor({ state: 'hidden' });
  await p.getByText('Working on it.').waitFor();
  assert.deepEqual(
    ovisLog.find((entry) => entry.method === 'agent.prompt')?.params,
    { target: 'p1', text: 'Next step' },
  );
  const ovisTabs = p.locator('.ovisPages .pageNames button');
  const settled = (index) =>
    p.waitForFunction((expected) => {
      const el = document.querySelector('.ovisPages .pageTrack');
      return el && Math.abs(el.scrollLeft - expected * el.clientWidth) < 2;
    }, index);
  const track = p.locator('.ovisPages .pageTrack');
  const beforeSwipe = await track.evaluate((el) => el.scrollLeft);
  const chatBox = await p.locator('.ovisChat').boundingBox();
  await p.mouse.move(chatBox.x + chatBox.width / 2, chatBox.y + chatBox.height / 2);
  await p.mouse.wheel(300, 0);
  await p.waitForFunction((before) => {
    const el = document.querySelector('.ovisPages .pageTrack');
    return !!el && el.scrollLeft > before;
  }, beforeSwipe);
  await ovisTabs.filter({ hasText: 'Ovis' }).click();
  await settled(1);
  await ovisTabs.filter({ hasText: 'Chats' }).click();
  await settled(2);
  await p.getByRole('heading', { name: 'Active chats' }).waitFor();
  assert.equal(await p.locator('.ovisChatList .ovisWorkspaceCard').count(), 1);
  assert.equal(await p.locator('.ovisChatRow').count(), 1);
  assert.equal(await p.locator('.ovisChatRow .ovisStatusDot[data-status="done"]').count(), 1);
  await p.getByRole('button', { name: 'Collapse Project chats' }).click();
  assert.equal(await p.locator('.ovisChatRow').count(), 0);
  await p.getByRole('button', { name: 'Expand Project chats' }).click();
  assert.equal(await p.locator('.ovisChatRow').count(), 1);
  assert.equal(await p.locator('.ovisQuotaPills .ovisBarFill').count(), 2);
  await p.locator('.ovisQuotaPills').click();
  await p.getByText('Claude and GPT models').waitFor();
  await p.getByText('50% remaining').waitFor();
  assert.equal(ovisCodexCalls, 0);
  await p.locator('.ovisCodexToggle').click();
  await p.getByText('100% left · 0% used').waitFor();
  await p.getByText('5% left · 95% used').waitFor();
  assert.equal(ovisCodexCalls, 1);
  await p.getByRole('button', { name: 'Refresh Codex usage' }).click();
  await p.getByText('88% left · 12% used').waitFor();
  assert.equal(ovisCodexCalls, 2);
  await shot('ovis-chats');
  await p.locator('.ovisQuotaPills').click();
  await p.locator('.ovisCodexToggle').click();
  await p.locator('.ovisChatRow').first().click();
  await settled(1);
  await ovisTabs.filter({ hasText: 'Workspaces' }).click();
  await settled(0);
  await p.getByRole('heading', { name: 'Devices' }).waitFor();
  await p.getByText('n100').waitFor();
  await p.getByText('storm10x').waitFor();
  await shot('ovis-workspaces');
  const agentRow = p.locator('.ovisWorkspaceList .ovisPaneItem', { hasText: 'omp' });
  assert.ok((await agentRow.innerText()).includes('main • /work'));
  const shellRow = p.locator('.ovisWorkspaceList .ovisPaneItem', { hasText: 'shell' });
  assert.ok((await shellRow.innerText()).includes('main • /project'));
  assert.ok(!(await shellRow.innerText()).includes('/work/project'));
  assert.equal(await shellRow.locator('.ovisStatusDot').count(), 0);
  await p.getByRole('button', { name: 'Disable' }).first().click();
  await p.waitForTimeout(150);
  assert.deepEqual(
    ovisLog.find((entry) => entry.path === '/api/machines/remote-1')?.body,
    { enabled: false },
  );
  await p.getByRole('button', { name: 'Rename Project' }).click();
  await p.getByLabel('Workspace name for Project').fill('Renamed');
  await p.getByRole('button', { name: 'Save' }).click();
  await p.getByText('Renamed').first().waitFor();
  await p.getByLabel('New workspace name').fill('Scratch');
  await p.getByRole('button', { name: 'New workspace' }).click();
  await p.waitForFunction(
    () =>
      document.querySelector('.ovisPages .pageNames button[aria-pressed="true"]')?.textContent ===
        'Ovis' &&
      document.querySelector('.ovisStatus')?.textContent?.includes('Scratch'),
  );
  await ovisTabs.filter({ hasText: 'Workspaces' }).click();
  await settled(0);
  await p.getByRole('button', { name: 'Close Scratch' }).click();
  await p.locator('.ovisConfirm button.primary').waitFor();
  await p.waitForTimeout(250);
  await p.getByRole('button', { name: 'Close workspace' }).click();
  await p.waitForTimeout(150);
  assert.ok(
    ovisLog.some(
      (entry) => entry.path === '/api/workspace/close' && entry.body.workspace_id === 'w2',
    ),
  );
  const n100Row = p.locator('.ovisDevice', { hasText: 'n100' });
  await n100Row.getByRole('button', { name: 'Enable' }).click();
  await p.waitForFunction(
    () =>
      [...document.querySelectorAll('.ovisDeviceOpen')].some(
        (el) => el.getAttribute('aria-label') === 'Open n100' && !el.hasAttribute('disabled'),
      ),
  );
  await p.getByRole('button', { name: 'Open n100' }).click();
  await p.getByRole('heading', { name: 'Workspaces · n100' }).waitFor();
  await p.locator('.ovisWorkspaceOpen', { hasText: 'Remote project' }).waitFor();
  await p.locator('.ovisWorkspaceOpen', { hasText: 'Remote project' }).click();
  await settled(1);
  await p.getByText('Remote reply.').waitFor();
  assert.ok((await p.locator('.ovisStatus').innerText()).includes('Remote project'));
  await p.locator('.ovisComposer textarea').fill('Remote next');
  await p.locator('.ovisComposer button.primary').click();
  await p.waitForTimeout(150);
  assert.deepEqual(
    ovisLog.find((entry) => entry.path === '/api/machines/remote-1/pane/input')?.body,
    { pane_id: 'rp1', text: 'Remote next\r' },
  );
  await shot('ovis-remote');
  await ovisTabs.filter({ hasText: 'Workspaces' }).click();
  await settled(0);
  await p.getByRole('button', { name: 'Open ai' }).click();
  await p.getByRole('heading', { name: 'Workspaces · ai' }).waitFor();
  await p.getByText('Renamed').first().waitFor();
  await p.getByRole('button', { name: /shell/ }).first().click();
  await settled(1);
  await p.getByText('$ ready').waitFor();
  await p.waitForFunction(
    () =>
      document.querySelector('.ovisPages .pageNames button[aria-pressed="true"]')?.textContent ===
      'Ovis',
  );
  assert.ok(
    await p.locator('.ovisTerminal').evaluate(
      (el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 40,
    ),
    'Ovis terminal should start scrolled to the bottom',
  );
  await p.locator('.ovisComposer textarea').fill('ls');
  await p.locator('.ovisComposer button.primary').click();
  await p.waitForTimeout(200);
  assert.equal(
    ovisLog.find((entry) => entry.path === '/api/pane/input')?.body.text,
    'ls\r',
  );
  await shot('ovis');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator('main.phone[data-sheet="peek"]').waitFor();
  await p.locator('.ovisPages .pageNames').waitFor();
  assert.equal(await p.locator('.window:has(.ovisPages) > header').isVisible(), false);
  const mobileOvisBar = await p.locator('.ovisPages .pageNames').boundingBox();
  assert.equal(Math.round(mobileOvisBar.height), 45);
  await ovisTabs.filter({ hasText: 'Chats' }).click();
  await settled(2);
  await p.locator('.ovisChatRow').first().click();
  await settled(1);
  assert.equal(await p.locator('.ovisStatusQuota').count(), 0, 'OMP cannot use a different harness quota');
  await shot('ovis-mobile');
  await ovisTabs.filter({ hasText: 'Chats' }).click();
  await settled(2);
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(100);
  assert.ok(
    await p.locator('.ovisChatsHead').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'Mobile Chats header with quota bars overflowed at 320 px',
  );
  await ovisTabs.filter({ hasText: 'Ovis' }).click();
  await settled(1);
  assert.ok(
    await p.locator('.ovisPages .pageNames').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'Mobile Ovis unified header overflowed at 320 px',
  );
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320);
  await p.locator('.ovisTopActions').getByRole('button', { name: 'Close Ovis' }).click();
  await p.locator('.ovisPages').waitFor({ state: 'hidden' });
  await click('Chat');
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.locator('main.desktop').waitFor();
  await chat.fill('A coffee, please.');
  await chat.press('Enter');
  await p.getByPlaceholder('http://127.0.0.1:8888/v1').fill('http://example.invalid/v1');
  await shot('connection');
  await click('Save connection');
  await p.getByText('Qwen-27B').first().waitFor();
  await click('Minimize Models');
  assert.equal(await chat.inputValue(), 'A coffee, please.');
  await chat.press('Enter');
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  await p.reload();
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  await shot('reply');
  await click('Regenerate');
  await p.getByText('My second reply.').waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].messages.at(-1).content, 'A coffee, please.');
  await p.locator('.replyPager').getByText('2 / 2').waitFor();
  assert.equal(await p.locator('.replySheet').count(),0);
  await click('Previous reply');
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  await chat.fill('draft one');
  await click('New chat');
  await p.waitForTimeout(300);
  assert.equal(await chat.inputValue(), '');
  await p.getByText('A coffee, please.', { exact: true }).first().click();
  await p.waitForTimeout(300);
  assert.equal(await chat.inputValue(), 'draft one');
  await chat.fill('Run a game');
  await chat.press('Enter');
  await p.frameLocator('.window .canvasApp iframe').getByText('Play').click();
  assert.equal(await p.locator('.stream .game iframe').count(),0);
  await p.waitForTimeout(200);
  const active = service.core.state().chats.find((c) => c.title === 'A coffee, please.');
  const game = service.core.thread(active.id).turns.at(-1);
  assert.ok(!('state' in game));
  assert.equal(service.core.canvas(game.id).state, '{"score":8}');
  await shot('game');
  await click('Close Counter');
  await click('Side by side');
  await p.locator('.chat').nth(1).waitFor();
  await shot('split');
  await click('Close split');
  // Include a short visual viewport for the phone keyboard and a landscape phone.
  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
    [1280, 800],
    [821, 844],
    [768, 844],
    [320, 568],
    [375, 667],
    [412, 915],
    [430, 932],
    [740, 360],
    [390, 390],
    [390, 844],
    [360, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await shot('width-' + width + (height === 844 ? '' : '-' + height));
    // Check the app's own scroll position before contrast sampling can
    // deliberately center a paragraph above a fullscreen-height Canvas.
    const stream = p.locator('.stream');
    const bottom = await stream.evaluate(el=>({top:el.scrollTop,gap:el.scrollHeight-el.scrollTop-el.clientHeight}));
    assert.ok(bottom.gap<5, 'Chat lost the bottom on resize at '+width+' × '+height);
    await proseContrast();
    await stream.evaluate((el,top)=>{ el.scrollTop=top; },bottom.top);
    // Contrast sampling can scroll the chat away from its pinned position.
    // Let the scroll handler observe our restoration before the next resize.
    await p.locator('.chat [aria-label="Scroll to bottom"]').waitFor({ state: 'hidden' });
    const bar = await p.locator('nav').boundingBox();
    assert.equal(bar.height, await p.locator('main').evaluate(el=>el.classList.contains('phone') ? 58 : 54));
    assert.equal(bar.width, width);
    assert.ok(Math.abs(bar.y + bar.height - height) < 0.5, 'Taskbar must meet the viewport edge');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
    const box = await chat.boundingBox();
    assert.ok(box.width > 120 && box.y + box.height <= bar.y);
  }
  await click('Chat menu');
  await click('Appearance');
  await shot('appearance');
  const main = p.locator('main');
  const glassVar = (name) => main.evaluate((el, key) => el.style.getPropertyValue(key), name);
  assert.equal(await main.getAttribute('data-glass'), 'room');
  const tint = await glassVar('--pigment');
  assert.equal(await p.locator('.glass-options').count(), 0);
  await p.getByLabel('Accent').fill('#090124');
  assert.equal(await glassVar('--pigment'), '#090124');
  assert.notEqual(await glassVar('--accent'), '#090124');
  await click('Auto tint');
  assert.equal(await glassVar('--pigment'), tint);
  await p.setViewportSize({ width: 320, height: 568 });
  assert.ok(await p.locator('.pop .interior').evaluate((el) => el.scrollWidth === el.clientWidth));
  await click('Framing & text');
  await waitForPage('Framing & text');
  const framing = p.locator('.pop .page[aria-label="Framing & text"]');
  assert.ok(await framing.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const fontSelect = framing.getByLabel('Chat font');
  assert.ok(
    (await fontSelect.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) < 16,
    'Non-iOS phone select should stay compact when iOS input floor is off',
  );
  await fontSelect.selectOption('Lora');
  assert.match(await main.evaluate((el) => getComputedStyle(el).fontFamily), /Lora/);
  assert.match(
    await p.locator('.prose').first().evaluate((el) => getComputedStyle(el).fontFamily),
    /Lora/,
  );
  await framing.locator('input[type=file]').setInputFiles({
    name: 'Test-Font.woff2',
    mimeType: 'font/woff2',
    buffer: readFileSync(new URL('../public/fonts/inter.woff2', import.meta.url)),
  });
  await p.waitForFunction(
    () => document.querySelector('[aria-label="Chat font"]')?.value === 'custom:Test-Font.woff2',
  );
  assert.match(
    await main.evaluate((el) => getComputedStyle(el).fontFamily),
    /BloomCustom-Test-Font\.woff2/,
  );
  await shot('appearance-fonts');
  await fontSelect.selectOption('');
  assert.doesNotMatch(
    await main.evaluate((el) => getComputedStyle(el).fontFamily),
    /BloomCustom-Test-Font\.woff2|Lora/,
  );
  await p.locator('.pop .pageNames').getByRole('button', { name: 'Chat', exact: true }).click();
  await waitForPage('Chat');
  await click('Bubbles');
  await click('Dismiss');
  await shot('bubbles');
  await proseContrast();
  await click('Chat menu');
  await click('Appearance');
  await click('Cards');
  await click('Dismiss');
  await p.setViewportSize({ width: 360, height: 844 });
  await click('Home');
  await shot('home');
  await openMobileApp(p, 'System tools', 'Settings');
  await click('Theme');
  await waitForPage('Theme');
  const iosSwitch = p.getByRole('switch', { name: 'Prevent iOS input zoom' });
  assert.equal(await iosSwitch.getAttribute('aria-checked'), 'false');
  const scaleRowHeight = () => iosSwitch.evaluate((el) => el.getBoundingClientRect().height);
  const baseRow = await scaleRowHeight();
  const scaleSlider = p.getByLabel('UI scale', { exact: true });
  await scaleSlider.fill('80');
  assert.equal(await glassVar('--ui'), '0.8');
  assert.ok((await scaleRowHeight()) < baseRow, 'Shrinking UI scale should tighten rows');
  assert.ok(
    await p.locator('.window:visible .page[aria-label="Theme"]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await shot('theme-scale-80');
  await scaleSlider.fill('120');
  assert.equal(await glassVar('--ui'), '1.2');
  assert.ok((await scaleRowHeight()) > baseRow, 'Growing UI scale should expand rows');
  await click('Reset UI scale');
  assert.equal(await glassVar('--ui'), '1');
  await iosSwitch.click();
  assert.equal(await main.getAttribute('data-ios-inputs'), 'true');
  await click('Close Settings');
  await openMobileApp(p, 'Workspace', 'Notes');
  assert.deepEqual(
    await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          'main.phone input:not([type=range],[type=checkbox],[type=radio],[type=color],[type=file]), main.phone textarea, main.phone select',
        ),
      ]
        .filter((el) => el.offsetWidth)
        .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
        .map((el) => [el.tagName, el.getAttribute('name') || el.getAttribute('aria-label'), getComputedStyle(el).fontSize]),
    ),
    [],
  );
  await p.getByPlaceholder('Title').fill('keep me');
  await click('Chat');
  await shot('half');
  assert.ok((await p.locator('.chat').boundingBox()).height > 700);
  await click('Home');
  await click('Recents');
  await shot('recents');
  await p.locator('.bLauncher .page:not([inert]) .appgrid').waitFor();
  await p.locator('.recents .line').filter({ hasText: 'Notes' }).click();
  assert.equal(await p.getByPlaceholder('Title').inputValue(), 'keep me');
  await click('Home');
  await p.waitForTimeout(300);
  // Fast flick up from peek goes straight to full without stopping at half.
  const strip = await p.locator('.grip').boundingBox();
  await p.mouse.move(150, strip.y + 8);
  await p.mouse.down();
  await p.mouse.move(150, strip.y - 360, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  await p.locator('.chat.full').waitFor();
  assert.ok(Math.abs((await p.locator('.chat').boundingBox()).height - (844-58))<1);
  // Tapping the grip toggles cleanly between full and peek.
  await p.locator('.grip').click();
  await p.locator('.chat.peek').waitFor();
  await p.locator('.grip').click();
  await p.locator('.chat.full').waitFor();
  let fill;
  await p.route('**/api/art?*', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="844"><rect width="100%" height="100%" fill="${fill}"/></svg>`,
    }),
  );
  const amounts = [];
  for (fill of ['#102058', '#ffffff']) {
    await p.reload();
    await chat.waitFor();
    await p.waitForFunction(
      () => document.querySelector('main').style.getPropertyValue('--pigment') !== '#aab8d4',
    );
    const dark = fill !== '#ffffff';
    assert.equal(await glassVar('--pigment'), dark ? '#6a84dc' : '#c3c8dc');
    amounts.push(Number(await glassVar('--bubble')));
    await shot(dark ? 'night' : 'snow');
    await proseContrast();
  }
  assert.ok(amounts[0] < 0.48 && amounts[1] > 0.48);
  // Existing pre-upgrade device-local room choices predate server desktop appearance and adaptive glass.
  const legacyRoomId = service.core.state().rooms[0].id;
  const legacyChatId = service.core.state().chats.find((c) => c.room === legacyRoomId).id;
  await service.core.action('resetDesktopAppearance', { scope: 'chat', room: legacyRoomId, chat: legacyChatId, includeWallpaper: false });
  await service.core.action('resetDesktopAppearance', { scope: 'room', room: legacyRoomId, includeWallpaper: false });
  await p.evaluate((rid) => {
    const prefs = JSON.parse(localStorage.getItem('bloom-a.appearance') || '{}');
    const look = { ...(prefs[rid] || {}) };
    delete look.adaptive;
    delete look.autoTint;
    look.accent = '#82edcb';
    look.mobile = 31;
    prefs[rid] = look;
    localStorage.setItem('bloom-a.appearance', JSON.stringify(prefs));
  }, legacyRoomId);
  await p.reload();
  await chat.waitFor();
  await click('Chat menu');
  await click('Appearance');
  assert.equal(await p.getByLabel('Accent').inputValue(), '#82edcb');
  assert.equal(await p.getByRole('slider', { name: /Sheet opacity/ }).inputValue(), '31');
}
// Firefox can mark a page active while the track is still scrolling toward it.
const waitForPage = (name) =>
  p.waitForFunction(
    (label) =>
      [...document.querySelectorAll('.page:not([inert])')].some((page) => {
        if (page.getAttribute('aria-label') !== label || !page.clientWidth) return false;
        const track = page.parentElement;
        return track.scrollLeft === [...track.children].indexOf(page) * track.clientWidth;
      }),
    name,
  );

async function checkFeatures() {
  const { core } = service;
  const initial = core.state().chats[0];
  const profile = {
    ...(await core.action('connect', { name: 'Router', url: 'https://example.invalid/v1' })),
    context: 32000,
    reserve: 1000,
    params: {},
  };
  for (const mode of ['send', 'regen']) {
    await core.action('generate', {
      chat: initial.id,
      profile,
      leaf: core.thread(initial.id).chat.leaf,
      mode,
      text: 'Hello',
    });
    while (core.state().jobs.some((j) => j.status === 'running'))
      await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  const wallpaper = async () => {
    await click('Recents');
    await click('Wallpaper');
  };
  const go = async (name) => {
    await click(name);
    await waitForPage(name);
  };
  await p.getByRole('button',{ name:/^Switch model ·/ }).click();
  const popup = p.getByRole('dialog', { name: 'Switch model' });
  const quick = popup.locator('.modelPick');
  assert.equal(await quick.count(), 44);
  const results = popup.locator('.results');
  assert.ok(await results.evaluate((el) => el.scrollHeight > el.clientHeight && el.clientHeight > 150));
  await popup.getByRole('button', { name: 'Favorite Router · Model 44', exact: true }).click();
  assert.match(await quick.first().textContent(), /^Model 44/);
  await results.evaluate((el) => (el.scrollTop = 0));
  await shot('model-favorites');
  await click('Dismiss');
  await openMobileApp(p, 'System tools', 'Models');
  const rows = p.locator('.window:visible .results:visible .modelPick');
  assert.match(await rows.first().textContent(), /^Model 44/);
  await p.locator('.window:visible .modelStar').first().click();
  assert.equal((await rows.first().textContent()).trim(), 'Model 1');
  assert.equal((await rows.nth(1).textContent()).trim(), 'Model 2');
  assert.equal(await rows.count(), 44);
  assert.equal(await p.locator('.window:visible .paginator').count(), 0);
  await rows.first().click();
  await p.waitForSelector('.modelDetail');
  await p.locator('.modelDetail .pageNames').getByRole('button', { name: 'Stats', exact: true }).click();
  await p.locator('.modelStatsPane').getByText('Router', { exact: true }).waitFor();
  await p.locator('.modelStatsPane').getByText('2 / 2', { exact: true }).waitFor();
  await click('Back to models');
  await rows.nth(3).hover();
  await p.mouse.wheel(390, 0);
  await p.waitForTimeout(700);
  await shot('models-swipe');
  assert.equal(
    await p.getByRole('button', { name: 'APIs', exact: true }).getAttribute('aria-pressed'),
    'true',
  );
  await go('Stats');
  await shot('model-stats');
  await core.action('disconnect', { id: profile.connection });
  await p.waitForTimeout(200);
  await p.getByText('2/2 complete', { exact: false }).waitFor();
  await click('Close Models');
  await openMobileApp(p, 'Workspace', 'Chats');
  await go('Branches');
  await shot('tree');
  await click('Collapse #2');
  assert.equal(await p.locator('.treeRow').count(), 2);
  await click('Expand #2');
  await go('Manage & stats');
  await shot('stats');
  await p.getByText('2 generations', { exact: false }).waitFor();
  const settings = p.locator('.window:visible .runSettings').first();
  await settings.locator('summary').click();
  assert.match(await settings.innerText(), /max_tokens/);
  await shot('run-settings');
  await settings.locator('summary').click();
  const backups = p.locator('.window:visible .treeBackups');
  await backups.locator('summary').click();
  await click('Back up conversation');
  await p.getByLabel('Saved backup').waitFor();
  await shot('tree-backup');
  for (const [width, height] of [
    [320, 568],
    [360, 740],
    [412, 915],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    const restore = backups.getByRole('button', { name: 'Restore as new chat' });
    await restore.scrollIntoViewIfNeeded();
    assert.ok(await backups.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await restore.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
  }
  await click('Delete backup');
  await click('Keep backup');
  await click('Restore as new chat');
  await chat.waitFor();
  const restored = core.state().chats.find((c) => c.title.endsWith(' · Restored'));
  assert.equal(core.thread(restored.id).runs.filter((run) => run.archived).length, 2);
  await openMobileApp(p, 'Workspace', 'Chats');
  await go('Branches');
  await p.evaluate(() => (window.originalChat = document.querySelector('.chat')));
  await p.locator('.treeRow').filter({hasText:'My second reply.'}).getByRole('button',{name:/^Jump to message/}).click();
  await chat.waitFor();
  assert.equal(await p.evaluate(() => window.originalChat === document.querySelector('.chat')), true);
  await openMobileApp(p, 'Workspace', 'Characters');
  await click('Edit Sakura');
  await p.getByLabel('Name', { exact: true }).fill('Spring');
  await go('Greetings');
  await click('Add Alternate greeting');
  await p.getByLabel('Alternate greeting 1', { exact: true }).fill('Afternoon!');
  const checkCardScroll = async (label) => {
    const page = p.locator(`.cardEditor .page[aria-label="${label}"]`);
    const metrics = await page.evaluate((el) => {
      const interior = el.closest('.interior');
      const max = el.scrollHeight - el.clientHeight;
      el.scrollTop = max;
      const down = el.scrollTop;
      el.scrollTop = 0;
      const up = el.scrollTop;
      return {
        clipped: interior.scrollHeight > interior.clientHeight,
        overflow: max,
        down,
        up,
        wide: el.scrollWidth > el.clientWidth + 1,
      };
    });
    assert.equal(metrics.clipped, false);
    assert.ok(metrics.overflow > 0);
    assert.ok(metrics.down > 0);
    assert.equal(metrics.up, 0);
    assert.equal(metrics.wide, false);
  };
  await checkCardScroll('Greetings');
  await p.setViewportSize({ width: 1366, height: 820 });
  await checkCardScroll('Greetings');
  await p.setViewportSize({ width: 390, height: 844 });
  await go('Lore');
  await click('Add lore entry');
  await p.getByLabel('Lore content').fill('The garden is open.');
  await checkCardScroll('Lore');
  await shot('editor');
  await click('Save');
  await p.getByRole('button', { name: 'Edit Spring' }).waitFor();
  assert.equal(core.state().rooms[0].card.alternate_greetings[0], 'Afternoon!');
  assert.equal(core.state().rooms[0].card.character_book.entries[0].content, 'The garden is open.');
  await click('Close Characters');
  await wallpaper();
  await p.locator('.pop input[type=file]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await p.waitForFunction(() =>
    document.querySelector('main').style.getPropertyValue('--wallpaper').includes('background'),
  );
  await wallpaper();
  await click('Reset wallpaper');
  await p.waitForFunction(() =>
    document.querySelector('main').style.getPropertyValue('--wallpaper').replaceAll('\\','').includes('/api/art'),
  );
  await click('Chat');
  await chat.waitFor();
  await p.setViewportSize({ width: 1440, height: 850 });
  await click('Side by side');
  const second = p.locator('.chat[data-pane=second]');
  await second.waitFor();
  await second.getByLabel('Chat menu').click();
  const bounds = async () => await Promise.all([second.boundingBox(), p.locator('.pop').boundingBox()]);
  const [before, menu] = await bounds();
  assert.ok(menu.x + menu.width <= before.x);
  await shot('docked');
  const bar = await second.locator('.bChatHead > i').boundingBox();
  await p.mouse.move(bar.x + 4, bar.y + 4);
  await p.mouse.down();
  await p.mouse.move(bar.x - 72, bar.y + 4, { steps: 4 });
  await p.mouse.up();
  const [after, moved] = await bounds();
  assert.ok(after.x < before.x - 60);
  assert.equal(after.x - moved.x, before.x - menu.x);
  await click('Dismiss');
  await second.locator('.bChatHead > i').dblclick();
  assert.equal((await second.boundingBox()).x, before.x);
  await second.getByLabel('New chat', { exact: true }).click();
  await p.waitForTimeout(500);
  assert.equal(await second.locator('article').count(), 1);
  assert.equal(await p.locator('[data-pane=first] article').count(), 3);
}

async function checkPlan() {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.waitFor();
  await click('Home');
  await p.waitForTimeout(350);
  const home = p.locator('.homegrid');
  const noOverflow = async () =>
    assert.ok(
      await p
        .locator('.planLayout')
        .evaluate((el) =>
          [
            el,
            ...el.querySelectorAll('.planPage,.planTop,.planSheet,.planIndex,.planStep,.planFiles'),
          ].every((n) => n.scrollWidth <= n.clientWidth + 1),
        ),
    );
  for (const [width, height] of [
    [320, 568],
    [768, 390],
    [768, 280],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(300);
    assert.equal(await home.count(), 0, 'Home leaves the wallpaper clear');
    assert.equal(await p.locator('.chat.peek').count(), 1);
    assert.equal(await p.evaluate(() => window.scrollY), 0);
    if (height !== 280) await shot(width === 390 ? 'home' : 'home-' + width);
    await click('Recents');
    const launcher = p.locator('.bLauncher');
    const body = launcher.locator('.interior');
    const tabs = launcher.locator('.pageNames');
    const track = launcher.locator('.pageTrack');
    const active = launcher.locator('.page:not([inert])');
    await launcher.waitFor();
    assert.deepEqual(await tabs.locator('button').allTextContents(), ['Workspace','Room apps','System tools']);
    assert.equal(await active.getAttribute('aria-label'), 'Workspace');
    assert.ok(await launcher.evaluate(el =>
      ['.interior','.pageNames','.appgrid'].every(sel=>{
        const n = el.querySelector(sel);
        return n.scrollWidth <= n.clientWidth + 1;
      }) && el.querySelector('.appgrid').getBoundingClientRect().bottom <=
        el.querySelector('.appQuick').getBoundingClientRect().top + 1));
    if (width === 390) {
      const settle = async (i) => p.waitForFunction(index => {
        const el = document.querySelector('.bLauncher .pageTrack');
        return Math.abs(el.scrollLeft - el.clientWidth * index) <= 1 && !el.children[index].inert;
      }, i);
      await shot('recents');
      await track.hover();
      await p.mouse.wheel(350, 0);
      await settle(1);
      assert.equal(await active.getAttribute('aria-label'), 'Room apps');
      await shot('room-apps');
      await p.mouse.wheel(-350, 0);
      await settle(0);
      await tabs.getByText('Workspace').press('End');
      await settle(2);
      await shot('system-tools');
      const find = launcher.getByLabel('Find an app');
      await find.fill('themes');
      assert.equal(await launcher.locator('.shortcut').count(),1);
      assert.equal(await launcher.locator('.shortcut').textContent(),'Themes');
      await find.clear();
    }
    if (height === 280) {
      assert.ok(await body.evaluate(el=>el.scrollHeight > el.clientHeight));
      await body.hover();
      for (let i=0; i<4; i++) await p.mouse.wheel(0,800);
      await p.waitForFunction(() => {
        const el = document.querySelector('.bLauncher .interior');
        return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      });
      await shot('recents-end');
      for (let i=0; i<4; i++) await p.mouse.wheel(0,-800);
      await p.waitForFunction(()=>document.querySelector('.bLauncher .interior').scrollTop===0);
    }
    await launcher.getByText('No open apps').waitFor();
    await click('Home');
    await launcher.waitFor({state:'hidden'});
  }
  await p.locator('.grip').click();
  await p.waitForTimeout(300);
  assert.equal(await home.count(), 0);
  await shot('home-half');
  await click('Chat');
  await p.waitForTimeout(300);
  await openMobileApp(p, 'System tools', 'Project Plan');
  await p.locator('.planPage h1').waitFor();
  await click('Home');
  await click('Recents');
  await p.locator('.bLauncher .recents .line').filter({hasText:'Project Plan'}).click();
  await p.locator('.planPage h1').waitFor();
  await shot('plan');
  await noOverflow();
  await click('Contents');
  await shot('contents');
  await p.getByLabel('Search plan').fill('second');
  await p.getByLabel('Search plan').fill('sequential model comparison');
  await p.getByRole('button', { name: /Sequential model comparison/ }).click();
  await click('Jump to comments');
  const input = p.getByLabel('Plan comment', { exact: true });
  await input.fill('Compare two variants first.');
  await click('Add comment');
  await p.getByText('Compare two variants first.', { exact: true }).waitFor();
  await click('Edit');
  await input.fill('Compare three variants first.');
  await click('Save edit');
  await p.getByText('Compare three variants first.', { exact: true }).waitFor();
  await shot('feedback');
  await click('Resolve');
  await click('Reopen');
  await input.fill('An unsent thought');
  await p.reload();
  await click('Home');
  await openMobileApp(p,'System tools','Project Plan');
  await p.getByText('Compare three variants first.', { exact: true }).waitFor();
  await p.waitForFunction(
    () => document.querySelector('.planThread textarea')?.value === 'An unsent thought',
  );
  const picker = p.getByLabel('Plan document', { exact: true });
  const position = await p.locator('.planSheet article').evaluate((el) => el.scrollTop);
  const frame = p.frameLocator('.planLayout iframe');
  await picker.selectOption('tour');
  await frame.getByRole('heading',{name:'Try Bloom B'}).waitFor();
  assert.equal(await p.locator('.planLayout iframe').getAttribute('sandbox'), '');
  const fits=async()=>assert.ok(await frame.locator('html').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await fits();
  await shot('tour-scene');
  await frame.getByText('Phone',{exact:true}).click();
  await frame.locator('img.narrow').waitFor();
  await frame.getByText('Checklist',{exact:true}).click();
  await frame.locator('label').filter({hasText:'Tern'}).click();
  await frame.locator('.values .tern').waitFor({state:'hidden'});
  await frame.locator('.values .lark').waitFor();
  await fits();
  await shot('tour-checklist');
  await frame.getByText('Glass colors',{exact:true}).click();
  await frame.locator('label:has(#dusk)').click();
  await frame.getByText('Before',{exact:true}).click();
  await frame.locator('.oldamber img').waitFor();
  await fits();
  await frame.getByText('Windows',{exact:true}).click();
  await frame.locator('img.resize').waitFor();
  await fits();
  await picker.selectOption('print');
  await frame.locator('main section').first().waitFor();
  assert.equal(await frame.locator('main section').count(), readPlan().length);
  writeFileSync(reports + '/Review.html', '<h1>Local report</h1>');
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await picker.selectOption('report/Review.html');
  await frame.getByText('Local report').waitFor();
  assert.equal(await p.getByLabel('Delete document').count(), 0);
  const filename = 'Comparison of four proposed changes to the project.html';
  const upload = p.getByLabel('Choose HTML file');
  const html = Buffer.from(
    '<h1>Proposed changes</h1><p>The review is ready.</p>' +
      '<script>document.querySelector("h1").textContent="Script ran"</script>',
  );
  await upload.setInputFiles({ name: filename, mimeType: 'text/html', buffer: html });
  await frame.getByText('Proposed changes').waitFor();
  assert.equal(await picker.inputValue(), 'upload/' + filename);
  assert.equal(await p.locator('.planLayout iframe').getAttribute('sandbox'), '');
  for (const width of [320, 360, 768, 1280, 1920]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await p.waitForTimeout(250);
    await noOverflow();
    await shot('report-' + width);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(300);
  await picker.selectOption('');
  assert.equal(await input.inputValue(), 'An unsent thought');
  assert.equal(await p.locator('.planSheet article').evaluate((el) => el.scrollTop), position);
  await picker.selectOption('upload/' + filename);
  await frame.getByText('Proposed changes').waitFor();
  p.once('dialog', (dialog) => dialog.accept());
  await click('Delete document');
  await input.waitFor();
  await p.waitForFunction(() => !document.querySelector('.planFiles option[value^="upload/"]'));
  assert.equal(await input.inputValue(), 'An unsent thought');
  await service.core.action('plan-comment', {
    operation: 'add',
    topic: 'compare',
    body: 'From another client',
  });
  await p.getByText('From another client', { exact: true }).waitFor();
  for (const width of [320, 360, 768, 1280, 1920]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await p.waitForTimeout(250);
    await noOverflow();
    await shot('plan-' + width);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await click('Contents');
  await p.getByLabel('Filter plan').selectOption({ label: 'Open comments' });
  assert.equal(await p.locator('.planIndex button').count(), 1);
  await click('Return to topic');
  p.once('dialog', (dialog) => dialog.accept());
  await click('Delete comment');
  await p.getByText('From another client', { exact: true }).waitFor({ state: 'hidden' });
  await click('Home');
  await click('Recents');
  await shot('recents-running');
  assert.equal(await p.locator('.launcher .page:not([inert]) .appgrid').count(), 1);
  await p.locator('.recents .line').filter({ hasText: 'Project Plan' }).click();
  await click('Jump to comments');
  assert.equal(await input.inputValue(), 'An unsent thought');
  await p.goto('about:blank');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto('/');
  await chat.waitFor();
  await click('Apps');
  await p.locator('.launcher').getByRole('button', { name: 'Project Plan', exact: true }).first().click();
  await p.locator('.planIndex').waitFor();
  await noOverflow();
  await shot('plan-desktop');
  await p.goto('/project-plan.html');
  assert.equal(await p.locator('main section').count(), readPlan().length);
  await shot('print');
}

function providerSync(p) {
  // A provider edit refreshes the local view and schedules a batched server
  // event. Reloading between them can cancel a read in WebKit. Wait for both
  // reads to settle without suppressing request failures or browser errors.
  const snapshots = new Set();
  let lastRead = 0;
  p.on('request', request => {
    if (/^\/api\/(state|thread)$/.test(new URL(request.url()).pathname)) snapshots.add(request);
  });
  p.on('requestfinished', request => {
    if (snapshots.delete(request)) lastRead = Date.now();
  });
  const settle = async () => {
    const start = Date.now();
    while (snapshots.size || Date.now() - Math.max(start, lastRead) < 80) {
      assert.ok(Date.now() - start < 4000, 'Provider snapshots did not finish');
      await p.waitForTimeout(25);
    }
  };
  return { settle, reload: async () => { await settle(); await p.reload(); } };
}

async function checkProviders() {
  const { core } = service;
  const reloadAfterSync = providerSync(p).reload;
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  const dialog = p.getByRole('dialog');
  const menu = async (name) => {
    await tap('Chat menu');
    await tap(name);
  };
  const apiPage = async () => {
    await openMobileApp(p, 'System tools', 'Models', 'tap');
    await tap('APIs');
    await waitForPage('APIs');
  };
  const changeProvider = async (name) => {
    const saved = p.waitForResponse('**/api/provider');
    await p.getByLabel('Provider for Studio').selectOption(name);
    assert.ok((await saved).ok());
    await p.waitForFunction((value) => {
      const select = document.querySelector('select[aria-label="Provider for Studio"]');
      return !select.disabled && select.value === value;
    }, name);
  };
  const target = (name) =>
    dialog.getByRole('button', { name: new RegExp(name) }).filter({ hasText: 'studio/chat:latest' });
  const pick = async (name) => {
    await p.getByRole('button',{name:/^Switch model ·/}).tap();
    await target(name).tap();
    await dialog.waitFor({ state: 'hidden' });
  };
  const openModelSamplers = async (serverName) => {
    if (await dialog.count()) await tap('Dismiss');
    await openMobileApp(p, 'System tools', 'Models', 'tap');
    const detail = p.locator('.modelDetail');
    if (await detail.count()) await tap('Back to models');
    const row = serverName
      ? p.locator('.window .page[aria-label="Models"] .results .modelPick', { hasText: serverName }).first()
      : p.locator('.window .page[aria-label="Models"] .results .modelPick').first();
    await row.tap();
    await detail.waitFor();
  };
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.fill('Draft on the phone');
  await tap('Send');
  await p.getByLabel('Connection name').fill('Studio');
  await p.getByLabel('API base URL').fill('https://studio.invalid');
  assert.equal(await p.getByRole('combobox', { name: 'Provider', exact: true }).inputValue(), 'auto');
  await shot('provider-auto');
  await p.getByRole('combobox', { name: 'Provider', exact: true }).selectOption('llamacpp');
  await shot('provider-connect');
  catalog = ['another-model', 'studio/chat:latest'];
  await tap('Save connection');
  const models = p.locator('.window .page[aria-label="Models"] .results');
  await models.getByText('another-model').waitFor();
  assert.equal(await models.locator('.modelPick[aria-pressed=true]').count(), 0);
  await models.getByText('studio/chat:latest').tap();
  await p.locator('.modelDetail').waitFor();
  await tap('Use');
  catalog = ['studio/chat:latest'];
  await tap('Close app');
  await tap('Chat');
  await p.locator('.chat.full').waitFor();
  assert.equal(await chat.inputValue(), 'Draft on the phone');
  await menu('Samplers');
  await p.getByLabel('Temperature value').fill('0.41');
  await p.getByLabel('N sigma value').fill('1.5');
  await tap('Dismiss');
  const other = await core.action('connect', {
    name: 'Remote',
    provider: 'openai',
    url: 'https://remote.invalid',
  });
  await p.getByRole('button',{name:/^Switch model ·/}).tap();
  await dialog.getByText(/Remote/).waitFor();
  const star = (server) =>
    dialog.getByRole('button', { name: 'Favorite ' + server + ' · studio/chat:latest', exact: true });
  const top = dialog.locator('.modelPick').first();
  await star('Remote').tap();
  assert.equal(await star('Remote').getAttribute('aria-pressed'), 'true');
  assert.equal(await star('Studio').getAttribute('aria-pressed'), 'false');
  assert.equal(await target('Studio').getAttribute('aria-pressed'), 'true');
  assert.match(await top.textContent(), /^Remote/);
  const search = dialog.getByRole('searchbox');
  await search.fill('chat:latest');
  assert.equal(await dialog.locator('.modelEntry').count(), 2);
  await star('Remote').tap();
  assert.match(await top.textContent(), /^Studio/);
  await star('Remote').tap();
  assert.match(await top.textContent(), /^Remote/);
  assert.equal(await search.inputValue(), 'chat:latest');
  await search.fill('');
  assert.equal(requests.length, 0);
  for (const [width, height] of [
    [320, 568],
    [360, 390],
    [768, 844],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await shot('switch-' + width);
    assert.ok(await dialog.locator('.interior').evaluate((el) => el.scrollWidth <= el.clientWidth));
    const remote = target('Remote');
    await remote.scrollIntoViewIfNeeded();
    const box = await remote.boundingBox();
    assert.ok(
      (width >= 768 ? box.height >= 32 && box.height <= 40 : box.height >= 44 && box.height <= 48) &&
        box.y + box.height <= height,
    );
  }
  await target('Remote').tap();
  assert.equal(await chat.inputValue(), 'Draft on the phone');
  const modelRow = p.getByRole('button', { name: /^Switch model ·/ });
  assert.equal((await modelRow.boundingBox()).height, 44);
  assert.ok(await modelRow.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await menu('Samplers');
  await p.getByLabel('Temperature value').fill('0.72');
  await shot('provider-samplers');
  await openModelSamplers('Remote');
  await tap('JSON');
  await waitForPage('JSON');
  const preview = JSON.parse(await p.locator('.requestPreview pre').textContent());
  assert.equal(preview.max_completion_tokens, undefined);
  assert.equal(preview.temperature, 0.72);
  await tap('Core');
  await waitForPage('Core');
  await p.getByLabel('Reply limit value').fill('4096');
  await tap('JSON');
  await waitForPage('JSON');
  assert.equal(JSON.parse(await p.locator('.requestPreview pre').textContent()).max_completion_tokens, 4096);
  await tap('Core');
  await waitForPage('Core');
  await tap('Reset Reply limit');
  await tap('JSON');
  await waitForPage('JSON');
  assert.deepEqual(JSON.parse(await p.locator('.requestPreview pre').textContent()), preview);
  await tap('Chat');
  await tap('Send');
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  const { messages, model, stream, stream_options, ...sent } = requests[0];
  assert.equal(destinations[0], 'https://remote.invalid/v1/chat/completions');
  assert.equal(model, 'studio/chat:latest');
  assert.deepEqual({ ...sent, model, stream, stream_options }, preview);
  // The first streamed text can precede the final state and thread refresh.
  // Let the reply finish before reloading to verify the saved provider.
  await p.getByLabel('Stop reply').waitFor({ state: 'hidden' });
  await reloadAfterSync();
  await p.getByRole('button',{name:/^Switch model ·/}).tap();
  assert.equal(await star('Remote').getAttribute('aria-pressed'), 'true');
  assert.match(await top.textContent(), /^Remote/);
  await tap('Dismiss');
  await menu('Samplers');
  assert.equal(await p.getByLabel('Temperature value').inputValue(), '0.72');
  await tap('Dismiss');
  await pick('Studio');
  await chat.fill('Keep writing');
  await tap('Send');
  await p.getByLabel('Stop reply').waitFor();
  assert.equal(destinations[1], 'https://studio.invalid/v1/chat/completions');
  assert.equal(requests[1].temperature, 0.41);
  assert.equal(requests[1].top_n_sigma, 1.5);
  await pick('Remote');
  await tap('Stop reply');
  await p.getByLabel('Stop reply').waitFor({ state: 'hidden' });
  await chat.fill('Keep this draft');
  catalog = [];
  await core.action('refresh', { id: other.connection });
  catalog = ['studio/chat:latest'];
  await p.getByRole('button',{name:'Switch model · Choose model'}).waitFor();
  await tap('Send');
  await dialog.getByText(/model is unavailable/).waitFor();
  await shot('unavailable');
  assert.equal(requests.length, 2);
  await target('Studio').tap();
  assert.equal(await chat.inputValue(), 'Keep this draft');
  await apiPage();
  await changeProvider('vllm');
  await shot('provider-apis');
  await tap('Chat');
  await tap('Send');
  await p.getByText('My second reply.').waitFor();
  assert.equal(requests[2].temperature, 0.41);
  await menu('Samplers');
  await tap('Neutralize');
  await tap('Dismiss');
  await apiPage();
  await changeProvider('llamacpp');
  await reloadAfterSync();
  await tap('Chat');
  await menu('Samplers');
  assert.equal(await p.getByLabel('N sigma value').inputValue(), '');
  await tap('Dismiss');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.locator('.chat .model').click();
  await target('Studio').waitFor();
  await star('Studio').press('Enter');
  assert.match(await top.getAttribute('title'), /^Studio · studio\/chat:latest/);
  assert.equal(await star('Studio').getAttribute('aria-pressed'), 'true');
  assert.ok((await top.boundingBox()).height <= 40);
  await shot('provider-desktop');
  await p.keyboard.press('Escape');
  await p.setViewportSize({ width: 1920, height: 1080 });
  // With only one chat the split creates a second chat. Let the tap's
  // refresh finish while the server event's newer snapshot is pending.
  const reads = [];
  await p.route('**/api/state', route => reads.push(route));
  await click('Side by side');
  for (let i=0; i<100 && reads.length<2; i++) await p.waitForTimeout(20);
  assert.ok(reads.length >= 2, 'Expected overlapping chat list reads');
  const latest = reads.pop();
  for (const read of reads) await read.fulfill({json:core.state()});
  await p.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await latest.fulfill({json:core.state()});
  await p.unroute('**/api/state');
  const second = p.locator('[data-pane="second"]');
  await second.locator('textarea').fill('Separate draft');
  await second.locator('.model').click();
  await target('Studio').click();
  assert.equal(await second.locator('textarea').inputValue(), 'Separate draft');

  // Replacing the last API still requires an explicit choice, even for a single model.
  const disconnected = p.waitForResponse(async response => {
    if (new URL(response.url()).pathname !== '/api/state' || !response.ok()) return false;
    return (await response.json()).connections.length === 0;
  });
  for (const { id } of core.state().connections) await core.action('disconnect', { id });
  await disconnected;
  await p.setViewportSize({ width: 390, height: 844 });
  await reloadAfterSync();
  await chat.fill('Review the new destination');
  await tap('Send');
  await tap('Connect an API');
  await p.getByLabel('API base URL').fill('https://replacement.invalid');
  await p.getByRole('combobox', { name: 'Provider', exact: true }).selectOption('openrouter');
  catalog = ['studio/chat:latest'];
  await tap('Save connection');
  await models.getByText('studio/chat:latest').waitFor();
  assert.equal(await models.locator('.modelPick[aria-pressed=true]').count(), 0);
  await models.getByText('studio/chat:latest').tap();
  await p.locator('.modelDetail').waitFor();
  await tap('Use');
  await tap('Close app');
  await tap('Chat');
  await p.locator('.chat.full').waitFor();
  assert.equal(await chat.inputValue(), 'Review the new destination');
  assert.equal(requests.length, 3);

  // An unmodified branch inherits the model setting. A chat override only changes this branch.
  await menu('Samplers');
  await openModelSamplers();
  await tap('Thinking');
  await waitForPage('Thinking');
  const thinking = p.getByLabel('Inference thinking');
  await thinking.selectOption('on');
  await p.getByRole('region', { name: 'Thinking' }).getByLabel('Reasoning budget value').fill('0');
  assert.equal(await thinking.inputValue(), 'off');
  await tap('JSON');
  await waitForPage('JSON');
  const reasoning = async () =>
    JSON.parse(await p.locator('.requestPreview pre').textContent()).reasoning;
  assert.deepEqual(await reasoning(), { enabled: false });
  await tap('Chat');
  await tap('Chat menu');
  const thinkingGroup = dialog.getByRole('group', { name: 'Thinking' });
  assert.equal(await thinkingGroup.getByRole('button', { name: 'Off' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await thinkingGroup.getByRole('button', { name: 'On' }).getAttribute('aria-pressed'), 'false');
  await thinkingGroup.getByRole('button', { name: 'On' }).tap();
  await tap('Samplers');
  const quick = p.locator('.samplerQuick');
  await quick.locator('summary', { hasText: 'Reasoning tokens' }).tap();
  assert.equal(await quick.getByLabel('Thinking', {exact: true}).inputValue(), 'on');
  assert.equal(await quick.getByLabel('Reasoning budget value', {exact:true}).inputValue(), '');
  await openModelSamplers();
  await tap('Thinking');
  await waitForPage('Thinking');
  assert.equal(await thinking.inputValue(), 'off', 'The shared preset must stay unchanged');
  assert.equal(await p.getByRole('region', { name: 'Thinking' }).getByLabel('Reasoning budget value').count(), 0);
  await tap('JSON');
  await waitForPage('JSON');
  assert.deepEqual(await reasoning(), { enabled: false });
  await tap('Chat');
  await tap('Send');
  await p.waitForFunction(() => document.querySelector('.composer textarea')?.value === '');
  assert.deepEqual(requests[3].reasoning, { enabled: true });
}

let code = 0;
try {
  if (process.env.CHECK_NOTEDRAFTS) await (await import('./notedrafts.mjs')).checkNoteDrafts(p,service.core,shot);
  else if (process.env.CHECK_PLAINTEXT) await (await import('./plaintext.mjs')).checkTextExport(p,service.core,shot,waitForPage);
  else if (process.env.CHECK_FAVORITES) await (await import('./favorites.mjs')).checkFavorites(p,service.core,shot,providerSync(p).settle);
  else if (process.env.CHECK_BACKUP) await (await import('./backup.mjs')).checkBackup(p,service.core,shot,waitForPage);
  else if (process.env.CHECK_MEMGUARD) await (await import('./memguard.mjs')).checkMemoryConflict(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_TRANSCRIPT) await (await import('./transcript.mjs')).checkTranscript(p, service.core, shot);
  else if (process.env.CHECK_ASSETS) await (await import('./assets.mjs')).checkAssets(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_STREAM_PERF) await (await import('./stream-perf.mjs')).checkStreamPerf(p, service.core, story, shots);
  else if (process.env.CHECK_POPUP) await (await import('./popup-assistant.mjs')).checkPopupAssistant(p, service.core, requests, shot);
  else if (process.env.CHECK_TRASH) await (await import('./trash.mjs')).checkTrash(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_CHARX) await (await import('./charx.mjs')).checkCharx(p,service.core,shot,waitForPage,fixture);
  else if (process.env.CHECK_PAGES) await (await import('./pages.mjs')).checkPages(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_AGENTS_TYPING) await (await import('./agents-typing.mjs')).checkAgentTyping(p,shot,agents);
  else if (process.env.CHECK_AGENTS) await (await import('./agents-browser.mjs')).checkAgents(p,shot,agents);
  else if (process.env.CHECK_OVIS_TOOLS) await (await import('./ovis-tools.mjs')).checkOvisTools(p,shot,ovisSnapshot,ovisConversations);
  else if (process.env.CHECK_OVIS_STATUS) await (await import('./ovis-status.mjs')).checkOvisStatus(p,shot,ovisSnapshot,ovisConversations);
  else if (process.env.CHECK_OVIS_STARTUP) await (await import('./ovis-startup.mjs')).checkOvisStartup(p,shot,ovisSnapshot,ovisConversations);
  else if (process.env.CHECK_OVIS_ARRIVAL) await (await import('./ovis-arrival.mjs')).checkOvisArrival(p,shot,ovisSnapshot);
  else if (process.env.CHECK_OVIS_TYPING) await (await import('./ovis-typing.mjs')).checkOvisTyping(p);
  else if (process.env.CHECK_DESKTOP_CLEANUP) await (await import("./desktop-cleanup.mjs")).checkDesktopCleanup(p, service.core, shot);
  else if (process.env.CHECK_DEVICE) await (await import('./device-checks.mjs')).checkDevice(p, service.core, shot, directory, shots);
  else if (process.env.CHECK_SAFE_AREA) await (await import('./safe-area.mjs')).checkSafeArea(p, shot);
  else if (process.env.CHECK_SETTINGS) await (await import('./settings-layout.mjs')).checkSettings(p, shot);
  else if (process.env.CHECK_CODEX) await checkCodex();
  else if (process.env.CHECK_PLAN) await checkPlan();
  else if (process.env.CHECK_REGEN) await checkRegens(p,service.core,requests,shot,story);
  else if (process.env.CHECK_COMPARE) await checkCompare(p,service.core,story,requests,shot);
  else if (process.env.CHECK_SAMPLERS)
    await checkSamplers(p, service.core, requests, shot, waitForPage, tuningCatalog);
  else if (process.env.CHECK_RECOVERY) await checkRecovery(p, service.core, story, requests, shot);
  else if (process.env.CHECK_CHAT_READING) await (await import('./chat-reading.mjs')).checkChatReading(p, service.core, story, shot, requests);
  else if (process.env.CHECK_COMPOSER) await checkComposer(p, service.core, story, requests, shot);
  else if (process.env.CHECK_BLOOM_B) await (await import('./bloom-b.mjs')).checkBloomB(p,service.core,story,requests,shot);
  else if (process.env.CHECK_REPLY_DRAFTS) await (await import('./reply-drafts.mjs')).checkReplyDrafts(p,service.core,requests);
  else if (process.env.CHECK_SUMMARY) await checkSummary();
  else if (process.env.CHECK_LIMITS) await checkLimits();
  else if (process.env.CHECK_CONTEXT) await checkContextEditor();
  else if (process.env.CHECK_PROMPT) await checkPrompt();
  else if (process.env.CHECK_FEATURES) await checkFeatures();
  else if (process.env.CHECK_BRANCHES) await checkBranches(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_FILES) await (await import('./files.mjs')).checkFiles(p,service.core,shot);
  else if (process.env.CHECK_LORE) await (await import('./lore.mjs')).checkLore(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_PERSONAS) await (await import('./personas.mjs')).checkPersonas(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_VIEWS) await checkViews(p,service.core,shot,requests);
  else if (process.env.CHECK_VALUES) await checkValues(p,service.core,shot);
  else if (process.env.CHECK_CANVAS) await checkCanvas(p,service.core,shot,requests);
  else if (process.env.CHECK_LINKS) await (await import('./vault-links.mjs')).checkLinks(p,service.core,shot,requests);
  else if (process.env.CHECK_CANVAS_VAULT) await checkCanvasVault(p,service.core,shot);
  else if (process.env.CHECK_CHARACTER) await checkCharacter(p,service.core,shot,fixture);
  else if (process.env.CHECK_ACTIVITY) await checkActivity(p,service.core,shot,requests);
  else if (process.env.CHECK_ACCESS) await checkAccess(p,service.core,shot,waitForPage);
  else if (process.env.CHECK_BUBBLES) {
    // Use the shipped palette and wallpaper. Sampling just the assistant's
    // foreground misses dark text on a translucent accent in a user bubble.
    await service.core.action('connect',{name:'Contrast',url:'https://contrast.invalid/v1'});
    await p.setViewportSize({width:390,height:844});
    await p.goto('/');
    await p.locator('main[data-glass="openbloom"]').waitFor();
    await chat.fill('Keep the station clock and change the time to 11:49 PM.');
    await click('Send');
    await p.locator('.stream article').nth(2).locator('.body > .prose').waitFor();
    for (const width of [390,1366]) {
      await p.setViewportSize({width,height:844});
      await shot('bubble-contrast-'+width);
      await proseContrast('.bubble.user .body > .prose');
    }
    await click('Chat menu');
    await click('Appearance');
    const slider = name => p.getByRole('slider',{name});
    await click('Cards');
    await slider(/Background blur/).fill('16');
    const pane = p.locator('.chat[data-reading=cards]');
    await pane.waitFor();
    assert.equal(await pane.locator('article.card:not(.user)').first().evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    assert.match(await pane.evaluate(el=>getComputedStyle(el).backdropFilter),/blur\(16px\)/);
    assert.equal(await slider(/Bubble blur/).count(),0);
    await click('Bubbles');
    await slider(/Bubble blur/).fill('15');
    const bubbles = p.locator('.chat[data-reading=bubbles]');
    await bubbles.waitFor();
    assert.equal(await bubbles.evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    const frost = () => bubbles.locator('article.bubble .body').first().evaluate(el=>getComputedStyle(el).backdropFilter);
    assert.equal(await frost(),'blur(15px)');
    await slider(/Bubble blur/).fill('0');
    assert.equal(await frost(),'none');
    assert.equal(await slider(/Background blur/).count(),0);
  }
  else if (process.env.CHECK_CHAT_TRASH) await (await import('./chat-trash.mjs')).checkChatTrash(p,service.core,shot,waitForPage);
  else if (process.env.CHECK_MEMORY) await checkMemory(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_STAGE) await (await import('./stage.mjs')).checkStage(p,service.core,shot,waitForPage,requests);
  else if (process.env.CHECK_COMFY) await checkComfy(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_HORDE) await checkHorde(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_DIAGNOSTICS) await checkDiagnostics(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_APPS) await checkSettingsApps(p, shot);
  else if (process.env.CHECK_LLAMASWAP) await checkLlamaSwap(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_ATMOSPHERE) await (await import('./atmosphere.mjs')).checkAtmosphere(p, shot, service.core);
  else if (process.env.CHECK_GRID) await (await import('./desktop-grid.mjs')).checkDesktopGrid(p, shot);
  else if (process.env.CHECK_PI) await (await import('./pi-agent-browser.mjs')).checkPiAgent(p, service.core, shot);
  else if (process.env.CHECK_MENUS) await checkMenus();
  else if (process.env.CHECK_CONNECTIONS) await (await import('./connection-editing.mjs')).checkConnectionEditing(p, service.core, shot, providerSync(p).reload);
  else if (process.env.CHECK_PROVIDERS) await checkProviders();
  else if (process.env.CHECK_THEME) await (await import('./theme-wallpaper.mjs')).checkThemeWallpaper(p, service.core, shot);
  else if (process.env.CHECK_DESKTOP_APPEARANCE) await (await import('./desktop-appearance.mjs')).checkDesktopAppearance(p, service.core, shot, waitForPage);
  else if (process.env.CHECK_OPENBLOOM) await checkOpenBloom();
  else if (process.env.CHECK_SSE) await checkSseFallback();
  else await checkDefault();
  assert.deepEqual(errors, []);
  console.log('Browser checks passed');
} catch (e) {
  console.error(e);
  code = 1;
  await shot('failed').catch(() => {});
} finally {
  events.emit('close');
  const video = videoDir ? p.video() : null;
  if (videoDir) await browserContext.close().catch(() => {});
  let videoFile = null;
  try {
    videoFile = video ? await video.path() : null;
  } catch {}
  if (videoFile) console.log('Recorded video:', videoFile);
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2500))]);
  server.close();
  server.closeAllConnections();
  await service.close();
  rmSync(directory, { recursive: true, force: true });
  process.exit(code);
}
