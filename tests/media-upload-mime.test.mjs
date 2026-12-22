import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app } from '../server/index.mjs';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

async function httpGet(service, urlPath) {
  const headers = {};
  const chunks = [];
  const res = new Writable({
    write(chunk, _, done) {
      chunks.push(chunk);
      done();
    },
  });
  res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
  res.writeHead = (code, values) => {
    res.status = code;
    for (const [k, v] of Object.entries(values || {})) headers[k.toLowerCase()] = v;
  };
  await service.handle({ method: 'GET', url: urlPath, headers: {} }, res);
  return { status: res.status, headers, body: Buffer.concat(chunks) };
}

test('uploadMedia rejects HTML, SVG, and spoofed active payloads while canonicalizing valid media (SEC-04)', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-sec04-'));
  const service = app({ directory });
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const room = service.core.state().rooms[0].id;

  assert.throws(
    () => service.core.uploadMedia(room, 'evil.html', Buffer.from('<html><script>alert(1)</script></html>'), 'text/html'),
    /Unsupported media/i,
  );
  assert.throws(
    () => service.core.uploadMedia(room, 'evil.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'), 'image/svg+xml'),
    /Unsupported media/i,
  );
  assert.throws(
    () => service.core.uploadMedia(room, 'spoof.png', Buffer.from('<!doctype html><script>alert(1)</script>'), 'image/png'),
    /Unsupported media/i,
  );
  assert.throws(
    () => service.core.uploadMedia(room, 'spoof-svg.png', Buffer.from('  <svg onload="alert(1)"></svg>'), 'image/png'),
    /Unsupported media/i,
  );
  assert.throws(
    () => service.core.uploadMedia(room, 'script.js', Buffer.from('alert(1)'), 'application/javascript'),
    /Unsupported media/i,
  );

  // Valid PNG with generic octet-stream hint is canonicalized to image/png
  const okPng = service.core.uploadMedia(room, 'pic.bin', PNG_1X1, 'application/octet-stream');
  assert.equal(okPng.kind, 'image');
  assert.equal(okPng.mime, 'image/png');

  const served = await httpGet(service, '/api/media?id=' + encodeURIComponent(okPng.id));
  assert.equal(served.status, 200);
  assert.equal(served.headers['content-type'], 'image/png');
  assert.equal(served.headers['x-content-type-options'], 'nosniff');
  assert.match(served.headers['content-security-policy'] || '', /default-src 'none'/);
  assert.match(served.headers['content-security-policy'] || '', /sandbox/);

  const servedThumb = await httpGet(service, '/api/media?thumb=1&id=' + encodeURIComponent(okPng.id));
  assert.equal(servedThumb.status, 200);
  assert.equal(servedThumb.headers['x-content-type-options'], 'nosniff');
  assert.match(servedThumb.headers['content-security-policy'] || '', /default-src 'none'/);
  assert.match(servedThumb.headers['content-security-policy'] || '', /sandbox/);
});

test('/api/media neutralizes legacy DB rows with active HTML/SVG MIME types as inert attachments (SEC-04)', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-sec04-legacy-'));
  const service = app({ directory });
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const room = service.core.state().rooms[0].id;
  const legacyId = 'legacy-html-asset';
  const legacyFile = legacyId + '.bin';
  mkdirSync(join(directory, 'media'), { recursive: true });
  writeFileSync(join(directory, 'media', legacyFile), Buffer.from('<html><script>alert(1)</script></html>'));

  const db = new DatabaseSync(join(directory, 'bloom.db'));
  db.prepare(
    `INSERT INTO media_assets(id, room, shared_global, kind, mime, filename, size_bytes, prompt, workflow_id, workflow_name, params_json, job_id, chat_id, turn_id, created_at)
     VALUES(?,?,0,'image','text/html',?,38,'',NULL,'Upload','{}',NULL,NULL,NULL,?)`,
  ).run(legacyId, room, legacyFile, Date.now());
  db.close();

  const served = await httpGet(service, '/api/media?id=' + encodeURIComponent(legacyId));
  assert.equal(served.status, 200);
  assert.equal(served.headers['content-type'], 'application/octet-stream');
  assert.match(served.headers['content-disposition'] || '', /attachment/i);
  assert.equal(served.headers['x-content-type-options'], 'nosniff');
  assert.match(served.headers['content-security-policy'] || '', /default-src 'none'/);
  assert.match(served.headers['content-security-policy'] || '', /sandbox/);

  const servedThumb = await httpGet(service, '/api/media?thumb=1&id=' + encodeURIComponent(legacyId));
  assert.equal(servedThumb.status, 200);
  assert.equal(servedThumb.headers['content-type'], 'application/octet-stream');
  assert.match(servedThumb.headers['content-disposition'] || '', /attachment/i);
  assert.equal(servedThumb.headers['x-content-type-options'], 'nosniff');
  assert.match(servedThumb.headers['content-security-policy'] || '', /sandbox/);
});
