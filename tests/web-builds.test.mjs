import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, renameSync,
  rmSync, symlinkSync, truncateSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { webBuilds } from '../server/web-builds.mjs';

const manifest = { id: 'board-3d', name: 'Board', version: '1.0', description: 'A local board' };
const html = '<!doctype html>\n<script type="module" src="./board.mjs"></script>\n';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-web-builds-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const apps = join(directory, 'apps');
  const snapshots = join(directory, 'web-builds');
  function project(data = manifest, id = data.id) {
    const folder = join(apps, id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(data));
    writeFileSync(join(folder, 'index.html'), html);
    return folder;
  }
  return { directory, apps, snapshots, project, builds: webBuilds(directory) };
}

async function get(builds, digest, path, { method = 'GET', range } = {}) {
  const headers = {}, chunks = [];
  let status;
  const res = new Writable({
    write(chunk, _, done) {
      chunks.push(chunk);
      done();
    },
  });
  res.writeHead = (code, values) => {
    assert.equal(status, undefined);
    status = code;
    Object.assign(headers, values);
    return res;
  };
  await builds.serve({ method, headers: { range } }, res, digest, path);
  assert.ok(res.writableEnded);
  return { status, headers, chunks, body: Buffer.concat(chunks) };
}

test('Web Apps appear without restarting, with useful errors per invalid project and no host paths', async t => {
  const { builds, directory, project, apps } = fixture(t);
  assert.deepEqual(await builds.list(), []);
  project();
  project({ id: 'minimal', name: 'Map', version: '2' });
  project(manifest, 'mismatch');
  project({ ...manifest, id: 'number', version: 1 });
  project({ ...manifest, id: 'invalid name' });
  writeFileSync(join(project(manifest, 'broken'), 'manifest.json'), '{"secret":"redacted"');
  const folder = project({ ...manifest, id: 'broken-entry' });
  writeFileSync(join(folder, 'index.html'), Buffer.from([0xff]));
  writeFileSync(join(apps, 'README.md'), 'Local notes');
  project(manifest, '.private');
  const rows = await builds.list();
  assert.deepEqual(rows.filter(row => !row.error), [
    manifest, { id: 'minimal', name: 'Map', version: '2', description: '' },
  ]);
  assert.deepEqual(rows.filter(row => row.error).map(row => row.id),
    ['broken', 'broken-entry', 'invalid name', 'mismatch', 'number']);
  assert.ok(!JSON.stringify(rows).includes(directory));
  assert.doesNotMatch(JSON.stringify(rows), /redacted/);
  for (const id of ['../board-3d', 'broken', 'missing', 'number', 'mismatch', 'broken-entry', ['board-3d']]) {
    await assert.rejects(builds.publish(id), error => !error.message.includes(directory));
  }
});

