import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { fixture, call, tools, reply, results } from './app-fixture.mjs';
import { promptTools } from '../server/prompt.mjs';
import { pausedBuiltins } from '../server/app-tools.mjs';

const IDS = {
  notes: 'builtin-notes-tools',
  character: 'builtin-character-edit',
  view: 'builtin-live-views',
  canvas: 'builtin-canvas',
  comfy: 'builtin-media-studio',
  memory: 'builtin-memory',
};

const sampleView = {
  title: 'Lantern Trail',
  theme: 'sea',
  layout: 'stack',
  blocks: [
    { id: 'oil', type: 'meter', label: 'Lantern oil', value: 6, max: 10 },
    { id: 'status', type: 'text', label: 'Status', text: 'At the harbor' },
  ],
};

test('Notes pause enforces preview, offered tools, execution, restart, one-use grants, in-flight calls, and revoke', async (t) => {
  const f = await fixture(t);

  async function probeNotes() {
    const from = f.requests.length;
    const preview = await f.act('inspect', f.prompt());
    f.script((body) => {
      const offered = body.tools?.some((tool) => tool.function.name === 'notes_list');
      const r = results(body);
      if (!r.length && offered) return tools(call('notes_list', { query: 'gate' }, 'list'));
      if (r.length === 1 && r[0]?.notes?.length) {
        const { id, revision } = r[0].notes[0];
        return tools(call('notes_read', { id, revision }, 'read'));
      }
      return reply;
    });
    await f.send();
    await f.done();
    const sent = f.requests.slice(from);
    return {
      paused: f.core().state().installedApps.find((a) => a.id === IDS.notes)?.paused,
      preview: !!preview.notesEnabled,
      offered: !!sent[0]?.tools?.some((tool) => tool.function.name === 'notes_read'),
      received: sent.some((body) => JSON.stringify(results(body)).includes('Moon gate')),
    };
  }

  // Granted control succeeds
  await f.grant('chat');
  assert.deepEqual(await probeNotes(), { paused: false, preview: true, offered: true, received: true });

  // Pause blocks preview, offered tools, and execution while keeping manual edits and ordinary chat working
  await f.act('appPause', { id: IDS.notes, paused: true });
  assert.deepEqual(await probeNotes(), { paused: true, preview: false, offered: false, received: false });
  const manual = await f.note('Manual while paused', 'Still editable');
  assert.equal(manual.title, 'Manual while paused');

  // Client-side promptTools helper agrees when paused
  const clientGrants = promptTools(
    null,
    null,
    undefined,
    f.profileRoom().noteGrants[0],
    null,
    null,
    pausedBuiltins(f.core().state().installedApps),
  );
  assert.equal(clientGrants.notes, null);
  assert.equal(clientGrants.tools, null);

  // Persists across restart
  await f.restart();
  assert.deepEqual(await probeNotes(), { paused: true, preview: false, offered: false, received: false });

  // Resume restores access with existing grant intact
  await f.act('appPause', { id: IDS.notes, paused: false });
  assert.deepEqual(await probeNotes(), { paused: false, preview: true, offered: true, received: true });

  // Explicit revoke while paused stays revoked after resume
  await f.act('appPause', { id: IDS.notes, paused: true });
  await f.grant('off', []);
  await f.act('appPause', { id: IDS.notes, paused: false });
  assert.deepEqual(await probeNotes(), { paused: false, preview: false, offered: false, received: false });

  // One-use grant must NOT be consumed when blocked by pause
  await f.grant('once');
  await f.act('appPause', { id: IDS.notes, paused: true });
  assert.deepEqual(await probeNotes(), { paused: true, preview: false, offered: false, received: false });
  assert.equal(f.profileRoom().noteGrants.length, 1, 'one-use grant should survive paused turn');
  assert.equal(f.profileRoom().noteGrants[0].enabled, true, 'one-use grant should remain unclaimed');

  // Resume consumes the intact one-use grant on the next reply
  await f.act('appPause', { id: IDS.notes, paused: false });
  assert.deepEqual(await probeNotes(), { paused: false, preview: true, offered: true, received: true });
  assert.equal(f.profileRoom().noteGrants.length, 0, 'one-use grant should be consumed once used');

  // Pause mid-flight during a one-use grant blocks execution and preserves the one-use grant
  await f.grant('once');
  const midFrom = f.requests.length;
  f.script(async (body) => {
    const r = results(body);
    if (!r.length) {
      await f.act('appPause', { id: IDS.notes, paused: true });
      return tools(call('notes_list', { query: 'gate' }, 'mid-list'));
    }
    return reply;
  });
  await f.send();
  await f.done();
  const midSent = f.requests.slice(midFrom);
  assert.equal(midSent.some((b) => JSON.stringify(results(b)).includes('Moon gate')), false);
  assert.equal(midSent.some((b) => JSON.stringify(results(b)).includes('paused')), true);
  assert.equal(f.profileRoom().noteGrants.length, 1, 'mid-flight paused one-use grant must not be consumed');
  assert.equal(f.profileRoom().noteGrants[0].enabled, true);
});

