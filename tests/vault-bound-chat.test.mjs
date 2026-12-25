import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { validateHtmlCandidate, buildRepairSpecPrompt } from '../server/vault-edit.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

test('bound app chat starts blank, applies pre-turn settings, and isolated Edit app updates version without touching chat', async (t) => {
  const f = await fixture(t);
  f.script((body) => {
    const last = body.messages.at(-1)?.content || '';
    if (last.includes('Make box compact')) {
      return { content: '```html\n<!doctype html><html><title>VN App</title><body>Compact v2</body></html>\n```' };
    }
    return { content: 'Rui nods quietly.' };
  });

  const saved = await f.act('vaultSaveApp', {
    room: f.room,
    title: 'VN App',
    html: '<!doctype html><html><title>VN App</title><body>Original v1</body></html>',
  });
  const appId = saved.app.id;

  // Create & bind a fresh blank chat (no greeting)
  const bound = await f.act('vaultBindChat', { room: f.room, appId, create: true, title: 'VN App' });
  assert.ok(bound.chatId && bound.chatId !== f.chat);
  const blankThread = f.thread(bound.chatId);
  assert.equal(blankThread.turns.length, 0);
  assert.equal(blankThread.chat.leaf, null);

  // Edit system prompt, author's note, and persona BEFORE turn 1 on the blank chat
  await f.act('context', {
    chat: bound.chatId,
    persona: 'Listener',
    personaBio: 'Wears a raincoat.',
    system: 'Speak strictly as Rui in two short lines.',
    note: 'Rain is falling outside.',
    depth: 2,
  });
  const updatedBlank = f.thread(bound.chatId);
  assert.equal(updatedBlank.chat.persona, 'Listener');
  assert.equal(updatedBlank.chat.system, 'Speak strictly as Rui in two short lines.');
  assert.equal(updatedBlank.chat.note, 'Rain is falling outside.');

  // Send turn 1 from the app to the bound blank chat
  const ticket = await f.act('vaultSend', {
    room: f.room,
    appId,
    version: 1,
    chat: bound.chatId,
    leaf: null,
    contextId: null,
    text: 'Hello Rui',
    profile: f.profile,
  });
  let snap;
  for (let i = 0; i < 40; i++) {
    snap = await f.act('vaultReply', {
      room: f.room,
      appId,
      version: 1,
      chat: bound.chatId,
      ticket: ticket.ticket,
    });
    if (snap.status === 'done') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(snap.status, 'done');
  assert.equal(snap.text, 'Rui nods quietly.');

  // Verify maker chat stayed untouched, bound chat has 2 turns (no greeting), and custom settings reached the model
  assert.equal(f.thread(f.chat).turns.length, 1);
  assert.equal(f.thread(bound.chatId).turns.length, 2);
  const promptDump = JSON.stringify(f.requests[0].messages);
  assert.match(promptDump, /Speak strictly as Rui in two short lines/);
  assert.match(promptDump, /Rain is falling outside/);
  assert.match(promptDump, /Hello Rui/);

  // Verify state feed exposes chatId on launcher and persists across restart
  await f.restart();
  const launcher = f.profileRoom().vaultApps.find((a) => a.id === appId);
  assert.equal(launcher.chatId, bound.chatId);

  // Run isolated Edit app outside chat history
  const conn = f.core().state().connections[0];
  await f.act('vaultEditRun', {
    room: f.room,
    appId,
    version: 1,
    instruction: 'Make box compact',
    connection: conn.id,
    model: 'one',
    provider: conn.provider,
    url: conn.url,
  });
  let editResult;
  for (let i = 0; i < 40; i++) {
    editResult = await f.act('vaultEditStatus', { room: f.room, appId, version: 1 });
    if (editResult.status === 'done') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(editResult.status, 'done');
  assert.match(editResult.html, /Compact v2/);

  // Apply v2 and confirm bound chat still has exactly 2 turns (no OOC dev messages!)
  const applied = await f.act('vaultSaveApp', {
    room: f.room,
    appId,
    title: editResult.title,
    html: editResult.html,
    note: 'Make box compact',
    expectedVersion: 1,
  });
  assert.equal(applied.app.version, 2);
  assert.equal(f.thread(bound.chatId).turns.length, 2);

  // Pause blocks vaultEditRun
  await f.act('appPause', { id: 'builtin-canvas', paused: true });
  await assert.rejects(
    () =>
      f.act('vaultEditRun', {
        room: f.room,
        appId,
        version: 2,
        instruction: 'Should be blocked',
        connection: conn.id,
        model: 'one',
        provider: conn.provider,
        url: conn.url,
      }),
    /paused/i,
  );

  // Deleting the bound chat clears chat_id cleanly
  await f.act('deleteChat', { chat: bound.chatId });
  const afterDelete = f.profileRoom().vaultApps.find((a) => a.id === appId);
  assert.equal(afterDelete.chatId, undefined);
});

test('app repair job spec validates inline JS syntax, detects dropped bloom hooks, and runs isolated repair job', async () => {
  const prevHtml = '<!doctype html><html><head><title>Counter</title></head><body><script>window.bloom.save({n:1});</script></body></html>';
  const goodHtml = '<!doctype html><html><head><title>Counter Fixed</title></head><body><script>const n = 2; window.bloom.save({n});</script></body></html>';
  const brokenJsHtml = '<!doctype html><html><body><script>function oops( { return 1;</script></body></html>';
  const droppedHookHtml = '<!doctype html><html><body><script>const n = 2;</script></body></html>';

  const vGood = validateHtmlCandidate(goodHtml, prevHtml);
  assert.equal(vGood.valid, true);
  assert.equal(vGood.scriptCount, 1);
  assert.deepEqual(vGood.droppedHooks, []);

  const vBroken = validateHtmlCandidate(brokenJsHtml, prevHtml);
  assert.equal(vBroken.valid, false);
  assert.ok(vBroken.errors.some((e) => e.includes('Script #1 syntax error')));

  const vDropped = validateHtmlCandidate(droppedHookHtml, prevHtml);
  assert.equal(vDropped.valid, true);
  assert.deepEqual(vDropped.droppedHooks, ['bloom.save']);
  assert.ok(vDropped.warnings.some((w) => w.includes('bloom.save')));

  const prompt = buildRepairSpecPrompt({
    title: 'Counter',
    html: prevHtml,
    mode: 'repair',
    instruction: 'Fix increment button',
    errorContext: 'TypeError: cannot read property click of null',
    constraints: ['Keep dark theme'],
  });
  assert.ok(prompt.includes('Repair Job Spec for "Counter"'));
  assert.ok(prompt.includes('TypeError: cannot read property click of null'));
  assert.ok(prompt.includes('Keep dark theme'));

  const dir = mkdtempSync(join(tmpdir(), 'bloom-repair-spec-'));
  const sentPrompts = [];
  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'repair-model' }] });
    if (u.endsWith('/chat/completions')) {
      sentPrompts.push(JSON.parse(init.body || '{}'));
      return Response.json({
        choices: [{ message: { content: '```html\n' + goodHtml + '\n```' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 40, completion_tokens: 30 },
      });
    }
    throw new Error('Unexpected fetch: ' + u);
  };
  const core = createCore(join(dir, 'bloom.db'), { fetcher });
  try {
    const room = core.state().chats[0].room;
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['repair-model'] });
    const saved = await core.action('vaultSaveApp', { room, title: 'Counter', html: prevHtml });
    const appId = saved.app.id;

    await core.action('vaultEditRun', {
      appId,
      room,
      version: 1,
      mode: 'repair',
      instruction: 'Fix counter crash',
      errorContext: 'ReferenceError: x is not defined',
      url: 'http://127.0.0.1:8080/v1',
      connection: conn.connection,
      model: 'repair-model',
    });

    // Wait for isolated repair job to finish
    let st;
    for (let i = 0; i < 40; i++) {
      st = await core.action('vaultEditStatus', { appId, room, version: 1 });
      if (st.status === 'done' || st.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(st.status, 'done');
    assert.equal(st.mode, 'repair');
    assert.equal(st.validation.valid, true);
    assert.equal(st.validation.scriptCount, 1);
    assert.ok(sentPrompts[0].messages[1].content.includes('ReferenceError: x is not defined'));

    // Apply repaired v2 cleanly
    const updated = await core.action('vaultSaveApp', {
      room,
      appId,
      title: st.title,
      html: st.html,
      note: 'Repair: Fix counter crash',
      expectedVersion: 1,
    });
    assert.equal(updated.app.version, 2);
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validateHtmlCandidate catches unclosed scripts, broken ES modules, data-src/charset, and ignores comments/textarea', () => {
  const unclosed = validateHtmlCandidate('<!doctype html><html><body><script>const x = 1;</body></html>');
  assert.equal(unclosed.valid, false);
  assert.ok(unclosed.errors.some((e) => /Unclosed <script>/i.test(e)));

  const badMod = validateHtmlCandidate('<!doctype html><html><body><script type="module">function oops( {</script></body></html>');
  assert.equal(badMod.valid, false);
  assert.equal(badMod.scriptCount, 1);

  const goodMod = validateHtmlCandidate('<!doctype html><html><body><script type="module">export const x = 1; await Promise.resolve(x);</script></body></html>');
  assert.equal(goodMod.valid, true);
  assert.equal(goodMod.scriptCount, 1);

  const dataSrc = validateHtmlCandidate('<!doctype html><html><body><script data-src="x.js" type="text/javascript; charset=utf-8">function broken( {</script></body></html>');
  assert.equal(dataSrc.valid, false);

  const inComment = validateHtmlCandidate('<!doctype html><html><body><!-- <script>broken( {</script> --><textarea><script>broken( {</script></textarea><script>const ok = 1;</script></body></html>');
  assert.equal(inComment.valid, true);
  assert.equal(inComment.scriptCount, 1);
});

test('validateHtmlCandidate handles <script/>, quoted attribute spoofing, and raw-text elements', () => {
  assert.equal(
    validateHtmlCandidate('<!doctype html><html><body><script/>function oops( { return 1;</script></body></html>').valid,
    false,
  );
  assert.equal(
    validateHtmlCandidate('<!doctype html><html><body><div title="<!--"></div><script>broken( {</script><!-- --></body></html>').valid,
    false,
  );
  assert.equal(
    validateHtmlCandidate('<!doctype html><html><body><script data-x=" src=x.js">broken( {</script></body></html>').valid,
    false,
  );
  assert.equal(
    validateHtmlCandidate('<!doctype html><html><body><script data-x=" type=text/plain" type="module">broken( {</script></body></html>').valid,
    false,
  );
  assert.equal(
    validateHtmlCandidate(
      '<!doctype html><html><head><title><script>broken( {</script></title><style>body::after{content:"<script>broken( {</script>"}</style></head>' +
      '<body><xmp><script>broken( {</script></xmp><div title="<script>broken( {</script>">ok</div></body></html>',
    ).valid,
    true,
  );
});
