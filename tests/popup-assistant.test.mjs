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
          contextId: depthProp.contextId,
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
    contextId: summaryProp.contextId,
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
    contextId: depthProp.contextId,
    params: depthProp.params,
  });
  assert.equal(applied.applied, true);
  assert.equal(f.thread().chat.depth, 2);
});

test('Ask rejects an older proposal after another client edits context at the same turn', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const f = await fixture(t);
  const ask = async () => (await f.act('assistantAsk', { question: 'Context warning', chat: f.chat })).proposals;
  const apply = (p) => f.act('assistantApplyProposal', {
    proposalKind: p.kind, chat: p.chat, leaf: p.leaf, contextId: p.contextId, params: p.params,
  });
  const proposals = await ask();
  const before = f.thread().chat;
  await f.act('context', { chat: f.chat, persona: 'You', depth: 7, note: 'private note' });
  const changed = f.thread().chat;
  assert.equal(changed.leaf, before.leaf);
  assert.notEqual(changed.contextId, before.contextId);
  for (const p of proposals) await assert.rejects(apply(p), /branch changed/i);
  assert.equal(f.thread().chat.depth, 7);

  const fresh = (await ask()).find((p) => p.kind === 'set_note_depth');
  assert.equal(fresh.contextId, changed.contextId);
  assert.doesNotMatch(JSON.stringify(fresh), /private note/);
  await assert.rejects(apply({ ...fresh, contextId: undefined }), /branch changed/i);
  assert.ok((await apply(fresh)).applied);
  assert.equal(f.thread().chat.depth, 2);
  assert.equal(f.thread().chat.note, 'private note');
  await assert.rejects(apply(fresh), /branch changed/i);
  assert.equal(f.requests.length, 0);
});

test('Ask protects note depth in blank chats without a turn revision', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const f = await fixture(t);
  const group = await f.act('groupCreate', { name: 'Test', members: [f.room, f.other] });
  const { chat } = await f.act('new', { room: group.room });
  const ask = async () => {
    const res = await f.act('assistantAsk', { chat, question: 'Note depth' });
    const p = res.proposals.find((p) => p.kind === 'set_note_depth');
    return { chat, proposalKind: p.kind, leaf: p.leaf, contextId: p.contextId, params: p.params };
  };
  const proposal = await ask();
  assert.equal(proposal.leaf, null);
  await f.act('context', { chat, persona: 'You', depth: 0 });
  await assert.rejects(f.act('assistantApplyProposal', proposal), /branch changed/i);
  assert.equal(f.thread(chat).chat.depth, 0);
  await f.act('assistantApplyProposal', await ask());
  assert.equal(f.thread(chat).chat.depth, 2);
});

test('Ask explains the current Settings tabs, model connections and character access separately', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const f = await fixture(t);
  const ask = (question) => f.act('assistantAsk', { chat: f.chat, question });
  const upload = await ask('Can Sakura read the HTML file I uploaded to Files?');
  assert.equal(upload.jumpTarget.app,'files');
  assert.match(upload.answer,/Share for next reply/);
  assert.match((await ask('Where are my app icons?')).answer,/Recents/);
  const settings = await ask('How do Settings work?');
  assert.equal(settings.jumpTarget.app, 'settings');
  for (const tab of ['AI Access', 'Apps & Jobs', 'Theme', 'Chat defaults'])
    assert.ok(settings.answer.includes(tab), tab);
  const models = await ask('Where do I add an API?');
  assert.equal(models.jumpTarget.app, 'models');
  assert.match(models.answer, /Models → APIs/);
  for (const q of ['How do Settings permissions work?', 'How do I revoke access to Shared Files?']) {
    const access = await ask(q);
    assert.equal(access.jumpTarget.app, 'settings');
    assert.match(access.answer, /Settings → AI Access/);
    assert.match(access.answer, /Room notes/);
    assert.match(access.answer, /Shared Files/);
    assert.match(access.answer, /create/i);
    assert.doesNotMatch(access.answer, /next reply|every grant can be scoped|Settings → Apps(?! & Jobs)/);
  }
  assert.equal(f.requests.length, 0);
});

test('Ask points to Themes for desktop styling and keeps chat history private', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const { assistantGuide } = await import('../server/assistant-help.mjs');
  const f = await fixture(t);
  const ask = (question, activeApp = 'home') => f.act('assistantAsk', { chat: f.chat, question, activeApp });
  for (const [question, app] of [
    ['Where are Themes?', 'settings'], ['How do I access Themes?'], ['Where is the Themes shortcut?'],
    ['Change my wallpaper'], ['Taskbar settings'], ['Edit CSS'],
    ['Where are my saved desktops?'], ['Desktop history'], ['Style only'], ['What can I do here?', 'themes'],
  ]) {
    const result = await ask(question, app);
    assert.deepEqual(result.jumpTarget, { app: 'themes', label: 'Open Themes' }, question);
    assert.equal(result.answer, assistantGuide(question, app));
    assert.equal(result.conversationLoaded, false);
    assert.equal(result.operatorPrivileges, false);
  }
  const { answer } = await ask('Settings → Theme');
  for (const text of ['Library', 'Glass, Matte, Paper or Terminal', '36 designs', 'Customize', 'Wallpaper',
    'Saved desktops', 'Desktop history', 'Style only']) assert.ok(answer.includes(text), text);
  const history = await ask('Show desktop history and chat history', 'themes');
  assert.match(history.answer, /never loads your conversation/);
  assert.equal(history.jumpTarget, undefined);
  assert.equal((await ask('Desktop styling permissions', 'themes')).jumpTarget.app, 'settings');
  assert.equal(f.requests.length, 0);
});

test('local Ask can explain presentations and recovering a reply draft without loading conversation data', async () => {
  const { answerAssistantQuestion } = await import('../server/assistant-help.mjs');
  for (const [question, expected] of [
    ['Can I move chat?', /window/],
    ['How do I compare models?', /Studio/],
    ['Where is my draft?', /Resume draft/],
    ['Do you have a visual novel mode?', /speech bubble/],
  ]) {
    const answer = answerAssistantQuestion({question});
    assert.equal(answer.conversationLoaded,false);
    assert.equal(answer.operatorPrivileges,false);
    assert.match(answer.answer,expected);
  }
});
