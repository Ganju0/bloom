import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';

function mockStream(text) {
  return new Response(
    'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\n\ndata: [DONE]\n\n',
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

test('custom model authorNote, bubble promotion, ad-hoc variant overrides, and auto-select on send', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-compare-bubble-'));
  const requests = [];
  let replyIndex = 0;
  const fetcher = async (url, init) => {
    if (String(url).endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'Qwen-27B' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    const body = JSON.parse(init.body);
    requests.push(body);
    return mockStream('Reply ' + ++replyIndex);
  };
  const core = createCore(join(dir, 'bloom.sqlite'), { directory: dir, fetcher });
  const idle = async () => {
    for (let i = 0; i < 100 && core.state().jobs.some((j) => j.status === 'running'); i++)
      await new Promise((r) => setTimeout(r, 10));
  };
  try {
    const { connection, model } = await core.action('connect', {
      url: 'http://bubble.invalid/v1',
      name: 'Local',
      provider: 'compatible',
    });
    const room = core.state().rooms[0];
    const chat = core.state().chats.find((c) => c.room === room.id);

    // 1. Custom model carries both system prompt and author's note.
    const { customModel } = await core.action('saveCustomModel', {
      name: 'Noir Qwen',
      connection,
      model,
      tuning: {
        temperature: 0.75,
        system: 'Speak in crisp noir imagery.',
        authorNote: 'Keep the rain audible in the background.',
      },
    });
    assert.equal(customModel.tuning.authorNote, 'Keep the rain audible in the background.');

    const sendRes = await core.action('generate', {
      chat: chat.id,
      leaf: chat.leaf,
      contextId: chat.contextId,
      mode: 'send',
      text: 'Who walked through the door?',
      profile: {
        connection,
        model,
        preset: customModel.id,
        params: { temperature: 0.75 },
        context: 8192,
        reserve: 0,
        system: customModel.tuning.system,
        authorNote: customModel.tuning.authorNote,
      },
    });
    await idle();
    assert.equal(requests.length, 1);
    const firstPromptText = requests[0].messages.map((m) => m.content).join('\n');
    assert.match(firstPromptText, /Speak in crisp noir imagery/);
    assert.match(firstPromptText, /Keep the rain audible/);

    const t1 = core.thread(chat.id);
    const firstReply = t1.turns.find((t) => t.id === t1.chat.leaf);
    assert.equal(firstReply.content, 'Reply 1');

    // 2. Stage a comparison lane WITHOUT running or loading any model yet.
    await core.action('compare', {
      chat: chat.id,
      leaf: t1.chat.leaf,
      contextId: t1.chat.contextId,
      turn: firstReply.id,
      stage: true,
      profiles: [
        {
          connection,
          model,
          variant: 'v-hot',
          label: 'Qwen-27B · T=1.15 note',
          params: { temperature: 1.15 },
          context: 8192,
          reserve: 0,
          system: 'Be lyrical and surreal.',
          authorNote: 'End on a question.',
          tuning: { temperature: 1.15, system: 'Be lyrical and surreal.', authorNote: 'End on a question.' },
        },
      ],
    });
    assert.equal(requests.length, 1, 'Staging must not send a request or load a model');
    const stagedThread = core.thread(chat.id);
    assert.equal(stagedThread.comparisons.length, 1);
    assert.equal(stagedThread.comparisons[0].candidates.length, 2);
    assert.equal(stagedThread.comparisons[0].candidates[1].staged, true);

    // Now press Start on that staged lane — replaces placeholder cleanly and runs it.
    await core.action('compare', {
      chat: chat.id,
      leaf: stagedThread.chat.leaf,
      contextId: stagedThread.chat.contextId,
      comparison: stagedThread.comparisons[0].id,
      count: stagedThread.comparisons[0].candidates.length,
      profiles: [
        {
          connection,
          model,
          variant: 'v-hot',
          label: 'Qwen-27B · T=1.15 note',
          params: { temperature: 1.15 },
          context: 8192,
          reserve: 0,
          system: 'Be lyrical and surreal.',
          authorNote: 'End on a question.',
          tuning: { temperature: 1.15, system: 'Be lyrical and surreal.', authorNote: 'End on a question.' },
        },
      ],
    });
    await idle();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].temperature, 1.15);
    const secondPromptText = requests[1].messages.map((m) => m.content).join('\n');
    assert.match(secondPromptText, /Be lyrical and surreal/);
    assert.match(secondPromptText, /End on a question/);
    assert.doesNotMatch(secondPromptText, /Keep the rain audible/);

    const t2 = core.thread(chat.id);
    assert.equal(t2.comparisons.length, 1);
    const group = t2.comparisons[0];
    assert.equal(group.candidates.length, 2);
    assert.equal(group.candidates[0].turn, firstReply.id);
    assert.equal(group.candidates[1].variant, 'v-hot');
    assert.equal(group.candidates[1].name, 'Qwen-27B · T=1.15 note');
    const lane2Job = t2.runs.find((r) => r.id === group.candidates[1].job);
    const lane2Turn = t2.turns.find((t) => t.id === lane2Job.target);
    assert.equal(lane2Turn.content, 'Reply 2');

    // 3. Sending a message with keepComparison auto-selects focused Lane 2 without clicking Use reply.
    await core.action('generate', {
      chat: chat.id,
      leaf: t2.chat.leaf,
      contextId: t2.chat.contextId,
      mode: 'send',
      text: 'Tell me more.',
      keepComparison: { comparison: group.id, turn: lane2Turn.id },
      profile: {
        connection,
        model,
        params: { temperature: 1.15 },
        context: 8192,
        reserve: 0,
        system: 'Be lyrical and surreal.',
        authorNote: 'End on a question.',
      },
    });
    await idle();
    assert.equal(requests.length, 3);
    const followUpMessages = requests[2].messages.map((m) => m.content);
    assert.ok(followUpMessages.includes('Reply 2'), 'Follow-up must include focused Lane 2 reply');
    assert.ok(!followUpMessages.includes('Reply 1'), 'Follow-up must not include unselected Lane 1 reply');
    const t3 = core.thread(chat.id);
    assert.equal(t3.comparisons[0].kept, lane2Turn.id);
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refreshAll automatically syncs added and removed models without failing when offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-autorefresh-'));
  let remoteModels = ['Model-A', 'Model-B'];
  let offline = false;
  const fetcher = async () => {
    if (offline) throw new Error('ECONNREFUSED');
    return new Response(
      JSON.stringify({ data: remoteModels.map((id) => ({ id })) }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const core = createCore(join(dir, 'bloom.sqlite'), { directory: dir, fetcher });
  try {
    const { connection } = await core.action('connect', {
      url: 'http://auto.invalid/v1',
      name: 'AutoLocal',
      provider: 'compatible',
    });
    assert.deepEqual(
      core.state().connections.find((c) => c.id === connection).models,
      ['Model-A', 'Model-B'],
    );
    // Remote adds Model-C and removes Model-A.
    remoteModels = ['Model-B', 'Model-C'];
    const r1 = await core.action('refreshAll', { minAgeMs: 0 });
    assert.equal(r1.changed, true);
    assert.deepEqual(
      core.state().connections.find((c) => c.id === connection).models,
      ['Model-B', 'Model-C'],
    );
    // No-op when nothing changed.
    const r2 = await core.action('refreshAll', { minAgeMs: 0 });
    assert.equal(r2.changed, false);
    // Offline endpoint keeps existing catalog intact without throwing.
    offline = true;
    const r3 = await core.action('refreshAll', { minAgeMs: 0 });
    assert.equal(r3.changed, false);
    assert.deepEqual(
      core.state().connections.find((c) => c.id === connection).models,
      ['Model-B', 'Model-C'],
    );
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
