// One owner per installation. Never include these tables in workspace snapshots.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { privateAddress } from './lan.mjs';

const day = 86400000;
const lifetime = 30 * day;
const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');

function derive(password, salt) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (err, key) => err ? reject(err) : resolve(key));
  });
}

function browserName(ua = '') {
  const browser = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  const os = /Android|iPhone|iPad|Windows|Macintosh|Linux/.exec(ua)?.[0];
  return os ? browser + ' · ' + os : browser;
}

const publicAssets = new Set(['/bloom.css', '/bloom.js', '/icons.svg', '/sakura.html', '/sakura.jpg']);
const ownerPath = '/api/owner';
const local = '127.0.0.1';

function passwordProblem(password) {
  if ([...password].length < 8) return 'Use at least 8 characters for your password.';
  if (password.length > 512) return 'Use up to 512 characters for your password.';
}

// Terminal recovery replaces the password without ever reopening first setup.
export async function resetOwnerPassword(file, password) {
  if (!existsSync(file)) throw Error('No Bloom database found. Check BLOOM_B_DATA.');
  const problem = passwordProblem(password);
  if (problem) throw Error(problem);
  const db = new DatabaseSync(file);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bloom_owner'").get() ||
        !db.prepare('SELECT 1 FROM bloom_owner WHERE id=1').get()) throw Error('Create the account in your browser first.');
    const salt = random();
    const key = await derive(password,salt);
    db.exec('BEGIN IMMEDIATE');
    db.prepare('UPDATE bloom_owner SET salt=?, verifier=? WHERE id=1').run(salt,key);
    db.exec('DELETE FROM owner_sessions; COMMIT');
  } finally { db.close(); }
}

