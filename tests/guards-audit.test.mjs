import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseCard } from '../server/cards.mjs';
import { compileWorkflow } from '../server/comfy.mjs';
import { createCore } from '../server/core.mjs';
import { awaitBase } from '../server/swap-queue.mjs';

test('event rules reject ambiguous dueAt+intervalMs timers and global no-room timer add_note rules', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-er-guards-'));
  try {
    const core = createCore(join(dir, 'bloom.db'));
    try {
      const room = core.state().rooms[0].id;
      await assert.rejects(
        () =>
          core.action('eventRuleCreate', {
            room,
            name: 'Ambiguous timer',
            trigger: 'timer',
            pattern: 'tick',
            condition: { dueAt: Date.now() + 1000, intervalMs: 5000 },
            effect: 'queue_notice',
            effectConfig: { text: 'hello' },
          }),
        /either dueAt or intervalMs/i,
      );

      await assert.rejects(
        () =>
          core.action('eventRuleCreate', {
            room: null,
            name: 'Global timer note',
            trigger: 'timer',
            pattern: 'tick',
            condition: { intervalMs: 5000 },
            effect: 'add_note',
            effectConfig: { title: 'Note', body: 'Body' },
          }),
        /require a target room/i,
      );
    } finally {
      await core.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swap-queue awaitBase enforces timeout even when fetcher ignores AbortSignal', async () => {
  const neverSettlingFetcher = () => new Promise(() => {});
  const keepAlive = setInterval(() => {}, 50);
  const start = Date.now();
  try {
    await assert.rejects(
      () =>
        awaitBase(
          neverSettlingFetcher,
          { url: 'http://127.0.0.1:9999/v1', key: '' },
          'test-model',
          new AbortController().signal,
          { poll: 50, timeout: 180 },
        ),
      /Timed out waiting for readiness/i,
    );
    assert.ok(Date.now() - start < 1500, 'awaitBase should settle promptly on timeout');
  } finally {
    clearInterval(keepAlive);
  }
});

test('parseCard rejects JSON V3 cards with unresolved embeded:// CHARX asset URIs', () => {
  const badCard = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Broken',
      assets: [{ type: 'icon', uri: 'embeded://assets/lore.txt', name: 'lore', ext: 'txt' }],
    },
  };
  assert.throws(
    () => parseCard(Buffer.from(JSON.stringify(badCard))),
    /Missing embedded CHARX asset/i,
  );

  const okCard = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Valid',
      assets: [{ type: 'icon', uri: 'ccdefault:', name: 'main', ext: 'png' }],
    },
  };
  assert.equal(parseCard(Buffer.from(JSON.stringify(okCard))).card.data.name, 'Valid');
});

test('compileWorkflow throws a clean cycle error instead of RangeError on cyclic subgraphs', () => {
  const cyclic = {
    nodes: [{ id: 1, type: 'sub-a', pos: [0, 0], inputs: [], outputs: [] }],
    links: [],
    definitions: {
      subgraphs: [
        {
          id: 'sub-a',
          nodes: [{ id: 2, type: 'sub-b', pos: [0, 0], inputs: [], outputs: [] }],
          links: [],
        },
        {
          id: 'sub-b',
          nodes: [{ id: 3, type: 'sub-a', pos: [0, 0], inputs: [], outputs: [] }],
          links: [],
        },
      ],
    },
  };
  assert.throws(
    () => compileWorkflow(cyclic, {}),
    (err) => !(err instanceof RangeError) && /Cyclic ComfyUI subgraph/i.test(err.message),
  );
});
