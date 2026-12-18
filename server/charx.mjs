// CHARX uses a ZIP with card.json at the root. Never extract files or resolve URLs.
import { crc32, inflateRawSync } from 'node:zlib';

const limit = 24 * 1024 * 1024;
const maxFiles = 512;
const decoder = new TextDecoder('utf-8', { fatal: true });
function check(ok, message = 'Invalid or unsupported CHARX archive.') {
  if (!ok) throw Error(message);
}
function safeName(name) {
  check(name && Buffer.byteLength(name) <= 1024 && !/[\\:\x00-\x1f]/.test(name) &&
    name.replace(/\/$/, '').split('/').every(part => part && part !== '.' && part !== '..'));
  return name;
}

// Only ordinary stored or deflated ZIP entries. Bound both declared and actual
// output before allocating, including for archives with data descriptors.
function unpack(bytes) {
  check(bytes.length <= limit);
  let end = bytes.length - 22;
  const floor = Math.max(0, end - 65535);
  while (end >= floor && (bytes.readUInt32LE(end) !== 0x06054b50 ||
    end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)) end--;
  check(end >= floor && bytes.readUInt32LE(end + 4) === 0);
  const count = bytes.readUInt16LE(end + 10);
  const directory = bytes.readUInt32LE(end + 16);
  check(count <= maxFiles && count === bytes.readUInt16LE(end + 8) &&
    directory + bytes.readUInt32LE(end + 12) === end);
  const files = new Map();
  let pos = directory, total = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && bytes.readUInt32LE(pos) === 0x02014b50);
    const flags = bytes.readUInt16LE(pos + 8);
    const method = bytes.readUInt16LE(pos + 10);
    const crc = bytes.readUInt32LE(pos + 16);
    const packed = bytes.readUInt32LE(pos + 20);
    const size = bytes.readUInt32LE(pos + 24);
    const length = bytes.readUInt16LE(pos + 28);
    const local = bytes.readUInt32LE(pos + 42);
    check(!(flags & ~0x80e) && [0, 8].includes(method) && bytes.readUInt16LE(pos + 34) === 0);
    check((total += size) <= limit && packed <= limit && length <= 1024);
    const raw = bytes.subarray(pos + 46, pos + 46 + length);
    const name = safeName(decoder.decode(raw));
    pos += 46 + length + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
    check(pos <= end && !files.has(name) && local + 30 <= directory &&
      bytes.readUInt32LE(local) === 0x04034b50 && bytes.readUInt16LE(local + 6) === flags &&
      bytes.readUInt16LE(local + 8) === method && bytes.readUInt16LE(local + 26) === length &&
      raw.equals(bytes.subarray(local + 30, local + 30 + length)));
    const start = local + 30 + length + bytes.readUInt16LE(local + 28);
    check(start + packed <= directory);
    const data = bytes.subarray(start, start + packed);
    const value = method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(1, size) }) : data;
    check(value.length === size && crc32(value) === crc);
    files.set(name, value);
  }
  check(pos === end && files.has('card.json'));
  return files;
}

// Write portable, uncompressed ZIP entries with no host paths or user metadata.
export function pack(files) {
  const entries = [], directory = [];
  let offset = 0, size = 0;
  check(files.size <= maxFiles);
  for (const [name, data] of files) {
    const path = Buffer.from(safeName(name));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20, 4);
    local.copy(record, 6, 4, 30);
    record.writeUInt32LE(offset, 42);
    entries.push(local, path, data);
    directory.push(record, path);
    offset += 30 + path.length + data.length;
    size += 46 + path.length;
    check(offset + size + 22 <= limit, 'CHARX exceeds 24 MB.');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, ...directory, end]);
}

function embedded(uri) {
  const match = /^embedd?ed:\/\/(.+)$/i.exec(uri);
  if (!match) return null;
  const path = safeName(match[1]);
  check(path !== 'card.json' && !path.endsWith('/'));
  return path;
}
function mainIcon(a) { return a.type === 'icon' && a.name === 'main'; }
function imageType(bytes) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw Error('Use a PNG, JPEG or WebP portrait for CHARX.');
}

export function readCharx(bytes) {
  let files, card;
  try {
    files = unpack(bytes);
    card = JSON.parse(decoder.decode(files.get('card.json')));
  } catch { throw Error('Check the CHARX archive, card.json and 24 MB expanded limit.'); }
  check(card?.spec === 'chara_card_v3' && typeof card.data?.name === 'string', 'Choose a V3 CHARX card.');
  const assets = card.data.assets ?? [];
  check(Array.isArray(assets) && assets.length <= maxFiles);
  const attachments = new Map();
  let image = null;
  for (const asset of assets) {
    check(typeof asset?.uri === 'string');
    const path = embedded(asset.uri);
    if (!path) continue;
    check(files.has(path), 'Missing embedded CHARX asset.');
    const data = files.get(path);
    if (mainIcon(asset)) {
      check(!image && data.length <= 8 * 1024 * 1024, 'Use one main portrait up to 8 MB.');
      imageType(data);
      image = data;
    } else attachments.set(path, data);
  }
  return { card, image, attachments };
}

export function writeCharx(original, portrait, attachments) {
  const data = structuredClone(original.data || original);
  const assets = data.assets ?? [];
  check(Array.isArray(assets));
  const files = new Map();
  data.assets = assets.filter(a => {
    check(typeof a?.uri === 'string');
    const path = embedded(a.uri);
    if (mainIcon(a) && (portrait || path || a.uri === 'ccdefault:')) return false;
    if (path) {
      check(attachments.has(path), 'Missing embedded CHARX asset.');
      files.set(path, attachments.get(path));
    }
    return true;
  });
  if (portrait) {
    check(portrait.length <= 8 * 1024 * 1024, 'Use a portrait up to 8 MB for CHARX.');
    const ext = imageType(portrait);
    let path = 'assets/icon/main.' + ext;
    while (files.has(path)) path = 'assets/' + path;
    files.set(path, portrait);
    data.assets.unshift({ ...assets.find(mainIcon), type:'icon', name:'main', ext, uri:'embeded://' + path });
  }
  check(data.assets.length <= maxFiles, 'Use up to 512 CHARX assets.');
  const card = { ...(original.data ? original : {}), spec:'chara_card_v3',
    spec_version:original.spec === 'chara_card_v3' ? original.spec_version || '3.0' : '3.0', data };
  files.set('card.json', Buffer.from(JSON.stringify(card)));
  return pack(files);
}
