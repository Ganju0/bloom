import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';

function makeMockFetcher(captured) {
  let seq = 0;
  return async (url, init) => {
    const u = String(url);
    if (u.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'mock-model' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      captured.push(body);
      seq += 1;
      const reply = `Reply #${seq}`;
      const sse =
        `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n` +
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 5 } })}\n\n` +
        `data: [DONE]\n\n`;
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    return new Response('{}', { status: 404 });
  };
}

async function waitForIdle(app, chatId) {
  for (let i = 0; i < 120; i++) {
    const jobs = app.state().jobs.filter((j) => j.chat === chatId && j.status === 'running');
    if (!jobs.length) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for generation job');
}

async function setupCoreWithTwoCharacters() {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-group-chat-'));
  const dbPath = join(dir, 'bloom.db');
  const captured = [];
  const fetcher = makeMockFetcher(captured);
  const app = createCore(dbPath, { fetcher });

  const conn = await app.action('connect', {
    name: 'Mock',
    url: 'https://mock.invalid/v1',
    provider: 'compatible',
    key: '',
  });
  const profile = {
    connection: conn.connection,
    model: 'mock-model',
    context: 8192,
    reserve: 512,
    pre: '',
    system: '',
    post: '',
  };

  const rA = await app.action('saveCard', { version: 2, fields: {
    name: 'Alice',
    description: 'Alice is a sharp watchmaker.',
    personality: 'Analytical',
    system_prompt: 'ALICE_PRIVATE_DIRECTIVE_99',
    first_mes: 'Alice winds a pocket watch.',
  } });
  const rB = await app.action('saveCard', { version: 2, fields: {
    name: 'Bob',
    description: 'Bob is a gruff blacksmith.',
    personality: 'Blunt',
    system_prompt: 'BOB_PRIVATE_DIRECTIVE_77',
    first_mes: 'Bob sets down his hammer.',
  } });
  const rC = await app.action('saveCard', { version: 2, fields: {
    name: 'Charlie',
    description: 'Charlie is a curious courier.',
    personality: 'Eager',
    system_prompt: 'CHARLIE_PRIVATE_DIRECTIVE_55',
    first_mes: 'Charlie knocks on the door.',
  } });

  return { dir, dbPath, captured, fetcher, app, profile, rA: rA.room, rB: rB.room, rC: rC.room };
}

test('fresh group room: manual speaker selection, consecutive speak mode, prompt isolation, regen, branch, backup/restore, and restart', async () => {
  const ctx = await setupCoreWithTwoCharacters();
  const { dir, dbPath, captured, fetcher, profile, rA, rB } = ctx;
  let { app } = ctx;
  try {
    // Enable memory/tools on Alice's solo room to verify they stay isolated from group rooms
    await app.action('memoryProfile', { room: rA, enabled: true, role: 'assistant' });
    await app.action('memoryAdd', { room: rA, content: 'ALICE_PRIVATE_MEMORY_11' });

    const created = await app.action('groupCreate', {
      name: 'Workshop Trio',
      members: [rA, rB],
    });
    assert.ok(created.room);
    assert.ok(created.chat);

    const groupRoom = app.state().rooms.find((r) => r.id === created.room);
    assert.ok(groupRoom?.group);
    assert.equal(groupRoom.group.members.length, 2);
    const aliceM = groupRoom.group.members.find((m) => m.name === 'Alice');
    const bobM = groupRoom.group.members.find((m) => m.name === 'Bob');
    assert.ok(aliceM && bobM);

    // 1. User sends a message with Alice as speaker
    let thread = app.thread(created.chat);
    await app.action('generate', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      mode: 'send',
      text: 'Hello workshop!',
      speakerId: aliceM.id,
      profile,
    });
    await waitForIdle(app, created.chat);

    thread = app.thread(created.chat);
    const aliceTurn = thread.turns.find((t) => t.id === thread.chat.leaf);
    assert.equal(aliceTurn.role, 'assistant');
    assert.equal(aliceTurn.speakerId, aliceM.id);
    assert.equal(aliceTurn.speakerName, 'Alice');

    // Verify Alice's request had tools OFF and did not include Bob's private directive
    const aliceReq = captured.at(-1);
    assert.equal(aliceReq.tools, undefined);
    const alicePromptStr = JSON.stringify(aliceReq.messages);
    assert.ok(alicePromptStr.includes('ALICE_PRIVATE_DIRECTIVE_99'));
    assert.ok(!alicePromptStr.includes('BOB_PRIVATE_DIRECTIVE_77'));

    const turnCountBeforeSpeak = thread.turns.length;

    // 2. Consecutive character-to-character reply: Bob speaks with NO extra user message
    await app.action('generate', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      mode: 'speak',
      speakerId: bobM.id,
      profile,
    });
    await waitForIdle(app, created.chat);

    thread = app.thread(created.chat);
    assert.equal(thread.turns.length, turnCountBeforeSpeak + 1, 'speak mode must not add an extra user message');
    const bobTurn = thread.turns.find((t) => t.id === thread.chat.leaf);
    assert.equal(bobTurn.role, 'assistant');
    assert.equal(bobTurn.speakerId, bobM.id);
    assert.equal(bobTurn.speakerName, 'Bob');

    // Verify Bob's prompt maps Alice's turn to user prefixed with "Alice: " and excludes Alice's private directive & memory
    const bobReq = captured.at(-1);
    assert.equal(bobReq.tools, undefined);
    const bobPromptStr = JSON.stringify(bobReq.messages);
    assert.ok(bobPromptStr.includes('BOB_PRIVATE_DIRECTIVE_77'));
    assert.ok(!bobPromptStr.includes('ALICE_PRIVATE_DIRECTIVE_99'));
    assert.ok(!bobPromptStr.includes('ALICE_PRIVATE_MEMORY_11'));
    const aliceMapped = bobReq.messages.find(
      (m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('Alice: '),
    );
    assert.ok(aliceMapped, 'Other speaker turns must map to user role prefixed with "Name: "');

    // 3. Prompt Inspector reflects selected speaker
    const inspected = await app.action('inspect', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      speakerId: bobM.id,
      profile,
    });
    assert.equal(inspected.speaker?.id, bobM.id);
    assert.equal(inspected.speaker?.name, 'Bob');
    assert.ok(!inspected.memoryEnabled);

    // 4. Regenerating Bob's reply keeps Bob as speaker
    await app.action('generate', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      mode: 'regen',
      turn: bobTurn.id,
      profile,
    });
    await waitForIdle(app, created.chat);
    thread = app.thread(created.chat);
    const bobAlt = thread.turns.find((t) => t.id === thread.chat.leaf);
    assert.notEqual(bobAlt.id, bobTurn.id);
    assert.equal(bobAlt.parent, bobTurn.parent);
    assert.equal(bobAlt.speakerId, bobM.id);
    assert.equal(bobAlt.speakerName, 'Bob');

    // 5. Branching & backup/restore preserve speaker attribution
    await app.action('branch', { chat: created.chat, leaf: thread.chat.leaf, turn: aliceTurn.id });
    const backup = await app.action('backupTree', { chat: created.chat });
    await app.action('restoreTree', { chat: created.chat, id: backup.id || backup.backup?.id || app.thread(created.chat).backups[0].id });
    const restoredThread = app.thread(created.chat);
    const restoredBob = restoredThread.turns.find((t) => t.speakerName === 'Bob');
    assert.ok(restoredBob, 'Restored tree must preserve speaker attribution');
    assert.equal(restoredBob.speakerId, bobM.id);

    // 6. Restart persistence
    app.close();
    app = createCore(dbPath, { fetcher });
    const persistedRoom = app.state().rooms.find((r) => r.id === created.room);
    assert.equal(persistedRoom.group.members.length, 2);
    const persistedThread = app.thread(created.chat);
    assert.equal(
      persistedThread.turns.find((t) => t.id === aliceTurn.id)?.speakerName,
      'Alice',
    );
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('newcomer arrival visibility, allowEarlierHistory override, member removal/re-add, and local-copy isolation', async () => {
  const ctx = await setupCoreWithTwoCharacters();
  const { dir, app, profile, rA, rB, rC } = ctx;
  try {
    const created = await app.action('groupCreate', { name: 'Secret Club', members: [rA, rB] });
    const getGroup = () => app.state().rooms.find((r) => r.id === created.room).group;
    const aliceM = getGroup().members.find((m) => m.name === 'Alice');
    const bobM = getGroup().members.find((m) => m.name === 'Bob');

    // Pre-arrival secret turn by Alice
    let thread = app.thread(created.chat);
    await app.action('generate', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      mode: 'send',
      text: 'Remember the pre-arrival secret: SECRET_VAULT_42.',
      speakerId: aliceM.id,
      profile,
    });
    await waitForIdle(app, created.chat);
    thread = app.thread(created.chat);
    const secretLeaf = thread.chat.leaf;

    // Add Charlie AFTER the secret turn (allowEarlierHistory defaults to false)
    const added = await app.action('groupAddMember', {
      room: created.room,
      sourceRoom: rC,
      chat: created.chat,
    });
    const charlieM = added.member;
    assert.equal(charlieM.allowEarlierHistory, false);
    assert.equal(charlieM.arrivalTurn, secretLeaf);

    // Charlie's prompt must NOT see SECRET_VAULT_42
    let charlieInspect = await app.action('inspect', {
      chat: created.chat,
      leaf: secretLeaf,
      speakerId: charlieM.id,
      profile,
    });
    assert.ok(
      !JSON.stringify(charlieInspect.messages).includes('SECRET_VAULT_42'),
      'Pre-arrival secret must stay out of newcomer prompt by default',
    );

    // Explicitly tell Charlie after arrival -> now visible to Charlie
    await app.action('generate', {
      chat: created.chat,
      leaf: secretLeaf,
      mode: 'send',
      text: 'Hey Charlie, welcome! The code is RETOLD_CODE_88.',
      speakerId: bobM.id,
      profile,
    });
    await waitForIdle(app, created.chat);
    thread = app.thread(created.chat);

    charlieInspect = await app.action('inspect', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      speakerId: charlieM.id,
      profile,
    });
    const charlieStr = JSON.stringify(charlieInspect.messages);
    assert.ok(charlieStr.includes('RETOLD_CODE_88'), 'Post-arrival turn must be visible to newcomer');
    assert.ok(!charlieStr.includes('SECRET_VAULT_42'), 'Pre-arrival secret must remain hidden');

    // Enabling allowEarlierHistory exposes pre-arrival history to Charlie
    await app.action('groupUpdateMember', {
      room: created.room,
      memberId: charlieM.id,
      allowEarlierHistory: true,
    });
    charlieInspect = await app.action('inspect', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      speakerId: charlieM.id,
      profile,
    });
    assert.ok(
      JSON.stringify(charlieInspect.messages).includes('SECRET_VAULT_42'),
      'Allowing earlier history must reveal pre-arrival turns',
    );

    // Customize Bob's group-local copy -> solo room Bob stays unchanged
    await app.action('groupUpdateMember', {
      room: created.room,
      memberId: bobM.id,
      name: 'Captain Bob',
      description: 'Bob promoted to group captain.',
    });
    const soloBob = app.state().rooms.find((r) => r.id === rB);
    assert.equal(soloBob.card.name, 'Bob');
    assert.equal(soloBob.card.description, 'Bob is a gruff blacksmith.');

    // Remove Alice -> past turns preserve attribution; new replies as removed Alice are blocked
    await app.action('groupRemoveMember', { room: created.room, memberId: aliceM.id });
    thread = app.thread(created.chat);
    assert.ok(thread.turns.some((t) => t.speakerId === aliceM.id && t.speakerName === 'Alice'));
    await assert.rejects(
      () =>
        app.action('generate', {
          chat: created.chat,
          leaf: thread.chat.leaf,
          mode: 'speak',
          speakerId: aliceM.id,
          profile,
        }),
      /Removed|active|member/i,
    );

    // Re-adding Alice treats her as a new arrival from re-join onward while preserving past attribution
    const rejoined = await app.action('groupAddMember', {
      room: created.room,
      sourceRoom: rA,
      chat: created.chat,
    });
    assert.notEqual(rejoined.member.id, aliceM.id);
    assert.equal(rejoined.member.allowEarlierHistory, false);
    assert.equal(rejoined.member.arrivalTurn, thread.chat.leaf);
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('groupClone copies defaults independently, never inherits tool permissions, and respects custom toggles', async () => {
  const ctx = await setupCoreWithTwoCharacters();
  const { dir, app, profile, rA, rC } = ctx;
  try {
    // Prepare Alice's solo room with active chat + branch, an unrelated chat, memory, and tool grants
    const soloChats = app.state().chats.filter((c) => c.room === rA);
    const activeChatId = soloChats[0].id;
    let thread = app.thread(activeChatId);
    await app.action('generate', {
      chat: activeChatId,
      leaf: thread.chat.leaf,
      mode: 'send',
      text: 'Solo secret before clone: CLONE_SECRET_33',
      profile,
    });
    await waitForIdle(app, activeChatId);
    thread = app.thread(activeChatId);
    const firstReply = thread.chat.leaf;
    await app.action('branch', { chat: activeChatId, leaf: firstReply, turn: firstReply });

    // Create an unrelated chat in Alice's room that must NOT be copied
    await app.action('new', { room: rA });
    assert.equal(app.state().chats.filter((c) => c.room === rA).length, 2);

    // Enable memory tool & save a memory on Alice's solo room
    await app.action('memoryProfile', { room: rA, enabled: true, role: 'assistant' });
    await app.action('memoryAdd', { room: rA, content: 'Alice remembers the brass key.' });

    // Default clone with newcomer Charlie
    const cloned = await app.action('groupClone', {
      sourceRoom: rA,
      sourceChat: activeChatId,
      name: 'Cloned Workshop',
      extraMembers: [rC],
    });
    const cloneRoom = app.state().rooms.find((r) => r.id === cloned.room);
    assert.ok(cloneRoom?.group);
    assert.ok(cloneRoom.group.members.some((m) => m.sourceRoom === rA));
    // Tool grants must NOT be inherited
    assert.equal(cloneRoom.memory?.enabled, false);
    // Only the cloned chat exists in the new room (unrelated chat stayed behind)
    const cloneChats = app.state().chats.filter((c) => c.room === cloned.room);
    assert.equal(cloneChats.length, 1);

    // Cloned memories were copied by default
    const cloneMemories = app.memories(cloned.room);
    assert.ok(
      cloneMemories.some((m) => m.content.includes('brass key')),
      'Default clone should copy memories',
    );

    // Newcomer Charlie in clone must NOT see pre-arrival CLONE_SECRET_33
    const charlieClone = cloneRoom.group.members.find((m) => m.name === 'Charlie');
    const cloneThread = app.thread(cloned.chat);
    const charlieInspect = await app.action('inspect', {
      chat: cloned.chat,
      leaf: cloneThread.chat.leaf,
      speakerId: charlieClone.id,
      profile,
    });
    assert.ok(!JSON.stringify(charlieInspect.messages).includes('CLONE_SECRET_33'));

    // Custom clone with memories: false must NOT copy memories
    const clonedNoMem = await app.action('groupClone', {
      sourceRoom: rA,
      sourceChat: activeChatId,
      name: 'Cloned Without Memories',
      options: { conversation: true, memories: false, appearance: true, apps: true },
    });
    const noMemList = app.memories(clonedNoMem.room);
    assert.equal(noMemList.length, 0);
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('group comparisons, repeat generation and paged bodies preserve newcomer scope and speaker', async () => {
  const { dir, app, profile, rA, rB, rC, captured } = await setupCoreWithTwoCharacters();
  try {
    const { room, chat } = await app.action('groupCreate', { name: 'Radio', members: [rA, rB] });
    const branch = () => {
      const { leaf, contextId } = app.thread(chat).chat;
      return { chat, leaf, contextId };
    };
    await app.action('generate', { ...branch(), mode: 'send', text: 'PRIVATE_BEFORE_JOIN', profile });
    await waitForIdle(app, chat);
    const { member } = await app.action('groupAddMember', { room, sourceRoom: rC, chatId: chat });
    captured.length = 0;
    await app.action('compare', {
      ...branch(), text: 'AFTER_JOIN', speakerId: member.id,
      profiles: [{ ...profile, variant: 'plain' }, { ...profile, variant: 'alternate' }],
    });
    await waitForIdle(app, chat);
    assert.equal(captured.length, 2);
    const candidates = app.thread(chat).comparison.candidates;
    const turns = await app.action('turnPage', { chat, ids: candidates.map((c) => c.turn || app.thread(chat).runs.find((r) => r.id === c.job)?.target) });
    assert.equal(turns.length, 2);
    const compact = app.thread(chat, { compact: true, pageSize: 15 });
    for (const turn of turns)
      assert.equal(compact.turns.find((t) => t.id === turn.id)?.content, turn.content);
    assert.ok(turns.every((t) => t.speakerId === member.id && t.speakerName === member.name));
    await app.action('select', { ...branch(), turn: turns[0].id });
    await app.action('generate', { ...branch(), mode: 'regen', turn: turns[0].id, repeats: 2, profile });
    await waitForIdle(app, chat);
    assert.equal(captured.length, 4);
    for (const request of captured) {
      const messages = JSON.stringify(request.messages);
      assert.match(messages, /CHARLIE_PRIVATE_DIRECTIVE_55/);
      assert.match(messages, /AFTER_JOIN/);
      assert.doesNotMatch(messages, /PRIVATE_BEFORE_JOIN|ALICE_PRIVATE_DIRECTIVE|BOB_PRIVATE_DIRECTIVE/);
      assert.ok(!request.tools?.length);
    }
    const clone = await app.action('groupClone', { sourceRoom: room, sourceChat: chat });
    const cloned = app.state().rooms.find((r) => r.id === clone.room).group.members.find((m) => m.name === member.name);
    assert.ok(cloned.arrivalTurn && cloned.arrivalTurn !== member.arrivalTurn);
    const preview = await app.action('inspect', {
      chat: clone.chat, leaf: app.thread(clone.chat).chat.leaf, speakerId: cloned.id, profile,
    });
    assert.doesNotMatch(JSON.stringify(preview.messages), /PRIVATE_BEFORE_JOIN/);
    assert.match(JSON.stringify(preview.messages), /AFTER_JOIN/);
    await assert.rejects(app.action('consistencySuggest', { ...branch(), profile, request: 'Try a voice' }), /Choose a group member/);
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('audit regressions: group-clone preserves newcomer cutoff, stale chat rejected, new group chat empty, retry preserves speaker, and second chat keeps current user turn', async () => {
  const ctx = await setupCoreWithTwoCharacters();
  const { dir, app, profile, rA, rB, rC } = ctx;
  try {
    const created = await app.action('groupCreate', { name: 'Audit Group', members: [rA, rB] });
    const getGroup = () => app.state().rooms.find((r) => r.id === created.room).group;
    const aliceM = getGroup().members.find((m) => m.name === 'Alice');
    const bobM = getGroup().members.find((m) => m.name === 'Bob');

    // Pre-arrival secret turn by Bob
    let thread = app.thread(created.chat);
    await app.action('generate', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      mode: 'send',
      text: 'GROUP_CLONE_PRE_ARRIVAL_SECRET_123',
      speakerId: bobM.id,
      profile,
    });
    await waitForIdle(app, created.chat);
    thread = app.thread(created.chat);
    const bobTurn = thread.turns.find((t) => t.id === thread.chat.leaf);
    const userTurnId = bobTurn.parent;

    // P2-5: retry on user turn without speakerId preserves Bob (not Alice[0])
    await app.action('generate', {
      chat: created.chat,
      leaf: thread.chat.leaf,
      mode: 'retry',
      turn: userTurnId,
      profile,
    });
    await waitForIdle(app, created.chat);
    thread = app.thread(created.chat);
    const retried = thread.turns.find((t) => t.id === thread.chat.leaf);
    assert.equal(retried.speakerId, bobM.id, 'Retry without speakerId must preserve previous speaker');

    // P2-2: stale/bogus chat rejected
    await assert.rejects(
      () => app.action('groupAddMember', { room: created.room, sourceRoom: rC, chat: 'bogus-chat-id' }),
      /Stale chat/i,
    );

    // Add Charlie after secret
    const added = await app.action('groupAddMember', {
      room: created.room,
      sourceRoom: rC,
      chat: created.chat,
    });
    const charlieM = added.member;

    // P1-1: cloning the group preserves Charlie's arrival cutoff
    const clonedGroup = await app.action('groupClone', {
      sourceRoom: created.room,
      sourceChat: created.chat,
      name: 'Cloned Group',
    });
    const clonedRoom = app.state().rooms.find((r) => r.id === clonedGroup.room);
    const clonedCharlie = clonedRoom.group.members.find((m) => m.name === 'Charlie');
    assert.ok(clonedCharlie.arrivalTurn, 'Cloned newcomer must keep non-null arrivalTurn');
    const clonedThread = app.thread(clonedGroup.chat);
    const charlieInspect = await app.action('inspect', {
      chat: clonedGroup.chat,
      leaf: clonedThread.chat.leaf,
      speakerId: clonedCharlie.id,
      profile,
    });
    assert.ok(
      !JSON.stringify(charlieInspect.messages).includes('GROUP_CLONE_PRE_ARRIVAL_SECRET_123'),
      'Cloned group newcomer must NOT see pre-arrival secret',
    );

    // P2-7: new chat in group room starts empty (no unattributed placeholder greeting)
    const second = await app.action('new', { room: created.room });
    const secondThread = app.thread(second.chat);
    assert.equal(secondThread.turns.length, 0);
    assert.equal(secondThread.chat.leaf, null);

    // P2-1: in second chat, Charlie still sees the current user draft turn
    const secondInspect = await app.action('inspect', {
      chat: second.chat,
      leaf: null,
      text: 'HELLO_SECOND_CHAT',
      speakerId: charlieM.id,
      profile,
    });
    assert.ok(
      JSON.stringify(secondInspect.messages).includes('HELLO_SECOND_CHAT'),
      'Newcomer must see current user message in a second group chat',
    );

    // P3-1: clone with conversation:false must not copy source chat title
    const originalApp = await app.action('vaultSaveApp', {
      room: created.room, title: 'Private app', html: '<title>Private app</title><body>Saved</body>',
    });
    const emptyClone = await app.action('groupClone', {
      sourceRoom: created.room,
      sourceChat: created.chat,
      name: 'Fresh Empty Clone',
      options: { conversation: false, memories: false, appearance: false, apps: true },
    });
    const emptyChat = app.state().chats.find((c) => c.id === emptyClone.chat);
    assert.equal(emptyChat.title, 'Fresh Empty Clone');
    const hasApp = (id) => app.state().rooms.find(r => r.id === id).vaultApps.some(a => a.id === originalApp.app.id);
    assert.ok(hasApp(created.room));
    assert.ok(!hasApp(emptyClone.room), 'a disabled app selection must not expose the original app to a new group');

    // Integrated comparisons support groups, but cannot use an unknown speaker.
    const beforeCompareTurns = app.thread(created.chat).turns.length;
    await assert.rejects(
      () => app.action('compare', {
        chat: created.chat, leaf: app.thread(created.chat).chat.leaf,
        contextId: app.thread(created.chat).chat.contextId,
        text: 'Invalid cast member', speakerId: 'missing-speaker',
        profiles: [{ ...profile, variant: 'plain' }, { ...profile, variant: 'alternate' }],
      }),
      /active character/i,
    );
    assert.equal(app.thread(created.chat).turns.length, beforeCompareTurns);

    // P2-A: groupClone remaps valid summary IDs and drops unmappable ones
    const { DatabaseSync } = await import('node:sqlite');
    const { join } = await import('node:path');
    const db = new DatabaseSync(join(dir, 'bloom.db'));
    try {
      const validTurnId = app.thread(created.chat).chat.leaf;
      const ctxData = JSON.stringify({
        summaries: [
          { ids: [validTurnId], text: 'VALID_SUMMARY_KEEP' },
          { ids: ['UNMAPPABLE_TURN_ID_404'], text: 'UNMAPPABLE_SUMMARY_DROP' },
        ],
      });
      db.prepare('INSERT INTO context_versions VALUES(?,?,?)').run('ctx-summary-test', created.chat, ctxData);
    } finally {
      db.close();
    }
    const summaryClone = await app.action('groupClone', {
      sourceRoom: created.room,
      sourceChat: created.chat,
      name: 'Summary Clone',
    });
    const db2 = new DatabaseSync(join(dir, 'bloom.db'));
    try {
      const clonedCtxs = db2.prepare('SELECT data FROM context_versions WHERE chat=?').all(summaryClone.chat);
      const clonedSummaries = clonedCtxs.flatMap((row) => JSON.parse(row.data || '{}').summaries || []);
      assert.equal(clonedSummaries.length, 1, 'Only mappable summary should survive clone');
      assert.equal(clonedSummaries[0].text, 'VALID_SUMMARY_KEEP');
      const clonedTurnIds = new Set(
        db2.prepare('SELECT id FROM turns WHERE chat=?').all(summaryClone.chat).map((r) => r.id),
      );
      assert.ok(clonedTurnIds.has(clonedSummaries[0].ids[0]), 'Mapped summary ID must exist in cloned turns');
    } finally {
      db2.close();
    }
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('per-member model and custom preset overrides in group rooms, regen/inspect resolution, fallback on delete, clone and restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-group-models-'));
  const dbPath = join(dir, 'bloom.db');
  const captured = [];
  const fetcher = async (url, init) => {
    const u = String(url);
    if (u.endsWith('/models')) {
      return new Response(
        JSON.stringify({ data: [{ id: 'default-model' }, { id: 'alice-model' }, { id: 'bob-model' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      captured.push(body);
      const reply = `Spoken by ${body.model}`;
      const sse =
        `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n` +
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 4 } })}\n\n` +
        `data: [DONE]\n\n`;
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response('{}', { status: 404 });
  };
  let app = createCore(dbPath, { fetcher });
  try {
    const conn = await app.action('connect', {
      name: 'Multi',
      url: 'https://multi.invalid/v1',
      provider: 'compatible',
      key: '',
    });
    const openaiConn = await app.action('connect', {
      name: 'OpenAI Second',
      url: 'https://openai-second.invalid/v1',
      provider: 'openai',
      key: 'sk-test',
    });
    const defaultProfile = {
      connection: conn.connection,
      provider: 'compatible',
      model: 'default-model',
      autoContext: true,
      context: 16384,
      reserve: 512,
      pre: '',
      system: 'DEFAULT_CHAT_SYS',
      authorNote: 'DEFAULT_CHAT_NOTE',
      params: { temperature: 0.99 },
      post: '',
    };
    const rA = await app.action('saveCard', { version: 2, fields: { name: 'Alice', first_mes: 'Alice waves.' } });
    const rB = await app.action('saveCard', { version: 2, fields: { name: 'Bob', first_mes: 'Bob nods.' } });
    const created = await app.action('groupCreate', { name: 'Model Group', members: [rA.room, rB.room] });
    const getGroup = () => app.state().rooms.find((r) => r.id === created.room).group;
    const alice = getGroup().members.find((m) => m.name === 'Alice');
    const bob = getGroup().members.find((m) => m.name === 'Bob');

    // Create a custom model preset for Alice using production flat Tuning shape
    const presetRes = await app.action('saveCustomModel', {
      name: 'Alice Custom',
      connection: conn.connection,
      model: 'alice-model',
      tuning: {
        system: 'ALICE_PRESET_SYS',
        authorNote: 'ALICE_PRESET_NOTE',
        temperature: 0.42,
        max_tokens: 123,
        autoContext: false,
        context: 4096,
      },
    });
    const presetId = presetRes.customModel.id;

    // Assign custom preset to Alice and cross-provider base model override to Bob
    await app.action('groupUpdateMember', {
      room: created.room,
      memberId: alice.id,
      modelOverride: { connection: conn.connection, model: 'alice-model', preset: presetId },
    });
    await app.action('groupUpdateMember', {
      room: created.room,
      memberId: bob.id,
      modelOverride: { connection: openaiConn.connection, model: 'bob-model', preset: null },
    });

    // Alice turn uses alice-model + flat preset tuning and records preset in job_models
    await app.action('generate', {
      chat: created.chat,
      leaf: app.thread(created.chat).chat.leaf,
      text: 'Hello cast',
      speakerId: alice.id,
      profile: defaultProfile,
    });
    await waitForIdle(app, created.chat);
    assert.equal(captured.at(-1).model, 'alice-model');
    assert.equal(captured.at(-1).temperature, 0.42);
    assert.equal(captured.at(-1).max_tokens, 123);
    assert.match(JSON.stringify(captured.at(-1).messages), /ALICE_PRESET_SYS/);
    assert.match(JSON.stringify(captured.at(-1).messages), /ALICE_PRESET_NOTE/);
    assert.doesNotMatch(JSON.stringify(captured.at(-1).messages), /DEFAULT_CHAT_SYS/);
    const aliceJob = app.state().jobs.find((j) => j.chat === created.chat);
    assert.equal(aliceJob?.preset, presetId);

    // Bob turn uses cross-provider bob-model without inheriting default preset system/note/params
    await app.action('generate', {
      chat: created.chat,
      leaf: app.thread(created.chat).chat.leaf,
      mode: 'speak',
      speakerId: bob.id,
      profile: defaultProfile,
    });
    await waitForIdle(app, created.chat);
    assert.equal(captured.at(-1).model, 'bob-model');
    assert.equal(captured.at(-1).temperature, undefined);
    assert.doesNotMatch(JSON.stringify(captured.at(-1).messages), /DEFAULT_CHAT_SYS|DEFAULT_CHAT_NOTE/);

    // Inspect for Bob shows bob-model
    const bobInspect = await app.action('inspect', {
      chat: created.chat,
      leaf: app.thread(created.chat).chat.leaf,
      speakerId: bob.id,
      profile: defaultProfile,
    });
    assert.equal(bobInspect.model, 'bob-model');

    // Regen on Bob's turn (without explicit speakerId) keeps bob-model
    const bobLeaf = app.thread(created.chat).chat.leaf;
    await app.action('generate', {
      chat: created.chat,
      leaf: bobLeaf,
      turn: bobLeaf,
      mode: 'regen',
      profile: defaultProfile,
    });
    await waitForIdle(app, created.chat);
    assert.equal(captured.at(-1).model, 'bob-model');

    // Clone group preserves modelOverride
    const cloned = await app.action('groupClone', { sourceRoom: created.room, sourceChat: created.chat, name: 'Cloned Models' });
    const clonedBob = app.state().rooms.find((r) => r.id === cloned.room).group.members.find((m) => m.name === 'Bob');
    assert.equal(clonedBob.modelOverride?.model, 'bob-model');

    // Deleting Alice's custom preset falls back cleanly to default-model on inspect and generate
    await app.action('deleteCustomModel', { id: presetId, expectedUpdated: presetRes.customModel.updated });
    const aliceFallbackInspect = await app.action('inspect', {
      chat: created.chat,
      leaf: app.thread(created.chat).chat.leaf,
      speakerId: alice.id,
      profile: defaultProfile,
    });
    assert.equal(aliceFallbackInspect.model, 'default-model');
    assert.equal(aliceFallbackInspect.speakerModelFallback, true);

    await app.action('generate', {
      chat: created.chat,
      leaf: app.thread(created.chat).chat.leaf,
      mode: 'speak',
      speakerId: alice.id,
      profile: defaultProfile,
    });
    await waitForIdle(app, created.chat);
    assert.equal(captured.at(-1).model, 'default-model');

    // Restart persists Bob's override
    app.close();
    app = createCore(dbPath, { fetcher });
    const bobAfterRestart = app.state().rooms.find((r) => r.id === created.room).group.members.find((m) => m.name === 'Bob');
    assert.equal(bobAfterRestart.modelOverride?.model, 'bob-model');
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('group chat optional automatic turn order (round_robin, least_recent, override, restart)', async () => {
  const { dir, app: initialApp, profile, rA, rB, rC } = await setupCoreWithTwoCharacters();
  let app = initialApp;
  try {
    const created = await app.action('groupCreate', {
      name: 'Council',
      members: [rA, rB, rC],
    });
    const groupRoom = () => app.state().rooms.find((r) => r.id === created.room);
    assert.equal(groupRoom().group.turnOrder, 'manual');
    const [mA, mB, mC] = groupRoom().group.members;

    const gen = async (extra) => {
      const leaf = app.thread(created.chat).chat.leaf;
      await app.action('generate', { chat: created.chat, leaf, profile, ...extra });
      await waitForIdle(app, created.chat);
      const th = app.thread(created.chat);
      return th.turns.find((x) => x.id === th.chat.leaf);
    };

    // Switch to round_robin
    const setRR = await app.action('groupSetTurnOrder', { room: created.room, turnOrder: 'round_robin' });
    assert.equal(setRR.turnOrder, 'round_robin');
    assert.equal(groupRoom().group.turnOrder, 'round_robin');

    // Fresh group chat starts empty; round_robin without speakerId rotates mA -> mB -> mC -> mA
    assert.equal((await gen({ mode: 'speak' })).speakerId, mA.id);
    assert.equal((await gen({ mode: 'speak' })).speakerId, mB.id);
    assert.equal((await gen({ mode: 'speak' })).speakerId, mC.id);
    assert.equal((await gen({ mode: 'send', text: 'Continue around the table.' })).speakerId, mA.id);

    // Explicit override still works
    assert.equal((await gen({ mode: 'speak', speakerId: mC.id })).speakerId, mC.id);

    // Switch to least_recent: recent order is ... mB, mC, mA, mC -> least recent is mB
    await app.action('groupSetTurnOrder', { room: created.room, turnOrder: 'least_recent' });
    assert.equal((await gen({ mode: 'speak' })).speakerId, mB.id);

    // Remove mA and confirm next least_recent skips inactive member (picks mC over mB)
    await app.action('groupRemoveMember', { room: created.room, memberId: mA.id });
    assert.equal((await gen({ mode: 'speak' })).speakerId, mC.id);

    // Persistence across restart
    app.close();
    app = createCore(join(dir, 'bloom.db'));
    assert.equal(app.state().rooms.find((r) => r.id === created.room).group.turnOrder, 'least_recent');
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
