import test from 'node:test';
import { summarySource } from '../server/context.mjs';
import { budgetStatus } from '../server/prompt.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCore } from '../server/core.mjs';
import { app } from '../server/index.mjs';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const reply = (s) =>
  Response.json({ choices: [{ message: { content: s } }], usage: { completion_tokens: 5 } });
async function setup(t, generate, options = {}) {
  const requests = [];
  const core = createCore(options.file || ':memory:', {
    changed: options.changed,
    fetcher: async (url, init) => {
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'model-1' }] });
      requests.push({ url, body: JSON.parse(init.body) });
      return generate(init, requests.length);
    },
  });
  if (!options.manualClose) t.after(() => core.close());
  const { connection, model } = await core.action('connect', {
    name: 'Local',
    url: 'http://example.invalid',
    key: 'private-test-string',
  });
  const chat = core.state().chats.find((c) => c.room === core.state().rooms[0].id).id;
  const profile = {
    connection,
    model,
    context: 32000,
    reserve: 1024,
    params: { temperature: 0.44, max_tokens: 1024 },
  };
  async function send(input = {}) {
    const { job } = await core.action('generate', {
      profile,
      mode: 'send',
      chat,
      leaf: core.thread(chat).chat.leaf,
      text: 'Coffee?',
      ...input,
    });
    return job;
  }
  async function done() {
    for (let i = 0; i < 100; i++) {
      const job = core.state().jobs.find((j) => j.chat === chat);
      if (job?.status !== 'running') return job;
      await sleep(5);
    }
    throw Error('Job timed out');
  }
  return { core, requests, chat, send, done, profile };
}
test('imports a linear chat into a new room and appends to an existing room by name', async (t) => {
  const core = createCore(':memory:', { starters: [] });
  t.after(() => core.close());
  const first = await core.action('importChat', {
    card: { name: 'Mira', description: 'Test card', first_mes: 'Hello.' },
    title: 'Imported',
    persona: 'Sam',
    note: 'Keep it short.',
    system: 'Stay in character.',
    depth: 2,
    messages: [
      { role: 'user', content: 'Hi', at: 1000 },
      { role: 'assistant', content: 'Hello there', thought: 'wave', model: 'test-model', at: 2000 },
    ],
  });
  const thread = core.thread(first.chat);
  assert.equal(thread.chat.title, 'Imported');
  assert.equal(thread.chat.persona, 'Sam');
  assert.equal(thread.chat.note, 'Keep it short.');
  assert.equal(thread.chat.system, 'Stay in character.');
  assert.equal(thread.chat.depth, 2);
  assert.deepEqual(
    thread.turns.map((turn) => [turn.role, turn.content, turn.at]),
    [
      ['user', 'Hi', 1000],
      ['assistant', 'Hello there', 2000],
    ],
  );
  assert.equal(thread.turns[1].thought, 'wave');
  assert.equal(thread.chat.leaf, thread.turns[1].id);
  assert.equal(core.state().rooms.length, 1);

  const second = await core.action('importChat', {
    room: 'mira',
    messages: [{ role: 'user', content: 'Again' }],
  });
  assert.equal(second.room, first.room);
  assert.equal(core.thread(second.chat).chat.title, 'Imported chat');
  assert.equal(core.state().chats.length, 2);

  await assert.rejects(
    core.action('importChat', { room: 'missing', messages: [{ role: 'user', content: 'Hi' }] }),
    /Room not found/,
  );
  await assert.rejects(
    core.action('importChat', { card: { name: 'Mira' }, messages: [] }),
    /1 to 10,000 messages/,
  );
});
function inspectedMessages(report) {
  return report.messages.map(({ role, parts }) => ({
    role,
    content: parts.map((p) => p.text).join('\n\n'),
  }));
}
test('draft inspection matches the request without sending, saving or publishing the draft', async (t) => {
  const changes = [];
  const { core, chat, profile, requests, send, done } = await setup(t, () => reply('Hello'), {
    changed: (...event) => changes.push(event),
  });
  profile.pre = 'Global instruction.';
  profile.system = 'Stay in character.';
  profile.post = 'Remember {{user}}.';
  await core.action('context', {
    chat,
    persona: 'Kai',
    personaBio: 'A pilot',
    system: 'Outside',
    note: 'Fog',
    depth: 1,
  });
  await core.action('plan-comment', { operation: 'add', topic: 'prompt', body: 'Private feedback' });
  const before = core.thread(chat);
  const state = core.state();
  changes.length = 0;
  const input = { chat, profile, leaf: before.chat.leaf, text: '  Coffee?  ' };
  const preview = await core.action('inspect', input);
  assert.deepEqual(core.thread(chat), before);
  assert.deepEqual(core.state(), state);
  assert.deepEqual(changes, []);
  assert.deepEqual(requests, []);
  assert.doesNotMatch(JSON.stringify(preview), /private-test-string|Private feedback|example.invalid/);
  assert.equal(
    preview.input,
    preview.messages.reduce((n, m) => n + m.tokens, 0) + (preview.toolTokens || 0),
  );
  assert.equal(preview.reserve, 1024);
  assert.deepEqual(
    inspectedMessages(preview)
      .slice(-3)
      .map((m) => m.content),
    ['Fog', 'Coffee?', 'Remember Kai.'],
  );
  assert.match(inspectedMessages(preview)[0].content, /About Kai: A pilot/);
  assert.match(inspectedMessages(preview)[0].content, /^Global instruction\.\n\nStay in character\./);
  await send(input);
  await done();
  assert.deepEqual(inspectedMessages(preview), requests[0].body.messages);
  assert.equal(core.thread(chat).runs[0].input, preview.input);
  await assert.rejects(core.action('inspect', input), /changed/);
});
test('the inspector reserves the reply, explains trimming and exposes an oversized draft', async (t) => {
  const { core, chat, send, done, requests, profile } = await setup(t, () => reply('More?'));
  await send();
  await done();
  const before = core.thread(chat);
  const draft = { chat, leaf: before.chat.leaf, text: 'Another cup', profile };
  const { messages, toolTokens = 0 } = await core.action('inspect', draft);
  profile.context = profile.reserve + toolTokens + messages[0].tokens + messages.at(-1).tokens;
  const fits = await core.action('inspect', draft);
  assert.equal(fits.trimmed, 3);
  assert.equal(budgetStatus(fits).warning, 'trim');
  assert.deepEqual(fits.messages, [messages[0], messages.at(-1)]);
  assert.match(fits.omissions.join(' '), /#1–3 omitted/);
  assert.equal(fits.input + fits.reserve, profile.context);
  profile.context--;
  const over = await core.action('inspect', draft);
  assert.equal(budgetStatus(over).warning, 'over');
  assert.equal(over.input + over.reserve, profile.context + 1);
  await assert.rejects(send(draft), /Increase context/);
  assert.deepEqual(core.thread(chat), before);
  assert.equal(requests.length, 1);
  profile.context++;
  await send(draft);
  await done();
  assert.deepEqual(inspectedMessages(fits), requests[1].body.messages);
});
test('inspection explains active lore without returning unmatched or disabled content', async (t) => {
  const { core, chat, profile } = await setup(t, () => reply('Hello'));
  const { room, leaf } = core.thread(chat).chat;
  const entries = [
    { keys: [], constant: true, content: 'Always' },
    { keys: ['coffee'], content: 'Coffee for {{user}}' },
    { keys: ['teapot'], content: 'Unmatched text' },
    { keys: [], enabled: false, constant: true, content: 'Disabled text' },
  ];
  await core.action('saveCard', {
    room,
    version: 2,
    fields: { name: 'Sakura', character_book: { entries } },
  });
  const report = await core.action('inspect', { chat, leaf, profile, text: 'COFFEE' });
  const lore = report.messages[0].parts.filter((p) => p.source.startsWith('Lore'));
  assert.equal(lore[0].text, 'Always');
  assert.match(lore[1].source, /coffee/);
  assert.match(lore[1].text, /^Coffee for [^{]+$/);
  assert.match(report.omissions.join(' '), /1 lore entry/);
  assert.doesNotMatch(JSON.stringify(report), /Unmatched text|Disabled text/);
});
test('recent inputs stay with the original run and follow the selected path', async (t) => {
  const { core, chat, send, done, requests } = await setup(t, (_, n) => reply('Answer ' + n));
  const inspect = (job, id = chat) =>
    core.action('inspect', { chat: id, leaf: core.thread(id).chat.leaf, job });
  const first = await send();
  await done();
  const answer = core.thread(chat).chat.leaf;
  await core.action('context', { chat, persona: 'Rin', note: 'A later edit', depth: 0 });
  const guided = await send({ mode: 'guided', turn: answer, instruction: 'Whisper' });
  await done();
  assert.deepEqual(inspectedMessages(await inspect(guided)), requests[1].body.messages);
  assert.doesNotMatch(JSON.stringify(await inspect(guided)), /Answer 1/);
  await assert.rejects(inspect(first), /selected branch/);
  const correct = await send({ mode: 'correct', turn: answer, instruction: 'Speak up' });
  await done();
  assert.deepEqual(inspectedMessages(await inspect(correct)), requests[2].body.messages);
  assert.match(JSON.stringify(await inspect(correct)), /Answer 1/);
  assert.doesNotMatch(JSON.stringify(await inspect(correct)), /Whisper|Answer 2/);
  await core.action('select', { chat, turn: answer });
  const continuation = await send({ mode: 'continue', turn: answer });
  await done();
  const input = await inspect(continuation);
  assert.equal(input.mode, 'continue');
  assert.equal(
    inspectedMessages(input)
      .map((m) => m.role + ': ' + m.content)
      .join('\n\n'),
    requests[3].body.prompt,
  );
  assert.deepEqual(inspectedMessages(await inspect(first)), requests[0].body.messages);
  const other = core.state().chats.find((c) => c.id !== chat);
  await assert.rejects(inspect(first, other.id), /selected branch/);
  assert.doesNotMatch(JSON.stringify(core.thread(chat)), /Whisper|Speak up/);
  await core.action('remove', { chat, turn: answer });
  await assert.rejects(inspect(first), /selected branch/);
});
test('older prompt text expires independently of durable generation records', async (t) => {
  const { core, chat, send, done } = await setup(t, () => reply('…'));
  const first = await send();
  await done();
  const leaf = core.thread(chat).chat.leaf;
  const inspect = (job) => core.action('inspect', { chat, leaf, job });
  let last;
  for (let i = 0; i < 64; i++) {
    last = await send({ mode: 'continue', turn: leaf });
    await done();
  }
  assert.deepEqual(await inspect(first), { unavailable: true });
  assert.equal((await inspect(last)).mode, 'continue');
  assert.equal(core.thread(chat).runs.find((run) => run.id === first).output, 5);
});
test('Sakura, real persisted tree, correction vs guided generation, model settings and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-a-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, requests, chat, send, done } = await setup(t, (_, n) => reply('alternative ' + n), {
    file,
  });
  assert.equal(core.state().rooms[0].card.name, 'Sakura');
  assert.ok(core.art(core.state().rooms[0].id).length > 10000);
  assert.ok(!JSON.stringify(core.state()).includes('private-test-string'));
  await send();
  assert.equal((await done()).status, 'done');
  const turn = core.thread(chat).chat.leaf;
  await send({ mode: 'guided', turn, instruction: 'whisper' });
  await done();
  await send({ mode: 'correct', turn, instruction: 'speak up' });
  await done();
  assert.equal(requests[0].url, 'http://example.invalid/v1/chat/completions');
  assert.equal(requests[0].body.temperature, 0.44);
  assert.ok(!JSON.stringify(requests[1]).includes('alternative 1'));
  assert.ok(JSON.stringify(requests[2]).includes('alternative 1'));
  assert.equal(
    core.thread(chat).turns.filter((m) => m.parent === core.thread(chat).turns[1].id).length,
    3,
  );
  await core.action('select', { chat, turn });
  await send({ text: 'Thanks' });
  await done();
  assert.ok(!JSON.stringify(requests[3]).includes('alternative 2'));
  await send({ mode: 'continue', turn: core.thread(chat).chat.leaf });
  await done();
  assert.match(requests[4].url, /v1\/completions$/);
  assert.ok(requests[4].body.prompt.endsWith('alternative 4'));
  assert.equal(core.thread(chat).turns.at(-1).content, 'alternative 4alternative 5');
  const reopened = createCore(file);
  assert.deepEqual(core.thread(chat), reopened.thread(chat));
  const { leaf } = reopened.thread(chat).chat;
  const job = reopened.thread(chat).runs[0].id;
  assert.deepEqual(await reopened.action('inspect', { chat, leaf, job }), { unavailable: true });
  await reopened.close();
});
test('Stop before output keeps the prompt and removes only the placeholder', async (t) => {
  const { core, chat, send } = await setup(
    t,
    ({ signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  );
  const job = await send();
  const active = { chat, leaf: core.thread(chat).chat.leaf, job };
  assert.equal((await core.action('inspect', active)).messages.at(-1).parts[0].text, 'Coffee?');
  await assert.rejects(send(), /Stop/);
  await core.action('stop', { job });
  await assert.rejects(
    core.action('inspect', { chat, leaf: core.thread(chat).chat.leaf, job }),
    /selected branch/,
  );
  assert.equal(core.state().jobs[0].status, 'stopped');
  assert.equal(core.thread(chat).turns.at(-1).content, 'Coffee?');
  assert.equal(core.thread(chat).chat.leaf, core.thread(chat).turns.at(-1).id);
});
test('reopening a checkpoint keeps a partial reply or restores the prompt or branch', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-interrupted-'));
  const file = join(dir, 'live.db');
  let stream, checkpoint;
  const saved = new Promise((resolve) => (checkpoint = resolve));
  const { chat, send, core } = await setup(
    t,
    ({ signal }) =>
      new Response(
        new ReadableStream({
          start(c) {
            stream = c;
            signal.addEventListener('abort', () => c.error(signal.reason));
          },
        }),
      ),
    {
      file,
      changed: (_, event) => {
        if (event === 'delta') checkpoint();
      },
    },
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Capture an active database without calling Stop as a graceful shutdown would.
  let copy = 0;
  async function restart() {
    const snapshot = join(dir, ++copy + '.db');
    const db = new DatabaseSync(file, { readOnly: true });
    db.prepare('VACUUM INTO ?').run(snapshot);
    db.close();
    const recovered = createCore(snapshot);
    const job = recovered.state().jobs[0];
    const thread = recovered.thread(chat);
    await recovered.close();
    assert.equal(job.status, 'interrupted');
    assert.equal(thread.runs.length, core.thread(chat).runs.length);
    return thread;
  }

  await send();
  const empty = await restart();
  assert.deepEqual(
    empty.turns.map((t) => t.role),
    ['assistant', 'user'],
  );
  assert.equal(empty.chat.leaf, empty.turns.at(-1).id);
  assert.equal(empty.runs[0].target, null);
  assert.equal(empty.recovery, empty.runs[0].id);

  stream.enqueue(
    new TextEncoder().encode(
      'data: {"choices":[{"delta":{"content":"In progress","reasoning_content":"Consider"}}]}\n\n',
    ),
  );
  await saved;
  const partial = await restart();
  assert.equal(partial.recovery, partial.runs[0].id);
  assert.equal(partial.turns.at(-1).content, 'In progress');
  assert.equal(partial.turns.at(-1).thought, 'Consider');
  assert.equal(partial.chat.leaf, partial.turns.at(-1).id);

  await core.action('stop');
  await send({ mode: 'regen', turn: partial.chat.leaf });
  const reroll = await restart();
  assert.equal(reroll.recovery, undefined);
  assert.equal(reroll.chat.leaf, partial.chat.leaf);
  assert.equal(reroll.turns.length, partial.turns.length);
  await core.action('stop');
  await send({ mode: 'continue', turn: partial.chat.leaf });
  const continued = await restart();
  assert.equal(continued.recovery, continued.runs[0].id);
  assert.equal(continued.chat.leaf, partial.chat.leaf);
  assert.equal(continued.turns.at(-1).content, 'In progress');
});
test('Checkpoint SSE reasoning and partial text survive Stop', async (t) => {
  let first;
  const started = new Promise((resolve) => (first = resolve));
  const { core, chat, send } = await setup(
    t,
    ({ signal }) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              new TextEncoder().encode(
                'data: {"choices":[{"delta":{"reasoning_content":"thinking","content":"partial"}}]}\r\n\r\n',
              ),
            );
            signal.addEventListener('abort', () => c.error(signal.reason));
          },
        }),
      ),
    {
      changed: (_, event) => {
        if (event === 'delta') first();
      },
    },
  );
  const job = await send();
  await started;
  assert.equal(core.thread(chat).turns.at(-1).thought, 'thinking');
  const request = { chat, leaf: core.thread(chat).chat.leaf, job };
  const original = await core.action('inspect', request);
  await core.action('stop');
  assert.deepEqual(await core.action('inspect', request), original);
  assert.equal(core.thread(chat).turns.at(-1).content, 'partial');
  assert.equal(core.state().jobs[0].status, 'stopped');
});
test('Broken stream is reported, retry uses the same user message, stale leaves and cross-room changes rejected', async (t) => {
  const { core, chat, send, done } = await setup(t, (_, n) =>
    n === 1 ? new Response('data: ') : reply('Ok'),
  );
  const old = core.thread(chat).chat.leaf;
  await send();
  assert.equal((await done()).status, 'failed');
  await send({ mode: 'retry', turn: core.thread(chat).chat.leaf });
  assert.equal((await done()).status, 'done');
  assert.equal(core.thread(chat).turns.filter((t) => t.role === 'user').length, 1);
  await assert.rejects(send({ leaf: old }), /changed/);
  const other = await core.action('room', { name: 'Elsewhere' });
  await assert.rejects(core.action('select', { chat: other.chat, turn: old }), /not found/);
});
test('Event stream and stateful canvas are served by the standalone HTTP handler', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-a-http-'));
  const service = app({ directory });
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const req = { method: 'GET', url: '/api/events' };
  const events = [];
  const stream = Object.assign(new EventEmitter(), {
    writeHead() {},
    write(text) {
      events.push(text);
    },
    setHeader() {},
  });
  await service.handle(req, stream);
  t.after(() => stream.emit('close'));
  const { chat } = await service.core.action('room', {
    name: 'Game',
    greeting: '```html\n<button>play</button>\n```',
  });
  assert.ok(events.some((e) => e.includes(chat)));
  stream.emit('close');
  const turn = service.core.thread(chat).chat.leaf;
  await service.core.action('game', { chat, turn, state: { hp: 5 } });
  const res = {
    setHeader() {},
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
  await service.handle({ method: 'GET', url: '/canvas?id=' + turn }, res);
  assert.equal(res.status, 200);
  assert.match(res.headers['Content-Security-Policy'], /sandbox allow-scripts/);
  assert.match(res.body, /"hp":5/);
  assert.match(res.body, /<button>play/);
});
test('canvas saves stay on their branch and out of thread data, Inspect and provider input', async (t) => {
  const { core, chat, send, done, requests, profile } = await setup(t, (_, n) =>
    n === 1 ? reply('```html\n<p>Ready</p>\n```') : reply('OK'),
  );
  await send();
  await done();
  const turn = core.thread(chat).chat.leaf;
  const original = { score: 7, note: 'private-original' };
  const updated = { score: 9, note: 'private-fork' };
  await core.action('game', { turn, chat, state: original });
  await core.action('branch', { turn, chat });
  const alternate = core.thread(chat).chat.leaf;
  assert.notEqual(alternate, turn);
  assert.deepEqual(JSON.parse(core.canvas(alternate).state), original);
  await core.action('game', { turn: alternate, chat, state: updated });
  assert.deepEqual(JSON.parse(core.canvas(turn).state), original);
  assert.deepEqual(JSON.parse(core.canvas(alternate).state), updated);

  const inspect = (args) =>
    core.action('inspect', { chat, leaf: core.thread(chat).chat.leaf, profile, ...args });
  const assertPrivate = (value) =>
    assert.doesNotMatch(JSON.stringify(value), /private-original|private-fork|Game state:|<p>Ready/);
  const text = 'How did I do?';
  const preview = await inspect({ text });
  assertPrivate(preview);
  const job = await send({ text });
  await done();
  const request = requests.at(-1).body;
  assertPrivate(request);
  assert.equal(request.messages.at(-2).content, '[Interactive HTML canvas]');
  assert.deepEqual(inspectedMessages(preview), request.messages);
  assertPrivate(await inspect({ job }));

  await send({ mode: 'continue', turn: alternate });
  await done();
  assert.match(requests.at(-1).body.prompt, /Interactive HTML canvas/);
  assertPrivate(requests.at(-1).body);
  assert.ok(core.thread(chat).turns.every((message) => !('state' in message)));
});

