import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

test('Palette sampling is repeatable across 120 synthetic color gradients and neutral art', async () => {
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
  const { analyze } = mod.exports;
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
});
