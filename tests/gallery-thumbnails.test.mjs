import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { createCore } from '../server/core.mjs';
import { generateThumbnail, readImageDimensions, resizePngPure, THUMB_MAX } from '../server/thumbnails.mjs';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function makeSolidPng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 3] = (x * 7) & 0xff;
      raw[row + 1 + x * 3 + 1] = (y * 5) & 0xff;
      raw[row + 1 + x * 3 + 2] = 160;
    }
  }
  return Buffer.concat([PNG_SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('generateThumbnail downscales large images to <=256px preserving aspect ratio (ffmpeg + pure PNG fallback)', () => {
  const big = makeSolidPng(640, 480);
  const dims = readImageDimensions(big, 'image/png');
  assert.deepEqual(dims, { width: 640, height: 480, format: 'png' });

  const thumb = generateThumbnail(big, 'image/png');
  assert.ok(thumb, 'expected thumbnail for 640x480 image');
  assert.equal(thumb.width, THUMB_MAX);
  assert.equal(thumb.height, 192);
  const thumbDims = readImageDimensions(thumb.bytes, thumb.mime);
  assert.ok(thumbDims && thumbDims.width <= THUMB_MAX && thumbDims.height <= THUMB_MAX);

  const pure = resizePngPure(big, THUMB_MAX);
  assert.ok(pure, 'expected pure PNG fallback thumbnail');
  assert.equal(pure.mime, 'image/png');
  assert.equal(pure.width, THUMB_MAX);
  assert.equal(pure.height, 192);
  assert.deepEqual(readImageDimensions(pure.bytes, 'image/png'), { width: 256, height: 192, format: 'png' });

  // Small images (<=256px) skip redundant re-encoding
  const small = makeSolidPng(120, 90);
  assert.equal(generateThumbnail(small, 'image/png'), null);
  assert.equal(generateThumbnail(big, 'video/mp4'), null);
});

test('media gallery caches 256px thumbnails on disk, regenerates lazily, and cleans up on delete', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-thumbs-'));
  try {
    const core = createCore(join(dir, 'bloom.db'), { directory: dir });
    const room = core.state().rooms[0];
    const big = makeSolidPng(512, 256);
    const asset = core.uploadMedia(room.id, 'wide.png', big, 'image/png');

    // Original stays full-res
    const orig = core.readMedia(asset.id);
    assert.ok(orig);
    assert.equal(orig.isThumb, false);
    assert.deepEqual(readImageDimensions(orig.bytes, orig.asset.mime), { width: 512, height: 256, format: 'png' });

    // Thumbnail is cached in update-safe thumbnails/ dir and <=256px
    const thumbDir = join(dir, 'thumbnails');
    assert.ok(existsSync(thumbDir));
    const files = readdirSync(thumbDir).filter((f) => f.startsWith(asset.id));
    assert.equal(files.length, 1);

    const thumb = core.readMedia(asset.id, { thumb: true });
    assert.ok(thumb);
    assert.equal(thumb.isThumb, true);
    const tDims = readImageDimensions(thumb.bytes, thumb.asset.mime);
    assert.ok(tDims && tDims.width === 256 && tDims.height === 128);

    // Lazy regeneration if thumbnail file is missing
    unlinkSync(join(thumbDir, files[0]));
    assert.equal(readdirSync(thumbDir).filter((f) => f.startsWith(asset.id)).length, 0);
    const regenerated = core.readMedia(asset.id, { thumb: true });
    assert.ok(regenerated && regenerated.isThumb === true);
    assert.equal(readdirSync(thumbDir).filter((f) => f.startsWith(asset.id)).length, 1);

    // Delete cleans up both original and thumbnail
    await core.action('mediaDelete', { id: asset.id });
    assert.equal(readdirSync(thumbDir).filter((f) => f.startsWith(asset.id)).length, 0);
    assert.equal(core.readMedia(asset.id), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
