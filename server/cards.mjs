import { crc32 } from 'node:zlib';
import { readCharx } from './charx.mjs';
function rejectUnresolvedEmbeddedAssets(card) {
  const assets = card?.data?.assets;
  if (!Array.isArray(assets)) return;
  for (const asset of assets) {
    if (typeof asset?.uri === 'string' && asset.uri.startsWith('embeded://')) {
      throw Error('Missing embedded CHARX asset.');
    }
  }
}

export function parseCard(bytes) {
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) return readCharx(bytes);
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    const card = JSON.parse(bytes.toString());
    rejectUnresolvedEmbeddedAssets(card);
    return { card, image: null };
  }
  const fields = {};
  for (let i = 8; i + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(i);
    if (size + i + 12 > bytes.length) throw Error('Incomplete PNG');
    if (bytes.toString('ascii', i + 4, i + 8) === 'tEXt') {
      const [name, text] = bytes.toString('latin1', i + 8, i + 8 + size).split('\0');
      if (name === 'chara' || name === 'ccv3') fields[name] = text;
    }
    i += size + 12;
  }
  const data = fields.ccv3 || fields.chara;
  if (!data) throw Error('No character data in this PNG. Use a V2/V3 card or JSON.');
  const card = JSON.parse(Buffer.from(data, 'base64').toString());
  rejectUnresolvedEmbeddedAssets(card);
  return { card, image: bytes };
}

export function character(card) {
  const data = card.data || card;
  if (!data || typeof data.name !== 'string' || !data.name.trim())
    throw Error('The card needs a name.');
  for (const key of [
    'description',
    'first_mes',
    'personality',
    'scenario',
    'mes_example',
    'post_history_instructions',
    'system_prompt',
  ]) {
    if (data[key] != null && typeof data[key] !== 'string')
      throw Error('Invalid character field ' + key);
  }
  if (
    data.alternate_greetings != null &&
    (!Array.isArray(data.alternate_greetings) ||
      data.alternate_greetings.some((s) => typeof s !== 'string'))
  )
    throw Error('Invalid alternate greetings.');
  return data;
}
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string');
const check = (ok, field) => {
  if (!ok) throw Error('Check ' + field + '.');
};
export function editedCard(original, fields, version) {
  check(isObject(fields), 'card fields');
  const v3 = version === 3;
  check(v3 || version === 2, 'card format');
  const data = { ...(original?.data || original), ...fields };
  for (const k of [
    'description',
    'first_mes',
    'personality',
    'scenario',
    'mes_example',
    'creator',
    'creator_notes',
    'character_version',
    'system_prompt',
    'post_history_instructions',
  ]) {
    data[k] ??= '';
    check(typeof data[k] === 'string', k);
  }
  for (const k of ['tags', 'alternate_greetings', ...(v3 ? ['group_only_greetings'] : [])]) {
    data[k] ??= [];
    check(strings(data[k]), k);
  }
  data.extensions ??= {};
  check(isObject(data.extensions), 'extensions');
  for (const key of [
    'assets',
    'character_book',
    'nickname',
    'creator_notes_multilingual',
    'source',
    'creation_date',
    'modification_date',
  ]) {
    if (fields[key] === null) delete data[key];
  }
  if (data.source !== undefined) check(strings(data.source), 'sources');
  for (const k of ['creation_date', 'modification_date'])
    if (data[k] !== undefined) check(Number.isSafeInteger(data[k]), k);
  if (data.nickname !== undefined) check(typeof data.nickname === 'string', 'nickname');
  if (data.creator_notes_multilingual !== undefined)
    check(
      isObject(data.creator_notes_multilingual) &&
        Object.values(data.creator_notes_multilingual).every((v) => typeof v === 'string'),
      'translated notes',
    );
  if (data.assets !== undefined)
    check(
      Array.isArray(data.assets) &&
        data.assets.every(
          (a) => isObject(a) && ['type', 'uri', 'name', 'ext'].every((k) => typeof a[k] === 'string'),
        ),
      'assets (type, uri, name, ext)',
    );
  const book = data.character_book;
  if (book !== undefined) {
    check(isObject(book) && Array.isArray(book.entries), 'character book');
    book.extensions ??= {};
    check(isObject(book.extensions), 'book extensions');
    for (const [i, e] of book.entries.entries()) {
      const label = 'lore entry ' + (i + 1);
      check(isObject(e) && strings(e.keys) && typeof e.content === 'string', label);
      e.extensions ??= {};
      e.enabled ??= true;
      e.insertion_order ??= i;
      if (v3) e.use_regex ??= false;
      check(
        typeof e.enabled === 'boolean' &&
          Number.isFinite(e.insertion_order) &&
          isObject(e.extensions) &&
          (!v3 || typeof e.use_regex === 'boolean'),
        label,
      );
      if (e.secondary_keys !== undefined) check(strings(e.secondary_keys), label + ' secondary keys');
    }
  }
  character(data);
  const spec = 'chara_card_v' + version;
  const envelope = original?.data ? { ...original } : {};
  for (const key of ['name', 'description', 'first_mes', 'scenario', 'personality', 'mes_example'])
    if (key in envelope) envelope[key] = data[key];
  return {
    ...envelope,
    spec,
    spec_version: (original?.spec === spec && original.spec_version) || version + '.0',
    data,
  };
}

// Replace both possible card metadata chunks, retaining image and asset chunks byte for byte.
export function encodeCardPng(bytes, card) {
  if (!bytes || Buffer.from(bytes.subarray(0, 8)).toString('hex') !== '89504e470d0a1a0a')
    throw Error('This card has no PNG portrait.');
  const png = Buffer.from(bytes);
  const result = [png.subarray(0, 8)];
  const key = card.spec === 'chara_card_v3' ? 'ccv3' : 'chara';
  const payload = Buffer.from(
    'tEXt' + key + '\0' + Buffer.from(JSON.stringify(card)).toString('base64'),
  );
  const chunk = Buffer.alloc(payload.length + 8);
  chunk.writeUInt32BE(payload.length - 4, 0);
  payload.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(payload), payload.length + 4);
  for (let pos = 8; pos + 12 <= png.length; ) {
    const end = pos + 12 + png.readUInt32BE(pos);
    if (end > png.length) break;
    const kind = png.toString('ascii', pos + 4, pos + 8);
    if (kind === 'IEND') return Buffer.concat([...result, chunk, png.subarray(pos, end)]);
    if (
      kind !== 'tEXt' ||
      !/^(chara|ccv3)\x00/.test(png.toString('latin1', pos + 8, Math.min(end, pos + 14)))
    )
      result.push(png.subarray(pos, end));
    pos = end;
  }
  throw Error('Incomplete PNG');
}