test('OpenBloom import preserves Sakura, edits and chat IDs across restarts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-rooms-'));
  const file = join(dir, 'bloom.db');
  let db = createCore(file);
  t.after(async () => {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const {
    rooms: [sakura],
    chats: [chat],
  } = db.state();
  const before = db.thread(chat.id);
  const entries = [
    { source: 'sakura', card: { name: 'Ignored duplicate' } },
    { source: 'second', card: { name: 'Other', first_mes: 'Morning' }, live: '<p>Scene</p>' },
  ];
  assert.equal(db.importProfiles(entries), 1);
  const room = db.state().rooms[2];
  await db.action('card', { room: room.id, name: 'Edited locally' });
  await db.close();
  db = createCore(file);
  assert.equal(db.importProfiles(entries), 0);
  const state = db.state();
  assert.equal(state.rooms.length, 3);
  assert.equal(state.chats.length, 3);
  assert.equal(state.rooms[2].card.name, 'Edited locally');
  assert.equal(db.wallpaper(room.id), entries[1].live);
  assert.ok(db.art(sakura.id).length > 10000);
  assert.deepEqual(db.thread(chat.id), before);
  assert.throws(() =>
    db.importProfiles([
      { source: 'other', card: { name: 'New' } },
      { source: 'broken', card: {} },
    ]),
  );
  assert.equal(db.state().rooms.length, 3);
});
test('Chat context and attached images follow their thread and survive a branch', async (t) => {
  const { core, chat, send, done, requests, profile } = await setup(t, () => reply('I see it.'));
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await core.action('context', {
    chat,
    persona: 'Kai',
    note: 'Fog',
    depth: 1,
    system: 'In the mountains',
  });
  const draft = { chat, leaf: core.thread(chat).chat.leaf, profile, text: 'Where am I?' };
  const preview = await core.action('inspect', { ...draft, image: true });
  const job = await send({ ...draft, image });
  await done();
  const messages = requests[0].body.messages;
  assert.match(messages[0].content, /In the mountains/);
  assert.equal(messages.at(-2).content, 'Fog');
  assert.equal(messages.at(-1).content[1].image_url.url, image);
  const user = core.thread(chat).turns.find((m) => m.role === 'user');
  assert.equal(user.picture, 1);
  const leaf = core.thread(chat).chat.leaf;
  const input = await core.action('inspect', { chat, leaf, job });
  assert.equal(input.messages.at(-1).image, user.id);
  assert.equal(input.input, preview.input);
  assert.doesNotMatch(JSON.stringify(input), /base64/);
  const continuation = await send({ mode: 'continue', turn: leaf });
  await done();
  const raw = await core.action('inspect', { chat, leaf, job: continuation });
  assert.match(raw.omissions.join(' '), /Image .* omitted/);
  assert.ok(raw.messages.every((m) => !m.image));
  await core.action('branch', { chat, turn: user.id });
  assert.deepEqual(core.picture(core.thread(chat).chat.leaf), core.picture(user.id));
  await assert.rejects(send({ image: 'data:image/png;base64,QQ==' }), /valid image/);
});
test('Restoring a card is versioned and saved personas copy into one chat', async (t) => {
  const { core, chat, send, done, requests } = await setup(t, () => reply('Welcome.'));
  const room = core.state().rooms[0].id;
  await core.action('card', { room, name: 'Edited', tags: ['Coffee'] });
  const [version] = core.versions(room);
  await core.action('restoreCard', { room, version: version.id });
  assert.equal(core.state().rooms[0].card.name, 'Sakura');
  assert.equal(core.versions(room)[0].name, 'Edited');
  const { id } = await core.action('persona', { name: 'June', description: 'A traveling scholar' });
  await core.action('context', {
    chat,
    persona: 'June',
    personaBio: core.state().personas[0].description,
  });
  await core.action('deletePersona', { id });
  await send();
  await done();
  assert.match(requests[0].body.messages[0].content, /traveling scholar/);
  assert.equal(core.thread((await core.action('new', { room })).chat).chat.personaBio, null);
});
test('Generation history survives disconnect, continuation, fork, delete and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-metrics-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, chat, send, done, requests } = await setup(
    t,
    async (_, n) => {
      await sleep(12);
      if (n === 1)
        return new Response(
          'data: {"model":"routed","choices":[{"delta":{"content":"One"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":44,"completion_tokens":8}}\n\ndata: [DONE]\n\n',
        );
      return Response.json({ choices: [{ text: ' two' }] });
    },
    { file },
  );
  await send();
  await done();
  assert.equal(requests[0].body.stream_options.include_usage, true);
  const turn = core.thread(chat).chat.leaf;
  await send({ mode: 'continue', turn });
  await done();
  await core.action('branch', { chat, turn });
  await core.action('remove', { chat, turn });
  await core.action('disconnect', { id: core.state().connections[0].id });
  const reopened = createCore(file);
  const { runs } = reopened.thread(chat);
  assert.equal(runs.length, 2);
  const exact = runs.find((r) => r.reported === 'routed'),
    estimate = runs.find((r) => r.mode === 'continue');
  assert.equal(exact.input, 44);
  assert.equal(exact.output, 8);
  assert.equal(exact.model, 'model-1');
  assert.equal(exact.estimatedOutput, 0);
  assert.equal(exact.provider, 'Local');
  assert.ok(exact.firstMs >= 1);
  assert.equal(estimate.estimatedOutput, 1);
  assert.equal(estimate.output, 2);
  assert.equal(reopened.state().connections.length, 0);
  assert.ok(reopened.state().modelStats.find((m) => m.model === 'routed').speed > 0);
  await reopened.close();
});
test('Wallpaper override is scoped and reversible', async (t) => {
  const { core } = await setup(t, () => reply('ok'));
  const [sakura, pi] = core.state().rooms;
  assert.deepEqual(
    core.state().rooms.map((r) => r.card.name),
    ['Sakura', 'Pi'],
  );
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const original = core.wallpaper(sakura.id);
  await core.action('wallpaper', { room: sakura.id, view: 'mobile', image });
  assert.equal(core.background(sakura.id, 'mobile').mime, 'image/png');
  assert.equal(core.background(pi.id, 'mobile'), undefined);
  assert.equal(core.background(sakura.id, 'desktop'), undefined);
  await core.action('wallpaper', { room: sakura.id, view: 'mobile', image: null });
  assert.equal(core.state().wallpapers.length, 0);
  assert.equal(core.wallpaper(sakura.id), original);
});
test('V2 and V3 edits preserve unknown data, lore, greetings, metadata and previous revisions', async (t) => {
  const { core } = await setup(t, () => reply('ok'));
  const original = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    extra: 'keep',
    data: {
      name: 'Luna',
      extraField: 123,
      extensions: { custom: { enabled: true } },
      character_book: {
        extensions: {},
        entries: [
          {
            id: 0,
            keys: ['door'],
            content: 'It opens.',
            enabled: true,
            extensions: { a: 1 },
            insertion_order: 1,
            custom: true,
          },
        ],
      },
    },
  };
  const { room } = await core.action('import', Buffer.from(JSON.stringify(original)));
  await core.action('saveCard', {
    room,
    version: 2,
    fields: { alternate_greetings: ['Hello', 'Welcome'], creator: 'Someone' },
  });
  const v2 = JSON.parse(core.exportCard(room));
  assert.equal(v2.spec, 'chara_card_v2');
  assert.deepEqual(v2.data.alternate_greetings, ['Hello', 'Welcome']);
  const fields = {
    nickname: 'L',
    group_only_greetings: ['Hi everyone'],
    assets: [{ name: 'main', type: 'icon', ext: 'png', uri: 'ccdefault:' }],
    source: ['source'],
    creation_date: 1000,
    modification_date: 1001,
    creator_notes_multilingual: { es: 'Hola' },
    tags: ['a,b'],
  };
  await core.action('saveCard', { room, version: 3, fields });
  const v3 = JSON.parse(core.exportCard(room));
  assert.equal(v3.spec, 'chara_card_v3');
  assert.equal(v3.spec_version, '3.0');
  assert.equal(v3.extra, 'keep');
  assert.equal(v3.data.extraField, 123);
  assert.deepEqual(v3.data.extensions, original.data.extensions);
  assert.deepEqual(v3.data.character_book.entries[0], {
    ...original.data.character_book.entries[0],
    use_regex: false,
  });
  for (const k of Object.keys(fields)) assert.deepEqual(v3.data[k], fields[k]);
  await assert.rejects(
    core.action('saveCard', {
      room,
      version: 3,
      fields: { character_book: { entries: [{ keys: 23 }] } },
    }),
    /lore entry/,
  );
  assert.equal(core.versions(room).length, 2);
  await core.action('restoreCard', { room, version: core.versions(room)[0].id });
  assert.deepEqual(JSON.parse(core.exportCard(room)), v2);
  const created = await core.action('saveCard', { version: 3, fields: { name: 'New' } });
  assert.deepEqual(JSON.parse(core.exportCard(created.room)).data.group_only_greetings, []);
});
test('PNG export replaces older embedded character metadata', async () => {
  const { encodeCardPng, parseCard } = await import('../server/cards.mjs');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const old = encodeCardPng(png, { spec: 'chara_card_v3', data: { name: 'Original' } });
  const next = { spec: 'chara_card_v2', data: { name: 'After 🌸' } };
  const edited = encodeCardPng(old, next);
  assert.deepEqual(parseCard(edited).card, next);
  assert.equal(edited.includes('ccv3'), false);
});

