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
