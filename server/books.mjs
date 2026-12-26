import { isPattern } from './lore-pattern.mjs';
import { createHash, randomUUID } from 'node:crypto';

export const bookSchema = `
CREATE TABLE IF NOT EXISTS lore_events (
  turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lorebooks (
  id TEXT PRIMARY KEY, revision TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL,
  global INTEGER NOT NULL, size INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lore_rooms (
  book TEXT REFERENCES lorebooks ON DELETE CASCADE, room TEXT REFERENCES rooms ON DELETE CASCADE,
  PRIMARY KEY(book,room)
);
CREATE TABLE IF NOT EXISTS lore_chats (
  book TEXT REFERENCES lorebooks ON DELETE CASCADE, chat TEXT REFERENCES chats ON DELETE CASCADE,
  PRIMARY KEY(book,chat)
);`;

const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = value => Array.isArray(value) && value.every(k => typeof k === 'string');
const check = (ok, message) => { if (!ok) throw Error(message); };
const limit = 4 * 1024 * 1024;
const fields = {
  scanDepth: 'scan_depth', caseSensitive: 'case_sensitive', matchWholeWords: 'match_whole_words',
  selectiveLogic: 'selectiveLogic', position: 'position', depth: 'depth', role: 'role',
  excludeRecursion: 'exclude_recursion', preventRecursion: 'prevent_recursion',
  delayUntilRecursion: 'delay_until_recursion', probability: 'probability',
  useProbability: 'useProbability', group: 'group', sticky: 'sticky', cooldown: 'cooldown',
  groupWeight: 'group_weight', groupOverride: 'group_override',
  delay: 'delay', ignoreBudget: 'ignore_budget',
};

// SillyTavern World Info uses a UID dictionary. Keep extra fields on the entry
// so editing the supported subset does not erase data used by other readers.
function fromWorld(e, index) {
  check(object(e), 'Read the entries in this World Info file again.');
  const extensions = { ...e.extensions };
  for (const [key, ext] of Object.entries(fields))
    if (e[key] != null) extensions[ext] = e[key];
  if ([e.key,e.keysecondary].some(list => strings(list) && list.some(isPattern)))
    extensions.bloom_patterns ??= true;
  return { ...e, id: e.uid ?? index, name: e.comment || '', enabled: !e.disable,
    keys: e.key ?? [], secondary_keys: e.keysecondary ?? [], insertion_order: e.order ?? index,
    position: e.position === 0 ? 'before_char' : 'after_char', extensions };
}

function toWorld(book) {
  const entries = {};
  let next = 0;
  for (const entry of book.entries) {
    const { keys, secondary_keys, enabled, insertion_order, name, id, extensions, ...rest } = entry;
    let uid = id;
    if (!Number.isSafeInteger(uid) || uid < 0 || Object.hasOwn(entries, uid)) {
      while (Object.hasOwn(entries, next)) next++;
      uid = next++;
    }
    const e = { ...rest, uid, key: keys, keysecondary: secondary_keys || [], disable: !enabled,
      order: insertion_order, comment: name ?? entry.comment ?? '', extensions,
      position: entry.position === 'before_char' ? 0 : 1 };
    for (const [key, ext] of Object.entries(fields))
      if (Object.hasOwn(extensions, ext)) e[key] = extensions[ext];
    entries[uid] = e;
  }
  return { ...book, entries };
}

export function normalizeBook(value, fallback = '') {
  const data = value?.data?.character_book ?? value?.character_book ?? value;
  check(object(data) && (Array.isArray(data.entries) || object(data.entries)),
    'Choose a lorebook or World Info JSON file with entries.');
  const name = String(data.name || fallback).trim();
  check(name && name.length <= 160, 'Enter a book name up to 160 characters.');
  const list = Array.isArray(data.entries) ? data.entries : Object.values(data.entries);
  check(list.length <= 10000, 'A book can hold up to 10,000 entries.');
  const entries = list.map((raw, i) => {
    const e = !Array.isArray(data.entries) || (raw?.key && !raw.keys) ? fromWorld(raw,i) : raw;
    check(object(e) && strings(e.keys) && typeof e.content === 'string' &&
      (e.secondary_keys == null || strings(e.secondary_keys)) &&
      (e.enabled == null || typeof e.enabled === 'boolean') &&
      (e.extensions == null || object(e.extensions)) &&
      (e.insertion_order == null || Number.isFinite(e.insertion_order)),
      'Check the keys, text and rules in entry ' + (i+1) + '.');
    const ext = e.extensions || {};
    check((ext.group == null || typeof ext.group === 'string') &&
      (ext.group_override == null || typeof ext.group_override === 'boolean') &&
      (ext.bloom_patterns == null || typeof ext.bloom_patterns === 'boolean'),
      'Check the group and pattern options in entry ' + (i+1) + '.');
    for (const [key, max] of [['sticky',10000],['delay',10000],['cooldown',10000],
      ['group_weight',1000000],['scan_depth',10000],['depth',10000],['role',2],['position',100],['probability',100],['selectiveLogic',3]]) {
      check(ext[key] == null || (Number.isInteger(ext[key]) && ext[key]>=0 && ext[key]<=max),
        'Check ' + key + ' in entry ' + (i+1) + '.');
    }
    return { ...e, name: String(e.name ?? e.comment ?? ''), enabled: e.enabled ?? true,
      insertion_order: e.insertion_order ?? i, extensions: ext };
  });
  for (const [key,max] of [['scan_depth',10000],['token_budget',1000000]]) {
    check(data[key] == null || (Number.isInteger(data[key]) && data[key]>=0 && data[key]<=max),
      'Check the book’s ' + key + ' setting.');
  }
  const book = { ...data, entries, name, description: String(data.description || '') };
  check(Buffer.byteLength(JSON.stringify(book)) <= limit, 'Choose a book up to 4 MB after conversion.');
  return book;
}

