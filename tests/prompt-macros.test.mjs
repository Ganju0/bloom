import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expand, rollDice } from '../server/prompt.mjs';
import { createCore } from '../server/core.mjs';

test('expand resolves char, user, time, date, weekday, ISO macros, and bounded recorded dice rolls', () => {
  const fixedNow = new Date(2026, 11, 18, 9, 5, 7); // Friday, Dec 18, 2026 09:05:07 local
  const recordedRolls = [];
  let seq = 0;
  const fixedRng = () => [0.0, 0.5, 0.99][seq++ % 3];

  const out = expand(
    '{{char}} greets {{user}} on {{weekday}}, {{date}} ({{isodate}}) at {{time}} / {{isotime}}. Roll: {{roll:2d6+3}}, {{roll:d20}}, {{roll:1d8-1}}.',
    'Sakura',
    'Alex',
    { now: fixedNow, rng: fixedRng, recordedRolls },
  );

  assert.equal(
    out,
    'Sakura greets Alex on Friday, December 18, 2026 (2026-12-18) at 09:05 / 09:05:07. Roll: 8, 20, 0.',
  );
  assert.deepEqual(recordedRolls, [
    { expr: '2d6+3', rolls: [1, 4], modifier: 3, total: 8 },
    { expr: '1d20', rolls: [20], modifier: 0, total: 20 },
    { expr: '1d8-1', rolls: [1], modifier: -1, total: 0 },
  ]);
});

test('rollDice rejects out-of-bounds or malformed specs and leaves literal macro untouched', () => {
  assert.equal(rollDice('0d20'), null);
  assert.equal(rollDice('101d6'), null);
  assert.equal(rollDice('1d1'), null);
  assert.equal(rollDice('1d1001'), null);
  assert.equal(rollDice('1d20+5000'), null);
  assert.equal(rollDice('invalid'), null);

  const recordedRolls = [];
  const text = expand('Bad: {{roll:999d6}} {{roll:abc}} {{roll:1d1}}', 'Sakura', 'Alex', { recordedRolls });
  assert.equal(text, 'Bad: {{roll:999d6}} {{roll:abc}} {{roll:1d1}}');
  assert.deepEqual(recordedRolls, []);
});

test('Prompt Inspector preview and actual provider send agree 1:1 on recorded dice rolls', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-macros-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const sentBodies = [];
  const fetcher = async (url, opts) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test-model' }] });
    if (url.endsWith('/chat/completions')) {
      sentBodies.push(JSON.parse(opts.body));
      return new Response(
        'data: {"choices":[{"delta":{"content":"Nice roll!"}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return new Response('not found', { status: 404 });
  };

  const core = createCore(join(dir, 'bloom.sqlite'), { directory: dir, fetcher });
  t.after(() => core.close?.());

  const { connection, model } = await core.action('connect', {
    name: 'Mock',
    url: 'https://mock.invalid/v1',
    provider: 'compatible',
  });
  const init = core.state();
  const chatId = init.chats[0].id;
  const leaf = core.thread(chatId).chat.leaf;
  const draft = 'I check for traps ({{roll:1d20+4}}) on {{isodate}}.';
  const profile = { connection, model, context: 8192, reserve: 1024 };

  const inspected = await core.action('inspect', {
    chat: chatId,
    leaf,
    profile,
    text: draft,
  });
  assert.equal(inspected.rolls?.length, 1);
  assert.equal(inspected.rolls[0].expr, '1d20+4');
  const expectedTotal = inspected.rolls[0].total;
  assert.ok(expectedTotal >= 5 && expectedTotal <= 24);
  const previewUserMsg = inspected.messages.at(-1).parts[0].text;
  assert.ok(previewUserMsg.includes(`(${expectedTotal})`), 'preview should contain rolled total');
  assert.ok(!previewUserMsg.includes('{{roll:'), 'preview should expand roll macro');
  assert.ok(!previewUserMsg.includes('{{isodate}}'), 'preview should expand isodate macro');

  await core.action('generate', {
    chat: chatId,
    leaf,
    mode: 'send',
    profile,
    text: draft,
  });
  for (let i = 0; i < 100; i++) {
    const job = core.state().jobs.find((j) => j.chat === chatId);
    if (job?.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 10));
  }

  assert.equal(sentBodies.length, 1);
  const sentUserMsg = sentBodies[0].messages.at(-1).content;
  assert.equal(sentUserMsg, previewUserMsg, 'sent provider message must match Prompt Inspector preview 1:1');
});
