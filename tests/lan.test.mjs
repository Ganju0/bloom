import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { lanAddress, lanServer, tlsOptions } from '../server/lan.mjs';

test('LAN selects a private physical interface and refuses an ambiguous address', () => {
  const home = {
    enp1: [{ address: '192.168.1.5' }],
    docker0: [{ address: '172.17.0.1' }],
    lo: [{ address: '127.0.0.1', internal: true }],
  };
  assert.equal(lanAddress('', home), '192.168.1.5');
  assert.throws(() => lanAddress('0.0.0.0', home));
  const both = { ...home, wlan0: [{ address: '10.0.0.5' }] };
  assert.throws(() => lanAddress('', both), /Choose/);
  assert.equal(lanAddress('10.0.0.5', both), '10.0.0.5');
});
test('LAN and local clients reach Bloom directly without an HTTP login', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-access-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { server } = lanServer(dir, (req, res) => res.writeHead(200), '192.168.1.194');
  for (const [remoteAddress, expected] of [
    ['192.168.1.20', 200],
    ['127.0.0.1', 200],
    ['100.64.0.7', 200],
    ['100.127.255.254', 200],
    ['100.128.0.1', 403],
    ['203.0.113.4', 403],
  ]) {
    const res = {
      writeHead(code) {
        this.code = code;
      },
      end() {},
    };
    server.emit('request', { socket: { remoteAddress }, headers: {} }, res);
    assert.equal(res.code, expected);
  }
});
test('ordinary startup requests a wildcard bind', async (t) => {
  const { start } = await import('../server/index.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'bloom-bind-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let host;
  const makeLan = (dir, handle) => {
    const lan = lanServer(dir, handle, '192.168.1.194');
    lan.server.listen = (_port, ip) => {
      host = ip;
      throw Error('test bind');
    };
    return lan;
  };
  await assert.rejects(start({ directory, makeLan }), /test bind/);
  assert.equal(host, '0.0.0.0');
});
test('LAN certificate is valid for TLS and reused across restarts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-lan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = tlsOptions(dir, '192.168.1.5');
  createSecureContext(first);
  const cert = new X509Certificate(first.cert);
  assert.ok(cert.checkIP('127.0.0.1'));
  assert.ok(cert.checkIP('192.168.1.5'));
  assert.equal(tlsOptions(dir, '192.168.1.5').fingerprint, first.fingerprint);
});

test('ordinary startup requires LAN and fails before opening localhost if unavailable', async (t) => {
  const { start } = await import('../server/index.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'bloom-start-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const makeLan = () => {
    throw Error('LAN unavailable');
  };
  await assert.rejects(start({ directory, makeLan }), /LAN unavailable/);
});