export function bookStore({ one, all, run }) {
  const summary = `SELECT id,revision,name,size,global,
    (SELECT json_group_array(room) FROM lore_rooms WHERE book=b.id) AS rooms,
    (SELECT json_group_array(chat) FROM lore_chats WHERE book=b.id AND chat NOT IN (SELECT chat FROM chat_trash)) AS chats FROM lorebooks b`;
  const decode = row => ({ ...row, global: !!row.global, rooms: JSON.parse(row.rooms), chats: JSON.parse(row.chats) });
  function get(id, revision) {
    const row = one(summary+' WHERE b.id=?',id);
    check(row, 'This lorebook has been deleted.');
    if (revision !== undefined)
      check(row.revision === revision, 'This book changed on another device. Reopen it or save a copy.');
    return decode(row);
  }
  function read(id, world = false) {
    const meta = get(id);
    const book = JSON.parse(one('SELECT data FROM lorebooks WHERE id=?',id).data);
    return { ...meta, book: world ? toWorld(book) : book };
  }
  function save({id, revision, book, global=false, rooms=[], chats=[]}) {
    if (id) get(id, revision ?? null);
    else id = randomUUID();
    const data = normalizeBook(book);
    check(typeof global === 'boolean' && strings(rooms) && strings(chats), 'Choose where to use the book.');
    run(`INSERT INTO lorebooks VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      revision=excluded.revision,name=excluded.name,data=excluded.data,global=excluded.global,size=excluded.size`,
      id,randomUUID(),data.name,JSON.stringify(data),Number(global),data.entries.length);
    run('DELETE FROM lore_rooms WHERE book=?',id);
    run('DELETE FROM lore_chats WHERE book=? AND chat NOT IN (SELECT chat FROM chat_trash)',id);
    for (const room of new Set(rooms)) {
      check(one('SELECT 1 FROM rooms WHERE id=?',room), 'Choose an existing character.');
      run('INSERT INTO lore_rooms VALUES(?,?)',id,room);
    }
    for (const chat of new Set(chats)) {
      check(one('SELECT 1 FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)',chat), 'Choose an existing chat.');
      run('INSERT INTO lore_chats VALUES(?,?)',id,chat);
    }
    return read(id);
  }
  function remove({id,revision}) {
    get(id,revision ?? null);
    run('DELETE FROM lorebooks WHERE id=?',id);
    return {};
  }
  function active({room,id}) {
    return all(`SELECT b.id,b.data FROM lorebooks b WHERE global=1
      OR EXISTS(SELECT 1 FROM lore_rooms WHERE book=b.id AND room=?)
      OR EXISTS(SELECT 1 FROM lore_chats WHERE book=b.id AND chat=?) ORDER BY b.rowid`,
      room,id).map(row => {
        const book = JSON.parse(row.data);
        // Bind a timer to this book and definition, independent of list position.
        // Never accept a client-supplied key or include internal IDs in exports.
        const copies = new Map();
        for (const entry of book.entries) {
          delete entry.timingKey;
          if (!entry.extensions?.sticky && !entry.extensions?.cooldown) continue;
          const hash = createHash('sha256').update(row.id).update(JSON.stringify(entry)).digest('base64url');
          const ordinal = copies.get(hash) || 0;
          entry.timingKey = hash + '.' + ordinal;
          copies.set(hash, ordinal + 1);
        }
        return book;
      });
  }
  return {list:()=>all(summary+' ORDER BY name COLLATE NOCASE,id').map(decode), read,save,remove,active};
}
