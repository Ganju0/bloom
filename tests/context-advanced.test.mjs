import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { providerMessages } from '../server/prompt.mjs';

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
  const dir = mkdtempSync(join(tmpdir(), 'bloom-ctx-adv-'));
  const requests = [];
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/models'))
      return Response.json({ data: [{ id: 'mock-model' }] });
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url: String(url), body });
    return responder(body, requests.length);
  };
  const dbFile = join(dir, 'bloom.sqlite');
  const core = createCore(dbFile, { fetcher: fetchImpl });
  let closed = false;
  const closeCore = async () => {
    if (closed) return;
    closed = true;
    await closeCore();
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
      profile: opts.profile || profile,
      ...opts,
    });
    await done();
  };
  return { dir, dbFile, core, chat, profile, requests, send, done, fetchImpl, closeCore };
}

function branchTurns(thread) {
  const byId = new Map(thread.turns.map((t) => [t.id, t]));
  const path = [];
  for (let id = thread.chat.leaf; id; id = byId.get(id)?.parent) {
    const t = byId.get(id);
    if (!t) break;
    path.push(t);
  }
  return path.reverse();
}

test('pinning protects older turns from sliding-window trimming and matches inspect verbatim', async (t) => {
  const { core, chat, profile, requests, send } = await setup(t, (_, n) =>
    reply(`Reply number ${n} ` + 'padding '.repeat(35)),
  );
  await send('First clue: the lighthouse key is under the blue stone. ' + 'detail '.repeat(30));
  await send('Second turn: casual chatter about weather. ' + 'chatter '.repeat(45));
  await send('Third turn: more chatter about lunch. ' + 'lunch '.repeat(45));

  const thread = core.thread(chat);
  const path = branchTurns(thread);
  const firstUser = path[1]; // #2
  assert.match(firstUser.content, /lighthouse key/);

  // Tight context window that fits system + tools + latest draft + ~2 turns, trimming #1-#4.
  const baseline = await core.action('inspect', {
    chat,
    leaf: thread.chat.leaf,
    text: 'Where is the key?',
    profile,
  });
  const tight = {
    ...profile,
    context: baseline.messages[0].tokens + (baseline.toolTokens || 0) + 100 + 260,
    reserve: 100,
  };
  const before = await core.action('inspect', {
    chat,
    leaf: thread.chat.leaf,
    text: 'Where is the key?',
    profile: tight,
  });
  assert.ok(before.trimmed > 0, 'expected older turns to be trimmed without pin');
  assert.doesNotMatch(JSON.stringify(before.messages), /lighthouse key/);

  // Pin #2 on this branch.
  await core.action('contextEdits', {
    chat,
    leaf: thread.chat.leaf,
    contextId: thread.chat.contextId,
    edits: { [firstUser.id]: { pinned: true } },
  });

  const updated = core.thread(chat);
  const inspected = await core.action('inspect', {
    chat,
    leaf: updated.chat.leaf,
    text: 'Where is the key?',
    profile: tight,
  });
  assert.match(JSON.stringify(inspected.messages), /lighthouse key/);
  assert.ok(
    inspected.messages.some((m) => m.parts[0]?.source?.includes('pinned')),
    'inspector should label pinned turn',
  );
  assert.ok(inspected.trimmed > 0, 'unpinned older turns should still trim');

  // Send with the same tight profile and verify provider payload matches inspect verbatim.
  await send('Where is the key?', { profile: tight });
  const sent = requests.at(-1).body.messages;
  assert.deepEqual(sent, providerMessages(inspected));
  assert.ok(sent.some((m) => m.content.includes('lighthouse key')));

  // When even the pinned turn exceeds the entire context budget, report it explicitly.
  const tiny = { ...profile, context: 520, reserve: 100 };
  const tooTight = await core.action('inspect', {
    chat,
    leaf: core.thread(chat).chat.leaf,
    text: 'Where is the key?',
    profile: tiny,
  });
  assert.ok(
    tooTight.omissions.some((o) => /Pinned message #2 omitted/.test(o)),
    'should explain when a pinned message cannot fit',
  );
});

test('role changes and reordering alter outgoing provider payload without changing transcript', async (t) => {
  const { core, chat, profile, requests, send } = await setup(t, (_, n) =>
    reply(`Assistant reply ${n}.`),
  );
  await send('Alpha message');
  await send('Beta message');

  const thread = core.thread(chat);
  const path = branchTurns(thread);
  // path: [0: greeting, 1: Alpha (user), 2: Reply 1 (assistant), 3: Beta (user), 4: Reply 2 (assistant)]
  const alpha = path[1];
  const reply1 = path[2];
  const beta = path[3];

  // Override Alpha's role to system, Reply 1's role to user, and move Beta before Alpha.
  const edits = {
    [alpha.id]: { role: 'system', order: 4 },
    [reply1.id]: { role: 'user', order: 3 },
    [beta.id]: { order: 2, insert: { position: 'before', role: 'system', text: 'Note attached to Beta' } },
  };
  await core.action('contextEdits', {
    chat,
    leaf: thread.chat.leaf,
    contextId: thread.chat.contextId,
    edits,
  });

  // Visible transcript roles and order stay 100% unchanged.
  const after = core.thread(chat);
  const visiblePath = branchTurns(after);
  assert.equal(visiblePath[1].id, alpha.id);
  assert.equal(visiblePath[1].role, 'user');
  assert.equal(visiblePath[2].id, reply1.id);
  assert.equal(visiblePath[2].role, 'assistant');
  assert.equal(visiblePath[3].id, beta.id);

  const inspected = await core.action('inspect', {
    chat,
    leaf: after.chat.leaf,
    text: 'Final question',
    profile,
  });
  await send('Final question');
  const sent = requests.at(-1).body.messages;
  assert.deepEqual(sent, providerMessages(inspected));

  // Verify exact order and overridden roles in outgoing payload.
  const noteIdx = sent.findIndex((m) => m.content === 'Note attached to Beta');
  const betaIdx = sent.findIndex((m) => m.content === 'Beta message');
  const reply1Idx = sent.findIndex((m) => m.content === 'Assistant reply 1.');
  const alphaIdx = sent.findIndex((m) => m.content === 'Alpha message');
  assert.ok(noteIdx > 0 && betaIdx === noteIdx + 1, 'insert travels with reordered turn');
  assert.ok(betaIdx < reply1Idx && reply1Idx < alphaIdx, 'reordered sequence matches edits');
  assert.equal(sent[reply1Idx].role, 'user', 'reply1 role overridden to user');
  assert.equal(sent[alphaIdx].role, 'system', 'alpha role overridden to system');

  // Redundant order reset back to natural order strips order keys cleanly.
  const latest = core.thread(chat);
  const fullPath = branchTurns(latest);
  const naturalEdits = Object.fromEntries(fullPath.map((turn, i) => [turn.id, { order: i + 1 }]));
  await core.action('contextEdits', {
    chat,
    leaf: latest.chat.leaf,
    contextId: latest.chat.contextId,
    edits: naturalEdits,
  });
  assert.deepEqual(core.thread(chat).chat.edits, {});
});

test('pin, role, and reorder stay branch-isolated on fork, survive edit, backup/restore, and restart', async (t) => {
  const { dbFile, core, chat, profile, send, fetchImpl, closeCore } = await setup(t, (_, n) =>
    reply(`Branch reply ${n}.`),
  );
  await send('Shared ancestor message');
  await send('Second turn on main branch');

  const mainThread = core.thread(chat);
  const mainPath = branchTurns(mainThread);
  const ancestor = mainPath[1];
  const second = mainPath[3];

  // Apply pin, role, and reorder on main branch.
  await core.action('contextEdits', {
    chat,
    leaf: mainThread.chat.leaf,
    contextId: mainThread.chat.contextId,
    edits: {
      [ancestor.id]: { pinned: true, role: 'system', order: 3 },
      [second.id]: { order: 2 },
    },
  });

  // Fork from the leaf (branch action creates a sibling copy).
  const beforeFork = core.thread(chat);
  await core.action('branch', {
    chat,
    leaf: beforeFork.chat.leaf,
    contextId: beforeFork.chat.contextId,
    turn: beforeFork.chat.leaf,
  });
  const forkThread = core.thread(chat);
  assert.notEqual(forkThread.chat.leaf, beforeFork.chat.leaf);
  // Fork inherits ancestor context edits at creation.
  assert.equal(forkThread.chat.edits?.[ancestor.id]?.pinned, true);
  assert.equal(forkThread.chat.edits?.[ancestor.id]?.role, 'system');

  // Clear edits on the fork; original branch MUST remain untouched.
  await core.action('contextEdits', {
    chat,
    leaf: forkThread.chat.leaf,
    contextId: forkThread.chat.contextId,
    edits: {},
  });
  assert.deepEqual(core.thread(chat).chat.edits, {});

  // Switch back to original branch leaf and verify its edits are intact.
  await core.action('select', { chat, turn: beforeFork.chat.leaf });
  const backMain = core.thread(chat);
  assert.equal(backMain.chat.edits?.[ancestor.id]?.pinned, true);
  assert.equal(backMain.chat.edits?.[ancestor.id]?.role, 'system');
  assert.equal(backMain.chat.edits?.[ancestor.id]?.order, 3);

  // Editing visible message text preserves pinned, role, and order.
  await core.action('edit', {
    chat,
    leaf: backMain.chat.leaf,
    contextId: backMain.chat.contextId,
    turn: ancestor.id,
    text: 'Shared ancestor edited visibly',
  });
  const afterVisibleEdit = core.thread(chat);
  assert.equal(afterVisibleEdit.chat.edits?.[ancestor.id]?.pinned, true);
  assert.equal(afterVisibleEdit.chat.edits?.[ancestor.id]?.role, 'system');
  assert.equal(afterVisibleEdit.chat.edits?.[ancestor.id]?.order, 3);

  // Backup and restore tree: verify restored chat preserves pin, role, and order on remapped IDs.
  const backup = await core.action('backupTree', { chat });
  const restored = await core.action('restoreTree', { chat, id: backup.id });
  const restoredThread = core.thread(restored.chat);
  const restoredPath = branchTurns(restoredThread);
  const restoredAncestor = restoredPath[1];
  assert.notEqual(restoredAncestor.id, ancestor.id);
  assert.equal(restoredThread.chat.edits?.[restoredAncestor.id]?.pinned, true);
  assert.equal(restoredThread.chat.edits?.[restoredAncestor.id]?.role, 'system');
  assert.equal(restoredThread.chat.edits?.[restoredAncestor.id]?.order, 3);

  // Restart server and verify persistence across restart.
  await closeCore();
  const reopened = createCore(dbFile, { fetcher: fetchImpl });
  t.after(() => reopened.close());
  const reopenedThread = reopened.thread(chat);
  assert.equal(reopenedThread.chat.edits?.[ancestor.id]?.pinned, true);
  assert.equal(reopenedThread.chat.edits?.[ancestor.id]?.role, 'system');
  assert.equal(reopenedThread.chat.edits?.[ancestor.id]?.order, 3);
  const inspectedAfterRestart = await reopened.action('inspect', {
    chat,
    leaf: reopenedThread.chat.leaf,
    text: 'Check after restart',
    profile,
  });
  assert.ok(
    inspectedAfterRestart.messages.some(
      (m) => m.role === 'system' && m.parts[0]?.text === 'Shared ancestor edited visibly',
    ),
  );
});