test('Memory pause blocks preview, tools, and in-flight reads/writes while preserving manual edits and resume', async (t) => {
  const f = await fixture(t);
  await f.act('memoryProfile', { room: f.room, role: 'assistant', enabled: true });
  await f.act('memoryAdd', { room: f.room, content: 'Prefers oolong tea' });

  // Active control
  let preview = await f.act('inspect', f.prompt());
  assert.equal(preview.memoryEnabled, true);

  // Pause memory
  await f.act('appPause', { id: IDS.memory, paused: true });
  preview = await f.act('inspect', f.prompt());
  assert.equal(Boolean(preview.memoryEnabled), false);

  const from = f.requests.length;
  f.script(() => reply);
  await f.send();
  await f.done();
  assert.equal(f.requests[from].tools?.some((tool) => tool.function.name.startsWith('memory_')) ?? false, false);

  // Manual memory save still works while paused
  const manual = await f.act('memoryAdd', { room: f.room, content: 'Manual note while paused' });
  assert.ok(manual.entry?.id);

  // Resume, then pause mid-flight during a memory_save call
  await f.act('appPause', { id: IDS.memory, paused: false });
  const beforeCount = f.core().memories(f.room).length;
  const midFrom = f.requests.length;
  f.script(async (body) => {
    const r = results(body);
    if (!r.length) {
      await f.act('appPause', { id: IDS.memory, paused: true });
      return tools(call('memory_save', { content: 'Should not persist' }, 'mem-1'));
    }
    return reply;
  });
  await f.send();
  await f.done();
  assert.equal(f.core().memories(f.room).length, beforeCount, 'mid-flight paused memory_save must not write');
  assert.equal(
    f.requests.slice(midFrom).some((b) => JSON.stringify(results(b)).includes('paused')),
    true,
  );
});

test('Character editing pause blocks preview, tools, in-flight proposals, and late approval', async (t) => {
  const f = await fixture(t);
  await f.act('characterAccess', { room: f.room, mode: 'card', expected: null });

  // Stage a proposal while active
  f.script((body) => {
    const r = results(body);
    if (!r.length) return tools(call('character_propose', { fields: { description: 'Updated bio' } }, 'prop-1'));
    return reply;
  });
  await f.send();
  await f.done();
  const staged = f.thread().characterEdits.find((e) => e.status === 'pending');
  assert.ok(staged, 'proposal should be staged while active');

  // Pause character editing: preview/tools omitted AND late approval refused
  await f.act('appPause', { id: IDS.character, paused: true });
  const preview = await f.act('inspect', f.prompt());
  assert.equal(Boolean(preview.characterEnabled), false);

  await assert.rejects(
    () => f.act('approveCharacterEdit', { chat: f.chat, id: staged.id }),
    /paused/i,
  );

  // Ordinary chat omits character tools
  const from = f.requests.length;
  f.script(() => reply);
  await f.send();
  await f.done();
  assert.equal(f.requests[from].tools?.some((tool) => tool.function.name.startsWith('character_')) ?? false, false);

  // Resume allows approving the pending proposal
  await f.act('appPause', { id: IDS.character, paused: false });
  await f.act('approveCharacterEdit', { chat: f.chat, id: staged.id });
  assert.equal(f.profileRoom().card.description, 'Updated bio');
});