export function ownerAccess(file, required, now = Date.now, onCreate = null) {
  const db = new DatabaseSync(file);
  if (!required && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bloom_owner'").get()) {
    db.close();
    return null;
  }
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS bloom_owner(
      id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL, salt TEXT NOT NULL,
      verifier BLOB NOT NULL, addresses TEXT, revision INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS owner_sessions(
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, ip TEXT NOT NULL,
      browser TEXT NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS owner_history(
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, ip TEXT NOT NULL, browser TEXT NOT NULL, result TEXT NOT NULL
    );
  `);
  const owner = db.prepare('SELECT * FROM bloom_owner WHERE id=1');
  const active = db.prepare('SELECT id, ip, seen, expires FROM owner_sessions WHERE token=? AND expires>?');
  const recent = db.prepare('SELECT ip, browser, at, result FROM owner_history ORDER BY id DESC LIMIT 40');
  const sessions = db.prepare('SELECT id, ip, browser, seen FROM owner_sessions WHERE expires>? ORDER BY seen DESC');
  const remove = db.prepare('DELETE FROM owner_sessions WHERE id=?');
  const connections = new Map();
  const frames = new Map();
  let hashing = 0;

  function allowed(account, ip) {
    return ip === local || !account?.addresses || JSON.parse(account.addresses).includes(ip);
  }
  function record(ip, browser, result) {
    db.prepare('INSERT INTO owner_history (at,ip,browser,result) VALUES (?,?,?,?)').run(now(),ip,browser,result);
    db.exec('DELETE FROM owner_history WHERE id <= (SELECT max(id)-100 FROM owner_history)');
  }
  function revoke(id, except = null) {
    remove.run(id);
    for (const res of connections.get(id) || []) if (res !== except) res.destroy();
    for (const [key, grant] of frames) if (grant.id === id) frames.delete(key);
  }
  function sweep() {
    for (const row of db.prepare('SELECT id FROM owner_sessions WHERE expires<=?').all(now())) revoke(row.id);
    // An owner may reset the password from a separate SSH process.
    if (connections.size || frames.size) {
      const live = new Set(db.prepare('SELECT id FROM owner_sessions').all().map(row => row.id));
      for (const id of connections.keys()) if (!live.has(id)) revoke(id);
      for (const [key, entry] of frames) if (!live.has(entry.id)) frames.delete(key);
    }
  }
  sweep();
  const timer = setInterval(sweep, 5000);
  timer.unref();

  // A sandboxed frame has an opaque origin. Its imports cannot send the
  // owner's login cookie. Give it only its own asset directory, never the API.
  function assetPrefix(session, prefix) {
    if (!/^\/(?:api\/media\/room\/|vault-app-asset\/|pi-proposal-asset\/|vault-edit-asset\/|web-app\/)[\w.-]+(?:\/[\w.-]+)*\/$/.test(prefix))
      throw Error('Unknown asset directory.');
    for (const [key, entry] of frames)
      if (entry.id === session.id && entry.prefix === prefix) return '/frame/' + key + '/';
    const key = random();
    frames.set(key, { id:session.id, prefix });
    return '/frame/' + key + '/';
  }

  function track(session, res) {
    const open = connections.get(session.id) || new Set();
    connections.set(session.id, open);
    open.add(res);
    res.once('close', () => {
      open.delete(res);
      if (!open.size) connections.delete(session.id);
    });
  }

  function summary(account, session, ip) {
    return { username:account.username, current:session.id, ip, sessions:sessions.all(now()),
      addresses:account.addresses && JSON.parse(account.addresses), revision:account.revision, history:recent.all() };
  }
  const attempts = new Map();
  async function command(req, res, json, ip, token, cookie) {
    const fail = (error, code=400) => json({error},code);
    const parts = [];
    let bytes = 0;
    for await (const part of req) {
      if ((bytes += part.length)>8192) return fail('Use a shorter entry.',413);
      parts.push(part);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(parts).toString()); }
    catch { return fail('Check the form and try again.'); }
    const action = data?.action;
    const account = owner.get();
    const session = active.get(token, now());
    const browser = browserName(req.headers['user-agent']);
    if (!allowed(account,ip)) {
      record(ip,browser,'Blocked');
      return fail('This address is outside your allowed list.',403);
    }
    if (action === 'logout' && session) {
      revoke(session.id,res);
      cookie('',0);
      return json({ok:true});
    }
    if (!['create','login','revoke','ips'].includes(action)) return fail('Unknown account action.');
    const first = action === 'create';
    const signIn = first || action === 'login';
    if (first && account) return fail('An owner already exists. Sign in to continue.',409);
    if (!first && !account) return fail('Create the owner account first.',409);
    if (!signIn && !session) return fail('Sign in again.',401);
    const username = typeof data.username === 'string' ? data.username.trim() : '';
    const password = typeof data.password === 'string' ? data.password : '';
    if (signIn && (!username || username.length > 64 || /[\x00-\x1f]/.test(username))) return fail('Enter a username of up to 64 characters.');
    const problem = first && passwordProblem(password);
    if (problem) return fail(problem);
    if (!password || password.length>512) return fail('Enter a password of up to 512 characters.');
    for (const [address, slot] of attempts) if (slot.until <= now()) attempts.delete(address);
    const slot = attempts.get(ip) || { count:0, until:now()+60000 };
    if (slot.count >= 8 || hashing >= 2 || attempts.size>=256)
      return fail('Too many attempts. Try again in a minute.',429);
    slot.count++;
    attempts.set(ip,slot);
    const salt = account?.salt || random();
    let key;
    hashing++;
    try { key = await derive(password, salt); }
    finally { hashing--; }
    if (res.destroyed) return;
    if (!first && (!(account.verifier instanceof Uint8Array) || !timingSafeEqual(key, account.verifier) || (signIn && username !== account.username))) {
      record(ip,browser,'Failed');
      return fail(signIn ? 'Check your username and password.' : 'Check your current password.',401);
    }
    attempts.delete(ip);
    // Recheck after async password verification. Only one INSERT can win,
    // including when two setup pages are already open on different devices.
    if (first) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = db.prepare('INSERT INTO bloom_owner (id,username,salt,verifier) VALUES (1,?,?,?) ON CONFLICT(id) DO NOTHING')
          .run(username,salt,key);
        if (result.changes) onCreate?.(db,username);
        db.exec('COMMIT');
        if (!result.changes) return fail('An owner already exists. Sign in to continue.',409);
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } else {
      const latest = owner.get();
      if (!latest || latest.salt !== salt || !allowed(latest,ip) || (!signIn && !active.get(token, now())))
        return fail('Access has changed. Sign in again.',403);
    }
    if (signIn) {
      if (session) revoke(session.id,res);
      const secret = random();
      db.prepare('INSERT INTO owner_sessions (token,ip,browser,seen,expires) VALUES (?,?,?,?,?)')
        .run(digest(secret),ip,browser,now(),now()+lifetime);
      cookie(secret,lifetime/1000);
      record(ip,browser,first ? 'Created account' : 'Signed in');
      return json({ok:true});
    }
    if (action === 'revoke') {
      if (!Number.isSafeInteger(data.id) || data.id===session.id) return fail('Choose another session.');
      revoke(data.id);
    } else {
      let list = null;
      if (data.addresses !== null) {
        if (!Array.isArray(data.addresses) || !data.addresses.length || data.addresses.length>128 ||
          !data.addresses.every(a => typeof a==='string' && isIPv4(a) && privateAddress(a)))
          return fail('Enter individual LAN or VPN IPv4 addresses.');
        if (ip !== local && !data.addresses.includes(ip)) return fail('Keep your current IP in the list.');
        list = JSON.stringify([...new Set(data.addresses)]);
      }
      if (data.revision !== account.revision ||
          !db.prepare('UPDATE bloom_owner SET addresses=?, revision=revision+1 WHERE revision=?').run(list,account.revision).changes)
        return fail('The address list changed. Refresh before saving.',409);
      const latest = owner.get();
      for (const row of sessions.all(now())) if (!allowed(latest,row.ip)) revoke(row.id,res);
    }
    return json(summary(owner.get(), session,ip));
  }

  async function check(req,res,url,json) {
    const path = url.pathname;
    const ip = req.socket.remoteAddress;
    const get = req.method === 'GET' || req.method === 'HEAD';
    const root = get && (path==='/' || path==='/index.html');
    if (get && publicAssets.has(path)) return {path};
    const deny = (error, code) => { json({error, ownerRequired:true},code); return null; };
    const {origin,host} = req.headers;
    if (!get && (req.method!=='POST' || req.headers['x-bloom']!=='1' || origin !== 'https://' + host ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin')))
      return deny('Use the Bloom client.',403);
    const name = '__Host-bloom-' + req.socket.localPort;
    const raw = (req.headers.cookie || '').split(/;\s*/).find(part => part.startsWith(name+'='))?.slice(name.length+1);
    const token = digest(raw || '');
    const cookie = (secret,seconds) => res.setHeader('Set-Cookie',
      name+'='+secret+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds);
    if (path === ownerPath && req.method === 'POST') {
      await command(req,res,json,ip,token,cookie);
      return null;
    }
    const account = owner.get();
    if (!allowed(account,ip)) {
      if (root) {
        record(ip,browserName(req.headers['user-agent']),'Blocked');
        return {path,screen:'blocked'};
      }
      return deny('This address is outside your allowed list.',403);
    }
    const frame = get && /^\/frame\/([\w-]{43})\/(.+)$/.exec(path);
    if (frame) {
      const grant = frames.get(frame[1]);
      if (!grant || (grant.prefix.startsWith('/web-app/') && frame[2]==='index.html'))
        return deny('Sign in to load this app.',401);
      const session = db.prepare('SELECT id FROM owner_sessions WHERE id=? AND expires>?').get(grant.id,now());
      if (!session) return deny('Sign in to load this app.',401);
      track(session,res);
      return {path:grant.prefix+frame[2]};
    }
    const session = account && active.get(token,now());
    if (!session) {
      if (root) return {path,screen:account ? 'login' : 'setup'};
      return deny('Sign in to continue.',401);
    }
    if (session.ip !== ip || now()-Number(session.seen) > 60000)
      db.prepare('UPDATE owner_sessions SET ip=?, seen=? WHERE id=?').run(ip,now(),session.id);
    if (path === ownerPath) {
      json(summary(account,session,ip));
      return null;
    }
    track(session,res);
    return {path,screen:'owner',assetPrefix:prefix => assetPrefix(session,prefix)};
  }

  return {
    check, hasOwner:() => !!owner.get(),
    close() {
      clearInterval(timer);
      for (const open of connections.values()) for (const response of open) response.destroy();
      db.close();
    },
  };
}