test('Legacy usage is recovered only when one generation owns the saved stats', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, chat, send, done } = await setup(t, () => reply('Answer'), { file });
  await send();
  await done();
  await send({ text: 'second' });
  await done();
  await send({ mode: 'continue', turn: core.thread(chat).chat.leaf });
  await done();
  const old = new DatabaseSync(file);
  old.exec('PRAGMA user_version=0; DROP VIEW runs; DROP TABLE metrics;');
  old.close();
  const migrated = createCore(file);
  const runs = migrated.thread(chat).runs;
  assert.equal(runs.length, 3);
  assert.equal(runs.filter((r) => r.output === 5).length, 1);
  assert.equal(runs.filter((r) => r.output === null).length, 2);
  assert.equal(migrated.state().modelStats[0].output, 5);
  await migrated.close();
});
test('Servers rejecting usage options fall back to one accepted generation', async (t) => {
  const { core, requests, chat, send, done } = await setup(t, (_, n) =>
    n === 1
      ? new Response('stream_options unsupported', { status: 422 })
      : Response.json({ choices: [{ message: { content: 'fallback' } }] }),
  );
  await send();
  await done();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.stream_options, undefined);
  const { runs } = core.thread(chat);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].estimatedOutput, 1);
});

test('a fork inherits context once, including when editing an earlier user turn', async (t) => {
  const { core, chat, send, done, profile, requests } = await setup(t, () => reply('Answer'));
  const current = () => core.thread(chat).chat;
  const action = (name, input) => core.action(name, { chat, ...input });
  await send({ text: 'Tell me about baseball.' });
  await done();
  const answer = current().leaf;
  const user = core.thread(chat).turns.find((turn) => turn.role === 'user');
  const first = {
    persona: 'Alex',
    personaBio: 'Fan',
    system: 'Original setting',
    note: 'At home',
    depth: 1,
  };
  await action('context', first);
  const version = current().contextId;
  await action('branch', { turn: answer });
  const alternate = current().leaf;
  assert.equal(current().contextId, version);
  await action('context', { ...first, note: 'At court', system: 'Second setting', contextId: version });
  await assert.rejects(action('context', { ...first, contextId: version }), /settings changed/);
  await assert.rejects(action('edit', { leaf: answer, turn: user.id, text: 'Stale' }), /changed/);
  const count = core.thread(chat).turns.length;
  const edit = await action('edit', { turn: user.id, text: 'Tell me about basketball.' });
  assert.equal(current().system, 'Second setting');
  assert.equal(edit.id, user.id);
  assert.equal(current().leaf, alternate);
  assert.equal(core.thread(chat).turns.length, count);
  assert.equal(requests.length, 1);
  await send({ mode: 'regen', turn: alternate });
  await done();
  assert.match(JSON.stringify(requests.at(-1).body), /basketball/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).body), /baseball|Original setting/);
  await action('select', { turn: answer });
  assert.equal(current().contextId, version);
  const preview = await action('inspect', { profile, leaf: answer });
  assert.match(JSON.stringify(preview), /baseball/);
  assert.doesNotMatch(JSON.stringify(preview), /basketball|At court|Second setting/);
  await action('select', { turn: alternate });
  assert.equal(current().note, 'At court');
  assert.equal(current().personaBio, 'Fan');
});

test('continuing a shared reply preserves its descendants and rolls back empty continuations', async (t) => {
  const { core, chat, send, done } = await setup(t, (_, n) => reply(n === 3 ? '' : 'Part ' + n));
  const current = () => core.thread(chat);
  await send();
  await done();
  const source = current().chat.leaf;
  await send();
  await done();
  const before = current();
  await send({ mode: 'continue', turn: source });
  assert.equal((await done()).status, 'failed');
  assert.deepEqual(current().turns, before.turns);
  assert.equal(current().chat.leaf, before.chat.leaf);
  await send({ mode: 'continue', turn: source });
  await done();
  const final = current();
  assert.deepEqual(final.turns.slice(0, -1), before.turns);
  assert.equal(final.turns.at(-1).content, 'Part 1Part 4');
  assert.equal(final.turns.at(-1).parent, before.turns.find((t) => t.id === source).parent);
  assert.equal(final.chat.leaf, final.turns.at(-1).id);
});

test('generation settings are translated per request, bounded to sampler fields and survive disconnect', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, chat, profile, requests, send, done } = await setup(t, () => reply('A'), { file });
  await core.action('provider', { id: profile.connection, provider: 'openrouter' });
  profile.provider = 'openrouter';
  profile.params = { temperature: 0.17, reasoning_budget: 800, api_key: 'omit-this', top_k: 12 };
  profile.pre = 'private instructions';
  const first = await send();
  await done();
  profile.params.temperature = 0.94;
  profile.reserve = 500;
  profile.context = 12000;
  const second = await send({ mode: 'continue', turn: core.thread(chat).chat.leaf });
  await done();
  await core.action('disconnect', { id: profile.connection });
  const reopened = createCore(file);
  t.after(() => reopened.close());
  const { runs } = reopened.thread(chat);
  for (const [index, id] of [first, second].entries()) {
    const settings = runs.find((r) => r.id === id).settings;
    const { model, stream, stream_options, prompt, messages, tools, tool_choice, ...params } = requests[index].body;
    assert.deepEqual(settings.params, params);
    assert.equal(settings.context, index ? 12000 : 32000);
    assert.equal(settings.reserve, index ? 500 : 1024);
    assert.equal(settings.provider, 'openrouter');
    assert.doesNotMatch(JSON.stringify(settings), /private-test-string|omit-this|private instructions/);
  }
});

test('restore makes an independent tree including context, attachments and historical runs without billing twice', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-tree-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, chat, send, done } = await setup(t, () => reply('```html\n<p>Play</p>\n```'), { file });
  await core.action('context', { chat, persona: 'Player', note: 'Original' });
  await send({ image: 'data:image/png;base64,iVBORw0KGgo=' });
  await done();
  const leaf = core.thread(chat).chat.leaf;
  await core.action('game', { chat, turn: leaf, state: { score: 5 } });
  await core.action('branch', { chat, turn: leaf });
  await core.action('context', { chat, persona: 'Player', note: 'Fork' });
  const fork = core.thread(chat).chat.leaf;
  await core.action('game', { chat, turn: fork, state: { score: 7 } });
  const original = core.thread(chat);
  const stats = core.state().modelStats;
  const { id } = await core.action('backupTree', { chat });
  await core.action('remove', { chat, turn: leaf });
  const reopened = createCore(file);
  t.after(() => reopened.close());
  const other = reopened.state().chats.find((c) => c.id !== chat);
  await assert.rejects(reopened.action('restoreTree', { chat: other.id, id }), /not found/);
  const { chat: copy } = await reopened.action('restoreTree', { chat, id });
  const restored = reopened.thread(copy);
  assert.notEqual(copy, chat);
  assert.equal(restored.chat.note, 'Fork');
  assert.equal(restored.turns.length, original.turns.length);
  assert.equal(restored.runs[0].archived, true);
  assert.deepEqual(restored.runs[0].settings, original.runs[0].settings);
  assert.deepEqual(reopened.state().modelStats, stats);
  assert.deepEqual(reopened.picture(restored.turns[1].id), core.picture(original.turns[1].id));
  assert.equal(reopened.canvas(restored.chat.leaf).state, '{"score":7}');
  await reopened.action('select', { chat: copy, turn: restored.runs[0].target });
  assert.equal(reopened.thread(copy).chat.note, 'Original');
  assert.equal(reopened.canvas(restored.runs[0].target).state, '{"score":5}');
  await reopened.action('removeBackup', { chat, id });
  assert.equal(reopened.thread(chat).backups.length, 0);
  assert.equal(reopened.thread(chat).turns.length, original.turns.length - 1);
  assert.equal(reopened.thread(copy).turns.length, original.turns.length);
});

test('legacy chat settings remain the baseline when a single branch is changed and restored', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const original = createCore(file);
  const { id: chat, leaf } = original.state().chats[0];
  await original.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE chats SET persona=?,note=? WHERE id=?').run('Rin', 'Home', chat);
  db.prepare('INSERT INTO instructions VALUES(?,?,?)').run(chat, 'Legacy instruction', 2);
  db.prepare('INSERT INTO persona_details VALUES(?,?)').run(chat, 'Legacy persona');
  db.close();

  const core = createCore(file);
  t.after(() => core.close());
  await core.action('branch', { chat, turn: leaf });
  await core.action('context', { chat, persona: 'Rin', note: 'Elsewhere', system: 'New instruction' });
  const backup = await core.action('backupTree', { chat });
  const restored = await core.action('restoreTree', { chat, id: backup.id });
  const { turns, chat: active } = core.thread(restored.chat);
  assert.equal(active.note, 'Elsewhere');
  assert.equal(active.personaBio, 'Legacy persona');
  await core.action('select', { chat: restored.chat, turn: turns[0].id });
  const previous = core.thread(restored.chat).chat;
  assert.equal(previous.system, 'Legacy instruction');
  assert.equal(previous.note, 'Home');
  assert.equal(previous.depth, 2);
  assert.equal(previous.personaBio, 'Legacy persona');
});