test('Live views pause blocks preview, model tools, late commit, and the one-time helper (including in-flight)', async (t) => {
  const f = await fixture(t);
  await f.act('viewAccess', { chat: f.chat, enabled: true, expected: null });

  // Create initial view while active
  f.script((body) => {
    const r = results(body);
    if (!r.length) return tools(call('view_create', sampleView, 'v-create'));
    return reply;
  });
  await f.send();
  await f.done();
  const created = f.thread().liveView;
  assert.ok(created?.scene?.id);

  // Pause Live views: preview, tools, and helper are all blocked
  await f.act('appPause', { id: IDS.view, paused: true });
  const preview = await f.act('inspect', f.prompt());
  assert.equal(Boolean(preview.viewEnabled), false);

  await assert.rejects(
    () =>
      f.act('updateView', {
        chat: f.chat,
        leaf: f.thread().chat.leaf,
        contextId: f.thread().chat.contextId,
        expected: created.revision,
        scene: created.scene.id,
        revision: created.scene.revision,
        block: 'oil',
        instruction: 'Set lantern oil to 4',
        connection: f.profile.connection,
        model: f.profile.model,
      }),
    /paused/i,
  );

  // Resume, stage a view_patch in round 1, then pause before the reply finishes -> late commit blocked
  await f.act('appPause', { id: IDS.view, paused: false });
  const revBefore = f.thread().liveView.scene.revision;
  f.script(async (body) => {
    const r = results(body);
    if (!r.length) {
      return tools(
        call('view_patch', { revision: revBefore, changes: [{ id: 'oil', value: 3 }] }, 'v-patch'),
      );
    }
    await f.act('appPause', { id: IDS.view, paused: true });
    return reply;
  });
  await f.send();
  await f.done();
  assert.equal(
    f.thread().liveView.scene.blocks.find((b) => b.id === 'oil').value,
    6,
    'paused late view commit must not persist',
  );

  // Resume and verify helper works again
  await f.act('appPause', { id: IDS.view, paused: false });
  const currentView = f.thread().liveView;
  f.script(() => tools(call('update_block', { value: 4 }, 'h-1')));
  await f.act('updateView', {
    chat: f.chat,
    leaf: f.thread().chat.leaf,
    contextId: f.thread().chat.contextId,
    expected: currentView.revision,
    scene: currentView.scene.id,
    revision: currentView.scene.revision,
    block: 'oil',
    instruction: 'Set lantern oil to 4',
    connection: f.profile.connection,
    model: f.profile.model,
  });
  await f.done();
  assert.equal(f.thread().liveView.scene.blocks.find((b) => b.id === 'oil').value, 4);
});

test('Canvas pause blocks result staging and shareCanvas while keeping saves and dismiss working', async (t) => {
  const f = await fixture(t);
  f.script(() => ({ content: '```html\n<title>Roller</title><div>hi</div>\n```' }));
  await f.send();
  await f.done();
  const canvasTurn = f.thread().chat.leaf;
  const scope = {
    chat: f.chat,
    turn: canvasTurn,
    revision: '',
    leaf: canvasTurn,
    contextId: f.thread().chat.contextId,
  };

  // Pause Canvas -> staging new result is refused, but saving game state still works
  await f.act('appPause', { id: IDS.canvas, paused: true });
  await assert.rejects(
    () => f.act('canvasResult', { ...scope, event: 'roll-1', value: { roll: 6 } }),
    /paused/i,
  );
  const saved = await f.act('game', { chat: f.chat, turn: canvasTurn, state: { hp: 9 } });
  assert.ok(saved.versionId);

  // Resume -> stage result -> Pause -> shareCanvas refused, dismiss still works
  await f.act('appPause', { id: IDS.canvas, paused: false });
  await f.act('canvasResult', { ...scope, event: 'roll-1', value: { roll: 6 } });
  const review = await f.act('canvasReview', scope);
  assert.equal(review.result?.status, 'pending');

  await f.act('appPause', { id: IDS.canvas, paused: true });
  await assert.rejects(
    () => f.act('shareCanvas', { ...scope, result: review.result.id, profile: f.profile }),
    /paused/i,
  );

  // Dismiss still works while paused
  await f.act('canvasDismiss', { ...scope, result: review.result.id });

  // Resume -> stage & share works
  await f.act('appPause', { id: IDS.canvas, paused: false });
  await f.act('canvasResult', { ...scope, event: 'roll-2', value: { roll: 5 } });
  const review2 = await f.act('canvasReview', scope);
  f.script(() => reply);
  await f.act('shareCanvas', { ...scope, result: review2.result.id, profile: f.profile });
  await f.done();
});

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCore } from '../server/core.mjs';

