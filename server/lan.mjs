import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:https';

export function privateAddress(address) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function lanAddress(override, interfaces = networkInterfaces()) {
  const candidates = Object.entries(interfaces).flatMap(([name, list]) =>
    (list || [])
      .filter((i) => !i.internal && privateAddress(i.address))
      .map((i) => ({ name, ip: i.address })),
  );
  if (override) {
    if (!candidates.some((c) => c.ip === override))
      throw Error('BLOOM_LAN_IP must be a private IPv4 address assigned to this computer.');
    return override;
  }
  const physical = candidates.filter(
    (c) => !/^(docker|br-|virbr|veth|podman|tun|tap|wg|tailscale|zt)/i.test(c.name),
  );
  if (!physical.length) throw Error('No private LAN address found. Connect to Wi-Fi or Ethernet first.');
  if (physical.length > 1) {
    const choices = physical.map((c) => c.name + ' (' + c.ip + ')').join(', ');
    throw Error('Choose a network using BLOOM_LAN_IP=<address> ./start.sh. Available: ' + choices);
  }
  return physical[0].ip;
}

export function tlsOptions(directory, ip) {
  if (!privateAddress(ip)) throw Error('Expected a private LAN address.');
  const folder = join(directory, 'tls');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, ip + '-local');
  function read() {
    const key = readFileSync(file + '.key');
    const cert = readFileSync(file + '.crt');
    const x509 = new X509Certificate(cert);
    if (Date.parse(x509.validTo) < Date.now() + 86400000) return;
    if (!x509.checkIP(ip) || !x509.checkPrivateKey(createPrivateKey(key)))
      throw Error('The saved Bloom LAN certificate does not match this address and key.');
    return { key, cert, fingerprint: x509.fingerprint256 };
  }
  try {
    const saved = read();
    if (saved) return saved;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const tmp = file + '.' + process.pid;
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '365',
        '-subj',
        '/CN=Bloom B',
        '-addext',
        'subjectAltName=IP:' + ip + ',IP:127.0.0.1,DNS:localhost',
        '-addext',
        'basicConstraints=critical,CA:FALSE',
        '-addext',
        'extendedKeyUsage=serverAuth',
        '-keyout',
        tmp + '.key',
        '-out',
        tmp + '.crt',
      ],
      { stdio: 'ignore' },
    );
    renameSync(tmp + '.key', file + '.key');
    renameSync(tmp + '.crt', file + '.crt');
    return read();
  } finally {
    rmSync(tmp + '.key', { force: true });
    rmSync(tmp + '.crt', { force: true });
  }
}

export function lanServer(directory, handle, ip = lanAddress(process.env.BLOOM_LAN_IP)) {
  const { cert, key, fingerprint } = tlsOptions(directory, ip);
  const server = createServer({ cert, key }, (req, res) => {
    // The wildcard listener also accepts connections on non-LAN interfaces.
    const peer = req.socket.remoteAddress;
    if (!privateAddress(peer) && peer !== '127.0.0.1') {
      res.writeHead(403);
      res.end('Bloom B is available on the private LAN or tailnet only.');
      return;
    }
    return handle(req, res);
  });
  function describe(port, owner = false) {
    console.log('Listening • 0.0.0.0:' + port + (owner ? ' (HTTPS, owner login)' : ' (HTTPS, no password)'));
    console.log('Phone and laptop • https://' + ip + ':' + port);
    console.log('Local • https://127.0.0.1:' + port);
    console.log('Self-signed certificate • SHA-256 ' + fingerprint);
  }
  return { server, describe };
}
