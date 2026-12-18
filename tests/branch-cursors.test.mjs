import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';

function reply(text) {
  const events = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
    'data: [DONE]\n\n',
  ];
  return new Response(
    new ReadableStream({
      start(c) {
        for (const e of events) c.enqueue(Buffer.from(e));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

async function setup(t, responder) {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-branch-cur-'));
  const dbFile = join(dir, 'bloom.sqlite');
  let n = 0;
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/models'))
      return Response.json({ data: [{ id: 'mock-model' }] });
    n++;
    return responder(n);
  };
  const core = createCore(dbFile, { fetcher: fetchImpl });
  let closed = false;
  const closeCore = async () => {
    if (closed) return;
    closed = true;
    await core.close();
  };
  t.after(async () => {
    await closeCore();
    rmSync(dir, { recursive: true, force: true });
  });
  const api = await core.action('connect', { name: 'Mock', url: 'http://mock.invalid/v1' });
  const profile = { ...api, model: 'mock-model', context: 16384, reserve: 1024, params: {} };
  const chat = core.state().chats[0].id;
  const done = async () => {
    while (core.state().jobs.some((j) => j.status === 'running'))
      await new Promise((r) => setTimeout(r, 5));
  };
  const send = async (text, opts = {}) => {
    const current = core.thread(chat).chat;
    await core.action('generate', {
      chat,
      leaf: current.leaf,
      contextId: current.contextId,
      text,
      profile,
      ...opts,
    });
    await done();
  };
  return { dbFile, core, chat, profile, send, done, fetchImpl, closeCore };
}

test('switching alternatives restores remembered descendants and falls back cleanly after delete', async (t) => {
  const { core, chat, send } = await setup(t, (n) => reply(`Reply ${n}`));
  await send('Start branch');
  const branchA = core.thread(chat).chat.leaf; // Reply 1
  await send('Follow-up A1');
  const leafA2 = core.thread(chat).chat.leaf; // Reply 2

  // Retry user prompt to create sibling branchB under the same user turn.
  const userPrompt = core.thread(chat).turns.find((x) => x.id === branchA).parent;
  await core.action('select', { chat, turn: userPrompt });
  await send('', { mode: 'retry', turn: userPrompt });
  const branchB = core.thread(chat).chat.leaf; // Reply 3
  assert.notEqual(branchB, branchA);
  await send('Follow-up B1');
  const leafB2 = core.thread(chat).chat.leaf; // Reply 4

  // Switching to sibling branchA with follow:true jumps directly to remembered leafA2.
  const toA = await core.action('select', { chat, turn: branchA, follow: true });
  assert.equal(toA.leaf, leafA2);
  assert.equal(core.thread(chat).chat.leaf, leafA2);

  // Switching back to branchB with follow:true jumps directly to remembered leafB2.
  const toB = await core.action('select', { chat, turn: branchB, follow: true });
  assert.equal(toB.leaf, leafB2);
  assert.equal(core.thread(chat).chat.leaf, leafB2);

  // Exact select without follow still lands on the exact mid-branch turn.
  const exactA = await core.action('select', { chat, turn: branchA });
  assert.equal(exactA.leaf, branchA);
  assert.equal(core.thread(chat).chat.leaf, branchA);

  // Deleting leafA2 falls back to its surviving parent turn when following branchA.
  await core.action('select', { chat, turn: leafA2 });
  const parentOfA2 = core.thread(chat).turns.find((x) => x.id === leafA2).parent;
  await core.action('remove', { chat, turn: leafA2 });
  await core.action('select', { chat, turn: leafB2 });
  const afterDelete = await core.action('select', { chat, turn: branchA, follow: true });
  assert.equal(afterDelete.leaf, parentOfA2);
});

test('two views of one chat hold independent branch cursors and survive backup/restore and restart', async (t) => {
  const { dbFile, core, chat, send, fetchImpl, closeCore } = await setup(t, (n) =>
    reply(`Version ${n}`),
  );
  await send('Question');
  const replyA = core.thread(chat).chat.leaf;
  await core.action('context', { chat, persona: 'You', note: 'Note for Branch A' });
  await send('Deeper on A');
  const leafA = core.thread(chat).chat.leaf;

  // Create sibling Branch B with a different note.
  const userQ = core.thread(chat).turns.find((x) => x.id === replyA).parent;
  await core.action('select', { chat, turn: userQ });
  await send('', { mode: 'retry', turn: userQ });
  const replyB = core.thread(chat).chat.leaf;
  await core.action('context', { chat, persona: 'You', note: 'Note for Branch B' });
  await send('Deeper on B');
  const leafB = core.thread(chat).chat.leaf;

  // Primary cursor is leafB; secondary view reads leafA independently without moving chats.leaf.
  const primaryView = core.thread(chat);
  const secondaryView = core.thread(chat, leafA);
  assert.equal(primaryView.chat.leaf, leafB);
  assert.equal(primaryView.chat.note, 'Note for Branch B');
  assert.equal(secondaryView.chat.leaf, leafA);
  assert.equal(secondaryView.chat.note, 'Note for Branch A');

  // Local cursor navigation in secondary view resolves remembered descendant without changing DB leaf.
  const localMove = await core.action('select', { chat, turn: replyA, follow: true, local: true });
  assert.equal(localMove.leaf, leafA);
  assert.equal(core.thread(chat).chat.leaf, leafB, 'primary cursor must stay unchanged');

  // Foreign or nonexistent leaf IDs fall back safely to the chat's own leaf.
  assert.equal(core.thread(chat, 'nonexistent-turn-id').chat.leaf, leafB);

  // Backup and restore preserves remembered descendants with remapped IDs.
  const backup = await core.action('backupTree', { chat });
  const restored = await core.action('restoreTree', { chat, id: backup.id });
  const restoredThread = core.thread(restored.chat);
  const restoredReplyA = restoredThread.turns.find((x) => x.content === 'Version 1');
  const restoredLeafA = restoredThread.turns.find((x) => x.content === 'Version 2');
  const jumped = await core.action('select', {
    chat: restored.chat,
    turn: restoredReplyA.id,
    follow: true,
  });
  assert.equal(jumped.leaf, restoredLeafA.id);

  // Restart server and verify remembered descendants persist across restarts.
  await closeCore();
  const reopened = createCore(dbFile, { fetcher: fetchImpl });
  t.after(() => reopened.close());
  const afterRestart = await reopened.action('select', {
    chat,
    turn: replyA,
    follow: true,
  });
  assert.equal(afterRestart.leaf, leafA);
});