test('Media Studio pause blocks preview, comfy tools, and AI job approval while keeping manual jobs working', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pause-media-'));
  const requests = [];
  let respond = () => reply;
  const fetcher = async (url, options) => {
    if (url.endsWith('/system_stats')) return Response.json({ system: { comfyui_version: '0.3' }, devices: [] });
    if (url.endsWith('/object_info')) return Response.json({});
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'one' }] });
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(options.body);
      requests.push(body);
      const message = await respond(body);
      return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
    }
    return new Response(null, { status: 404 });
  };
  const core = createCore(join(dir, 'test.db'), { directory: dir, fetcher });
  t.after(async () => {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { connection } = await core.action('connect', { name: 'Test', url: 'https://media.invalid/v1' });
  const { id: chat, room } = core.state().chats[0];
  const profile = { connection, model: 'one', context: 16384, reserve: 128 };
  const prompt = () => ({ chat, leaf: core.thread(chat).chat.leaf, contextId: core.thread(chat).chat.contextId, profile, text: 'Make art' });
  const done = async () => {
    for (let i = 0; i < 200 && core.state().jobs.some((j) => j.status === 'running'); i++) await sleep(5);
  };

  await core.action('comfyConfig', { url: 'http://127.0.0.1:8189' });
  const wf = await core.action('comfyImport', {
    name: 'Quick',
    kind: 'image',
    workflowJson: JSON.stringify({
      1: { class_type: 'CLIPTextEncode', inputs: { text: 'moon' } },
      2: { class_type: 'SaveImage', inputs: { images: ['1', 0] } },
    }),
  });
  await core.action('comfyGrant', { room, enabled: true, confirm: true });

  // Active control: comfy_generate creates awaiting_approval job
  respond = (body) => {
    const r = results(body);
    if (!r.length) return tools(call('comfy_generate', { workflowId: wf.workflow.id, values: {} }, 'c-1'));
    return reply;
  };
  await core.action('generate', prompt());
  await done();
  const pendingJob = core.thread(chat).comfyJobs.find((j) => j.status === 'awaiting_approval');
  assert.ok(pendingJob, 'AI media job should await approval');

  // Pause Media Studio -> preview & tools omitted, and approving AI job is refused
  await core.action('appPause', { id: IDS.comfy, paused: true });
  const preview = await core.action('inspect', prompt());
  assert.equal(Boolean(preview.comfyEnabled), false);

  const from = requests.length;
  respond = () => reply;
  await core.action('generate', prompt());
  await done();
  assert.equal(requests[from].tools?.some((tool) => tool.function.name.startsWith('comfy_')) ?? false, false);

  await assert.rejects(() => core.action('comfyApprove', { id: pendingJob.id }), /paused/i);
});

test('Queued request rechecks pause state before dispatch and omits paused tools', async (t) => {
  const f = await fixture(t);
  const { chat: chat2 } = await f.act('new', { room: f.room });
  await f.grant('chat');

  // Hold the single model queue slot with an exclusive comparison on chat2
  const hold = Promise.withResolvers();
  const started = Promise.withResolvers();

  f.script(async (body) => {
    if (body.messages.some((m) => String(m.content || '').includes('Hold queue'))) {
      started.resolve();
      await hold.promise;
      return reply;
    }
    return reply;
  });

  await f.act('compare', { ...f.prompt(chat2), text: 'Hold queue', profiles: [f.profile, { ...f.profile, model: 'two' }] });
  await started.promise;

  // Queue chat1 with a one-use Notes grant while active, then pause Notes before chat1 dispatches
  await f.grant('once');
  const from = f.requests.length;
  await f.send({ text: 'Queued while active' });
  assert.ok(f.core().state().jobs.find((j) => j.chat === f.chat)?.queue?.waiting, 'chat1 should be waiting in queue');
  await f.act('appPause', { id: IDS.notes, paused: true });
  hold.resolve();

  await f.done();
  for (let i = 0; i < 200 && f.core().state().jobs.some((j) => j.status === 'running'); i++) await sleep(5);
  assert.equal(f.profileRoom().noteGrants.length, 1, 'queued paused one-use grant must not be consumed');

  const queuedReq = f.requests.slice(from).find((b) =>
    b.messages.some((m) => String(m.content || '').includes('Queued while active')),
  );
  assert.ok(queuedReq, 'queued request should complete as ordinary chat');
  assert.equal(queuedReq.tools?.some((tool) => tool.function.name.startsWith('notes_')) ?? false, false);
});

