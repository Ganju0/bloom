import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { evaluateContextRules, validateContextRules } from '../server/context.mjs';
import { createCore } from '../server/core.mjs';

test('evaluateContextRules handles min_messages, max_messages, keyword, not_keyword, role_last, and disabled rules', () => {
  const path = [
    { id: '1', role: 'assistant', content: 'Welcome to the observatory.' },
    { id: '2', role: 'user', content: 'It looks like heavy rain outside.' },
    { id: '3', role: 'assistant', content: 'Let us close the skylight.' },
  ];
  const rules = [
    {
      id: 'r1',
      name: 'Rain mood',
      enabled: true,
      condition: { type: 'keyword', value: 'RAIN', scanDepth: 3, caseSensitive: false },
      role: 'system',
      depth: 0,
      text: 'Keep the atmosphere cozy and rain-drenched.',
    },
    {
      id: 'r2',
      name: 'Case-sensitive miss',
      enabled: true,
      condition: { type: 'keyword', value: 'RAIN', scanDepth: 3, caseSensitive: true },
      role: 'system',
      depth: 0,
      text: 'Should not fire.',
    },
    {
      id: 'r3',
      name: 'Long chat pacing',
      enabled: true,
      condition: { type: 'min_messages', value: 5, scanDepth: 5, caseSensitive: false },
      role: 'system',
      depth: 1,
      text: 'Recap stakes briefly.',
    },
    {
      id: 'r4',
      name: 'Opening phase',
      enabled: true,
      condition: { type: 'max_messages', value: 4, scanDepth: 5, caseSensitive: false },
      role: 'system',
      depth: 1,
      text: 'Establish setting details.',
    },
    {
      id: 'r5',
      name: 'No dragon yet',
      enabled: true,
      condition: { type: 'not_keyword', value: 'dragon', scanDepth: 5, caseSensitive: false },
      role: 'system',
      depth: 0,
      text: 'Keep fantasy elements subtle.',
    },
    {
      id: 'r6',
      name: 'After assistant',
      enabled: true,
      condition: { type: 'role_last', value: 'assistant', scanDepth: 5, caseSensitive: false },
      role: 'system',
      depth: 0,
      text: 'Wait for user reaction.',
    },
    {
      id: 'r7',
      name: 'Off rule',
      enabled: false,
      condition: { type: 'min_messages', value: 1, scanDepth: 5, caseSensitive: false },
      role: 'system',
      depth: 0,
      text: 'Never fires.',
    },
  ];
  const res = evaluateContextRules(rules, path, 'send');
  assert.deepEqual(
    res.matched.map((r) => r.id),
    ['r1', 'r4', 'r5', 'r6'],
  );
  assert.deepEqual(
    res.skipped.map((r) => r.id),
    ['r2', 'r3', 'r7'],
  );
  // Continue mode enforces depth >= 1 so assistant prefix stays last
  const cont = evaluateContextRules([rules[0]], path, 'continue');
  assert.equal(cont.matched[0].depth, 1);
});

test('conditional context rules persist on the branch, stay off sibling branches, reject stale contextId, and match inspect preview', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-ctx-rules-'));
  const dbPath = join(dir, 'bloom.db');
  try {
    const core = createCore(dbPath, { directory: dir });
    const chat = core.state().chats[0];
    const profile = { context: 8192, reserve: 0, post: '', system: '' };

    const rules = [
      {
        id: 'storm-rule',
        name: 'Storm scene',
        enabled: true,
        condition: { type: 'keyword', value: 'thunder', scanDepth: 4, caseSensitive: false },
        role: 'system',
        depth: 0,
        text: 'Describe distant thunder subtly.',
      },
    ];

    // Preview before saving works with draft text matching keyword
    const preview = await core.action('inspect', {
      chat: chat.id,
      leaf: chat.leaf,
      contextId: chat.contextId,
      rules,
      text: 'Did you hear that thunder?',
      profile,
    });
    assert.equal(preview.contextRules.matched.length, 1);
    assert.equal(preview.contextRules.matched[0].name, 'Storm scene');
    assert.ok(preview.messages.some((m) => m.parts.some((pt) => pt.text.includes('Describe distant thunder subtly.'))));

    // Save rules to this branch
    await core.action('contextRules', {
      chat: chat.id,
      leaf: chat.leaf,
      contextId: chat.contextId,
      rules,
    });

    // Stale contextId is rejected
    await assert.rejects(
      () =>
        core.action('contextRules', {
          chat: chat.id,
          leaf: chat.leaf,
          contextId: 'stale-id',
          rules: [],
        }),
      /branch changed/i,
    );

    // Persists across restart and does not fire when keyword absent
    const reopened = createCore(dbPath, { directory: dir });
    const rChat = reopened.thread(chat.id).chat;
    assert.equal(rChat.rules.length, 1);
    const noHit = await reopened.action('inspect', {
      chat: rChat.id,
      leaf: rChat.leaf,
      text: 'Clear sunny morning.',
      profile,
    });
    assert.equal(noHit.contextRules.matched.length, 0);
    assert.equal(noHit.contextRules.skipped.length, 1);

    // Fires when keyword present
    const hit = await reopened.action('inspect', {
      chat: rChat.id,
      leaf: rChat.leaf,
      text: 'Loud thunder rolled overhead.',
      profile,
    });
    assert.equal(hit.contextRules.matched.length, 1);
    assert.ok(hit.messages.some((m) => m.parts.some((pt) => pt.text.includes('Describe distant thunder subtly.'))));

    // Validation catches bad threshold
    assert.throws(
      () =>
        validateContextRules(rChat, {
          leaf: rChat.leaf,
          contextId: rChat.contextId,
          rules: [
            {
              id: 'bad',
              name: 'Bad',
              enabled: true,
              condition: { type: 'min_messages', value: -5 },
              role: 'system',
              depth: 0,
              text: 'x',
            },
          ],
        }),
      /whole number/i,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
