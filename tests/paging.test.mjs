import { createServer as createHttpServer } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app as createServer } from '../server/index.mjs';

test('server-side message-body paging: GET /api/turn-bodies (ids & before cursor), compact thread, search, and prompt integrity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-paging-'));
  let seq = 0;
  const fetcher = async (url) => {
    if (String(url).includes('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'paging-model', context_length: 32768 }] }), { status: 200 });
    }
    seq += 1;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: `Assistant reply #${seq} UNIQUE_TOKEN_${seq}` } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const service = createServer({ directory: dir, fetcher });
  const { core } = service;
  const httpServer = createHttpServer(service.handle);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const conn = await core.action('connect', {
      name: 'Local',
      url: 'http://127.0.0.1:9999/v1',
      models: ['paging-model'],
    });
    const profile = { connection: conn.connection, model: 'paging-model', context: 32768, reserve: 128 };
    const created = await core.action('room', { name: 'Archivist', greeting: 'Greeting ZERO_ROOT' });
    const chatId = created.chat;

    // Generate 12 pairs = 24 turns + 1 greeting = 25 turns total
    for (let i = 1; i <= 12; i++) {
      const leaf = core.thread(chatId).chat.leaf;
      await core.action('generate', { chat: chatId, leaf, mode: 'send', text: `User prompt #${i}`, profile });
      while (core.thread(chatId).runs.some((r) => r.status === 'running')) {
        await new Promise((r) => setTimeout(r, 10));
      }
    }

    // 1. Compact thread with pageSize=10 defers older turn bodies
    const compactRes = await fetch(`${baseUrl}/api/thread?id=${encodeURIComponent(chatId)}&compact=1&pageSize=10`);
    assert.equal(compactRes.status, 200);
    const compact = await compactRes.json();
    assert.equal(compact.turns.length, 25);
    const deferred = compact.turns.filter((t) => t.bodyDeferred);
    const hydrated = compact.turns.filter((t) => !t.bodyDeferred);
    assert.ok(deferred.length >= 10, `Expected older turns deferred, got ${deferred.length}`);
    assert.ok(hydrated.length >= 10, `Expected recent window hydrated, got ${hydrated.length}`);
    assert.equal(deferred[0].content, '');
    assert.ok(deferred[0].bodyChars > 0);

    // 2. Hydrate specific deferred IDs via GET /api/turn-bodies?chat=...&ids=...
    const sampleIds = deferred.slice(0, 3).map((t) => t.id);
    const idsRes = await fetch(
      `${baseUrl}/api/turn-bodies?chat=${encodeURIComponent(chatId)}&ids=${encodeURIComponent(sampleIds.join(','))}`,
    );
    assert.equal(idsRes.status, 200);
    const idsBody = await idsRes.json();
    assert.equal(idsBody.turns.length, 3);
    assert.ok(idsBody.turns[0].content.includes('ZERO_ROOT'));
    assert.equal(idsBody.turns[0].bodyDeferred, undefined);

    // 3. Cursor-based backward paging via GET /api/turn-bodies?chat=...&before=...&limit=8
    const firstHydrated = hydrated[0];
    const page1Res = await fetch(
      `${baseUrl}/api/turn-bodies?chat=${encodeURIComponent(chatId)}&before=${encodeURIComponent(firstHydrated.id)}&limit=8`,
    );
    assert.equal(page1Res.status, 200);
    const page1 = await page1Res.json();
    assert.equal(page1.turns.length, 8);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.nextBefore, page1.turns[0].id);
    assert.ok(page1.turns.every((t) => t.content.length > 0));

    // Second page reaches root with hasMore=false
    const page2Res = await fetch(
      `${baseUrl}/api/turn-bodies?chat=${encodeURIComponent(chatId)}&before=${encodeURIComponent(page1.nextBefore)}&limit=10`,
    );
    assert.equal(page2Res.status, 200);
    const page2 = await page2Res.json();
    assert.equal(page2.hasMore, false);
    assert.equal(page2.nextBefore, null);

    // Unknown chat and invalid leaf return clean 404 instead of 500
    assert.equal((await fetch(`${baseUrl}/api/turn-bodies?chat=no-such-chat&before=x`)).status, 404);
    assert.equal(
      (await fetch(`${baseUrl}/api/turn-bodies?chat=${encodeURIComponent(chatId)}&leaf=no-such-leaf&before=x`)).status,
      404,
    );
    assert.ok(page2.turns.some((t) => t.content.includes('ZERO_ROOT')));

    // 4. Full search & prompt assembly remain 100% intact across deferred turns
    const search = await core.action('searchTurns', { chat: chatId, query: 'reply #1 UNIQUE_TOKEN_1' });
    assert.equal(search.total, 1);

    const report = await core.action('inspect', {
      chat: chatId,
      leaf: compact.chat.leaf,
      mode: 'send',
      text: 'Final check',
      profile,
    });
    assert.ok(
      report.messages.some((m) => m.parts.some((p) => p.text.includes('UNIQUE_TOKEN_1'))),
      'Prompt assembly must still include early turns that were deferred in compact thread payload',
    );
  } finally {
    await new Promise((r) => httpServer.close(r));
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