test('context edits change the exact provider input and lore, not the transcript, sibling or past input', async (t) => {
  const updates = [];
  const { core, chat, profile, requests, send, done } = await setup(t, () => reply('Original answer'), {
    changed: (...args) => updates.push(args),
  });
  const current = () => core.thread(chat);
  const { room } = current().chat;
  await core.action('saveCard', {
    room,
    version: 2,
    fields: {
      name: 'Sakura',
      character_book: {
        entries: [
          { keys: ['baseball'], content: 'Use a bat.' },
          { keys: ['basketball'], content: 'Use a hoop.' },
        ],
      },
    },
  });
  const job = await send({ text: 'Tell me about baseball.' });
  await done();
  const original = current().chat.leaf;
  const past = await core.action('inspect', { chat, leaf: original, job });
  const shared = current().turns[1].id;
  await core.action('branch', { chat, turn: original });
  const before = current();
  const { leaf, contextId } = before.chat;
  const edits = {
    [shared]: {
      text: 'Tell me about basketball.',
      insert: { role: 'system', position: 'before', text: 'For a beginner.' },
    },
    [leaf]: { excluded: true },
  };
  const command = { chat, leaf, contextId, edits };
  updates.length = 0;
  const preview = await core.action('inspect', { ...command, profile, text: 'Continue.' });
  assert.deepEqual(before, current());
  assert.equal(updates.length, 0);
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(preview), /Use a hoop/);
  assert.doesNotMatch(JSON.stringify(preview), /baseball|Use a bat|Original answer/);
  assert.deepEqual(inspectedMessages(preview).slice(-3), [
    { role: 'system', content: 'For a beginner.' },
    { role: 'user', content: 'Tell me about basketball.' },
    { role: 'user', content: 'Continue.' },
  ]);
  await core.action('contextEdits', command);
  await assert.rejects(core.action('contextEdits', command), /branch changed/);
  await assert.rejects(core.action('inspect', { ...command, profile }), /branch changed/);
  await assert.rejects(send({ mode: 'continue', turn: leaf }), /Include/);
  assert.deepEqual(current().turns, before.turns);
  await send({ text: 'Continue.' });
  await done();
  assert.deepEqual(requests[1].body.messages, inspectedMessages(preview));
  await core.action('context', { chat, persona: 'Alice', note: 'After edits' });
  assert.deepEqual(current().chat.edits, edits);
  await core.action('select', { chat, turn: original });
  assert.deepEqual(await core.action('inspect', { chat, leaf: original, job }), past);
  assert.match(JSON.stringify(past), /Use a bat/);
  const sibling = await core.action('inspect', { chat, leaf: original, profile });
  assert.match(JSON.stringify(sibling), /baseball/);
  assert.doesNotMatch(JSON.stringify(sibling), /basketball|beginner/);
  await assert.rejects(
    core.action('contextEdits', { ...command, leaf: original, contextId: current().chat.contextId }),
    /on this branch/,
  );
});

test('context follows copied turns and backup restore, drops obsolete references and survives a restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-overrides-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = join(dir, 'database');
  const { core, chat, send, done, profile, requests } = await setup(t, () => reply('Initial'), {
    file,
  });
  await send();
  await done();
  const {
    turns,
    chat: { leaf, contextId },
  } = core.thread(chat);
  const edits = {
    [turns[1].id]: { text: 'Replacement request' },
    [leaf]: { insert: { role: 'assistant', text: 'One more detail.', position: 'after' } },
  };
  await core.action('contextEdits', { chat, leaf, contextId, edits });
  await core.action('branch', { chat, turn: leaf });
  const fork = core.thread(chat).chat;
  assert.deepEqual(fork.edits[fork.leaf], edits[leaf]);
  assert.ok(!(leaf in fork.edits));
  const backup = await core.action('backupTree', { chat });
  const reopened = createCore(file);
  t.after(() => reopened.close());
  const { chat: copy } = await reopened.action('restoreTree', { chat, id: backup.id });
  const restored = reopened.thread(copy);
  const data = await reopened.action('inspect', { chat: copy, leaf: restored.chat.leaf, profile });
  assert.equal(data.messages.at(-1).parts[0].text, 'One more detail.');
  assert.equal(restored.chat.edits[restored.turns[1].id].text, 'Replacement request');
  assert.deepEqual(restored.chat.edits[restored.chat.leaf], edits[leaf]);
  await send({ mode: 'regen', turn: fork.leaf });
  await done();
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /One more detail|Initial/);
  assert.match(JSON.stringify(requests.at(-1)), /Replacement request/);
  assert.deepEqual(Object.keys(core.thread(chat).chat.edits), [turns[1].id]);
  await core.action('edit', { chat, turn: turns[1].id, text: 'Edited transcript' });
  assert.deepEqual(core.thread(chat).chat.edits, {});
});

test('exclusions remove images, keyword triggers and token costs and reject invalid edits', async (t) => {
  const { core, chat, profile, requests, send, done } = await setup(t, () => reply('An answer'));
  await send({ text: 'Secret token', image: 'data:image/png;base64,iVBORw0KGgo=' });
  await done();
  const {
    turns,
    chat: { leaf, contextId },
  } = core.thread(chat);
  const turn = turns[1].id;
  const revision = { chat, leaf, contextId };
  const inspect = (edits) => core.action('inspect', { ...revision, edits, profile, text: 'Follow-up' });
  const before = await inspect({});
  const after = await inspect({ [turn]: { excluded: true }, [leaf]: { excluded: true } });
  assert.ok(before.input - after.input > 1024);
  assert.doesNotMatch(JSON.stringify(after), /Secret token|An answer/);
  assert.match(after.omissions.join(), /#2–3 excluded/);
  assert.equal(after.trimmed, 0);
  assert.equal(budgetStatus(after).warning, '');
  for (const edits of [
    null,
    [],
    { draft: { excluded: true } },
    { [turn]: { text: '' } },
    { [turn]: { unknown: true } },
    { [turn]: { role: 'tool' } },
    { [turn]: { pinned: 'yes' } },
    { [turn]: { order: 0 } },
    { [turn]: { excluded: 1 } },
    { [turn]: { insert: { role: 'tool', position: 'after', text: 'Bad' } } },
  ]) {
    await assert.rejects(inspect(edits));
    await assert.rejects(core.action('contextEdits', { ...revision, edits }));
  }
  await assert.rejects(core.action('contextEdits', { chat, leaf, edits: {} }), /branch changed/);
  await core.action('contextEdits', { ...revision, edits: { [turn]: { excluded: true } } });
  await send({ mode: 'continue', turn: leaf });
  await done();
  assert.doesNotMatch(requests.at(-1).body.prompt, /Secret token|base64/);
});

test('a continuation invalidates a context proposal even when the leaf stays the same', async (t) => {
  const { core, chat, send, done, profile } = await setup(t, () => reply('A reply.'));
  await send();
  await done();
  const { leaf, contextId } = core.thread(chat).chat;
  const proposal = { chat, leaf, contextId, edits: { [leaf]: { text: 'Proposed change' } } };
  await core.action('inspect', { ...proposal, profile });
  await send({ mode: 'continue', turn: leaf });
  await done();
  assert.equal(core.thread(chat).chat.leaf, leaf);
  await assert.rejects(core.action('contextEdits', proposal), /branch changed/);
  assert.equal(core.thread(chat).chat.edits, undefined);
});

test('message versions restore in place after reopening and copying a tree, with the original run intact', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-edit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, chat, send, done, requests, profile } = await setup(t, () => reply('Old reply'), {
    file,
  });
  const job = await send({ text: 'Original question' });
  await done();
  const {
    chat: { leaf, contextId },
    turns,
    runs,
  } = core.thread(chat);
  const turn = turns[1].id;
  const action = (type, args = {}) => core.action(type, { chat, leaf, turn, ...args });
  await action('edit', { text: 'Changed question', contextId });
  await assert.rejects(action('edit', { text: 'Stale', contextId }), /changed/);
  assert.match(JSON.stringify(await action('inspect', { job, profile })), /Original question/);
  assert.doesNotMatch(JSON.stringify(await action('inspect', { job, profile })), /Changed question/);
  const history = await action('messageHistory');
  assert.deepEqual(
    history.map((h) => h.content),
    ['Changed question', 'Original question'],
  );
  await action('edit', { turn: leaf, text: 'New reply', thought: 'A thought' });
  await assert.rejects(
    action('restoreMessage', { turn: leaf, revision: history[1].id }),
    /version of this message/,
  );
  assert.deepEqual(core.thread(chat).runs, runs);
  assert.equal(requests.length, 1);
  const backup = await action('backupTree');
  const reopened = createCore(file);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.thread(chat).turns, core.thread(chat).turns);
  const { chat: copy } = await reopened.action('restoreTree', { chat, id: backup.id });
  const restored = reopened.thread(copy);
  assert.equal(restored.turns[1].content, 'Changed question');
  assert.equal(restored.turns[2].thought, 'A thought');
  const target = { chat: copy, turn: restored.turns[1].id };
  const versions = () => reopened.action('messageHistory', target);
  const original = (await versions())[1];
  assert.notEqual(original.id, history[1].id);
  await reopened.action('restoreMessage', { ...target, revision: original.id });
  assert.deepEqual(
    (await versions()).map((h) => h.content),
    ['Original question', 'Changed question', 'Original question'],
  );
  assert.equal(reopened.thread(copy).chat.leaf, restored.chat.leaf);
  assert.equal(reopened.thread(chat).turns[1].content, 'Changed question');
});

test('edited reply continuation preserves version history, sibling paths and prior thinking', async (t) => {
  const { core, chat, send, done, requests } = await setup(t, (_, n) =>
    reply(n === 3 ? '' : 'Part ' + n),
  );
  await send();
  await done();
  const thread = () => core.thread(chat);
  const turn = thread().chat.leaf;
  await core.action('edit', { chat, turn, text: 'New start', thought: 'Kept thought' });
  await send();
  await done();
  const path = thread();
  await send({ mode: 'continue', turn });
  assert.equal((await done()).status, 'failed');
  assert.deepEqual(thread().turns, path.turns);
  await send({ mode: 'continue', turn });
  assert.equal((await done()).status, 'done');
  assert.match(JSON.stringify(requests.at(-1).body), /New start/);
  const fork = thread().chat.leaf;
  const history = () => core.action('messageHistory', { chat, turn: fork });
  assert.deepEqual(
    (await history()).map((h) => h.content),
    ['New startPart 4', 'New start', 'Part 1'],
  );
  assert.equal(thread().turns.at(-1).thought, 'Kept thought');
  await send({ mode: 'continue', turn: fork });
  await done();
  assert.equal(thread().turns.at(-1).content, 'New startPart 4Part 5');
  assert.equal((await history())[1].content, 'New startPart 4');
  await core.action('select', { chat, turn: path.chat.leaf });
  assert.deepEqual(thread().turns.slice(0, -1), path.turns);
  await assert.rejects(history(), /selected branch/);
});

test('a normal edit reconciles overrides, keeps insertions and survives deleting the last answer before Retry', async (t) => {
  const { core, chat, profile, send, done, requests } = await setup(t, () => reply('Reply'));
  await send();
  await done();
  const {
    chat: { leaf, contextId },
    turns,
  } = core.thread(chat);
  const turn = turns[1].id;
  const insert = { role: 'system', position: 'before', text: 'Extra detail' };
  await core.action('contextEdits', {
    chat,
    leaf,
    contextId,
    edits: { [turn]: { text: 'Hidden', insert }, [leaf]: { excluded: true } },
  });
  await core.action('edit', { chat, turn, text: 'My prompt' });
  await core.action('edit', { chat, turn: leaf, text: 'My reply' });
  assert.deepEqual(core.thread(chat).chat.edits, { [turn]: { insert } });
  const inspection = JSON.stringify(await core.action('inspect', { chat, leaf, profile }));
  assert.match(inspection, /My reply/);
  assert.doesNotMatch(inspection, /Hidden/);
  await core.action('remove', { chat, turn: leaf });
  assert.equal(core.thread(chat).turns.at(-1).content, 'My prompt');
  await core.action('edit', { chat, turn, text: 'Another prompt' });
  assert.equal(requests.length, 1);
  await send({ mode: 'retry', turn });
  await done();
  assert.match(JSON.stringify(requests[1].body), /Another prompt/);
  assert.match(JSON.stringify(requests[1].body), /Extra detail/);
});

