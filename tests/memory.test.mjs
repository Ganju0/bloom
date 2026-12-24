import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';

function sse(chunks) {
  const body = chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

async function waitForJob(core, chatId) {
  for (let i = 0; i < 200; i++) {
    const running = core.state().jobs.some((j) => j.chat === chatId && j.status === 'running');
    if (!running) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('Job timed out.');
}

function makeCore(t, handler, extra = {}) {
  const events = [];
  const core = createCore(':memory:', {
    fetcher: handler,
    changed: (chat, event, patch) => events.push({ chat, event, patch }),
    ...extra,
  });
  t.after(() => core.close());
  return { core, events };
}

async function connect(core, provider = 'compatible') {
  return core.action('connect', {
    name: 'Local',
    provider,
    url: 'https://memory-test.invalid/v1',
    key: '',
  });
}

test('role presets default memory on for assistants and off for characters, with custom prompts', async (t) => {
  const requests = [];
  const { core } = makeCore(t, async (url, opts) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test-model' }] });
    if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
    requests.push(JSON.parse(opts.body));
    return Response.json({ choices: [{ message: { content: 'Noted.' }, finish_reason: 'stop' }] });
  });
  const room = core.state().rooms[0];
  assert.equal(room.memory.role, 'character');
  assert.equal(room.memory.enabled, false);
  assert.equal(room.memory.notices, false);

  // Switching to Assistant turns memory on by default without elevating privileges.
  const assistant = (await core.action('memoryProfile', { room: room.id, role: 'assistant' })).memory;
  assert.equal(assistant.role, 'assistant');
  assert.equal(assistant.enabled, true);
  assert.match(assistant.defaultPrompt, /durable user preferences/i);

  // Explicit prompt override appears in draft preview and request, never preloading saved entries.
  await core.action('memoryAdd', { room: room.id, content: 'Secret favorite drink is oolong tea' });
  await core.action('memoryProfile', {
    room: room.id,
    prompt: 'Only save what I explicitly ask you to remember.',
  });
  const chat = core.state().chats.find((c) => c.room === room.id);
  const conn = await connect(core);
  const profile = {
    connection: conn.connection,
    provider: 'compatible',
    model: 'test-model',
    context: 16384,
    reserve: 512,
    params: { temperature: 0.7 },
  };
  const draft = await core.action('inspect', {
    chat: chat.id,
    leaf: chat.leaf,
    text: 'Hello there',
    profile,
  });
  assert.equal(draft.memoryEnabled, true);
  const sysText = draft.messages[0].parts.map((p) => p.text).join('\n');
  assert.match(sysText, /Only save what I explicitly ask you to remember\./);
  assert.doesNotMatch(sysText, /oolong tea/i);

  // Turning memory off removes memory instructions and tools while preserving saved entries.
  await core.action('memoryProfile', { room: room.id, enabled: false });
  assert.equal(core.memories(room.id).length, 1);
  await core.action('generate', {
    chat: chat.id,
    leaf: chat.leaf,
    mode: 'send',
    text: 'Hi with memory off',
    profile,
  });
  await waitForJob(core, chat.id);
  const reqOff = requests.at(-1);
  assert.equal(reqOff.tools?.some((t) => t.function.name.startsWith('memory_')) ?? false, false);
  assert.doesNotMatch(reqOff.messages[0].content, /Memory is enabled/);
  assert.doesNotMatch(JSON.stringify(reqOff.messages), /oolong tea/i);

  // Switching back to Character defaults memory off again.
  await core.action('memoryProfile', { room: room.id, enabled: true });
  const back = (await core.action('memoryProfile', { room: room.id, role: 'character' })).memory;
  assert.equal(back.role, 'character');
  assert.equal(back.enabled, false);
});

test('model-directed save, recall across chats after deleting source chat, isolation, notices and corrections', async (t) => {
  const requests = [];
  let script = () => Response.json({ choices: [{ message: { content: 'Plain answer.' }, finish_reason: 'stop' }] });
  const { core, events } = makeCore(t, async (url, opts) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'tool-model' }] });
    if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
    const body = JSON.parse(opts.body);
    requests.push(body);
    return script(body);
  });
  const rooms = core.state().rooms;
  const sakura = rooms[0];
  const pi = rooms[1];
  assert.ok(sakura && pi && sakura.id !== pi.id);

  await core.action('memoryProfile', { room: sakura.id, role: 'assistant' });
  const conn = await connect(core);
  const profile = {
    connection: conn.connection,
    provider: 'compatible',
    model: 'tool-model',
    context: 16384,
    reserve: 512,
    params: { temperature: 0.7 },
  };
  const chat1 = core.state().chats.find((c) => c.room === sakura.id);
  await core.action('renameChat', { chat: chat1.id, title: 'Morning Coffee Chat' });

  // 1. Model saves a preference quietly (notices are off by default).
  let step = 0;
  script = (body) => {
    step++;
    if (step === 1) {
      assert.ok(Array.isArray(body.tools) && body.tools.some((tool) => tool.function.name === 'memory_save'));
      assert.doesNotMatch(body.messages[0].content, /Ethiopian/);
      return sse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_save_1',
                    type: 'function',
                    function: { name: 'memory_save', arguments: '{"content":"Prefers pour-over ' },
                  },
                ],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    function: { arguments: 'Ethiopian coffee"}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 12 },
        },
      ]);
    }
    const toolMsg = body.messages.find((m) => m.role === 'tool');
    assert.ok(toolMsg);
    const parsed = JSON.parse(toolMsg.content);
    assert.equal(parsed.saved, true);
    return sse([
      {
        choices: [{ delta: { content: 'Got it, noted your coffee preference!' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 130, completion_tokens: 10 },
      },
    ]);
  };

  await core.action('generate', {
    chat: chat1.id,
    leaf: core.thread(chat1.id).chat.leaf,
    mode: 'send',
    text: 'I love pour-over Ethiopian coffee.',
    profile,
  });
  await waitForJob(core, chat1.id);
  assert.equal(core.memories(sakura.id).length, 1);
  assert.equal(core.memories(sakura.id)[0].sourceTitle, 'Morning Coffee Chat');
  assert.equal(events.filter((e) => e.event === 'memory').length, 0);

  // 2. Enable save notifications and verify second save emits a memory notice event.
  await core.action('memoryProfile', { room: sakura.id, notices: true });
  step = 0;
  script = () => {
    step++;
    if (step === 1) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_save_2',
                  type: 'function',
                  function: { name: 'memory_save', arguments: JSON.stringify({ content: 'Lives in Seattle' }) },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    return Response.json({
      choices: [{ message: { content: 'Seattle is great.' }, finish_reason: 'stop' }],
    });
  };
  await core.action('generate', {
    chat: chat1.id,
    leaf: core.thread(chat1.id).chat.leaf,
    mode: 'send',
    text: 'Remember that I live in Seattle.',
    profile,
  });
  await waitForJob(core, chat1.id);
  const memNotices = events.filter((e) => e.event === 'memory');
  assert.equal(memNotices.length, 1);
  assert.equal(memNotices[0].patch.action, 'save');
  assert.equal(memNotices[0].patch.content, 'Lives in Seattle');

  // 3. Create Chat 2, then delete Chat 1. Memories survive with source unavailable and no deleted transcript.
  const chat2 = await core.action('new', { room: sakura.id });
  const del = await core.action('deleteChat', { chat: chat1.id });
  assert.equal(del.deleted, chat1.id);
  assert.equal(del.chat, chat2.chat);
  assert.equal(core.state().chats.some((c) => c.id === chat1.id), false);
  const surviving = core.memories(sakura.id);
  assert.equal(surviving.length, 2);
  for (const m of surviving) {
    assert.equal(m.sourceAvailable, false);
    assert.equal(m.sourceChat, null);
    assert.equal(m.sourceTitle, null);
  }
  // Lifetime model stats survive chat deletion.
  assert.ok(core.state().modelStats.some((s) => s.model === 'tool-model' && s.completed >= 2));

  // 4. In Chat 2, a turn without memory_search receives ZERO memories in the prompt.
  requests.length = 0;
  script = () => Response.json({ choices: [{ message: { content: 'Just chatting.' }, finish_reason: 'stop' }] });
  await core.action('generate', {
    chat: chat2.chat,
    leaf: core.thread(chat2.chat).chat.leaf,
    mode: 'send',
    text: 'Tell me a joke.',
    profile,
  });
  await waitForJob(core, chat2.chat);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /Ethiopian|Seattle/);

  // 5. In Chat 2, calling memory_search recalls the memory from the deleted chat and shows in Inspect.
  step = 0;
  script = (body) => {
    step++;
    if (step === 1) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_search_1',
                  type: 'function',
                  function: { name: 'memory_search', arguments: JSON.stringify({ query: 'coffee' }) },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    const toolMsg = body.messages.find((m) => m.role === 'tool');
    const found = JSON.parse(toolMsg.content);
    assert.equal(found.count, 1);
    assert.match(found.memories[0].content, /Ethiopian coffee/);
    assert.equal(found.memories[0].source, 'Original chat deleted');
    return Response.json({
      choices: [{ message: { content: 'You like pour-over Ethiopian coffee.' }, finish_reason: 'stop' }],
    });
  };
  const gen = await core.action('generate', {
    chat: chat2.chat,
    leaf: core.thread(chat2.chat).chat.leaf,
    mode: 'send',
    text: 'What coffee do I like?',
    profile,
  });
  await waitForJob(core, chat2.chat);
  const inspected = await core.action('inspect', {
    chat: chat2.chat,
    leaf: core.thread(chat2.chat).chat.leaf,
    job: gen.job,
  });
  assert.equal(inspected.memoryCalls.length, 1);
  assert.equal(inspected.memoryCalls[0].tool, 'memory_search');
  assert.equal(inspected.memoryCalls[0].query, 'coffee');
  assert.equal(inspected.memoryCalls[0].results.length, 1);
  assert.equal(inspected.memoryCalls[0].results[0].sourceAvailable, false);

  // 6. Strict isolation: Pi cannot search or mutate Sakura's memories.
  await core.action('memoryProfile', { room: pi.id, role: 'assistant' });
  const piChat = core.state().chats.find((c) => c.room === pi.id);
  const sakuraMemId = surviving.find((m) => /coffee/i.test(m.content)).id;
  step = 0;
  script = (body) => {
    step++;
    if (step === 1) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_iso_search',
                  type: 'function',
                  function: { name: 'memory_search', arguments: JSON.stringify({ query: 'coffee' }) },
                },
                {
                  id: 'call_iso_del',
                  type: 'function',
                  function: { name: 'memory_delete', arguments: JSON.stringify({ id: sakuraMemId }) },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    const toolMsgs = body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
    assert.equal(toolMsgs[0].count, 0);
    assert.match(toolMsgs[1].error, /not found/i);
    return Response.json({
      choices: [{ message: { content: 'I do not have any coffee memories.' }, finish_reason: 'stop' }],
    });
  };
  await core.action('generate', {
    chat: piChat.id,
    leaf: core.thread(piChat.id).chat.leaf,
    mode: 'send',
    text: 'Check my coffee memory.',
    profile,
  });
  await waitForJob(core, piChat.id);
  assert.equal(core.memories(sakura.id).length, 2);

  // 7. Owner edits and deletes affect subsequent searches immediately.
  const reviewed = () => core.memories(sakura.id).find(m => m.id === sakuraMemId).updatedAt;
  await core.action('memoryUpdate', {
    expectedUpdated: reviewed(),
    room: sakura.id,
    id: sakuraMemId,
    content: 'Switched to decaf matcha latte',
  });
  step = 0;
  script = (body) => {
    step++;
    if (step === 1) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_search_matcha',
                  type: 'function',
                  function: { name: 'memory_search', arguments: JSON.stringify({ query: 'matcha' }) },
                },
                {
                  id: 'call_search_old',
                  type: 'function',
                  function: { name: 'memory_search', arguments: JSON.stringify({ query: 'Ethiopian' }) },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    const toolMsgs = body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
    assert.equal(toolMsgs[0].count, 1);
    assert.match(toolMsgs[0].memories[0].content, /matcha latte/);
    assert.equal(toolMsgs[1].count, 0);
    return Response.json({
      choices: [{ message: { content: 'Decaf matcha latte now!' }, finish_reason: 'stop' }],
    });
  };
  await core.action('generate', {
    chat: chat2.chat,
    leaf: core.thread(chat2.chat).chat.leaf,
    mode: 'send',
    text: 'Check updated drink.',
    profile,
  });
  await waitForJob(core, chat2.chat);

  await core.action('memoryDelete', { expectedUpdated: reviewed(), room: sakura.id, id: sakuraMemId });
  assert.equal(core.memories(sakura.id).length, 1);
});