// Keep real HTTP when available. In sandboxes that forbid listening, exercise
// both handlers and the SSE byte stream in process with the same assertions.
async function endpoint(t, handle) {
  const { createServer } = await import('node:http');
  const server = createServer(handle);
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    return {
      base: 'http://127.0.0.1:' + server.address().port,
      fetch: globalThis.fetch,
      close() {
        server.closeAllConnections();
        return new Promise(resolve => server.close(resolve));
      },
    };
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('Loopback denied. Running the HTTP handler in process.');
  }
  const { Readable, PassThrough } = await import('node:stream');
  return {
    base: 'http://127.0.0.1:8080',
    async fetch(url, options = {}) {
      const { pathname, search } = new URL(url);
      const req = Object.assign(Readable.from([Buffer.from(options.body || '')]), {
        url: pathname + search, method: options.method || 'GET',
        headers: Object.fromEntries(new Headers(options.headers)),
      });
      const headers = new Headers();
      const res = new PassThrough();
      res.setHeader = (key,value) => headers.set(key,value);
      res.writeHead = (status, values) => {
        res.statusCode = status;
        for (const [name,value] of Object.entries(values)) headers.set(name,value);
      };
      options.signal?.addEventListener('abort', () => res.destroy(), {once:true});
      await handle(req, res);
      return new Response(Readable.toWeb(res), {status: res.statusCode, headers});
    },
    close() {},
  };
}

test('Second client pausing Notes propagates over SSE and blocks first client preview and send', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { app } = await import('../server/index.mjs');

  const dir = mkdtempSync(join(tmpdir(), 'bloom-pause-sse-'));
  const requests = [];
  const provider = await endpoint(t, async (req, res) => {
    if (req.url?.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    requests.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Plain reply' }, finish_reason: 'stop' }] }));
  });
  const service = app({directory:dir, fetcher:provider.fetch});
  const srv = await endpoint(t, service.handle);
  const {base,fetch} = srv;
  const ac = new AbortController();
  t.after(async () => {
    ac.abort();
    await srv.close();
    await service.close();
    await provider.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const post = async (action, payload = {}) => {
    const r = await fetch(`${base}/api/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bloom': '1' },
      body: JSON.stringify(payload),
    });
    assert.equal(r.ok, true, `${action} failed: ${r.status} ${r.ok ? '' : await r.text()}`);
    return r.json();
  };

  // Connect Client A SSE listener
  const sseEvents = [];
  const sseRes = await fetch(`${base}/api/events`, { signal: ac.signal });
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = '';
  const readLoop = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        for (const chunk of sseBuf.split('\n\n')) {
          if (chunk.includes('data: {')) sseEvents.push(chunk);
        }
        sseBuf = sseBuf.slice(sseBuf.lastIndexOf('\n\n') + 2);
      }
    } catch {}
  })();

  const { connection } = await post('connect', {
    name: 'Mock',
    url: provider.base + '/v1',
  });
  const initState = await (await fetch(`${base}/api/state`)).json();
  const room = initState.rooms[0];
  const chat = initState.chats.find((c) => c.room === room.id);
  const thread = await (await fetch(`${base}/api/thread?id=${encodeURIComponent(chat.id)}`)).json();
  const leaf = thread.chat.leaf;
  const note = await post('note', { room: room.id, title: 'Harbor', body: 'harbor-secret-42' });
  await post('notesAccess', { room: room.id, chat: chat.id, scope: 'chat', notes: [note.id], expected: (room.noteGrants || []).map((g) => g.revision) });

  const profile = { connection, model: 'm1', context: 4096, reserve: 512, pre: '', system: '', post: '' };
  const beforePreview = await post('inspect', { chat: chat.id, leaf, text: 'Hi', profile });
  assert.equal(Boolean(beforePreview.notesEnabled), true, JSON.stringify(beforePreview));

  // Client B pauses Notes via independent HTTP request
  const eventsBefore = sseEvents.length;
  await post('appPause', { id: IDS.notes, paused: true });

  // Wait for Client A SSE to receive state update
  for (let i = 0; i < 60 && sseEvents.length <= eventsBefore; i++) await sleep(25);
  assert.ok(sseEvents.length > eventsBefore, 'Client A should receive SSE state update after Client B pauses Notes');

  // Client A state, preview, and send all reflect pause
  const stateA = await (await fetch(`${base}/api/state`)).json();
  assert.equal(stateA.installedApps.find((a) => a.id === IDS.notes)?.paused, true);

  const pausedPreview = await post('inspect', { chat: chat.id, leaf, text: 'Hi', profile });
  assert.equal(Boolean(pausedPreview.notesEnabled), false);

  const reqBefore = requests.length;
  await post('generate', { chat: chat.id, leaf, text: 'Check harbor note', profile });
  for (let i = 0; i < 100; i++) {
    const s = await (await fetch(`${base}/api/state`)).json();
    if (!s.jobs.some((j) => j.status === 'running')) break;
    await sleep(25);
  }
  const sentReq = requests[reqBefore];
  assert.ok(sentReq, 'provider should receive ordinary chat request');
  assert.equal(sentReq.tools?.some((tool) => tool.function.name.startsWith('notes_')) ?? false, false);

  ac.abort();
  await readLoop;
});