test('context warnings count the reply reserve and prioritize trimming over the percentage', () => {
  const usage = { input: 749, reserve: 100, context: 1000, trimmed: 0 };
  assert.equal(budgetStatus(usage).warning, '');
  assert.deepEqual(budgetStatus({ ...usage, input: 750 }), { free: 150, percent: 85, warning: 'near' });
  assert.equal(budgetStatus({ ...usage, trimmed: 1 }).warning, 'trim');
});

test('summary jobs isolate dialogue, keep branch history intact and undo after restart and tree restore', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-summary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'db');
  const { core, chat, profile, send, done, requests } = await setup(
    t,
    (_, i) =>
      reply(['Old response', 'Keep this answer', 'Later response', 'The generated recap'][i - 1]),
    { file },
  );
  const target = (c = core, id = chat) => {
    const { leaf, contextId } = c.thread(id).chat;
    return { chat: id, leaf, contextId };
  };
  const inspect = (c = core, id = chat) => c.action('inspect', { ...target(c, id), profile });
  const current = () => core.thread(chat);
  await core.action('context', {
    ...target(),
    persona: 'Private name',
    system: 'Private system',
    note: 'Private note',
  });
  await send({ text: 'Original words' });
  await done();
  await send({ text: 'Hidden words' });
  await done();
  await send({ text: 'More recent' });
  await done();
  const sibling = target();
  await core.action('branch', { ...target(), turn: sibling.leaf });
  const turns = current().turns;
  const edits = {
    [turns[1].id]: {
      text: 'A blue notebook',
      insert: { position: 'before', role: 'system', text: 'Private insertion' },
    },
    [turns[3].id]: { excluded: true },
  };
  await core.action('contextEdits', { ...target(), edits });
  const before = current();
  const oldRequest = await inspect();
  const request = {
    ...target(),
    profile: { ...profile, system: 'Private model', pre: 'Private global', post: 'Private ending' },
    mode: 'summary',
    text: 'Private draft',
  };
  const { job } = await core.action('generate', request);
  assert.equal((await done()).status, 'done');
  assert.equal(requests.length, 4);
  const body = requests.at(-1).body;
  assert.equal(body.messages.length, 2);
  assert.deepEqual(JSON.parse(body.messages[1].content), [
    { role: 'user', text: 'A blue notebook' },
    { role: 'assistant', text: 'Old response' },
  ]);
  assert.doesNotMatch(
    JSON.stringify(body),
    /Private|Hidden words|Original words|Keep this answer|More recent|Canvas instructions|Play |Welcome/,
  );
  assert.deepEqual(current().chat, before.chat);
  assert.deepEqual(current().turns, before.turns);
  assert.deepEqual(await inspect(), oldRequest);
  assert.equal(current().summaryPreview.text, 'The generated recap');
  assert.equal(current().runs.find((r) => r.id === job).mode, 'summary');
  await assert.rejects(core.action('generate', request), /existing summary/);
  await assert.rejects(
    core.action('applySummary', { ...target(), job: 'missing', text: 'Wrong preview' }),
    /no longer/,
  );
  const apply = { ...target(), job, text: 'Approved recap' };
  await core.action('applySummary', apply);
  await assert.rejects(core.action('applySummary', apply), /changed/);
  assert.equal(current().summaryPreview, undefined);
  assert.deepEqual(current().turns, before.turns);
  const report = await inspect();
  assert.match(JSON.stringify(report), /Private insertion/);
  assert.match(JSON.stringify(report), /Approved recap/);
  assert.doesNotMatch(JSON.stringify(report), /A blue notebook|Old response|Hidden words/);
  assert.match(JSON.stringify(report), /Keep this answer/);
  const original = target();
  await core.action('select', { chat, turn: sibling.leaf });
  assert.equal(current().chat.summaries, undefined);
  assert.match(JSON.stringify(await inspect()), /Original words/);
  await core.action('select', { chat, turn: original.leaf });
  await core.action('branch', { ...target(), turn: turns[1].id });
  assert.equal(current().chat.summaries?.length ?? 0, 0);
  assert.doesNotMatch(JSON.stringify(await inspect()), /Approved recap|Old response/);
  await core.action('select', { chat, turn: original.leaf });
  const backup = await core.action('backupTree', target());
  const reopened = createCore(file);
  t.after(() => reopened.close());
  assert.match(JSON.stringify(await inspect(reopened)), /Approved recap/);
  const { chat: copy } = await reopened.action('restoreTree', { chat, id: backup.id });
  assert.match(JSON.stringify(await inspect(reopened, copy)), /Approved recap/);
  assert.doesNotMatch(JSON.stringify(await inspect(reopened, copy)), /A blue notebook/);
  await reopened.action('undoSummary', target(reopened, copy));
  assert.match(JSON.stringify(await inspect(reopened, copy)), /A blue notebook/);
  assert.match(JSON.stringify(await inspect()), /Approved recap/);
  await core.action('undoSummary', target());
  assert.deepEqual(await inspect(), oldRequest);
  assert.deepEqual(current().turns.slice(0, before.turns.length), before.turns);
  assert.equal(requests.length, 4);
});

test('summary cancellation, oversized input, discard and a source edit cannot silently change context', async (t) => {
  const { core, chat, send, done, requests, profile } = await setup(t, (init, i) => {
    if (i === 2)
      return new Promise((_, reject) =>
        init.signal.addEventListener('abort', () => reject(init.signal.reason)),
      );
    if (i === 3) return new Response(null, { status: 503 });
    return reply('Note');
  });
  const read = () => core.thread(chat);
  const target = () => ({ chat, leaf: read().chat.leaf, contextId: read().chat.contextId });
  const generate = (override = {}) => send({ ...target(), mode: 'summary', ...override });
  await assert.rejects(generate(), /two eligible/);
  await send({ text: 'Secret words' });
  await done();
  const before = read();
  await assert.rejects(generate({ profile: { ...profile, context: 1025 } }), /exceed/);
  assert.equal(requests.length, 1);
  const job = await generate();
  await core.action('stop', { job });
  assert.equal((await done()).status, 'stopped');
  assert.equal(read().summaryPreview, undefined);
  await generate();
  assert.equal((await done()).status, 'failed');
  assert.equal(read().summaryPreview, undefined);
  const preview = await generate();
  await done();
  await core.action('discardSummary', { ...target(), job: preview });
  assert.equal(read().summaryPreview, undefined);
  assert.deepEqual(read().chat, before.chat);
  assert.deepEqual(read().turns, before.turns);
  const approved = await generate();
  await done();
  await core.action('applySummary', { ...target(), job: approved, text: 'Private summary' });
  const source = before.turns[1].id;
  const old = target();
  const edits = { [source]: { excluded: true } };
  const proposed = await core.action('inspect', { ...target(), edits, profile });
  assert.doesNotMatch(JSON.stringify(proposed), /Private summary|Secret words/);
  await core.action('contextEdits', { ...target(), edits });
  assert.equal(read().chat.summaries.length, 0);
  await assert.rejects(core.action('undoSummary', old), /changed/);
});

test('repeated summaries affect subsequent provider requests and undo independently after extending a branch', async (t) => {
  const { core, chat, profile, send, done, requests } = await setup(t, (_, i) =>
    reply('Response ' + i),
  );
  const read = () => core.thread(chat);
  const target = () => ({ chat, leaf: read().chat.leaf, contextId: read().chat.contextId });
  async function summarize(text) {
    const job = await send({ ...target(), mode: 'summary' });
    await done();
    const rows = JSON.parse(requests.at(-1).body.messages[1].content);
    await core.action('applySummary', { ...target(), job, text });
    return rows;
  }
  for (const text of ['First', 'Second', 'Third', 'Fourth']) {
    await send({ text });
    await done();
  }
  const first = await summarize('Recap A');
  assert.deepEqual(
    first.map((row) => row.text),
    ['First', 'Response 1', 'Second', 'Response 2'],
  );
  const second = await summarize('Recap B');
  assert.deepEqual(
    second.map((row) => row.text),
    ['Third', 'Response 3'],
  );
  const prior = target();
  await send({ text: 'Fifth' });
  await done();
  const actual = requests.at(-1).body.messages.map((m) => m.content);
  assert.equal(actual.filter((t) => t.includes('Recap A')).length, 1);
  assert.equal(actual.filter((t) => t.includes('Recap B')).length, 1);
  assert.ok(actual.includes('Fourth'));
  assert.ok(!actual.includes('First') && !actual.includes('Third'));
  await assert.rejects(core.action('undoSummary', prior), /branch changed/);
  await core.action('undoSummary', target());
  const inspected = await core.action('inspect', { ...target(), profile });
  assert.match(JSON.stringify(inspected), /Recap A/);
  assert.match(JSON.stringify(inspected), /Third/);
  assert.doesNotMatch(JSON.stringify(inspected), /Recap B/);
  const id = read().turns[1].id;
  await core.action('edit', { ...target(), turn: id, text: 'Edited' });
  assert.equal(read().chat.summaries.length, 0);
  assert.doesNotMatch(
    JSON.stringify(await core.action('inspect', { ...target(), profile })),
    /Recap A/,
  );
});

test('branch names and stars follow an ending, stay out of prompts and survive a restored tree', async (t) => {
  const { core, chat, send, done, requests } = await setup(t, (_, i) =>
    i === 4 ? new Response(null, { status: 500 }) : reply('Another ending'),
  );
  const current = () => core.thread(chat);
  const mark = (turn, fields) => core.action('branchLabel', { chat, turn, ...fields });
  await send();
  await done();
  const start = current().chat;
  const name = 'Moonlit detour';
  await mark(start.leaf, { name: ' ' + name + ' ' });
  await mark(start.leaf, { starred: true });
  assert.deepEqual(current().chat, start);
  await assert.rejects(mark(start.leaf, { name: 'New', previous: 'old' }), /renamed/);
  await assert.rejects(mark(start.leaf, { name: 'x'.repeat(101) }), /100 characters/);
  await send({ text: 'Tea?' });
  await done();
  const ending = current().chat.leaf;
  assert.deepEqual(current().labels, { [ending]: { name, starred: true } });
  assert.doesNotMatch(JSON.stringify(requests), /Moonlit detour/);
  await send({ mode: 'regen' });
  await done();
  const other = current().chat.leaf;
  assert.deepEqual(current().labels, { [ending]: { name, starred: true } });
  await mark(other, { name: 'Other path', starred: true });
  await mark(other, { starred: false });
  assert.equal(current().labels[other].name, 'Other path');
  const backup = await core.action('backupTree', { chat });
  const copy = await core.action('restoreTree', { chat, id: backup.id });
  const restored = core.thread(copy.chat);
  assert.deepEqual(restored.labels[restored.chat.leaf], { name: 'Other path', starred: false });
  assert.deepEqual(
    Object.values(restored.labels).find((v) => v.starred),
    { name, starred: true },
  );
  await assert.rejects(mark(restored.chat.leaf, { name: 'Wrong chat' }), /not found/);
  await mark(other, { name: '' });
  assert.deepEqual(current().labels, { [ending]: { name, starred: true } });
  await core.action('select', { chat, turn: ending });
  await send({ text: 'Try again' });
  assert.equal((await done()).status, 'failed');
  assert.deepEqual(current().labels[current().chat.leaf], { name, starred: true });
  await core.action('remove', { chat, turn: current().chat.leaf });
  assert.deepEqual(current().labels, { [ending]: { name, starred: true } });
  await core.action('branch', { chat, turn: ending });
  assert.deepEqual(current().labels, { [ending]: { name, starred: true } });
});

test('the eligible half skips greetings, pictures, canvases and inserts and rounds down', () => {
  const turns = [
    'Greeting',
    'Describe this picture',
    '```html\n<canvas/>\n```',
    'Talk',
    'Reply',
    'Follow-up',
  ].map((content, i) => ({
    id: String(i),
    parent: i ? String(i - 1) : null,
    content,
    role: i % 2 ? 'user' : 'assistant',
    picture: i === 1,
    thought: 'Hidden',
  }));
  const source = summarySource(turns, {
    edits: { 3: { insert: { role: 'user', text: 'Injected', position: 'before' } } },
  });
  assert.deepEqual(source, [{ id: '3', number: 4, role: 'user', text: 'Talk' }]);
});

