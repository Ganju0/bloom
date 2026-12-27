import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleWindowFocus, gridRects, canvasWindowId, isCanvasWindowId, canvasTurnFromWindowId, titleOfHtml } from '../src/desktop-layout.mjs';

function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test('gridRects places 4 windows in a non-overlapping 2x2 grid inside desktop bounds', () => {
  const rects = gridRects(4, 900, 760, 'grid4');
  assert.equal(rects.length, 4);
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    assert.ok(r.x >= 6 && r.y >= 6, 'left/top margin respected');
    assert.ok(r.x + r.w <= 900, 'right bound respected');
    assert.ok(r.y + r.h <= 760, 'bottom taskbar clearance respected');
    for (let j = i + 1; j < rects.length; j++) {
      assert.equal(overlaps(r, rects[j]), false, `cell ${i} and ${j} must not overlap`);
    }
  }
  // Top row shares y, bottom row shares y, left col shares x, right col shares x
  assert.equal(rects[0].y, rects[1].y);
  assert.equal(rects[2].y, rects[3].y);
  assert.equal(rects[0].x, rects[2].x);
  assert.equal(rects[1].x, rects[3].x);
  assert.ok(rects[2].y > rects[0].y + rects[0].h);
});

test('cycleWindowFocus visits every visible window deterministically forward and backward', () => {
  const start = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const seen = [];
  let cur = start;
  for (let i = 0; i < 4; i++) {
    cur = cycleWindowFocus(cur, 1);
    seen.push(cur.at(-1).id);
  }
  assert.deepEqual(seen, ['c', 'b', 'a', 'd']);
  assert.deepEqual(
    cur.map((w) => w.id),
    start.map((w) => w.id),
    'full forward cycle returns to exact starting order',
  );

  // Reverse cycle restores previous top
  const prev = cycleWindowFocus(start, -1);
  assert.equal(prev.at(-1).id, 'a');
  const back = cycleWindowFocus(prev, 1);
  assert.deepEqual(
    back.map((w) => w.id),
    start.map((w) => w.id),
  );

  // Hidden windows stay out of active cycling when >=2 visible windows exist
  const mixed = [{ id: 'h', hidden: true }, { id: 'x' }, { id: 'y' }];
  const next = cycleWindowFocus(mixed, 1);
  assert.equal(next[0].id, 'h');
  assert.equal(next[0].hidden, true);
  assert.equal(next.at(-1).id, 'x');
});

import {
  clampWindowRect,
  normalizeWindowArrangement,
  serializeWindowArrangement,
  shouldPersistWindowArrangement,
} from '../src/desktop-layout.mjs';

test('clampWindowRect fits oversized or offscreen saved rects inside a smaller viewport', () => {
  const r = clampWindowRect({ x: 1100, y: 700, w: 960, h: 820 }, 800, 600);
  assert.ok(r.w <= 800 && r.h <= 600 - 54);
  assert.ok(r.x >= 0 && r.x + r.w <= 800);
  assert.ok(r.y >= 0 && r.y + r.h <= 600 - 54);

  const neg = clampWindowRect({ x: -50, y: -20, w: 100, h: 80 }, 1280, 720);
  assert.equal(neg.x, 0);
  assert.equal(neg.y, 0);
  assert.equal(neg.w, 280);
  assert.equal(neg.h, 180);
});

test('normalizeWindowArrangement filters uninstalled apps, deduplicates, clamps rects, and round-trips', () => {
  const snap = serializeWindowArrangement(
    [
      { id: 'notes', rect: { x: 1200, y: 650, w: 900, h: 700 }, hidden: true },
      { id: 'notes', rect: { x: 10, y: 10, w: 400, h: 300 } },
      { id: 'removed-vault-app', rect: { x: 20, y: 20, w: 400, h: 300 } },
      { id: 'files', maximized: true, rect: { x: 40, y: 50, w: 500, h: 400 }, restore: { x: 1000, y: 500, w: 800, h: 600 } },
    ],
    [{ x: 900, y: 10, w: 500, h: 700 }, undefined],
    false,
  );
  const norm = normalizeWindowArrangement(snap, ['notes', 'files'], 800, 600);
  assert.equal(norm.wins.length, 2);
  assert.deepEqual(norm.wins.map((w) => w.id), ['notes', 'files']);
  assert.equal(norm.wins[0].hidden, true);
  assert.ok(norm.wins[0].rect.x + norm.wins[0].rect.w <= 800);
  assert.equal(norm.wins[1].maximized, true);
  assert.ok(norm.wins[1].restore.x + norm.wins[1].restore.w <= 800);
  assert.equal(norm.chatOpen, false);
  assert.ok(norm.chatFrames[0] && norm.chatFrames[0].x + norm.chatFrames[0].w <= 800);
  assert.equal(norm.chatFrames[1], undefined);
});