test('providers rejecting tools fall back cleanly and models without tools capability omit tools', async (t) => {
  let calls = 0;
  const { core } = makeCore(t, async (url, opts) => {
    if (url.endsWith('/models')) {
      return Response.json({
        data: [
          { id: 'rejects-tools' },
          { id: 'no-tools-cap', supported_parameters: ['temperature', 'top_p'] },
        ],
      });
    }
    if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
    const body = JSON.parse(opts.body);
    calls++;
    if (body.model === 'rejects-tools' && body.tools) {
      return new Response('tools are not supported by this endpoint', { status: 400 });
    }
    assert.equal(body.tools, undefined);
    return Response.json({ choices: [{ message: { content: 'Fallback ok.' }, finish_reason: 'stop' }] });
  });
  const room = core.state().rooms[0];
  await core.action('memoryProfile', { room: room.id, role: 'assistant' });
  const conn = await connect(core);
  const chat = core.state().chats.find((c) => c.room === room.id);

  const inspect = (model) => core.action('inspect', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    text: 'Hi',
    profile: { model, connection: conn.connection, context: 16384, reserve: 512 },
  });
  const toolsDraft = await inspect('rejects-tools');
  const noToolsDraft = await inspect('no-tools-cap');
  assert.ok(toolsDraft.toolTokens > 0);
  assert.equal(noToolsDraft.toolTokens, undefined);
  assert.ok(noToolsDraft.omissions.some((s) => s.includes('Memory tools omitted')));
  assert.ok(noToolsDraft.input < toolsDraft.input);

  // 1. Model rejecting tools via HTTP 400 retries without tools and notes it in Inspect.
  const g1 = await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Hi',
    profile: {
      connection: conn.connection,
      provider: 'compatible',
      model: 'rejects-tools',
      context: 16384,
      reserve: 512,
      params: {},
    },
  });
  await waitForJob(core, chat.id);
  assert.equal(calls, 2);
  const r1 = await core.action('inspect', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    job: g1.job,
  });
  assert.ok(r1.omissions.some((o) => /not accepted/i.test(o)));

  // 2. Model whose catalog omits 'tools' never sends tools and explains omission.
  calls = 0;
  const g2 = await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Hi again',
    profile: {
      connection: conn.connection,
      provider: 'compatible',
      model: 'no-tools-cap',
      context: 16384,
      reserve: 512,
      params: {},
    },
  });
  await waitForJob(core, chat.id);
  assert.equal(calls, 1);
  const r2 = await core.action('inspect', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    job: g2.job,
  });
  assert.ok(r2.omissions.some((o) => /does not report tool support/i.test(o)));
});