test('title suggestions use bounded branch dialogue and never rename or append automatically', async (t) => {
  const { core, chat, send, done, requests, profile } = await setup(t, (_, i) =>
    reply(
      i === 6 ? '<think>hidden reasoning</think>Title: “The Night Train”\nExplanation' : 'Reply ' + i,
    ),
  );
  const current = () => core.thread(chat);
  const target = () => ({ chat, leaf: current().chat.leaf, contextId: current().chat.contextId });
  const suggest = () =>
    core.action('generate', {
      ...target(),
      mode: 'title',
      profile: { ...profile, pre: 'Secret instructions', post: 'Secret note' },
      text: 'Secret draft',
    });
  await assert.rejects(suggest(), /text message/);
  for (let i = 1; i <= 5; i++) {
    await send({ text: 'Chapter ' + i + ' ' + 'x'.repeat(1500) });
    await done();
  }
  const recent = current().turns.at(-2).id;
  const other = current().turns.at(-4).id;
  await core.action('contextEdits', {
    ...target(),
    edits: { [recent]: { text: 'Look at the stars' }, [other]: { excluded: true } },
  });
  await core.action('branchLabel', {
    ...target(),
    turn: current().chat.leaf,
    name: 'Secret label',
    starred: true,
  });
  const before = current();
  const { suggestion } = await suggest();
  const { messages, max_tokens } = requests.at(-1).body;
  assert.equal(suggestion, 'The Night Train');
  assert.equal(max_tokens, 512);
  assert.equal(JSON.parse(messages[1].content).length, 6);
  assert.match(messages[1].content, /Look at the stars/);
  assert.doesNotMatch(
    JSON.stringify(messages),
    /Secret|Chapter 1|Chapter 4|Chapter 5|x{601}|Canvas instructions/,
  );
  assert.deepEqual(current().chat, before.chat);
  assert.deepEqual(current().turns, before.turns);
  assert.equal(current().runs[0].mode, 'title');
  await core.action('renameChat', { chat, previous: before.chat.title, title: suggestion });
  await assert.rejects(
    core.action('renameChat', { chat, previous: before.chat.title, title: 'Stale' }),
    /another device/,
  );
  assert.equal(current().chat.title, suggestion);
  assert.deepEqual(current().labels, before.labels);
});

test('Stop releases the selected chat even if the provider never acknowledges abort', async (t) => {
  const pending = [];
  const { core, send, chat, profile, done } = await setup(
    t,
    ({ signal }) => new Promise((resolve) => pending.push({ resolve, signal })),
  );
  const first = await send();
  const room = core.thread(chat).chat.room;
  const { chat: second } = await core.action('new', { room });
  const other = await send({ chat: second, leaf: core.thread(second).chat.leaf });
  let timer;
  async function stop(options) {
    try {
      await Promise.race([
        core.action('stop', options),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Stop is waiting for the provider')), 350);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    await stop({ job: first });
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].signal.aborted, false);
    assert.equal((await done()).status, 'stopped');
    assert.equal(core.thread(chat).recovery, first);
    assert.equal(core.thread(second).runs[0].status, 'running');
    const next = await send({ mode: 'retry' });
    await stop({ job: first });
    assert.equal(pending[2].signal.aborted, false);
    await assert.rejects(core.action('stop', { job: '' }), /job/i);
    await stop();
    assert.ok(pending.every((p) => p.signal.aborted));
    assert.equal(core.thread(chat).recovery, next);
    assert.equal(core.thread(second).recovery, other);
    for (const p of pending) p.resolve(reply('Ignore this late reply.'));
    await sleep(10);
    for (const id of [chat, second]) {
      const thread = core.thread(id);
      assert.deepEqual(
        thread.turns.map((t) => t.role),
        ['assistant', 'user'],
      );
      assert.ok(thread.runs.every((r) => r.status === 'stopped'));
    }
  } finally {
    for (const p of pending) p.resolve(reply('cleanup'));
  }
});

test('a short burst checkpoints its last chunk during a provider pause and survives a truncated stream', async (t) => {
  let stream;
  const updates = [];
  const { core, send, chat, done } = await setup(
    t,
    ({ signal }) =>
      new Response(
        new ReadableStream({
          start(c) {
            stream = c;
            signal.addEventListener('abort', () => c.error(signal.reason));
          },
        }),
      ),
    {
      changed: (_, event, patch) => {
        if (event === 'delta') updates.push(patch);
      },
    },
  );
  const job = await send();
  const chunks = ['The owl', ' returned']
    .map(
      (content) =>
        'data: ' +
        JSON.stringify({ choices: [{ delta: { content, reasoning_content: '*' } }] }) +
        '\n\n',
    )
    .join('');
  stream.enqueue(new TextEncoder().encode(chunks));
  await sleep(180);
  assert.equal(updates.at(-1).content, 'The owl returned');
  assert.equal(core.thread(chat).turns.at(-1).thought, '**');
  stream.close();
  assert.equal((await done()).status, 'interrupted');
  const {
    recovery,
    chat: { leaf, contextId },
  } = core.thread(chat);
  assert.equal(recovery, job);
  await core.action('edit', { chat, leaf, contextId, turn: leaf, text: 'An edited answer.' });
  assert.equal(core.thread(chat).recovery, undefined);
});

test('shutdown flushes the last burst and reopens as an interruption even if body cancellation hangs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-shutdown-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'db');
  let saved,
    cancelled = false;
  const first = new Promise((resolve) => (saved = resolve));
  const core = createCore(file, {
    changed: (_, event) => {
      if (event === 'delta') saved();
    },
    fetcher: async (url) =>
      url.endsWith('/models')
        ? Response.json({ data: [{ id: 'model' }] })
        : new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(
                  new TextEncoder().encode(
                    'data: {"choices":[{"delta":{"content":"Saved"}}]}\n\ndata: {"choices":[{"delta":{"content":" on shutdown"}}]}\n\n',
                  ),
                );
              },
              cancel() {
                cancelled = true;
                return new Promise(() => {});
              },
            }),
          ),
  });
  const profile = await core.action('connect', { name: 'Paused', url: 'http://example.invalid' });
  const chat = core.state().chats[0].id;
  const { job } = await core.action('generate', {
    chat,
    leaf: core.thread(chat).chat.leaf,
    profile: { ...profile, context: 4096, reserve: 256, params: {} },
    text: 'Please tell me more.',
  });
  await first;
  await core.close();
  const reopened = createCore(file);
  t.after(() => reopened.close());
  assert.equal(cancelled, true);
  const thread = reopened.thread(chat);
  assert.equal(thread.turns.at(-1).content, 'Saved on shutdown');
  assert.equal(thread.recovery, job);
  assert.equal(thread.runs[0].status, 'interrupted');
  assert.equal(thread.runs[0].settings.reserve, 256);
  await sleep(120);
  assert.equal(reopened.thread(chat).turns.at(-1).content, 'Saved on shutdown');
});

test('a stream cut inside a final event keeps complete chunks and offers recovery', async (t) => {
  const { core, send, chat, done } = await setup(
    t,
    () =>
      new Response(
        'data: {"choices":[{"delta":{"content":"The last full line"}}]}\n\ndata: {"choices":[{"delta":',
      ),
  );
  const job = await send();
  assert.equal((await done()).status, 'interrupted');
  assert.equal(core.thread(chat).recovery, job);
  assert.equal(core.thread(chat).turns.at(-1).content, 'The last full line');
});

test('model favorites merge per device once, unstars survive old devices, and preset edits detect conflicts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-stars-'));
  const db = join(dir, 'bloom.db');
  const core = createCore(db, {
    fetcher: async (url) => url.endsWith('/models')
      ? Response.json({ data: [{id: 'one:latest'}, {id: 'two'}] })
      : new Response(null, {status: 404}),
  });
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const {connection} = await core.action('connect', {
    name:'Local', provider:'compatible', url:'https://test.invalid/v1', key:'',
  });
  const first = connection + ':one:latest', second = connection + ':two';
  await core.action('importModelFavorites', {refs:[first, first, 'missing']});
  await core.action('modelFavorite', {ref:first, starred:false});
  await core.action('importModelFavorites', {refs:[first, second]});
  assert.deepEqual(core.state().favoriteModels, [second]);
  const {customModel} = await core.action('saveCustomModel', {
    name:'Draft', connection, model:'two', tuning:{thinking:'off',temperature:0.4},
  });
  await core.action('modelFavorite', {ref:'custom:' + customModel.id, starred:true});
  const edit = {...customModel, expectedUpdated:customModel.updated};
  await core.action('saveCustomModel', {...edit, name:'Saved'});
  await assert.rejects(core.action('saveCustomModel',edit), /another screen/);
  await core.close();
  const reopened = createCore(db);
  t.after(() => reopened.close());
  assert.equal(reopened.state().customModels[0].name, 'Saved');
  assert.deepEqual(new Set(reopened.state().favoriteModels), new Set([second, 'custom:' + edit.id]));
  await assert.rejects(reopened.action('deleteCustomModel', edit), /another screen/);
  await reopened.action('deleteCustomModel',{id: edit.id, expectedUpdated: reopened.state().customModels[0].updated});
  assert.deepEqual(reopened.state().favoriteModels,[second]);
  await assert.rejects(reopened.action('saveCustomModel',edit), /deleted/);
});

test('compare freezes one branch, applies separate presets and keeps finished siblings across restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'comparison-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  let release;
  const first = new Promise((resolve) => {
    release = resolve;
  });
  const { core, chat, profile, requests } = await setup(
    t,
    async (_, i) => {
      if (i === 1) await first;
      return Response.json({
        choices: [{ message: { content: 'Version ' + i } }],
        usage: { completion_tokens: 8, cost: 0.002 },
      });
    },
    { file, manualClose: true },
  );
  const { customModel } = await core.action('saveCustomModel', {
    name: 'Alternate',
    connection: profile.connection,
    model: profile.model,
    tuning: { temperature: 0.77 },
  });
  const alternate = {
    ...profile,
    preset: customModel.id,
    updated: customModel.updated,
    params: { temperature: 0.77 },
  };
  const { leaf, contextId } = core.thread(chat).chat;
  const input = { chat, leaf, contextId, text: 'Tell me a story', profiles: [profile, alternate] };
  const size = core.thread(chat).turns.length;
  await assert.rejects(
    core.action('compare', { ...input, profiles: [profile, profile] }),
    /different models/,
  );
  await assert.rejects(
    core.action('compare', { ...input, profiles: [profile, { ...alternate, context: 1 }] }),
    /context/,
  );
  await assert.rejects(core.action('compare', { ...input, leaf: 'old' }), /branch changed/);
  assert.equal(core.thread(chat).turns.length, size);
  const { comparison } = await core.action('compare', input);
  assert.equal(requests.length, 1);
  assert.equal(core.thread(chat).comparison.status, 'running');
  await assert.rejects(core.action('compare', input), /Stop/);
  release();
  for (let i = 0; i < 100 && core.thread(chat).comparison.status === 'running'; i++) await sleep(5);
  const ready = core.thread(chat);
  assert.equal(ready.comparison.status, 'done');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].body.messages, requests[1].body.messages);
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(requests[1].body.temperature, 0.77);
  assert.equal(ready.turns.length, size + 3);
  assert.equal(ready.turns.at(-1).parent, ready.turns.at(-2).parent);
  assert.equal(ready.comparison.candidates[1].cost, 0.002);
  const savedRun = ready.runs.find((r) => r.id === ready.comparison.candidates[1].job);
  assert.equal(savedRun.settings.candidate, 'Alternate');
  assert.equal(savedRun.settings.cost, 0.002);
  assert.equal(savedRun.settings.comparison, comparison);
  assert.ok(!JSON.stringify(ready).includes('private-test-string'));
  assert.equal(ready.chat.leaf, ready.turns.at(-2).id);
  const keep = {
    chat,
    leaf: ready.chat.leaf,
    contextId: ready.chat.contextId,
    comparison,
    job: ready.comparison.candidates[1].job,
  };
  await core.action('keepComparison', keep);
  await assert.rejects(core.action('keepComparison', keep), /branch changed/);
  assert.equal(core.thread(chat).chat.leaf, ready.turns.at(-1).id);
  await core.close();
  const reopened = createCore(file);
  t.after(() => reopened.close());
  assert.equal(reopened.thread(chat).comparison.kept, ready.turns.at(-1).id);
  assert.equal(reopened.thread(chat).runs.length, 2);
  await reopened.action('deleteChat', { chat });
});