test('normalizeWindowArrangement clamps split chatFrames as a non-overlapping pair on narrow viewports', () => {
  const saved = {
    wins: [],
    chatFrames: [
      { x: 840, y: 6, w: 436, h: 754 },
      { x: 450, y: 6, w: 370, h: 754 },
    ],
    chatOpen: true,
  };
  const norm = normalizeWindowArrangement(saved, ['notes'], 900, 800, 900);
  assert.ok(norm.chatFrames[0] && norm.chatFrames[1]);
  assert.ok(norm.chatFrames[1].x + norm.chatFrames[1].w + 6 <= norm.chatFrames[0].x);
});

test('normalizeWindowArrangement ignores malformed nested restore values', () => {
  const normalized = normalizeWindowArrangement(
    {
      wins: [
        { id: 'notes', rect: { x: 10, y: 20, w: 400, h: 300 }, restore: {} },
        { id: 'files', rect: { x: 30, y: 40, w: 400, h: 300 }, restore: [1, 2, 3, 4] },
        { id: 'books', rect: { x: 50, y: 60, w: 400, h: 300 }, restore: { x: 10, y: 20 } },
        { id: 'tools', rect: { x: 70, y: 80, w: 400, h: 300 }, restore: { x: 12, y: 24, w: 320, h: 240 } },
      ],
      chatOpen: true,
    },
    ['notes', 'files', 'books', 'tools'],
    1280,
    800,
    900,
  );
  assert.equal(normalized.wins.find((w) => w.id === 'notes')?.restore, undefined);
  assert.equal(normalized.wins.find((w) => w.id === 'files')?.restore, undefined);
  assert.equal(normalized.wins.find((w) => w.id === 'books')?.restore, undefined);
  assert.deepEqual(normalized.wins.find((w) => w.id === 'tools')?.restore, { x: 12, y: 24, w: 320, h: 240 });
});

test('multiple coexisting temporary canvas window IDs parse, title, and tile cleanly', () => {
  const idA = canvasWindowId('turn-101');
  const idB = canvasWindowId('turn-202');
  assert.equal(idA, 'canvas-turn-101');
  assert.notEqual(idA, idB);
  assert.equal(isCanvasWindowId(idA), true);
  assert.equal(isCanvasWindowId('canvas'), false);
  assert.equal(isCanvasWindowId('canvas-'), false);
  assert.equal(isCanvasWindowId('vault-abc'), false);
  assert.equal(canvasTurnFromWindowId(idB), 'turn-202');
  assert.equal(titleOfHtml('<html><head><title>  Party   Map </title></head></html>'), 'Party Map');
  assert.equal(titleOfHtml('<div>no title</div>', 'Canvas'), 'Canvas');
  const rects = gridRects(2, 1200, 800, 2);
  assert.equal(rects.length, 2);
  assert.ok(rects[0].x + rects[0].w <= rects[1].x);
});

test('shouldPersistWindowArrangement skips mobile mode and immediate mobile-to-desktop transitions', () => {
  assert.equal(
    shouldPersistWindowArrangement({ mobile: true, wasMobile: true, roomKey: 'c1', loadedRoom: 'c1' }),
    false,
  );
  assert.equal(
    shouldPersistWindowArrangement({ mobile: false, wasMobile: true, roomKey: 'c1', loadedRoom: 'c1' }),
    false,
  );
  assert.equal(
    shouldPersistWindowArrangement({ mobile: true, wasMobile: false, roomKey: 'c1', loadedRoom: 'c1' }),
    false,
  );
  assert.equal(
    shouldPersistWindowArrangement({ mobile: false, wasMobile: false, roomKey: 'c1', loadedRoom: '' }),
    false,
  );
  assert.equal(
    shouldPersistWindowArrangement({ mobile: false, wasMobile: false, roomKey: '', loadedRoom: '' }),
    false,
  );
  assert.equal(
    shouldPersistWindowArrangement({ mobile: false, wasMobile: false, roomKey: 'c1', loadedRoom: 'c1' }),
    true,
  );
});