test('Same-version asset edits get new URLs while old snapshots survive folder removal and restart', async t => {
  const { builds, project, directory, snapshots } = fixture(t);
  const folder = project();
  const asset = join(folder, 'board.mjs');
  writeFileSync(asset, 'export default 1');
  const [first, duplicate] = await Promise.all([builds.publish(manifest.id), builds.publish(manifest.id)]);
  assert.deepEqual(first, duplicate);
  assert.match(first.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(first, { ...manifest, digest: first.digest });
  assert.deepEqual(readdirSync(snapshots), [first.digest]);
  writeFileSync(asset, 'export default 2');
  const second = await builds.publish(manifest.id);
  assert.notEqual(second.digest, first.digest);
  renameSync(asset, join(folder, 'other.mjs'));
  const renamed = await builds.publish(manifest.id);
  assert.notEqual(renamed.digest, second.digest);
  writeFileSync(join(folder, 'index.html'), '<p>Changed</p>');
  const last = await builds.publish(manifest.id);
  assert.notEqual(last.digest, renamed.digest);
  rmSync(folder, { recursive: true });
  const restarted = webBuilds(directory);
  assert.equal(await restarted.entry(first.digest), html);
  assert.equal(await restarted.entry(last.digest), '<p>Changed</p>');
  assert.equal((await get(restarted, first.digest, 'board.mjs')).body.toString(), 'export default 1');
  assert.equal((await get(restarted, second.digest, 'board.mjs')).body.toString(), 'export default 2');
  assert.equal((await get(restarted, renamed.digest, 'board.mjs')).status, 404);
});

test('Binary assets stream to an opaque frame with MIME types, HEAD and byte ranges', async t => {
  const { builds, project } = fixture(t);
  const folder = project();
  const nested = join(folder, 'textures', '山');
  mkdirSync(nested, { recursive: true });
  const data = Buffer.alloc(2 * 1024 * 1024, 0xab);
  data.write('end', data.length - 3);
  writeFileSync(join(nested, 'scene 1.data'), data);
  const wasm = Buffer.from('0061736d01000000', 'hex');
  writeFileSync(join(folder, 'board.wasm'), wasm);
  const types = {
    'board.mjs': 'application/javascript', 'main.js': 'application/javascript',
    'board.css': 'text/css', 'settings.json': 'application/json',
    'scene.glb': 'model/gltf-binary', 'scene.gltf': 'model/gltf+json',
    'mesh.bin': 'application/octet-stream', 'GAME.WAD': 'application/octet-stream',
    'music.ogg': 'audio/ogg', 'token.webp': 'image/webp', 'board.woff2': 'font/woff2',
  };
  for (const path of Object.keys(types)) writeFileSync(join(folder, path), 'asset');
  const { digest } = await builds.publish(manifest.id);
  for (const [path, type] of Object.entries(types)) {
    const { status, headers } = await get(builds, digest, path);
    assert.equal(status, 200);
    assert.equal(headers['Content-Type'].split(';')[0], type);
  }
  const module = await get(builds, digest, 'board.wasm');
  assert.equal(module.headers['Content-Type'], 'application/wasm');
  assert.ok(WebAssembly.validate(module.body));
  const path = 'textures/' + encodeURIComponent('山') + '/scene%201.data';
  const full = await get(builds, digest, path);
  assert.deepEqual(full.body, data);
  assert.ok(full.chunks.length > 1);
  assert.equal(full.headers['Content-Type'], 'application/octet-stream');
  assert.equal(full.headers['Access-Control-Allow-Origin'], '*');
  assert.match(full.headers['Cache-Control'], /immutable/);
  assert.match(full.headers['Content-Security-Policy'], /sandbox/);
  assert.equal(full.headers['X-Content-Type-Options'], 'nosniff');
  const tail = await get(builds, digest, path, { range: 'bytes=-3' });
  assert.equal(tail.status, 206);
  assert.equal(tail.headers['Content-Range'], `bytes ${data.length - 3}-${data.length - 1}/${data.length}`);
  assert.equal(tail.body.toString(), 'end');
  const head = await get(builds, digest, path, { method: 'HEAD' });
  assert.equal(head.headers['Content-Length'], String(data.length));
  assert.equal(head.body.length, 0);
  assert.equal((await get(builds, digest, path, { range: 'bytes=9000000-' })).status, 416);
  assert.equal((await get(builds, digest, path, { method: 'POST' })).status, 404);
});

test('Only browser assets are published and only valid relative paths can retrieve them', async t => {
  const { builds, project, snapshots } = fixture(t);
  const folder = project();
  writeFileSync(join(folder, 'main.js'), 'ok');
  const excluded = [
    '.env', '.hidden.json', '.git/main.js', 'source/loader.js', 'licenses/helper.js',
    'node_modules/x/main.js', 'README.md', 'installer.zip', 'client.js.map', 'nested/index.html',
    'other.html', 'credentials.json', 'secret.json', 'api-key.json', 'package.json', 'auth/token.json',
  ];
  for (const path of excluded) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), 'private');
  }
  const { digest } = await builds.publish(manifest.id);
  for (const path of excluded) assert.equal(existsSync(join(snapshots, digest, path)), false, path);
  for (const path of [
    ...excluded, 'index.html', 'manifest.json', '', '/', '/main.js', '../main.js', './main.js',
    'x/../main.js', '%2e%2e/main.js', 'x%2f..%2fmain.js', '..%5cmain.js', 'main.js%00',
    'main.js%', 'main.js?', 'C:/main.js', 'missing.js',
  ]) {
    const result = await get(builds, digest, path);
    assert.equal(result.status, 404, path);
    assert.equal(result.body.length, 0);
  }
  for (const id of ['.', '0'.repeat(64), '../' + digest, digest + '/..', [digest]]) {
    assert.equal((await get(builds, id, 'main.js')).status, 404);
    await assert.rejects(builds.entry(id));
  }
});