test('Stop during comparison cancels the active request and never sends queued models', async (t) => {
  const { core, chat, profile, requests } = await setup(
    t,
    ({ signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  );
  const { connection, model } = await core.action('connect', {
    name: 'Second',
    url: 'http://other.invalid',
  });
  const { leaf, contextId } = core.thread(chat).chat;
  const { comparison } = await core.action('compare', {
    chat,
    leaf,
    contextId,
    text: 'Wait',
    profiles: [profile, { ...profile, connection, model }],
  });
  await core.action('stop', { job: comparison });
  assert.equal(core.thread(chat).comparison.status, 'stopped');
  assert.equal(core.thread(chat).turns.at(-1).role, 'user');
  assert.equal(requests.length, 1);
  assert.equal(core.thread(chat).runs[0].status, 'stopped');
});

test('comparison trims to shared history, tolerates one failed model and protects a later turn', async (t) => {
  const { core, chat, profile, send, done, requests } = await setup(t, async (_, i) =>
    i === 2 ? new Response('Model unavailable', { status: 503 }) : reply('Answer ' + i),
  );
  const { connection, model } = await core.action('connect', {
    name: 'Small',
    url: 'http://small.invalid/v1',
  });
  await send({ text: 'Old message '.repeat(500) });
  await done();
  const { leaf, contextId } = core.thread(chat).chat;
  const profiles = [profile, { ...profile, connection, model, context: 1400, reserve: 100 }];
  await core.action('compare', { chat, leaf, contextId, text: 'Which one?', profiles });
  for (let i = 0; i < 100 && core.thread(chat).comparison.status === 'running'; i++) await sleep(5);
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1].body.messages, requests[2].body.messages);
  assert.ok(!JSON.stringify(requests[2].body.messages).includes('Old message'));
  const ready = core.thread(chat);
  const [failed, finished] = ready.comparison.candidates;
  assert.equal(ready.runs.find((r) => r.id === failed.job).status, 'failed');
  assert.equal(ready.runs.find((r) => r.id === finished.job).target, ready.chat.leaf);
  assert.equal(ready.turns.at(-1).content, 'Answer 3');
  assert.equal(ready.turns.filter((t) => t.parent === ready.comparison.parent).length, 1);
  await send({ text: 'Next question' });
  await done();
  const now = core.thread(chat).chat;
  await assert.rejects(
    core.action('keepComparison', {
      chat,
      leaf: now.leaf,
      contextId: now.contextId,
      comparison: ready.comparison.id,
      job: finished.job,
    }),
    /moved on/,
  );
});

test('comparison never sends a queued prompt through a disconnected API', async (t) => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const { core, chat, profile, requests } = await setup(t, async () => {
    await held;
    return reply('Safe');
  });
  const { connection, model } = await core.action('connect', {
    name: 'Other',
    url: 'http://other.invalid',
  });
  const { leaf, contextId } = core.thread(chat).chat;
  await core.action('compare', {
    chat,
    leaf,
    contextId,
    text: 'One prompt',
    profiles: [profile, { ...profile, connection, model }],
  });
  await core.action('disconnect', { id: connection });
  release();
  for (let i = 0; i < 100 && core.thread(chat).comparison.status === 'running'; i++) await sleep(5);
  assert.equal(requests.length, 1);
  assert.match(core.thread(chat).comparison.candidates[1].error, /Connection changed/);
});

test('closing during comparison marks the queue interrupted without replay on reopen', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'comparison-restart-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.db');
  const { core, chat, profile, requests } = await setup(t, async () => new Promise(() => {}), {
    file,
    manualClose: true,
  });
  const { connection, model } = await core.action('connect', {
    name: 'Other',
    url: 'http://other.invalid',
  });
  const { leaf, contextId } = core.thread(chat).chat;
  await core.action('compare', {
    chat,
    leaf,
    contextId,
    text: 'One prompt',
    profiles: [profile, { ...profile, connection, model }],
  });
  await core.close();
  const reopened = createCore(file, {
    fetcher: async () => {
      requests.push('unexpected');
      return reply('unexpected');
    },
  });
  t.after(() => reopened.close());
  const thread = reopened.thread(chat);
  assert.equal(thread.comparison.status, 'interrupted');
  assert.equal(thread.runs[0].status, 'interrupted');
  assert.equal(thread.chat.leaf, thread.comparison.parent);
  assert.equal(requests.length, 1);
});

const personaImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function selectedBranch(core, chat) {
  const { leaf, contextId } = core.thread(chat).chat;
  return { chat, leaf, contextId };
}

test('default personas are copied into new chats only, including after restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-persona-'));
  const file = join(dir, 'library.db');
  let core = createCore(file);
  const { id: older, room } = core.state().chats[0];
  const { id } = await core.action('persona', {
    name: 'Rin', description: 'A pilot', position: 'after_char', image: personaImage,
  });
  await core.action('defaultPersona', { id });
  await core.close();
  core = createCore(file);
  t.after(async () => {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { chat } = await core.action('new', { room });
  const original = core.thread(chat).chat;
  assert.equal(core.thread(older).chat.persona, 'You');
  assert.equal(original.persona, 'Rin');
  assert.equal(original.personaSettings.position, 'after_char');
  const imported = await core.action('importChat', {
    room, messages: [{ role: 'user', content: 'test' }],
  });
  assert.equal(core.thread(imported.chat).chat.persona, 'You');
  await core.action('persona', { id, name: 'Rina', image: null });
  assert.equal(core.state().personas[0].isDefault, 1);
  assert.equal(core.thread((await core.action('new', { room })).chat).chat.persona, 'Rina');
  await core.action('deletePersona', { id });
  assert.equal(core.thread((await core.action('new', { room })).chat).chat.persona, 'You');
  assert.deepEqual(core.thread(chat).chat, original);
  assert.equal(core.portrait(original.personaSettings.portrait).mime, 'image/png');
});

test('persona copies preserve branch settings, survive deletion and restore with portraits', async (t) => {
  const { core, chat } = await setup(t, () => reply('Hello'));
  const current = () => core.thread(chat).chat;
  const scope = () => selectedBranch(core, chat);
  await core.action('context', { chat, persona: 'You', note: 'Fog', system: 'Lake', depth: 3 });
  const original = scope();
  await core.action('branch', { ...original, turn: original.leaf });
  const { id } = await core.action('persona', {
    name: 'Rin', description: 'Pilot', image: personaImage, role: 'user', position: 'at_depth',
  });
  await assert.rejects(core.action('usePersona', { ...original, id }), /branch changed/);
  await core.action('usePersona', { ...scope(), id });
  assert.equal(current().note, 'Fog');
  assert.equal(current().depth, 3);
  assert.equal(current().system, 'Lake');
  const settings = current().personaSettings;
  const backup = await core.action('backupTree', scope());
  await core.action('deletePersona', { id });
  await core.action('usePersona', { ...scope(), id: null });
  assert.equal(current().persona, 'You');
  assert.equal(current().personaSettings, null);
  assert.ok(core.portrait(settings.portrait));
  const copy = await core.action('restoreTree', { chat, id: backup.id });
  assert.deepEqual(core.thread(copy.chat).chat.personaSettings, settings);
  assert.equal(core.thread(copy.chat).chat.personaBio, 'Pilot');
  await core.action('select', { chat, turn: original.leaf });
  assert.equal(current().persona, 'You');
  await core.action('deleteChat', { chat: copy.chat });
  await core.action('removeBackup', { chat, id: backup.id });
  assert.ok(core.portrait(settings.portrait), 'Trash must retain the portrait until permanent removal');
  await core.action('purgeChat', core.state().trashedChats.find(row=>row.id===copy.chat));
  assert.equal(core.portrait(settings.portrait), undefined);
});

test('persona position and role in Inspect match the actual request with independent note depth', async (t) => {
  const { core, chat, profile, send, done, requests } = await setup(t, () => reply('Hello'));
  const room = core.thread(chat).chat.room;
  await core.action('card', { room, name: 'Sakura', description: 'A gardener.' });
  const scope = () => selectedBranch(core, chat);
  const preview = () => core.action('inspect', { ...scope(), profile, text: 'Coffee?' });
  await core.action('context', { chat, persona: 'You', note: 'Fog', depth: 2 });
  const { id } = await core.action('persona', {
    name: 'Rin', description: '{{user}} knows {{char}}', image: personaImage,
  });
  for (const [position, role] of [
    ['before_char', 'system'], ['after_char', 'system'],
    ['before_char', 'user'], ['after_char', 'assistant'], ['at_depth', 'user'],
  ]) {
    await core.action('persona', { id, name: 'Rin', position, role, depth: 1 });
    await core.action('usePersona', { ...scope(), id });
    const report = await preview();
    const messages = inspectedMessages(report);
    const text = messages.map((m) => m.content).join('\n');
    assert.equal(text.match(/About Rin: Rin knows Sakura/g).length, 1);
    assert.equal(text.indexOf('About Rin') < text.indexOf('A gardener.'), position === 'before_char');
    assert.equal(messages.find((m) => m.content.includes('About Rin')).role, role);
    assert.equal(report.input, report.messages.reduce((sum, m) => sum + m.tokens, 0) + (report.toolTokens || 0));
    assert.doesNotMatch(JSON.stringify(report), /base64|portrait/);
    if (position === 'at_depth') {
      assert.equal(messages.at(-4).content, 'Fog');
      assert.equal(messages.at(-2).content, 'About Rin: Rin knows Sakura');
      assert.equal(messages.at(-1).content, 'Coffee?');
    }
    await send();
    await done();
    assert.deepEqual(requests.at(-1).body.messages, messages);
  }
  await core.action('context', { chat, persona: 'Rin', note: 'Rain', depth: 0 });
  assert.equal(core.thread(chat).chat.personaSettings.depth, 1);
  const reduced = await core.action('inspect', {
    ...scope(), profile: { ...profile, context: 100, reserve: 1 }, text: 'Coffee?',
  });
  assert.ok(reduced.trimmed);
  assert.equal(inspectedMessages(reduced).at(-3).content, 'About Rin: Rin knows Sakura');
  await core.action('context', { chat, persona: 'Kai' });
  assert.equal(core.thread(chat).chat.personaSettings, null);
  assert.doesNotMatch(JSON.stringify(await preview()), /knows Sakura/);
});

test('persona edits reject stale versions, missing records and unsupported settings', async (t) => {
  const { core, chat } = await setup(t, () => reply('Hello'));
  const { id } = await core.action('persona', { name: 'June' });
  const { revision } = core.state().personas[0];
  await core.action('persona', { id, revision, name: 'Jules' });
  for (const type of ['persona', 'usePersona', 'deletePersona', 'defaultPersona'])
    await assert.rejects(core.action(type, {
      ...selectedBranch(core, chat), id, revision, name: 'June',
    }), /changed on another device/);
  for (const bad of [{ position: 'other' }, { depth: 101 }, { role: 'tool' }, { image: 'file' }])
    await assert.rejects(core.action('persona', { id, name: 'Wrong', ...bad }));
  await core.action('defaultPersona', { id, previous: null });
  await assert.rejects(core.action('defaultPersona', { id: null, previous: null }), /changed/);
  assert.equal(core.state().personas[0].name, 'Jules');
  await core.action('deletePersona', { id });
  await assert.rejects(core.action('persona', { id, name: 'Oops' }), /no longer exists/);
});

test('card lore obeys case, whole words, scan depth, position and stable order in the sent prompt', async (t) => {
  const { core, chat, profile, send, done, requests } = await setup(t, () => reply('Hello'));
  const { room } = core.thread(chat).chat;
  const entries = [
    { keys: ['harbor'], content: 'After', position: 'after_char' },
    { keys: [], content: 'Third', position: 'before_char', constant: true, insertion_order: 3 },
    { keys: ['café'], content: 'Second', position: 'before_char', insertion_order: 2,
      extensions: { match_whole_words: true } },
    { keys: ['harbor'], content: 'Second again', extensions: { position: 0 }, insertion_order: 2 },
    { keys: ['Harbor'], content: 'Wrong case', case_sensitive: true },
    { keys: ['port'], content: 'Partial word', extensions: { match_whole_words: true } },
    { keys: ['café'], content: 'Older', extensions: { scan_depth: 1 } },
    { keys: ['^.*$'], content: 'Regex should stay literal', use_regex: true },
  ];
  await core.action('saveCard', {
    room, version: 3,
    fields: { name: 'Sakura', description: 'Gardener', character_book: { entries, scan_depth: 3 } },
  });
  await send({ text: 'CAFÉteria and CAFÉ.' });
  await done();
  const input = { ...selectedBranch(core, chat), profile, text: 'The harbor is a seaport.' };
  const report = await core.action('inspect', input);
  const selected = report.messages[0].parts.filter((p) =>
    p.source.startsWith('Lore') || p.source === 'Description');
  assert.deepEqual(selected.map((p) => p.text), ['Second', 'Second again', 'Third', 'Gardener', 'After']);
  await send(input);
  await done();
  assert.deepEqual(requests.at(-1).body.messages, inspectedMessages(report));
});

test('each secondary condition requires a primary key and uses only the edited active path', async (t) => {
  const { core, chat, profile } = await setup(t, () => reply('Hello'));
  const { room, leaf } = core.thread(chat).chat;
  const entries = [0, 1, 2, 3].map((selectiveLogic) => ({
    keys: ['gate'], secondary_keys: ['moon','night'], selective: true,
    extensions: { selectiveLogic }, content: 'Rule ' + selectiveLogic,
  }));
  await core.action('saveCard', {
    room, version: 2, fields: { name: 'Sakura', character_book: { entries } },
  });
  for (const [text, expected] of [
    ['moon night', []], ['gate', [1,2]], ['gate moon', [0,1]], ['gate moon night', [0,3]],
  ]) {
    const report = await core.action('inspect', {
      ...selectedBranch(core, chat), profile, edits: { [leaf]: { text } },
    });
    const lore = report.messages[0].parts.filter((p) => p.source.startsWith('Lore'));
    assert.deepEqual(lore.map((p) => p.text), expected.map((n) => 'Rule ' + n));
    if (expected.includes(0)) assert.match(lore[0].source, /moon/);
    assert.doesNotMatch(report.omissions.join(' '), /Rule \d/);
  }
});

