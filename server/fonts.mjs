import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const maxBytes = 16 * 1024 * 1024;
const formats = {
  '.otf': { mime: 'font/otf', format: 'opentype' },
  '.ttf': { mime: 'font/ttf', format: 'truetype' },
  '.woff2': { mime: 'font/woff2', format: 'woff2' },
  '.woff': { mime: 'font/woff', format: 'woff' },
};
const validName = (name) =>
  typeof name === 'string' &&
  /^[^.\/\\\x00-\x1f][^\/\\\x00-\x1f]*\.(?:otf|ttf|woff2|woff)$/i.test(name) &&
  Buffer.byteLength(name) <= 200;

function validMagic(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const tag = buf.subarray(0, 4).toString('latin1');
  if (ext === '.woff2') return tag === 'wOF2';
  if (ext === '.woff') return tag === 'wOFF';
  if (ext === '.otf') return tag === 'OTTO' || tag === '\x00\x01\x00\x00' || tag === 'true';
  if (ext === '.ttf') return tag === '\x00\x01\x00\x00' || tag === 'true' || tag === 'OTTO';
  return false;
}

function readUtf16BE(buf) {
  let out = '';
  for (let i = 0; i + 1 < buf.length; i += 2) out += String.fromCharCode(buf.readUInt16BE(i));
  return out;
}

// Extract the readable display name from an OpenType/TrueType `name` table when present.
function readSfntName(buf) {
  if (buf.length < 12) return '';
  const tag = buf.subarray(0, 4).toString('latin1');
  if (tag !== 'OTTO' && tag !== '\x00\x01\x00\x00' && tag !== 'true') return '';
  const tables = buf.readUInt16BE(4);
  if (12 + tables * 16 > buf.length) return '';
  let tableOffset = 0,
    tableLength = 0;
  for (let i = 0; i < tables; i++) {
    const pos = 12 + i * 16;
    if (buf.subarray(pos, pos + 4).toString('latin1') === 'name') {
      tableOffset = buf.readUInt32BE(pos + 8);
      tableLength = buf.readUInt32BE(pos + 12);
      break;
    }
  }
  if (!tableOffset || tableOffset + 6 > buf.length || tableOffset + tableLength > buf.length) return '';
  const count = buf.readUInt16BE(tableOffset + 2);
  const storage = tableOffset + buf.readUInt16BE(tableOffset + 4);
  let best = '',
    bestScore = -1;
  for (let i = 0; i < count; i++) {
    const rec = tableOffset + 6 + i * 12;
    if (rec + 12 > buf.length) break;
    const platform = buf.readUInt16BE(rec);
    const encoding = buf.readUInt16BE(rec + 2);
    const language = buf.readUInt16BE(rec + 4);
    const nameId = buf.readUInt16BE(rec + 6);
    const length = buf.readUInt16BE(rec + 8);
    const offset = buf.readUInt16BE(rec + 10);
    if (nameId !== 4 && nameId !== 1) continue;
    const start = storage + offset;
    if (start < tableOffset || start + length > buf.length) continue;
    let text = '';
    let score = nameId === 4 ? 10 : 5;
    if (platform === 3 && encoding === 1) {
      text = readUtf16BE(buf.subarray(start, start + length));
      score += language === 0x0409 ? 4 : 2;
    } else if (platform === 1 && encoding === 0) {
      text = buf.subarray(start, start + length).toString('latin1');
      score += language === 0 ? 3 : 1;
    } else continue;
    text = text.replace(/[\x00-\x1f\x7f]/g, '').trim();
    if (text && score > bestScore) {
      best = text;
      bestScore = score;
    }
  }
  return best;
}

function prettyName(filename, buf) {
  const fromTable = buf ? readSfntName(buf) : '';
  if (fromTable) return fromTable.slice(0, 80);
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim()
    .slice(0, 80);
}

// Custom user fonts live in this installation's data directory, outside published files.
export function fontLibrary(directory, changed) {
  const folder = join(directory, 'fonts');
  const cache = new Map();
  function displayName(file, mtimeMs) {
    const cached = cache.get(file);
    if (cached && cached.mtimeMs === mtimeMs) return cached.name;
    let name = prettyName(file);
    try {
      const ext = extname(file).toLowerCase();
      if (ext === '.otf' || ext === '.ttf') name = prettyName(file, readFileSync(join(folder, file)));
    } catch {}
    cache.set(file, { mtimeMs, name });
    return name;
  }
  function list() {
    if (!existsSync(folder)) return [];
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && validName(entry.name))
      .map(({ name: file }) => {
        const stat = statSync(join(folder, file));
        const ext = extname(file).toLowerCase();
        return {
          id: file,
          name: displayName(file, stat.mtimeMs),
          format: formats[ext].format,
          modified: stat.mtimeMs,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  function read(id) {
    if (!validName(id)) return null;
    const path = join(folder, id);
    if (!existsSync(path)) return null;
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const ext = extname(id).toLowerCase();
    return { mime: formats[ext].mime, bytes: readFileSync(path) };
  }
  function save(name, body) {
    if (!validName(name)) throw Error('Choose an .otf, .ttf, .woff2 or .woff font file.');
    const ext = extname(name).toLowerCase();
    if (!Buffer.isBuffer(body) || !body.length || body.length > maxBytes)
      throw Error('Choose a font file up to 16 MB.');
    if (!validMagic(body, ext)) throw Error('That file does not look like a valid font.');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const path = join(folder, name);
    try {
      writeFileSync(path, body, { flag: 'wx', mode: 0o600 });
    } catch (e) {
      if (e.code === 'EEXIST') throw Error('A font with that filename is already installed.');
      throw e;
    }
    const stat = statSync(path);
    const display = displayName(name, stat.mtimeMs);
    changed('', 'fonts');
    return { id: name, name: display, format: formats[ext].format };
  }
  function remove(id) {
    if (!validName(id)) throw Error('Font not found.');
    const path = join(folder, id);
    if (!existsSync(path)) throw Error('Font not found.');
    unlinkSync(path);
    cache.delete(id);
    changed('', 'fonts');
    return { id };
  }
  return { list, read, save, remove };
}
