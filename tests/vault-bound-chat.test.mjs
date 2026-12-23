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
