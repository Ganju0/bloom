import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCore } from '../server/core.mjs';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const wallFor = (core, room, view) =>
  core.state().wallpapers.find((w) => w.room === room && w.view === view)?.revision;

test('wallpaper action applies room and shared Gallery images while isolating private rooms and videos', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-wall-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const core = createCore(join(dir, 'bloom.sqlite'), { directory: dir });
  t.after(() => core.close?.());

  const init = core.state();
  const roomA = init.rooms[0].id;
  const roomB = init.rooms[1].id;

  const ownImg = core.uploadMedia(roomA, 'own.png', PNG_1X1, 'image/png');
  const otherPrivate = core.uploadMedia(roomB, 'private.png', PNG_1X1, 'image/png');
  const otherShared = core.uploadMedia(roomB, 'shared.png', PNG_1X1, 'image/png');
  await core.action('mediaShare', { id: otherShared.id, shared: true });
  const fakeVideo = core.uploadMedia(roomA, 'clip.mp4', Buffer.from('00000018667479706d703432', 'hex'), 'video/mp4');

  // Apply room-owned Gallery image to mobile only
  await core.action('wallpaper', { room: roomA, view: 'mobile', mediaId: ownImg.id });
  assert.ok(wallFor(core, roomA, 'mobile'), 'mobile wallpaper should be set');
  assert.equal(wallFor(core, roomA, 'desktop'), undefined, 'desktop wallpaper should remain unset');

  // Apply shared Gallery image from roomB to desktop independently
  await core.action('wallpaper', { room: roomA, view: 'desktop', mediaId: otherShared.id });
  assert.ok(wallFor(core, roomA, 'mobile'));
  assert.ok(wallFor(core, roomA, 'desktop'));
  assert.notEqual(wallFor(core, roomA, 'mobile'), wallFor(core, roomA, 'desktop'));

  // Private Gallery image from another room must be rejected
  await assert.rejects(
    () => core.action('wallpaper', { room: roomA, view: 'mobile', mediaId: otherPrivate.id }),
    /this room or shared Gallery/,
  );

  // Video asset must be rejected
  await assert.rejects(
    () => core.action('wallpaper', { room: roomA, view: 'mobile', mediaId: fakeVideo.id }),
    /must be an image/,
  );

  // Unknown mediaId must be rejected
  await assert.rejects(
    () => core.action('wallpaper', { room: roomA, view: 'mobile', mediaId: 'missing-id' }),
    /not found in Gallery/,
  );

  // Resetting mobile leaves desktop intact
  await core.action('wallpaper', { room: roomA, view: 'mobile', image: null });
  assert.equal(wallFor(core, roomA, 'mobile'), undefined);
  assert.ok(wallFor(core, roomA, 'desktop'));
});
