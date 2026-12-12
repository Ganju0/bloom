import test from 'node:test';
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
  t.after(() => core.close());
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
    preview.messages.reduce((n, m) => n + m.tokens, 0),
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
  const { messages } = await core.action('inspect', draft);
  profile.context = profile.reserve + messages[0].tokens + messages.at(-1).tokens;
  const fits = await core.action('inspect', draft);
  assert.deepEqual(fits.messages, [messages[0], messages.at(-1)]);
  assert.match(fits.omissions.join(' '), /#1–3 omitted/);
  assert.equal(fits.input + fits.reserve, profile.context);
  profile.context--;
  const over = await core.action('inspect', draft);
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

  stream.enqueue(
    new TextEncoder().encode(
      'data: {"choices":[{"delta":{"content":"In progress","reasoning_content":"Consider"}}]}\n\n',
    ),
  );
  await saved;
  const partial = await restart();
  assert.equal(partial.turns.at(-1).content, 'In progress');
  assert.equal(partial.turns.at(-1).thought, 'Consider');
  assert.equal(partial.chat.leaf, partial.turns.at(-1).id);

  await core.action('stop');
  await send({ mode: 'regen', turn: partial.chat.leaf });
  const reroll = await restart();
  assert.equal(reroll.chat.leaf, partial.chat.leaf);
  assert.equal(reroll.turns.length, partial.turns.length);
  await core.action('stop');
  await send({ mode: 'continue', turn: partial.chat.leaf });
  const continued = await restart();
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
test('Forking a game inside a chat preserves independent saves and prompt context', async (t) => {
  const { core, chat, send, done, requests } = await setup(t, () => reply('```html\n<p>Ready</p>\n```'));
  await send();
  await done();
  const turn = core.thread(chat).chat.leaf;
  await core.action('game', { turn, chat, state: { score: 7 } });
  await core.action('branch', { turn, chat });
  const alternate = core.thread(chat).chat.leaf;
  assert.notEqual(alternate, turn);
  assert.equal(core.canvas(alternate).state, '{"score":7}');
  await core.action('game', { turn: alternate, chat, state: { score: 9 } });
  assert.equal(core.canvas(turn).state, '{"score":7}');
  await send({ text: 'How did I do?' });
  await done();
  const content = requests.at(-1).body.messages.at(-2).content;
  assert.match(content, /"score":9/);
  assert.doesNotMatch(content, /<p>Ready/);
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
  old.exec('DROP VIEW runs; DROP TABLE metrics;');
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