test('Links cannot import or serve files from outside a Web App', async t => {
  const { builds, project, directory, apps, snapshots } = fixture(t);
  const folder = project();
  const outside = join(directory, 'elsewhere');
  mkdirSync(outside);
  writeFileSync(join(outside, 'data.json'), 'private');
  symlinkSync(folder, join(apps, 'alias'), 'dir');
  assert.ok((await builds.list()).find(item => item.id === 'alias')?.error);
  await assert.rejects(builds.publish('alias'), /links/);

  const asset = join(folder, 'data.json');
  linkSync(join(outside, 'data.json'), asset);
  await assert.rejects(builds.publish(manifest.id), /links/);
  rmSync(asset);
  symlinkSync(join(outside, 'data.json'), asset);
  await assert.rejects(builds.publish(manifest.id), /links/);
  rmSync(asset);
  symlinkSync(outside, join(folder, 'levels'), 'dir');
  await assert.rejects(builds.publish(manifest.id), /links/);
  rmSync(join(folder, 'levels'));
  assert.deepEqual(readdirSync(snapshots), []);

  const { digest } = await builds.publish(manifest.id);
  const snapshot = join(snapshots, digest);
  symlinkSync(outside, join(snapshot, 'levels'), 'dir');
  symlinkSync(join(outside, 'data.json'), join(snapshot, 'data.json'));
  linkSync(join(outside, 'data.json'), join(snapshot, 'linked.json'));
  for (const path of ['levels/data.json', 'data.json', 'linked.json']) {
    assert.equal((await get(builds, digest, path)).status, 404, path);
  }
  renameSync(snapshot, join(directory, 'moved'));
  symlinkSync(join(directory, 'moved'), snapshot, 'dir');
  await assert.rejects(builds.entry(digest));
  renameSync(apps, join(directory, 'moved-apps'));
  symlinkSync(join(directory, 'moved-apps'), apps, 'dir');
  await assert.rejects(builds.list(), /links/);
});

test('A failed update discards partial copies and preserves the last working build', async t => {
  const { builds, project, snapshots } = fixture(t);
  const folder = project();
  writeFileSync(join(folder, 'board.mjs'), 'original');
  const { digest } = await builds.publish(manifest.id);
  writeFileSync(join(folder, 'board.mjs'), 'changed');
  const asset = join(folder, 'scene.data');
  writeFileSync(asset, '');
  truncateSync(asset, 1024 * 1024 * 1024);
  await assert.rejects(builds.publish(manifest.id), /1 GiB/);
  truncateSync(join(folder, 'index.html'), 8 * 1024 * 1024 + 1);
  await assert.rejects(builds.publish(manifest.id), /index.html/);
  truncateSync(join(folder, 'manifest.json'), 16 * 1024 + 1);
  await assert.rejects(builds.publish(manifest.id), /manifest.json/);
  assert.deepEqual(readdirSync(snapshots), [digest]);
  assert.equal(await builds.entry(digest), html);
  assert.equal((await get(builds, digest, 'board.mjs')).body.toString(), 'original');
});
