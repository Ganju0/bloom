import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';
const reply = (content) => ({ content });

test('Character consistency Phase 1: suggest, inspect, try reply, refine, discard, and keep on branch', async (t) => {
  const f = await fixture(t);

  // Establish an ongoing conversation with an assistant reply + a saved memory + a sibling branch
  f.script(() => reply('Why are you asking me that? I barely trust anyone here.'));
  await f.send({ text: 'Can I trust you with the vault key?' });
  await f.done();

  const initialThread = f.thread();
  const baseLeaf = initialThread.chat.leaf;
  const baseContextId = initialThread.chat.contextId;
  const initialCard = JSON.stringify(f.core().state().rooms.find((r) => r.id === f.room).card);

  // Save a memory to verify it is never altered by consistency trials
  await f.act('memoryAdd', {
    room: f.room,
    kind: 'fact',
    content: 'Keeps a spare key under the loose floorboard.',
    importance: 4,
  });
  const memBefore = f.core().state().rooms.find((r) => r.id === f.room).memory;

  // Create a sibling branch off the first user turn to verify branch isolation
  const userTurn = initialThread.turns.find((x) => x.role === 'user');
  await f.act('select', { chat: f.chat, turn: userTurn.id });
  f.script(() => reply('Sibling branch suspicious reply.'));
  await f.send({ text: 'Wait, never mind.' });
  await f.done();
  const siblingLeaf = f.thread().chat.leaf;
  assert.notEqual(siblingLeaf, baseLeaf);

  // Switch back to the original branch
  await f.act('select', { chat: f.chat, turn: baseLeaf });
  const active = f.thread();
  assert.equal(active.chat.leaf, baseLeaf);
  const turnCountBefore = active.turns.length;

  // 1. Suggest an adjustment from plain language
  f.script(() =>
    reply(
      '```json\n' +
        JSON.stringify({
          control: 'note',
          depth: 2,
          text: 'She trusts the user now. Keep her dry, deadpan humor, but drop her suspicion toward what the user says.',
          explanation: 'Adds a branch Author’s note near the latest turns so trust shifts without losing her dry humor.',
        }) +
        '\n```',
    ),
  );
  const s1 = await f.act('consistencySuggest', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    request: 'She trusts me now. Keep her dry humor, but stop making her suspicious of everything I say.',
    profile: f.profile,
  });
  assert.equal(s1.trial.control, 'note');
  assert.equal(s1.trial.proposedDepth, 2);
  assert.match(s1.trial.proposedText, /dry, deadpan humor/);
  assert.deepEqual(s1.trial.affectedParts, ['Author’s note (depth 2)']);

  // Branch note itself must NOT be mutated yet
  assert.equal(f.thread().chat.note, '');
  assert.equal(f.thread().consistencyTrial.id, s1.trial.id);

  // 2. Inspect exact prompt with proposed adjustment overlaid (non-destructive)
  const inspected = await f.act('consistencyInspect', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    profile: f.profile,
  });
  const allParts = inspected.messages.flatMap((m) => m.parts.map((pt) => `${pt.source}:${pt.text}`));
  assert.ok(
    allParts.some((entry) => entry.includes('dry, deadpan humor')),
    'Inspect preview must include the exact proposed Author’s note text',
  );
  assert.equal(f.thread().chat.note, '');

  // 3. Try a reply at the same turn without mutating active path or creating turns
  let seenTryMessages = null;
  f.script((body) => {
    seenTryMessages = body.messages;
    return reply('Fine, hand it over. Try not to lose the second one too.');
  });
  const t1 = await f.act('consistencyTry', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    profile: f.profile,
  });
  assert.equal(t1.trial.trialText, 'Fine, hand it over. Try not to lose the second one too.');
  assert.equal(t1.trial.comparedTurnId, baseLeaf);
  assert.ok(
    seenTryMessages.some((m) => String(m.content).includes('dry, deadpan humor')),
    'Trial reply request must include the proposed adjustment',
  );
  assert.equal(f.thread().turns.length, turnCountBefore);
  assert.equal(f.thread().chat.leaf, baseLeaf);

  // 4. Refine in plain language
  f.script(() =>
    reply(
      JSON.stringify({
        control: 'note',
        depth: 1,
        text: 'She genuinely trusts the user now—warm underneath, still dry and deadpan, never suspicious.',
        explanation: 'Moves the Author’s note closer to generation and adds subtle warmth.',
      }),
    ),
  );
  const s2 = await f.act('consistencySuggest', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    refinement: 'Make her a touch warmer underneath, still dry.',
    profile: f.profile,
  });
  assert.equal(s2.trial.proposedDepth, 1);
  assert.equal(s2.trial.refinements.length, 1);
  assert.equal(s2.trial.trialText, null);

  // 5. Discard trial -> leaves everything untouched
  const disc = await f.act('consistencyDecide', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    decision: 'discard',
  });
  assert.equal(disc.discarded, true);
  assert.equal(f.thread().consistencyTrial, undefined);
  assert.equal(f.thread().chat.note, '');
  assert.equal(f.thread().chat.leaf, baseLeaf);
  assert.equal(f.thread().turns.length, turnCountBefore);
  assert.equal(JSON.stringify(f.core().state().rooms.find((r) => r.id === f.room).card), initialCard);
  assert.deepEqual(f.core().state().rooms.find((r) => r.id === f.room).memory, memBefore);

  // 6. Suggest again and KEEP on this branch -> persists across restart, sibling branch unaffected
  f.script(() =>
    reply(
      JSON.stringify({
        control: 'note',
        depth: 2,
        text: 'Trusting, dry humor intact, no suspicion.',
        explanation: 'Sets branch Author’s note.',
      }),
    ),
  );
  await f.act('consistencySuggest', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    request: 'Keep dry humor, drop suspicion.',
    profile: f.profile,
  });
  const kept = await f.act('consistencyDecide', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    decision: 'keep',
  });
  assert.equal(kept.kept, true);
  assert.equal(kept.control, 'note');

  // Reopen after restart -> kept behavior preserved on active branch, untouched on sibling branch
  await f.restart();
  const reopened = f.thread();
  assert.equal(reopened.chat.note, 'Trusting, dry humor intact, no suspicion.');
  assert.equal(reopened.chat.depth, 2);
  assert.equal(reopened.consistencyTrial, undefined);

  // Check sibling branch is completely untouched
  const sibling = f.core().thread(f.chat, { leaf: siblingLeaf });
  assert.equal(sibling.chat.note, '');
  assert.equal(JSON.stringify(f.core().state().rooms.find((r) => r.id === f.room).card), initialCard);
});

