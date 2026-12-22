import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { recentPrompts } from '../server/prompt.mjs';
import { validSummaries } from '../server/context.mjs';
import { extractCanvasHtml, replaceCanvasHtml } from '../server/canvas-html.mjs';
import { generateThumbnail } from '../server/thumbnails.mjs';
import { fixture } from './app-fixture.mjs';

test('CORE-01: recentPrompts.remember replacing same job does not overcount size or throw on eviction', () => {
  const cache = recentPrompts();
  const big = { payload: 'x'.repeat(200_000) };
  for (let i = 0; i < 60; i++) {
    cache.remember('job-1', 'turn-1', { ...big, iter: i });
  }
  assert.equal(cache.get('job-1').iter, 59);
  cache.forget('turn-1');
  assert.equal(cache.get('job-1').unavailable, true);
});

test('CORE-02: validSummaries preserves summary when pre-existing pinned source stays pinned across unrelated edits', () => {
  const chat = {
    summaries: [{ id: 's1', ids: ['t1', 't2'], text: 'recap' }],
    edits: { t1: { pinned: true }, t2: {} },
    revisions: { t1: 'r1', t2: 'r2' },
  };
  // Unrelated edit on t3; t1 remains pinned
  const kept = validSummaries(chat, { t1: { pinned: true }, t2: {}, t3: { excluded: true } }, chat.revisions);
  assert.equal(kept.length, 1);

  // Toggling pin state on t1 retires the summary
  const retired = validSummaries(chat, { t1: { pinned: false }, t2: {} }, chat.revisions);
  assert.equal(retired.length, 0);
});

test('M-01 & LEAD-05: canvas-html ignores non-HTML fences/inline code, handles script </html>, partial raw HTML, and multiple blocks', () => {
  const doc = '<!doctype html>\n<html><body><script>const s = "</html>";</script><p>ok</p></body></html>';

  // M-01: non-HTML fences & inline code are ignored
  const mdFence = '```markdown\n' + doc + '\n```';
  assert.equal(extractCanvasHtml(mdFence), '');
  assert.equal(replaceCanvasHtml(mdFence), mdFence);

  const textFence = '```text\n<html><body>hello</body></html>\n```';
  assert.equal(extractCanvasHtml(textFence), '');

  const inline = 'Example: `<!doctype html><html><body>hi</body></html>` here.';
  assert.equal(extractCanvasHtml(inline), '');

  // LEAD-05: script literal </html> does not truncate raw HTML
  assert.equal(extractCanvasHtml(doc), doc);

  // LEAD-05: partial raw HTML without inner tag is suppressed during streaming
  const partial = 'Here it is.\n\n<html>Loading the story…';
  assert.equal(extractCanvasHtml(partial), '');
  assert.equal(replaceCanvasHtml(partial, ''), 'Here it is.\n\n');

  // LEAD-05: two fenced docs expose first and do not silently strip the second
  const two = '```html\n<html><body>one</body></html>\n```\nMiddle\n```html\n<html><body>two</body></html>\n```';
  assert.match(extractCanvasHtml(two), /one/);
  const replaced = replaceCanvasHtml(two, '[CANVAS]');
  assert.match(replaced, /\[CANVAS\]/);
  assert.match(replaced, /two/);
});

test('M-02: pure PNG thumbnail fallback rejects oversized dimensions before inflating', () => {
  // Craft a minimal valid PNG header claiming 9000x9000 RGB with tiny compressed IDAT
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    return Buffer.concat([len, t, data, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(9000, 0);
  ihdr.writeUInt32BE(9000, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(32))), chunk('IEND', Buffer.alloc(0))]);
  const start = Date.now();
  const res = generateThumbnail(png, 'image/png', 256, { preferPure: true });
  assert.equal(res, null);
  assert.ok(Date.now() - start < 500, 'should reject quickly without inflating');
});

test('LEAD-03: compare() with a new user prompt fires phrase_match event rules', async (t) => {
  const f = await fixture(t);
  await f.act('eventRuleCreate', {
    name: 'Compare note rule',
    room: f.room,
    trigger: 'phrase_match',
    pattern: 'magic-compare-trigger',
    effect: 'add_note',
    effectConfig: { title: 'From Compare', body: 'Triggered!' },
    maxCalls: 5,
  });
  const c = f.core().state().connections[0];
  await f.act('saveCustomModel', { name: 'Preset A', connection: c.id, model: c.models[0], tuning: { context: 4096, reserve: 256, temperature: 0.2 } });
  await f.act('saveCustomModel', { name: 'Preset B', connection: c.id, model: c.models[0], tuning: { context: 4096, reserve: 256, temperature: 0.8 } });
  const cms = f.core().state().customModels;
  const mA = cms.find((m) => m.name === 'Preset A');
  const mB = cms.find((m) => m.name === 'Preset B');
  f.script(() => ({ content: 'Reply A' }));
  f.script(() => ({ content: 'Reply B' }));
  await f.act('compare', {
    chat: f.chat,
    leaf: f.thread().chat.leaf,
    contextId: f.thread().chat.contextId,
    text: 'Please check magic-compare-trigger now',
    profiles: [
      { connection: c.id, model: c.models[0], preset: mA.id, updated: mA.updated, name: 'Preset A', context: 4096, reserve: 256, temperature: 0.2 },
      { connection: c.id, model: c.models[0], preset: mB.id, updated: mB.updated, name: 'Preset B', context: 4096, reserve: 256, temperature: 0.8 },
    ],
  });
  await f.done();
  const notes = f.core().state().notes.filter((n) => n.room === f.room && n.title === 'From Compare');
  assert.equal(notes.length, 1);
});
