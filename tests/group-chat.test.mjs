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
      chatId: created.chat,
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
      chatId: created.chat,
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
    await assert.rejects(app.action('consistencySuggest', { ...branch(), profile, request: 'Try a voice' }), /solo chat/);
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
