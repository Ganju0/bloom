// @ts-check
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const encode = promisify(gzip);

// Use only an explicitly advertised coding. Preserve unencoded responses for
// older clients, tests and requests that disable gzip with a quality of zero.
function wantsGzip(req) {
  const accepted = req.headers?.['accept-encoding'] || '';
  return accepted.split(',').some(item => {
    const [coding, q] = item.toLowerCase().trim().split(/\s*;\s*/);
    return coding === 'gzip' && (q === undefined || (q.startsWith('q=') && Number(q.slice(2)) > 0));
  });
}

// Restrict the process cache to these two public build products. Check the
// actual file on every request so rebuilding works without a server restart.
export function publicBundles(root = new URL('../public/', import.meta.url)) {
  const cache = new Map();
  return async function send(name, req, res, headers) {
    if (name !== 'bloom.js' && name !== 'bloom.css') throw Error('Unknown bundle.');
    const url = new URL(name, root);
    const info = await stat(url, {bigint:true});
    const stamp = [info.ino,info.size,info.mtimeNs,info.ctimeNs].join('/');
    let entry = cache.get(name);
    if (entry?.stamp !== stamp) {
      const loading = readFile(url).then(bytes => ({
        bytes, tag:'W/"' + createHash('sha256').update(bytes).digest('base64url') + '"',
      }));
      entry = {stamp, loading};
      cache.set(name,entry);
      loading.catch(() => { if (cache.get(name) === entry) cache.delete(name); });
    }
    const {bytes, tag} = await entry.loading;
    const meta = {...headers, 'Cache-Control':'no-cache', Vary:'Accept-Encoding', ETag:tag};
    const known = req.headers?.['if-none-match']?.split(',').map(t => t.trim()) || [];
    if (known.includes(tag) || known.includes(tag.slice(2)) || known.includes('*')) {
      res.writeHead(304,meta);
      return res.end();
    }
    const compressed = wantsGzip(req);
    const payload = compressed ? await (entry.compressed ??= encode(bytes)) : bytes;
    res.writeHead(200,{...meta, ...(compressed && {'Content-Encoding':'gzip'}), 'Content-Length':String(payload.length)});
    return res.end(payload);
  };
}

// Only successful library and chat reads use this path. Never cache private
// records, and keep small reads off the compression worker pool.
export async function sendSnapshot(req,res,data) {
  const json = JSON.stringify(data);
  const headers = {'Content-Type':'application/json', 'Cache-Control':'no-store', Vary:'Accept-Encoding'};
  if (json.length < 4096 || !wantsGzip(req)) {
    res.writeHead(200,headers);
    return res.end(json);
  }
  const payload = await encode(json,{level:1});
  res.writeHead(200,{...headers,'Content-Encoding':'gzip','Content-Length':String(payload.length)});
  return res.end(payload);
}
