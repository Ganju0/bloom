import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { mkdtempSync, rmSync, truncateSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../server/index.mjs';

function gallery(t, bytes = Buffer.from('0123456789')) {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-media-'));
  const service = app({ directory });
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const room = service.core.state().rooms[0].id;
  const { id } = service.core.uploadMedia(room, 'clip.mp4', bytes, 'video/mp4');
  const path = join(directory, 'media', id + '.mp4');
  const get = async (range, method = 'GET', extra = {}, cancel = false) => {
    const headers = {}, chunks = [];
    const res = new Writable({
      write(chunk, _, done) {
        chunks.push(chunk);
        if (cancel) this.destroy();
        done();
      },
    });
    res.setHeader = (key, value) => { headers[key] = value; };
    res.writeHead = (code, values) => {
      assert.equal(res.status, undefined);
      res.status = code;
      Object.assign(headers, values);
    };
    await service.handle({ method, url: '/api/media?id=' + id, headers: { range, ...extra } }, res);
    return { status: res.status, headers, chunks, body: Buffer.concat(chunks).toString() };
  };
  return { get, path };
}

test('Gallery serves bounded, open and suffix ranges from the actual file', async t => {
  const { get, path } = gallery(t);
  for (const [range, expected, positions] of [
    ['bytes=0-0','0','0-0'], ['bytes=4-6','456','4-6'], ['bytes=8-','89','8-9'],
    ['bytes=-3','789','7-9'], ['bytes=-99','0123456789','0-9'], ['BYTES=9-200','9','9-9'],
  ]) {
    const { status, headers, body } = await get(range);
    assert.equal(status, 206);
    assert.equal(headers['Content-Range'], 'bytes ' + positions + '/10');
    assert.equal(headers['Content-Length'], String(expected.length));
    assert.equal(headers['Accept-Ranges'], 'bytes');
    assert.equal(headers['Content-Type'], 'video/mp4');
    assert.equal(headers['Cache-Control'], 'private,max-age=86400');
    assert.equal(body, expected);
  }
  truncateSync(path, 4);
  assert.equal((await get('bytes=-2')).body, '23');
  truncateSync(path, 0);
  assert.equal((await get('bytes=0-')).status, 416);
  assert.equal((await get()).body, '');
  unlinkSync(path);
  assert.equal((await get()).status, 404);
});

test('Gallery distinguishes unsatisfiable ranges, full responses and metadata probes', async t => {
  const { get } = gallery(t);
  for (const range of ['bytes=10-', 'bytes=-0', 'bytes=999999999999999999999-']) {
    const { status, headers, body } = await get(range);
    assert.equal(status, 416);
    assert.equal(headers['Content-Range'], 'bytes */10');
    assert.equal(body, '');
  }
  for (const range of [undefined, 'bytes=1-0', 'bytes=-', 'bytes=0-2,4-5', 'items=0-1']) {
    const { status, headers, body } = await get(range);
    assert.equal(status, 200);
    assert.equal(headers['Content-Range'], undefined);
    assert.equal(body, '0123456789');
  }
  assert.equal((await get('bytes=2-', 'GET', {'if-range':'"other"'})).status, 200);
  const head = await get('bytes=1-2', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers['Content-Length'], '10');
  assert.equal(head.body, '');
});

test('A cancelled Gallery stream stops early and a new seek succeeds', async t => {
  const { get } = gallery(t, Buffer.alloc(1024 * 1024, 97));
  const cancelled = await get(undefined, 'GET', {}, true);
  assert.ok(cancelled.body.length > 0 && cancelled.body.length < 1024 * 1024);
  assert.equal((await get('bytes=-4')).body, 'aaaa');
  assert.ok((await get()).chunks.length > 1);
});
