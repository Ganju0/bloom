import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCore } from '../server/core.mjs';

test('popup assistant answers settings, shortcut, and recent-action questions without loading conversation turns', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-popup-assistant-'));
  const dbPath = path.join(dir, 'bloom.db');
  try {
    const core = createCore(dbPath, { directory: dir });
    const state = core.state();
    const room = state.rooms[0];

    // Record a private room note to ensure it does not leak into assistant replies
    await core.action('note', {
      room: room.id,
      title: 'Private Secret',
      body: 'SUPER_SECRET_PLOT_TWIST_999',
    });

    // Settings question works with zero conversation loaded
    const settingsRes = await core.action('assistantAsk', {
      question: 'How do Settings and connections work?',
      activeApp: 'settings',
    });
    assert.equal(settingsRes.conversationLoaded, false);
    assert.equal(settingsRes.operatorPrivileges, false);
    assert.equal(settingsRes.activeApp, 'settings');
    assert.match(settingsRes.answer, /Settings/i);
    assert.doesNotMatch(settingsRes.answer, /SUPER_SECRET_PLOT_TWIST_999/);

    // Shortcut question
    const shortcutRes = await core.action('assistantAsk', {
      question: 'What are the keyboard shortcuts?',
      activeApp: 'chat',
    });
    assert.equal(shortcutRes.conversationLoaded, false);
    assert.match(shortcutRes.answer, /Alt\+K/);

    // Recent actions question returns bounded action names without message bodies
    const recentRes = await core.action('assistantAsk', {
      question: 'Show recent actions',
      activeApp: 'home',
    });
    assert.equal(recentRes.conversationLoaded, false);
    assert.ok(Array.isArray(recentRes.recentActions));
    assert.ok(recentRes.recentActions.some((a) => a.type === 'note'));
    assert.doesNotMatch(recentRes.answer, /SUPER_SECRET_PLOT_TWIST_999/);

    // Custom assistant configuration persists across restarts and never grants operator privileges
    const saved = await core.action('assistantConfig', {
      name: 'Lantern Guide',
      instructions: 'Keep replies to one crisp sentence.',
    });
    assert.equal(saved.name, 'Lantern Guide');
    assert.equal(saved.operatorPrivileges, false);

    const reopened = createCore(dbPath, { directory: dir });
    assert.equal(reopened.state().assistantConfig.name, 'Lantern Guide');
    assert.equal(reopened.state().assistantConfig.operatorPrivileges, false);
    const afterRestart = await reopened.action('assistantAsk', {
      question: 'How does Inspect work?',
      activeApp: 'chat',
    });
    assert.equal(afterRestart.assistantName, 'Lantern Guide');
    assert.equal(afterRestart.conversationLoaded, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local Ask clarifies local-only mode, refuses chat-history requests honestly, uses readable labels, and scopes per-chat Activity (F-04)', async (t) => {
  const { fixture, call, tools, reply, results } = await import('./app-fixture.mjs');
  const f = await fixture(t);

  // 1. Chat-history question must NOT trigger recent-actions or pretend to read conversation history
  const histRes = await f.act('assistantAsk', {
    question: 'Can you show my chat history?',
    activeApp: 'chat',
    chat: f.chat,
  });
  assert.equal(histRes.mode, 'local_help');
  assert.equal(histRes.instructionsApplied, false);
  assert.equal(histRes.conversationLoaded, false);
  assert.equal(histRes.recentActions, undefined, 'chat-history question must not return recentActions');
  assert.match(histRes.answer, /never loads|does not load/i);

  // 2. Saved instructions are persisted honestly with instructionsApplied: false (zero model calls)
  const beforeReqs = f.requests.length;
  await f.act('assistantConfig', { name: 'Local Guide', instructions: 'Reply only BANANA.' });
  const cfgRes = await f.act('assistantAsk', {
    question: 'How do Settings and connections work?',
    activeApp: 'settings',
  });
  assert.equal(f.requests.length, beforeReqs, 'local Ask must make zero provider calls');
  assert.equal(cfgRes.mode, 'local_help');
  assert.equal(cfgRes.instructionsApplied, false);
  assert.doesNotMatch(cfgRes.answer, /BANANA/);

  // 3. Per-chat redacted Activity is shown for the current chat without leaking another chat or raw UUIDs
  await f.grant('chat');
  f.script((body) => {
    if (!results(body).length) return tools(call('notes_list', { query: 'gate' }, 'ok-note'));
    return reply;
  });
  await f.send();
  await f.done();

  const chatRecent = await f.act('assistantAsk', {
    question: 'Show recent actions',
    activeApp: 'chat',
    chat: f.chat,
  });
  assert.equal(chatRecent.mode, 'local_help');
  assert.equal(chatRecent.conversationLoaded, false);
  assert.ok(Array.isArray(chatRecent.chatActivity) && chatRecent.chatActivity.length >= 1);
  assert.doesNotMatch(chatRecent.answer, new RegExp(f.room), 'must not expose raw room UUIDs');
  assert.doesNotMatch(chatRecent.answer, /Moon gate/, 'must not expose private note contents');
  assert.ok(chatRecent.recentActions.every((a) => typeof a.label === 'string' && a.label.length > 0));

  // Another chat without activity must not see f.chat's redacted Activity
  const otherChat = f.core().state().chats.find((c) => c.room === f.other).id;
  const otherRecent = await f.act('assistantAsk', {
    question: 'Show recent actions',
    activeApp: 'chat',
    chat: otherChat,
  });
  assert.equal(otherRecent.chatActivity.length, 0, 'other chat must not receive another chat activity');
});


test('scoped settings lookup and branch-specific context-change proposals require explicit owner approval (zero auto-apply)', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const f = await fixture(t);

  const beforeDepth = f.thread().chat.depth;
  assert.notEqual(beforeDepth, 2, 'initial depth must differ from proposed depth to verify zero auto-apply');
  const res = await f.act('assistantAsk', {
    question: 'Why am I getting a long chat context warning?',
    activeApp: 'chat',
    chat: f.chat,
  });
  assert.equal(res.conversationLoaded, false);
  assert.equal(res.operatorPrivileges, false);
  assert.equal(res.jumpTarget?.app, 'limits');
  assert.equal(res.jumpTarget?.section, 'context');
  assert.ok(Array.isArray(res.proposals) && res.proposals.length >= 2);
  assert.ok(res.proposals.every((p) => p.autoApplied === false));
  // Zero auto-apply during Ask
  assert.equal(f.thread().chat.depth, beforeDepth);

  const depthProp = res.proposals.find((p) => p.kind === 'set_note_depth');
  const summaryProp = res.proposals.find((p) => p.kind === 'open_summary');
  assert.ok(depthProp);
  assert.ok(summaryProp);

  // Stale leaf guard rejects mismatched, omitted, or null leaf when chat.leaf is set
  for (const badLeaf of ['stale-leaf-id', undefined, null]) {
    if (f.thread().chat.leaf) {
      await assert.rejects(
        f.act('assistantApplyProposal', {
          proposalKind: depthProp.kind,
          chat: depthProp.chat,
          ...(badLeaf !== undefined ? { leaf: badLeaf } : {}),
          params: depthProp.params,
        }),
        /branch changed/i,
      );
    }
  }
  assert.equal(f.thread().chat.depth, beforeDepth);

  // open_summary returns navigation action without falsely reporting server mutation
  const openRes = await f.act('assistantApplyProposal', {
    proposalKind: summaryProp.kind,
    chat: summaryProp.chat,
    leaf: summaryProp.leaf,
  });
  assert.equal(openRes.applied, false);
  assert.equal(openRes.action, 'open_summary');
  assert.equal(openRes.jumpTarget?.app, 'chat');
  assert.equal(openRes.jumpTarget?.section, 'summary');

  // Connections question routes to Models & Connections rather than Settings
  const connRes = await f.act('assistantAsk', {
    question: 'How do connections work?',
    activeApp: 'settings',
  });
  assert.equal(connRes.jumpTarget?.app, 'models');
  assert.equal(connRes.jumpTarget?.section, 'connections');

  // Non-context topic mentioning "window" must not be shadowed by context warning help
  const shortcutRes = await f.act('assistantAsk', {
    question: 'What keyboard shortcuts close a window?',
    activeApp: 'chat',
    chat: f.chat,
  });
  assert.match(shortcutRes.answer, /Alt\+K/i);
  assert.equal(shortcutRes.proposals, undefined);

  // Explicit owner approval on current branch applies cleanly
  const applied = await f.act('assistantApplyProposal', {
    proposalKind: depthProp.kind,
    chat: depthProp.chat,
    leaf: depthProp.leaf,
    params: depthProp.params,
  });
  assert.equal(applied.applied, true);
  assert.equal(f.thread().chat.depth, 2);
});