test('comparison library appends new models to an old frozen test after restart and restores prompt history', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'model-lab-'));
  const file = join(dir, 'lab.db');
  const requests = [];
  let active = 0;
  const fetcher = async (url, init) => {
    if (url.endsWith('/models'))
      return Response.json({ data: Array.from({length: 50}, (_, i) => ({ id: 'Model-' + i })) });
    assert.equal(++active, 1);
    const body = JSON.parse(init.body);
    requests.push(body);
    await sleep(1);
    active--;
    return reply('Reply from ' + body.model);
  };
  let core = createCore(file, { fetcher });
  t.after(async () => {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { connection } = await core.action('connect', {
    name: 'Local', url: 'https://local.invalid/v1', key: 'never-persist-with-the-test',
  });
  const profiles = Array.from({ length: 50 }, (_, i) => ({
    connection, model: 'Model-' + i, context: 16000, reserve: 500,
    pre: 'Original global', system: 'You are {{char}} #' + i, post: 'End',
    params: { temperature: 0.01 * i },
  }));
  const { id: chat, room } = core.state().chats[0];
  const current = () => selectedBranch(core, chat);
  const wait = async () => {
    for (let n = 0; n < 500 && core.thread(chat).comparison.status === 'running'; n++) await sleep(6);
    assert.equal(core.thread(chat).comparisons.some((g) => g.status === 'running'), false);
  };
  await core.action('context', { chat, persona: 'Ivy', note: 'Old note', depth: 1 });
  await core.action('compare', { ...current(), text: 'Test one', profiles: profiles.slice(0,45) });
  await wait();
  const first = core.thread(chat).comparison;
  assert.equal(first.candidates.length, 45);
  assert.equal(requests.length, 45);
  assert.equal(requests[44].temperature, 0.44);
  const job = first.candidates[44].job;
  await core.action('keepComparison', { ...current(), comparison: first.id, job });
  await core.action('compare', { ...current(), text: 'Test two', profiles: profiles.slice(0,2) });
  await wait();
  assert.equal(requests[45].messages.filter(m => m.role === 'assistant').at(-1).content, 'Reply from Model-44');
  await core.action('context', { chat, persona: 'Max', note: 'New note' });
  await core.action('card', { room, name: 'Changed card', description: 'Changed' });
  const unchanged = current();
  await core.close();
  core = createCore(file, { fetcher });
  const inspect = await core.action('inspect', { ...current(), job });
  assert.deepEqual(inspectedMessages(inspect), requests[44].messages);
  assert.doesNotMatch(JSON.stringify(inspect), /never-persist-with-the-test/);
  const extra = { ...current(), comparison: first.id, count: 45,
    profiles: [{ ...profiles[45], pre: 'Other global', post: 'Other post' }] };
  await core.action('compare', extra);
  await wait();
  assert.deepEqual(current(), unchanged);
  const thread = core.thread(chat);
  assert.equal(thread.comparisons.length, 2);
  assert.equal(thread.comparisons[0].candidates.length, 46);
  assert.equal(thread.turns.filter((turn) => turn.role === 'user').length, 2);
  assert.equal(requests[47].messages.at(-1).content, 'End');
  assert.match(requests[47].messages[0].content, /Original global/);
  assert.match(requests[47].messages[0].content, /#45/);
  assert.deepEqual(requests[47].messages.slice(1), requests[44].messages.slice(1));
  await assert.rejects(core.action('compare', extra), /comparison changed/);
  await core.action('compare', { ...extra, count: 46, profiles: [profiles[44]] });
  await wait();
  assert.ok(Number.isInteger(requests[0].seed));
  assert.ok(requests.slice(0,45).every(r=>r.seed===requests[0].seed));
  assert.equal(requests[47].seed,requests[0].seed);
  assert.notEqual(requests[48].seed,requests[44].seed);
  assert.deepEqual(requests[48], { ...requests[44], seed:requests[48].seed });
  const backup = await core.action('backupTree', current());
  const { chat: copied } = await core.action('restoreTree', { chat, id: backup.id });
  const restored = core.thread(copied);
  assert.equal(restored.comparisons.length, 2);
  const earlier = restored.comparisons[0];
  assert.notEqual(earlier.id, first.id);
  assert.equal(earlier.candidates.at(-1).round,2);
  assert.equal(earlier.candidates.at(-1).seed,requests[48].seed);
  const otherJob = earlier.candidates[44].job;
  await assert.rejects(core.action('inspect', { ...current(), job: otherJob }), /selected branch/);
  await core.action('deleteChat', { chat });
  const copy = selectedBranch(core, copied);
  const report = await core.action('inspect', { ...copy, job: otherJob });
  assert.deepEqual(inspectedMessages(report), requests[44].messages);
  await core.action('keepComparison', { ...copy, comparison: earlier.id, job: otherJob, revisit: true });
  assert.equal(core.thread(copied).chat.leaf, earlier.kept);
});

test('upgrading the latest-only comparison table recovers earlier tests without fabricating prompts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'model-upgrade-'));
  const file = join(dir, 'lab.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { core, chat, profile } = await setup(t, async () => reply('Example'), { file, manualClose: true });
  const api = await core.action('connect', { name: 'Other', url: 'https://other.invalid/v1' });
  const profiles = [profile, { ...profile, connection: api.connection, model: api.model }];
  for (const text of ['First test', 'Second test']) {
    await core.action('compare', { ...selectedBranch(core, chat), text, profiles });
    for (let n = 0; n < 100 && core.thread(chat).comparison.status === 'running'; n++) await sleep(5);
    assert.equal(core.thread(chat).comparison.status, 'done');
  }
  const [first, last] = core.thread(chat).comparisons;
  await core.close();
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE comparisons(chat TEXT PRIMARY KEY, id TEXT, parent TEXT, candidates TEXT, status TEXT, kept TEXT)');
  db.prepare('INSERT INTO comparisons VALUES(?,?,?,?,?,NULL)').run(chat, last.id, last.parent,
    JSON.stringify(last.candidates.map(({ name, model, server, job }) => ({ name, model, server, job }))), 'done');
  db.exec('PRAGMA user_version=0; DROP TABLE comparison_inputs; DROP TABLE comparison_sets');
  db.close();
  const reopened = createCore(file);
  t.after(() => reopened.close());
  const groups = reopened.thread(chat).comparisons;
  assert.deepEqual(groups.map(g => g.id), [first.id, last.id]);
  for (const group of groups) {
    assert.equal(group.saved, 0);
    assert.deepEqual(group.candidates.map(c => c.connection), [profile.connection, api.connection]);
    assert.deepEqual(await reopened.action('inspect', {
      ...selectedBranch(reopened, chat), job: group.candidates[1].job,
    }), { unavailable: true });
  }
});

test('repeated regens create separate alternatives from one edited input and leave later turns intact', async (t) => {
  const {core, chat, send, done, profile, requests} = await setup(t, async (_, i) => {
    await sleep(4);
    return reply('Answer ' + i);
  });
  await send({text:'Baseball'});
  await done();
  const {turns} = core.thread(chat);
  const original = turns.at(-1);
  await core.action('edit',{...selectedBranch(core,chat),turn:original.parent,text:'Basketball'});
  const payload = {...selectedBranch(core,chat), mode:'regen', turn:original.id, repeats:3, profile};
  for (const repeats of [0, -2, 1.25, '2', 101, null])
    await assert.rejects(core.action('generate',{...payload,repeats}),/number of regens/);
  await assert.rejects(core.action('generate',{...payload,mode:'send',text:'oops'}),/Only regenerate/);
  assert.equal(core.thread(chat).turns.length,turns.length);
  await core.action('generate',payload);
  assert.deepEqual(core.state().jobs.find(j=>j.chat===chat).queue,{position:1,total:3});
  await done();
  const result=core.thread(chat);
  assert.equal(result.comparisons.length,0);
  assert.deepEqual(result.turns.filter(t=>t.parent===original.parent).map(t=>t.content),
    ['Answer 1','Answer 2','Answer 3','Answer 4']);
  assert.equal(result.chat.leaf,result.turns.at(-1).id);
  assert.equal(requests.length,4);
  for (const {body} of requests.slice(1)) {
    assert.deepEqual(body.messages,requests[1].body.messages);
    assert.equal(body.messages.at(-1).content,'Basketball');
    assert.equal(body.tools,undefined);
  }
  await send({text:'Later question'});
  await done();
  const later=selectedBranch(core,chat);
  await core.action('generate',{...later,mode:'regen',turn:result.chat.leaf,profile,repeats:2});
  await done();
  assert.deepEqual(selectedBranch(core,chat),later);
  assert.equal(requests.length,7);
  assert.deepEqual(requests.at(-1).body.messages,requests[1].body.messages);
});

test('stopping a repeated regen at the second job keeps the first new reply', async (t) => {
  const paused=Promise.withResolvers();
  const {core,chat,send,done,profile,requests}=await setup(t,async(init,i)=>{
    if(i===3) {
      paused.resolve();
      return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason)));
    }
    return reply('Answer '+i);
  });
  await send();
  await done();
  const start=await core.action('generate',{...selectedBranch(core,chat),mode:'regen',profile,repeats:4});
  await paused.promise;
  assert.deepEqual(core.state().jobs.find(j=>j.chat===chat).queue,{position:2,total:4});
  await core.action('stop',{job:start.job});
  const thread=core.thread(chat);
  assert.equal(requests.length,3);
  assert.equal(thread.turns.find(t=>t.id===thread.chat.leaf).content,'Answer 2');
  assert.equal(thread.turns.length,4);
});

test('deleteNote removes a room note, enforces stale-edit protection, emits sync, and isolates rooms', async (t) => {
  const changes = [];
  const { core } = await setup(t, async () => reply('ok'), {
    changed: (chat, event) => changes.push({ chat, event }),
  });
  const roomA = core.state().rooms[0].id;
  const { room: roomB } = await core.action('room', { name: 'Room B', greeting: 'Hi from B' });
  const noteA = await core.action('note', { room: roomA, title: 'A note', body: 'Initial A' });
  const noteB = await core.action('note', { room: roomB, title: 'B note', body: 'Initial B' });

  await assert.rejects(core.action('deleteNote', { room: roomA }), /saved note/i);
  await assert.rejects(core.action('deleteNote', { id: noteA.id }), /saved note/i);
  await assert.rejects(
    core.action('deleteNote', { id: noteA.id, room: 'missing-room', base: noteA }),
    /Room not found/i,
  );
  // Room isolation: deleting Room B's note using Room A's id must fail and leave Room B untouched
  await assert.rejects(
    core.action('deleteNote', { id: noteB.id, room: roomA, base: noteB }),
    /not found/i,
  );
  assert.ok(core.state().notes.some((n) => n.id === noteB.id && n.room === roomB));

  // Stale-edit protection: editing noteA invalidates deleting with the old base (or without base)
  const updatedA = await core.action('note', { ...noteA, base: noteA, body: 'Updated A' });
  await assert.rejects(
    core.action('deleteNote', { id: noteA.id, room: roomA }),
    /changed/i,
  );
  await assert.rejects(
    core.action('deleteNote', { id: noteA.id, room: roomA, base: noteA }),
    /changed/i,
  );
  assert.equal(core.state().notes.find((n) => n.id === noteA.id)?.body, 'Updated A');

  // Valid delete succeeds, emits sync, removes noteA only, and rejects repeat delete
  const beforeChanges = changes.length;
  const receipt = await core.action('deleteNote', { id: noteA.id, room: roomA, base: updatedA });
  assert.deepEqual(receipt, { deleted: true, id: noteA.id, room: roomA });
  assert.ok(changes.length > beforeChanges, 'deleteNote should emit a sync change');
  assert.ok(!core.state().notes.some((n) => n.id === noteA.id));
  assert.ok(core.state().notes.some((n) => n.id === noteB.id && n.room === roomB && n.body === 'Initial B'));
  await assert.rejects(
    core.action('deleteNote', { id: noteA.id, room: roomA, base: updatedA }),
    /not found/i,
  );
  const [trashed]=core.state().trashedNotes;
  assert.ok(trashed.token && !('body' in trashed));
  const token=trashed.token;
  await assert.rejects(core.action('restoreNote',{room:roomB,token}),/Trash/);
  const replacement=await core.action('note',{room:roomA,title:updatedA.title,body:'New copy'});
  const restored=await core.action('restoreNote',{room:roomA,token});
  assert.notEqual(restored.id,noteA.id);
  assert.equal(restored.body,updatedA.body);
  assert.equal(core.state().notes.find(n=>n.id===replacement.id).body,'New copy');
  await assert.rejects(core.action('restoreNote',{room:roomA,token}),/Trash/);
  await assert.rejects(core.action('note',{...updatedA,base:updatedA}),/changed/);
});
