import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

async function loadGlass() {
  const { outputFiles } = await build({
    entryPoints: ['src/glass.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['react'],
  });
  const mod = { exports: {} };
  new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
  return mod.exports;
}

test('Automatic glass ignores masked canvas pixels and keeps real artwork', async () => {
  const { analyze, glassTone } = await loadGlass();
  const pixels = new Uint8ClampedArray(32 * 32 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels.set([150, 60, 200, 120 + (i % 32)], i);
  }
  // An empty sample URL tells useGlass to keep the room's own fallback.
  assert.equal(analyze(pixels, 'cafe').url, '');
  pixels[1000]++;
  assert.equal(analyze(pixels, 'real').url, 'real');
  for (let i = 0; i < pixels.length; i += 4) pixels.set([180 + (i % 32), 70, 30, 255], i);
  assert.equal(analyze(pixels, 'stripes').url, 'stripes');
  assert.equal(glassTone('#f6f7f4'), glassTone('#ffffff'));
  assert.notEqual(glassTone('#79ff9d'), glassTone('#ffffff'));
});

test('Palette sampling is repeatable across 120 synthetic color gradients and neutral art', async () => {
  const { analyze } = await loadGlass();
  const colors = new Set();
  for (let i = 0; i < 120; i++) {
    const pixels = new Uint8ClampedArray(32 * 32 * 4);
    for (let j = 0; j < 1024; j++) {
      for (let c = 0; c < 3; c++)
        pixels[j * 4 + c] = 127 + (60 + j / 16) * Math.cos(((i + 40 * c) * Math.PI) / 60);
      pixels[j * 4 + 3] = 255;
    }
    const result = analyze(pixels, 'test');
    assert.deepEqual(result, analyze(pixels, 'test'));
    assert.ok(result.light >= 0 && result.light <= 1);
    assert.match(result.tint, /^#[0-9a-f]{6}$/);
    colors.add(result.tint);
  }
  assert.equal(colors.size, 120);
  assert.equal(analyze(new Uint8ClampedArray([128, 127, 129, 255]), 'neutral').tint, '#c3c8dc');
  assert.equal(analyze(new Uint8ClampedArray([245, 120, 10, 0]), 'transparent').tint, '#aab8d4');

  // Top sky strip should not override a warm pink/rose mid-frame subject, and accents stay calm (not neon).
  const scene = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const i = (y * 32 + x) * 4;
      if (y < 7) {
        scene[i] = 120;
        scene[i + 1] = 180;
        scene[i + 2] = 230;
      } else {
        scene[i] = 190;
        scene[i + 1] = 132;
        scene[i + 2] = 148;
      }
      scene[i + 3] = 255;
    }
  }
  const rose = analyze(scene, 'sakura-scene').tint;
  const [r, g, b] = [1, 3, 5].map((off) => parseInt(rose.slice(off, off + 2), 16));
  assert.ok(r > b && r > g, 'Expected warm rose accent rather than sky blue, got ' + rose);
  assert.ok(r < 245, 'Expected calm glass accent rather than neon stretch, got ' + rose);
});

test('Room glass pressed-button color override excludes .primary buttons', () => {
  const css = readFileSync('src/style.css', 'utf8');
  const pressedIdx = css.indexOf("button[aria-pressed='true'],");
  const primaryIdx = css.indexOf('button.primary,');
  assert.ok(pressedIdx !== -1 && primaryIdx > pressedIdx, 'button.primary must follow button[aria-pressed=true]');
  assert.match(
    css,
    /button\.primary,[\s\S]*?color:\s*var\(--ink-on-accent,\s*#151416\)/,
    'button.primary should use --ink-on-accent for text contrast',
  );
  assert.match(
    css,
    /\[data-glass='room'\]\s*:is\([^)]*button\[aria-pressed='true'\]:not\([^)]*\.primary[^)]*\)/,
    'Room glass pressed-button color-mix rule must exclude .primary',
  );
});
