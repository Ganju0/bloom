import { randomUUID as uid } from 'node:crypto';

// Keep older three-column persona libraries usable. Branches store a copy of
// the text and placement plus an immutable portrait ID, never the image bytes.
export const personaSchema = `
CREATE TABLE IF NOT EXISTS personas(id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS persona_portraits(id TEXT PRIMARY KEY,mime TEXT,bytes BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS persona_options(
  id TEXT PRIMARY KEY REFERENCES personas ON DELETE CASCADE,
  position TEXT NOT NULL, depth INTEGER NOT NULL, role TEXT NOT NULL,
  portrait TEXT REFERENCES persona_portraits, revision TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS default_persona(
  slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT NOT NULL REFERENCES personas ON DELETE CASCADE
);
`;

// Starter chats already exist when the browser creates the first account.
// Leave transcripts, imported names and every saved branch choice alone.
export function nameStarterPersonas(db, name) {
  db.prepare(`UPDATE chats SET persona=?
    WHERE persona='You' AND title='New chat'
      AND NOT EXISTS (SELECT 1 FROM persona_details WHERE chat=chats.id)
      AND NOT EXISTS (SELECT 1 FROM context_versions WHERE chat=chats.id)
      AND NOT EXISTS (SELECT 1 FROM turns WHERE chat=chats.id AND (role='user' OR parent IS NOT NULL))`)
    .run(name);
}

export function personaStore({ one, all, run, parseImage }) {
  function baseName() {
    if (!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bloom_owner'")) return 'You';
    return one('SELECT username FROM bloom_owner WHERE id=1')?.username || 'You';
  }
  const query = `SELECT p.*,o.portrait,o.revision,
    coalesce(o.position,'before_char') AS position, coalesce(o.role,'system') AS role,
    coalesce(o.depth,2) AS depth, d.id IS NOT NULL AS isDefault
    FROM personas p LEFT JOIN persona_options o USING(id) LEFT JOIN default_persona d USING(id)`;
  const current = () => one(query + ' WHERE d.id IS NOT NULL');

  function get(id, revision) {
    const saved = one(query + ' WHERE p.id=?', id);
    if (!saved) throw Error('This persona no longer exists.');
    if (revision !== undefined && saved.revision !== revision)
      throw Error('This persona changed on another device. Reopen it to see the latest version.');
    return saved;
  }

  function snapshot(saved) {
    if (!saved) return { persona: baseName(), personaBio: '', personaSettings: null };
    const { name, description, position, depth, role, portrait } = saved;
    return { persona: name, personaBio: description, personaSettings: { position, depth, role, portrait } };
  }

  function save(p) {
    const old = p.id ? get(p.id, p.revision) : null;
    const id = old?.id ?? uid();
    const position = p.position ?? old?.position ?? 'before_char';
    const role = p.role ?? old?.role ?? 'system';
    const depth = Number(p.depth ?? old?.depth ?? 2);
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 100)
      throw Error('Enter a persona name of up to 100 characters.');
    const description = p.description ?? old?.description ?? '';
    if (typeof description !== 'string' || description.length > 200000)
      throw Error('Use up to 200,000 characters for the description.');
    if (!['before_char', 'after_char', 'at_depth'].includes(position))
      throw Error('Choose where to place the persona.');
    if (!['system', 'user', 'assistant'].includes(role)) throw Error('Choose a message role.');
    if (!Number.isInteger(depth) || depth < 0 || depth > 100)
      throw Error('Choose a persona depth from 0 to 100.');
    let portrait = old?.portrait ?? null;
    if (p.image === null) portrait = null;
    else if (p.image !== undefined) {
      const { mime, bytes } = parseImage(p.image);
      portrait = uid();
      run('INSERT INTO persona_portraits VALUES(?,?,?)', portrait, mime, bytes);
    }
    run(`INSERT INTO personas VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,description=excluded.description`, id, p.name.trim(), description);
    run('INSERT OR REPLACE INTO persona_options VALUES(?,?,?,?,?,?)',
      id, position, depth, role, portrait, uid());
    if (old?.portrait && portrait !== old.portrait) prune();
    return { id };
  }

  // A deleted persona may still appear in a branch or a local tree backup.
  function prune() {
    // Most switches leave all portraits in the library. Avoid reading large
    // transcripts and backups unless there is a retired image to collect.
    if (!one(`SELECT 1 FROM persona_portraits p WHERE NOT EXISTS
      (SELECT 1 FROM persona_options o WHERE o.portrait=p.id) LIMIT 1`)) return;
    run(`DELETE FROM persona_portraits WHERE id NOT IN (
      SELECT portrait FROM persona_options WHERE portrait IS NOT NULL
      UNION SELECT json_extract(data,'$.personaSettings.portrait') FROM context_versions
        WHERE json_extract(data,'$.personaSettings.portrait') IS NOT NULL
      UNION SELECT json_extract(value,'$.data') ->> '$.personaSettings.portrait'
        FROM tree_backups, json_each(tree_backups.data,'$.contexts')
        WHERE (json_extract(value,'$.data') ->> '$.personaSettings.portrait') IS NOT NULL
    )`);
  }

  return {
    baseName,
    list: () => all(query + ' ORDER BY p.name COLLATE NOCASE,p.id'),
    portrait: (id) => one('SELECT mime,bytes FROM persona_portraits WHERE id=?', id),
    initial: () => {
      const saved = current();
      return saved && snapshot(saved);
    },
    choice: (p) => snapshot(p.id === null ? null : get(p.id, p.revision)),
    save,
    setDefault(p) {
      if (p.previous !== undefined && (current()?.id ?? null) !== p.previous)
        throw Error('The default persona changed. Check the current selection.');
      if (p.id === null) run('DELETE FROM default_persona');
      else run('INSERT OR REPLACE INTO default_persona VALUES(1,?)', get(p.id, p.revision).id);
    },
    remove(p) {
      const saved = get(p.id, p.revision);
      run('DELETE FROM personas WHERE id=?', saved.id);
      if (saved.portrait) prune();
    },
    prune,
  };
}