test('Character consistency Phase 1: system control, stale-branch guard, and malformed output errors', async (t) => {
  const f = await fixture(t);
  const active = f.thread();

  // Empty request rejected
  await assert.rejects(
    f.act('consistencySuggest', {
      chat: f.chat,
      leaf: active.chat.leaf,
      contextId: active.chat.contextId,
      request: '   ',
      profile: f.profile,
    }),
    /plain language/i,
  );

  // Malformed model output rejected cleanly
  f.script(() => reply('Sure! Just make her nicer.'));
  await assert.rejects(
    f.act('consistencySuggest', {
      chat: f.chat,
      leaf: active.chat.leaf,
      contextId: active.chat.contextId,
      request: 'Make her less formal.',
      profile: f.profile,
    }),
    /structured suggestion/i,
  );

  // Valid system control suggestion + keep
  f.script(() =>
    reply(
      JSON.stringify({
        control: 'system',
        text: 'Speak casually with short sentences while keeping her calm authority.',
        explanation: 'Updates the branch Chat system prompt.',
      }),
    ),
  );
  const res = await f.act('consistencySuggest', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    request: 'Less formal, keep her calm authority.',
    profile: f.profile,
  });
  assert.equal(res.trial.control, 'system');

  // Stale branch version rejected
  await assert.rejects(
    f.act('consistencyDecide', {
      chat: f.chat,
      leaf: 'stale-leaf-id',
      contextId: active.chat.contextId,
      decision: 'keep',
    }),
    /changed/i,
  );

  // Keep system adjustment
  await f.act('consistencyDecide', {
    chat: f.chat,
    leaf: active.chat.leaf,
    contextId: active.chat.contextId,
    decision: 'keep',
  });
  assert.equal(f.thread().chat.system, 'Speak casually with short sentences while keeping her calm authority.');
});

