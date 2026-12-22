import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCore } from '../server/core.mjs';

test('installed apps registry seeds built-ins, installs custom tools, persists pause/resume across restart, and protects built-ins from removal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-apps-'));
  const dbPath = join(dir, 'bloom.db');
  try {
    const core = createCore(dbPath, { directory: dir });
    const initial = core.state().installedApps;
    assert.ok(Array.isArray(initial) && initial.length >= 6, 'built-in tools should be seeded');
    assert.ok(initial.some((a) => a.id === 'builtin-notes-tools' && a.kind === 'background' && a.builtin));
    assert.ok(initial.some((a) => a.id === 'builtin-canvas' && a.kind === 'window' && a.builtin));

    // Built-ins can be paused/resumed, never removed
    const pausedBuiltin = await core.action('appPause', { id: 'builtin-notes-tools', paused: true });
    assert.equal(pausedBuiltin.paused, true);
    await assert.rejects(() => core.action('appRemove', { id: 'builtin-notes-tools' }), /paused, not removed/i);

    // Install custom background tool with rules, version, author, access
    const created = await core.action('appInstall', {
      name: 'Promise watcher',
      kind: 'background',
      version: '0.2.1',
      author: 'Sakura',
      rules: [{ trigger: 'On new message', condition: 'Contains promise', effect: 'Create reminder note' }],
      access: ['Room notes', 'Chat reminders'],
    });
    assert.equal(created.name, 'Promise watcher');
    assert.equal(created.kind, 'background');
    assert.equal(created.version, '0.2.1');
    assert.equal(created.author, 'Sakura');
    assert.equal(created.builtin, false);
    assert.equal(created.paused, false);
    assert.equal(created.rules.length, 1);
    assert.deepEqual(created.access, ['Room notes', 'Chat reminders']);

    // Pause custom tool and verify persistence across restart
    await core.action('appPause', { id: created.id, paused: true });
    const reopened = createCore(dbPath, { directory: dir });
    const afterRestart = reopened.state().installedApps;
    const foundCustom = afterRestart.find((a) => a.id === created.id);
    assert.ok(foundCustom && foundCustom.paused === true && foundCustom.version === '0.2.1');
    const foundBuiltin = afterRestart.find((a) => a.id === 'builtin-notes-tools');
    assert.ok(foundBuiltin && foundBuiltin.paused === true);

    // Resume and remove custom tool
    await reopened.action('appPause', { id: created.id, paused: false });
    await reopened.action('appRemove', { id: created.id });
    assert.equal(reopened.state().installedApps.find((a) => a.id === created.id), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Last run tracks all six built-ins independently across restart and ignores previews, failures, and cancelled actions (F-11)', async (t) => {
  const { fixture, call, tools, reply, results } = await import('./app-fixture.mjs');
  const f = await fixture(t);

  const lastRun = (id) => f.core().state().installedApps.find((a) => a.id === id)?.lastRunAt ?? null;
  const waitJob = async (expectedStatus) => {
    for (let i = 0; i < 200 && f.core().state().jobs.some((j) => j.status === 'running'); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const job = f.core().state().jobs.find((j) => j.chat === f.chat);
    assert.equal(job.status, expectedStatus, job.error || job.status);
    return job;
  };
  const allBuiltinIds = [
    'builtin-notes-tools',
    'builtin-memory',
    'builtin-character-edit',
    'builtin-live-views',
    'builtin-media-studio',
    'builtin-canvas',
  ];

  // Fresh install + preview + viewing settings/state must leave all six at null
  await f.act('inspect', f.prompt());
  for (const id of allBuiltinIds) {
    assert.equal(lastRun(id), null, `${id} should start Never run`);
  }

  // Failed permission check (reading an ungranted note while another note is granted)
  // records a denied row in app_activity and must NOT appear as a successful run
  await f.grant('chat');
  f.script((body) => {
    if (!results(body).length) return tools(call('notes_read', { id: f.secret.id }, 'bad-note'));
    return reply;
  });
  await f.send();
  await f.done();
  assert.equal(lastRun('builtin-notes-tools'), null, 'denied notes_read must not set lastRunAt');

  // Pausing an app and previewing must NOT record a run
  await f.act('appPause', { id: 'builtin-notes-tools', paused: true });
  await f.act('inspect', f.prompt());
  assert.equal(lastRun('builtin-notes-tools'), null, 'pausing and previewing must not set lastRunAt');
  await f.act('appPause', { id: 'builtin-notes-tools', paused: false });

  // 1. Notes: successful notes_list sets only builtin-notes-tools
  f.script((body) => {
    if (!results(body).length) return tools(call('notes_list', { query: 'gate' }, 'ok-note'));
    return reply;
  });
  await f.send();
  await f.done();
  const notesAt = lastRun('builtin-notes-tools');
  assert.ok(typeof notesAt === 'number' && notesAt > 0, 'notes_list should record lastRunAt');
  for (const id of allBuiltinIds.filter((x) => x !== 'builtin-notes-tools')) {
    assert.equal(lastRun(id), null, `${id} must stay null after Notes run`);
  }

  // 2. Memory: successful memory_search sets only builtin-memory
  await f.act('memoryProfile', { room: f.room, enabled: true });
  f.script((body) => {
    if (!results(body).length) return tools(call('memory_search', { query: 'PRIVATE_QUERY_TOKEN' }, 'ok-mem'));
    return reply;
  });
  await f.send();
  await f.done();
  const memAt = lastRun('builtin-memory');
  assert.ok(typeof memAt === 'number' && memAt > 0, 'memory_search should record lastRunAt');
  assert.equal(lastRun('builtin-character-edit'), null);

  // 3. Character editing: successful character_read sets only builtin-character-edit
  await f.act('characterAccess', { room: f.room, mode: 'card', expected: null });
  f.script((body) => {
    if (!results(body).length) return tools(call('character_read', { field: 'description' }, 'ok-char'));
    return reply;
  });
  await f.send();
  await f.done();
  const charAt = lastRun('builtin-character-edit');
  assert.ok(typeof charAt === 'number' && charAt > 0, 'character_read should record lastRunAt');

  // 4. Live views: cancelled/discarded view_create must NOT record; committed view_create MUST record
  await f.act('viewAccess', { chat: f.chat, enabled: true, expected: null });
  const sampleView = {
    title: 'Harbor',
    theme: 'sea',
    layout: 'stack',
    blocks: [{ id: 'oil', type: 'meter', label: 'Oil', value: 5, max: 10 }],
  };
  let viewRound = 0;
  f.script(() => {
    viewRound++;
    if (viewRound === 1) return tools(call('view_create', sampleView, 'discard-view'));
    return { content: '' };
  });
  await f.send();
  await waitJob('failed');
  assert.equal(lastRun('builtin-live-views'), null, 'discarded view_create must not set lastRunAt');

  f.script((body) => {
    if (!results(body).length) return tools(call('view_create', sampleView, 'ok-view'));
    return reply;
  });
  await f.send();
  await f.done();
  const viewAt = lastRun('builtin-live-views');
  assert.ok(typeof viewAt === 'number' && viewAt > 0, 'saved view_create should record lastRunAt');

  // 5. Media Studio: successful comfy_list_workflows sets builtin-media-studio
  await f.act('comfyGrant', { room: f.room, enabled: true, confirm: false });
  f.script((body) => {
    if (!results(body).length) return tools(call('comfy_list_workflows', {}, 'ok-comfy'));
    return reply;
  });
  await f.send();
  await f.done();
  const comfyAt = lastRun('builtin-media-studio');
  assert.ok(typeof comfyAt === 'number' && comfyAt > 0, 'comfy_list_workflows should record lastRunAt');

  // 6. Canvas: offering/dismissing a result must NOT record; sharing a result MUST record
  const htmlReply = { content: '```html\n<title>Roller</title><p>Hi</p>\n```' };
  f.script(() => htmlReply);
  await f.send();
  await f.done();
  const canvasTurn = f.thread().chat.leaf;
  const canvasTarget = () => ({ chat: f.chat, turn: canvasTurn, leaf: f.thread().chat.leaf, contextId: f.thread().chat.contextId });
  const readCanvas = async () => (await f.act('canvasReview', canvasTarget())).result;
  await f.act('canvasResult', { ...canvasTarget(), event: 'e1', value: { secretRoll: 19 } });
  const staged1 = await readCanvas();
  await f.act('canvasDismiss', { ...canvasTarget(), result: staged1.id });
  assert.equal(lastRun('builtin-canvas'), null, 'offered/dismissed canvas result must not set lastRunAt');

  await f.act('canvasResult', { ...canvasTarget(), event: 'e2', value: { secretRoll: 20 } });
  const staged2 = await readCanvas();
  f.script(() => reply);
  await f.act('shareCanvas', { ...canvasTarget(), result: staged2.id, profile: f.profile });
  await f.done();
  const canvasAt = lastRun('builtin-canvas');
  assert.ok(typeof canvasAt === 'number' && canvasAt > 0, 'shareCanvas should record lastRunAt');

  // Verify installedApps discloses no private inputs or result contents
  const serialized = JSON.stringify(f.core().state().installedApps);
  assert.equal(serialized.includes('PRIVATE_QUERY_TOKEN'), false);
  assert.equal(serialized.includes('secretRoll'), false);
  assert.equal(serialized.includes('Moon gate'), false);

  // Verify all six timestamps survive restart independently
  await f.restart();
  assert.equal(lastRun('builtin-notes-tools'), notesAt);
  assert.equal(lastRun('builtin-memory'), memAt);
  assert.equal(lastRun('builtin-character-edit'), charAt);
  assert.equal(lastRun('builtin-live-views'), viewAt);
  assert.equal(lastRun('builtin-media-studio'), comfyAt);
  assert.equal(lastRun('builtin-canvas'), canvasAt);
});
