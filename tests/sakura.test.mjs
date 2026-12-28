import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { starterProfiles, wallpaperSource } from '../server/starters.mjs';
import { resolveDesktopAppearance } from '../src/desktop-appearance.mjs';

test('Sakura starts with CRT Blossom on both displays and a compact, square icon', async t => {
  const core = createCore(':memory:');
  t.after(() => core.close());
  const data = core.state();
  const [room, pi] = data.rooms;
  const portrait = core.art(room.id);
  assert.ok(portrait.length < 128 * 1024);
  const frame = Buffer.from(portrait).indexOf(Buffer.from([255, 192]));
  assert.ok(frame > 0);
  const pixels = Buffer.from(portrait);
  assert.equal(pixels.readUInt16BE(frame + 5), pixels.readUInt16BE(frame + 7));
  assert.ok(pixels.readUInt16BE(frame + 5) >= 512);
  assert.match(core.wallpaper(room.id), /Sakura Phosphor — CRT Blossom/);
  assert.equal(core.wallpaper(pi.id), null);
  for (const view of ['desktop','mobile']) {
    const {wallpaper} = resolveDesktopAppearance({data,room,view});
    assert.equal(wallpaper.source,'original');
    assert.ok(wallpaper.live);
  }
});

test('a personal Sakura scene and icon survive restart and other HTML still renders verbatim', t => {
  const dir = mkdtempSync(join(tmpdir(),'bloom-sakura-restart-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db = join(dir,'bloom.db');
  const custom = '<title>Sakura Phosphor — CRT Blossom</title>'.padEnd(10638);
  const icon = Buffer.from([1,2,3]);
  const sakura = starterProfiles().find(p=>p.source==='sakura');
  const core = createCore(db, {starters:[{...sakura,live:custom,portrait:icon.toString('base64')}]});
  const id = core.state().rooms[0].id;
  core.close();
  const after = createCore(db);
  t.after(()=>after.close());
  assert.equal(after.wallpaper(id),custom);
  assert.deepEqual(Buffer.from(after.art(id)),icon);
  const bytes = Buffer.from(custom);
  assert.equal(bytes.length,10640);
  assert.equal(wallpaperSource(custom),custom);
  assert.equal(wallpaperSource(bytes),bytes);
});