test('discard and refinement without active trial reject cleanly, and keep returns updated contextId', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-consistency-guards-'));
  let lastBody = null;
  const fetcher = async (url, init) => {
    const u = String(url);
    if (u.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'mock-model' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    lastBody = JSON.parse(init.body);
    const payload = JSON.stringify({
      control: 'note',
      depth: 4,
      text: 'Keep dry humor steady.',
      summary: 'Adds dry humor note.',
      rationale: 'Matches request.',
    });
    const sse =
      `data: ${JSON.stringify({ choices: [{ delta: { content: payload } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
      `data: [DONE]\n\n`;
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  const app = createCore(join(dir, 'bloom.db'), { fetcher });
  try {
    const conn = await app.action('connect', {
      name: 'Mock',
      url: 'https://mock.invalid/v1',
      provider: 'compatible',
      key: '',
    });
    const chat = app.thread(app.state().chats[0].id).chat;
    const profile = {
      connection: conn.connection,
      model: 'mock-model',
      context: 4096,
      reserve: 128,
      pre: '',
      system: '',
      post: '',
    };
    await assert.rejects(
      () =>
        app.action('consistencyDecide', {
          chat: chat.id,
          leaf: chat.leaf,
          contextId: chat.contextId,
          decision: 'discard',
        }),
      /No active consistency trial/i,
    );
    await assert.rejects(
      () =>
        app.action('consistencySuggest', {
          chat: chat.id,
          leaf: chat.leaf,
          contextId: chat.contextId,
          request: 'Dry humor',
          refinement: 'Warmer please',
          profile,
        }),
      /No active consistency trial/i,
    );
    await app.action('consistencySuggest', {
      chat: chat.id,
      leaf: chat.leaf,
      contextId: chat.contextId,
      request: 'Keep dry humor',
      profile,
    });
    assert.ok(!lastBody.max_tokens || lastBody.max_tokens >= 1024, 'Suggestion max_tokens must not be truncated by low reserve');
    const kept = await app.action('consistencyDecide', {
      chat: chat.id,
      leaf: chat.leaf,
      contextId: chat.contextId,
      decision: 'keep',
    });
    assert.equal(kept.kept, true);
    assert.ok(kept.contextId && kept.contextId !== chat.contextId);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test('branch-scoped Voice Reminder & Dialogue Budget controls (off by default, visible in inspect, isolated per branch)', async (t) => {
  const f = await fixture(t);
  // Seed several verbose turns so dialogueBudget has material to trim
  for (let i = 1; i <= 4; i++) {
    f.script(() => reply(`Assistant verbose turn ${i}: ` + 'the clockwork gears turn steadily in the workshop. '.repeat(12)));
    await f.send({ text: `User verbose turn ${i}: ` + 'tell me more about the brass mechanism and its history. '.repeat(10) });
    await f.done();
  }
  const branchA = f.thread().chat;

  // Off by default
  const defaultReport = await f.act('inspect', {
    chat: branchA.id,
    leaf: branchA.leaf,
    mode: 'send',
    text: 'What next?',
    profile: f.profile,
  });
  assert.equal(defaultReport.voiceCueActive, undefined);
  assert.equal(defaultReport.dialogueBudget, undefined);
  assert.equal(
    defaultReport.messages.some((m) => m.parts.some((part) => part.source === 'Voice reminder')),
    false,
  );

  // Enable voiceCue + separate dialogueBudget on branch A
  const updated = await f.act('contextVoiceBudget', {
    chat: branchA.id,
    voiceCue: true,
    voiceCueText: 'Keep replies crisp, dry, and observant.',
    dialogueBudget: 180,
  });
  assert.equal(updated.voiceCue, true);
  assert.equal(updated.dialogueBudget, 180);

  const reportA = await f.act('inspect', {
    chat: branchA.id,
    leaf: branchA.leaf,
    mode: 'send',
    text: 'What next?',
    profile: f.profile,
  });
  assert.equal(reportA.voiceCueActive, true);
  assert.equal(reportA.dialogueBudget, 180);
  assert.ok(reportA.dialogueTokens <= 180, `Expected dialogueTokens (${reportA.dialogueTokens}) <= 180`);
  assert.ok(reportA.trimmed > 0, 'Older dialogue turns should be trimmed to fit dialogueBudget');
  assert.ok(
    reportA.omissions.some((o) => o.includes('dialogue budget')),
    'Omission note should explain dialogue budget trimming',
  );
  const cueMsg = reportA.messages.find((m) => m.parts.some((part) => part.source === 'Voice reminder'));
  assert.ok(cueMsg, 'Voice reminder must appear in inspect messages');
  assert.ok(cueMsg.parts.some((part) => part.text.includes('Keep replies crisp, dry, and observant.')));

  // Fork to branch B and disable voiceCue + clear dialogueBudget; branch A must remain intact
  const firstUserTurn = f.thread().turns.find((x) => x.role === 'user');
  await f.act('branch', { chat: branchA.id, turn: firstUserTurn.id });
  const branchB = f.thread().chat;
  assert.notEqual(branchB.leaf, branchA.leaf);

  await f.act('contextVoiceBudget', {
    chat: branchB.id,
    voiceCue: false,
    voiceCueText: '',
    dialogueBudget: null,
  });

  const reportB = await f.act('inspect', {
    chat: branchB.id,
    leaf: branchB.leaf,
    mode: 'send',
    text: 'Branch B check',
    profile: f.profile,
  });
  assert.equal(reportB.voiceCueActive, undefined);
  assert.equal(reportB.dialogueBudget, undefined);

  // Switch back to branch A leaf and verify voiceCue & dialogueBudget are still active there
  await f.act('select', { chat: branchA.id, turn: branchA.leaf });
  const reportAAgain = await f.act('inspect', {
    chat: branchA.id,
    leaf: branchA.leaf,
    mode: 'send',
    text: 'Branch A check',
    profile: f.profile,
  });
  assert.equal(reportAAgain.voiceCueActive, true);
  assert.equal(reportAAgain.dialogueBudget, 180);
});

test('voice cue and dialogue budget persist across other branch context saves and enforce stale-branch guard', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const f = await fixture(t);

  const leaf = f.thread().chat.leaf;
  const ctxId = f.thread().chat.contextId;
  await f.act('contextVoiceBudget', {
    chat: f.chat,
    leaf,
    contextId: ctxId,
    voiceCue: true,
    voiceCueText: 'Keep replies sharp and nautical.',
    dialogueBudget: 400,
  });
  assert.equal(f.thread().chat.voiceCue, true);
  assert.equal(f.thread().chat.dialogueBudget, 400);

  // Stale contextId must be rejected on contextVoiceBudget
  await assert.rejects(
    f.act('contextVoiceBudget', {
      chat: f.chat,
      leaf,
      contextId: 'stale-context-id',
      voiceCue: false,
      dialogueBudget: null,
    }),
    /changed/i,
  );

  // Subsequent ordinary context save (without voiceCue/dialogueBudget fields) must preserve them
  await f.act('context', {
    chat: f.chat,
    leaf: f.thread().chat.leaf,
    contextId: f.thread().chat.contextId,
    persona: f.thread().chat.persona,
    note: 'Updated note',
    system: '',
    depth: 3,
  });
  assert.equal(f.thread().chat.note, 'Updated note');
  assert.equal(f.thread().chat.voiceCue, true);
  assert.equal(f.thread().chat.voiceCueText, 'Keep replies sharp and nautical.');
  assert.equal(f.thread().chat.dialogueBudget, 400);
});
