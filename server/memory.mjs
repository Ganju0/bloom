const uid = () => globalThis.crypto.randomUUID();

export const memorySchema = `
CREATE TABLE IF NOT EXISTS room_profiles(
  room TEXT PRIMARY KEY REFERENCES rooms ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'character',
  memory_enabled INTEGER NOT NULL DEFAULT 0,
  memory_prompt TEXT NOT NULL DEFAULT '',
  memory_notices INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS memories(
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  content TEXT NOT NULL,
  source_chat TEXT,
  source_title TEXT,
  source_available INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_room ON memories(room, updated_at DESC);
CREATE INDEX IF NOT EXISTS memories_source ON memories(source_chat);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  content,
  memory_id UNINDEXED,
  room UNINDEXED,
  tokenize='porter unicode61'
);
`;

export const DEFAULT_PROMPTS = {
  assistant:
    'Save durable user preferences, facts, goals, and constraints quietly for future chats. Search memory only when prior context matters.',
  character:
    'Save important facts, relationships, promises, and shared history across chats. Search memory only when past events matter for this turn.',
};

export function defaultMemoryPrompt(role) {
  return role === 'assistant' ? DEFAULT_PROMPTS.assistant : DEFAULT_PROMPTS.character;
}

export function effectiveMemoryPrompt(profile) {
  const custom = typeof profile?.prompt === 'string' ? profile.prompt.trim() : '';
  return custom || defaultMemoryPrompt(profile?.role);
}

export const memoryTools = [
  {
    type: 'function',
    function: {
      name: 'memory_search',
      description:
        'Search saved memories for this profile across conversations. Returns matching saved entries and their IDs. Call only when prior facts or user preferences are relevant.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Keywords or topic to search for in saved memories.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: 'Maximum number of entries to return (default 5).',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_save',
      description:
        'Save a concise, durable fact, preference, or event to remember in future conversations with the user.',
      parameters: {
        type: 'object',
        properties: {
          content: {
            type: 'string',
            description: 'Concise standalone fact or preference to remember.',
          },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_update',
      description: 'Update or correct an existing saved memory by its ID.',
      parameters: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'The ID of the memory entry to update.',
          },
          content: {
            type: 'string',
            description: 'The corrected standalone memory text.',
          },
        },
        required: ['id', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_delete',
      description: 'Delete an outdated or inaccurate saved memory by its ID.',
      parameters: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'The ID of the memory entry to remove.',
          },
        },
        required: ['id'],
      },
    },
  },
];

const MAX_CONTENT = 2000;
const MAX_PROMPT = 8000;
const MAX_MEMORIES_PER_ROOM = 500;

function ensure(value, message) {
  if (!value) throw Error(message);
  return value;
}

function cleanText(text, max = MAX_CONTENT) {
  ensure(
    typeof text === 'string' && text.trim().length > 0 && text.trim().length <= max,
    'Enter memory text up to ' + max + ' characters.',
  );
  return text.trim();
}

function formatRow(row) {
  return {
    id: row.id,
    room: row.room,
    content: row.content,
    sourceChat: row.source_available ? row.source_chat || null : null,
    sourceTitle: row.source_available ? row.source_title || null : null,
    sourceAvailable: !!row.source_available,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function ftsQuery(query) {
  const tokens = String(query || '').match(/[\p{L}\p{N}]+/gu);
  if (!tokens?.length) return '';
  return [...new Set(tokens.slice(0, 12))].map((t) => '"' + t.replaceAll('"', '') + '"*').join(' OR ');
}

export function createMemoryStore({ one, all, run }) {
  function ensureRoom(room) {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
  }

  function count(room) {
    return one('SELECT count(*) AS n FROM memories WHERE room=?', room)?.n ?? 0;
  }

  function profile(room) {
    const row = one(
      'SELECT role, memory_enabled, memory_prompt, memory_notices FROM room_profiles WHERE room=?',
      room,
    );
    const role = row?.role === 'assistant' ? 'assistant' : 'character';
    return {
      role,
      enabled: !!row?.memory_enabled,
      prompt: row?.memory_prompt || '',
      defaultPrompt: defaultMemoryPrompt(role),
      notices: !!row?.memory_notices,
      count: count(room),
    };
  }

  function profiles() {
    const map = new Map();
    for (const row of all(
      'SELECT r.id AS room, role, memory_enabled, memory_prompt, memory_notices FROM rooms r LEFT JOIN room_profiles ON room=r.id',
    )) {
      const role = row.role === 'assistant' ? 'assistant' : 'character';
      map.set(row.room, {
        role,
        enabled: !!row.memory_enabled,
        prompt: row.memory_prompt || '',
        defaultPrompt: defaultMemoryPrompt(role),
        notices: !!row.memory_notices,
        count: 0,
      });
    }
    for (const row of all('SELECT room, count(*) AS n FROM memories GROUP BY room')) {
      const existing = map.get(row.room);
      if (existing) existing.count = row.n;
      else
        map.set(row.room, {
          role: 'character',
          enabled: false,
          prompt: '',
          defaultPrompt: DEFAULT_PROMPTS.character,
          notices: false,
          count: row.n,
        });
    }
    return map;
  }

  function setProfile(room, patch = {}) {
    ensureRoom(room);
    const current = profile(room);
    let role = current.role;
    if (patch.role !== undefined) {
      ensure(patch.role === 'character' || patch.role === 'assistant', 'Choose Character or Assistant.');
      role = patch.role;
    }
    // Switching role updates the default memory grant unless explicitly specified.
    let enabled = current.enabled;
    if (typeof patch.enabled === 'boolean') enabled = patch.enabled;
    else if (patch.role !== undefined && patch.role !== current.role) enabled = role === 'assistant';

    let prompt = current.prompt;
    if (patch.prompt !== undefined) {
      ensure(typeof patch.prompt === 'string' && patch.prompt.length <= MAX_PROMPT, 'Memory prompt is too long.');
      prompt = patch.prompt.trim();
    }
    let notices = current.notices;
    if (typeof patch.notices === 'boolean') notices = patch.notices;

    run(
      `INSERT INTO room_profiles(room, role, memory_enabled, memory_prompt, memory_notices)
       VALUES(?,?,?,?,?)
       ON CONFLICT(room) DO UPDATE SET
         role=excluded.role,
         memory_enabled=excluded.memory_enabled,
         memory_prompt=excluded.memory_prompt,
         memory_notices=excluded.memory_notices`,
      room,
      role,
      Number(enabled),
      prompt,
      Number(notices),
    );
    return profile(room);
  }

  function indexEntry(id, room, content) {
    run('DELETE FROM memories_fts WHERE memory_id=?', id);
    run('INSERT INTO memories_fts(content, memory_id, room) VALUES(?,?,?)', content, id, room);
  }

  function list(room, query = '') {
    ensureRoom(room);
    const q = typeof query === 'string' ? query.trim() : '';
    const rows = q
      ? all(
          'SELECT * FROM memories WHERE room=? AND lower(content) LIKE ? ORDER BY updated_at DESC, rowid DESC',
          room,
          '%' + q.toLowerCase() + '%',
        )
      : all('SELECT * FROM memories WHERE room=? ORDER BY updated_at DESC, rowid DESC', room);
    return rows.map(formatRow);
  }

  function search(room, query, { limit = 5, requireEnabled = true } = {}) {
    ensureRoom(room);
    if (requireEnabled && !profile(room).enabled)
      throw Error('Memory is turned off for this profile.');
    const bounded = Math.max(1, Math.min(10, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 5));
    const raw = typeof query === 'string' ? query.trim() : '';
    if (!raw || raw === '*') {
      return all(
        'SELECT * FROM memories WHERE room=? ORDER BY updated_at DESC, rowid DESC LIMIT ?',
        room,
        bounded,
      ).map(formatRow);
    }
    const expr = ftsQuery(raw);
    let rows = [];
    if (expr) {
      try {
        rows = all(
          `SELECT m.*, bm25(memories_fts) AS rank
           FROM memories_fts
           JOIN memories m ON m.id = memories_fts.memory_id
           WHERE memories_fts MATCH ? AND m.room = ?
           ORDER BY rank ASC, m.updated_at DESC
           LIMIT ?`,
          expr,
          room,
          bounded,
        );
      } catch {
        rows = [];
      }
    }
    if (!rows.length) {
      rows = all(
        'SELECT * FROM memories WHERE room=? AND lower(content) LIKE ? ORDER BY updated_at DESC, rowid DESC LIMIT ?',
        room,
        '%' + raw.toLowerCase() + '%',
        bounded,
      );
    }
    return rows.map(formatRow);
  }

  function save(room, { content = undefined, chatId = null, chatTitle = null, requireEnabled = false } = {}) {
    ensureRoom(room);
    if (requireEnabled && !profile(room).enabled)
      throw Error('Memory is turned off for this profile.');
    const text = cleanText(content);
    const now = Date.now();
    const existing = one(
      'SELECT * FROM memories WHERE room=? AND lower(trim(content))=lower(?) LIMIT 1',
      room,
      text,
    );
    if (existing) {
      run('UPDATE memories SET content=?, updated_at=? WHERE id=?', text, Math.max(now, existing.updated_at + 1), existing.id);
      indexEntry(existing.id, room, text);
      return {
        entry: formatRow(one('SELECT * FROM memories WHERE id=?', existing.id)),
        duplicate: true,
      };
    }
    ensure(
      count(room) < MAX_MEMORIES_PER_ROOM,
      'Memory limit reached (' + MAX_MEMORIES_PER_ROOM + ' entries). Delete older entries first.',
    );
    const id = uid();
    const cleanTitle = typeof chatTitle === 'string' && chatTitle.trim() ? chatTitle.trim().slice(0, 160) : null;
    run(
      'INSERT INTO memories(id, room, content, source_chat, source_title, source_available, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)',
      id,
      room,
      text,
      chatId || null,
      chatId ? cleanTitle : null,
      1,
      now,
      now,
    );
    indexEntry(id, room, text);
    return {
      entry: formatRow(one('SELECT * FROM memories WHERE id=?', id)),
      duplicate: false,
    };
  }

  function update(room, id, content, { requireEnabled = false } = {}) {
    ensureRoom(room);
    if (requireEnabled && !profile(room).enabled)
      throw Error('Memory is turned off for this profile.');
    const text = cleanText(content);
    const row = ensure(
      one('SELECT * FROM memories WHERE id=? AND room=?', id, room),
      'Memory entry not found.',
    );
    const now = Math.max(Date.now(), row.updated_at + 1);
    run('UPDATE memories SET content=?, updated_at=? WHERE id=? AND room=?', text, now, row.id, room);
    indexEntry(row.id, room, text);
    return formatRow(one('SELECT * FROM memories WHERE id=?', row.id));
  }

  function remove(room, id, { requireEnabled = false } = {}) {
    ensureRoom(room);
    if (requireEnabled && !profile(room).enabled)
      throw Error('Memory is turned off for this profile.');
    const changes = run('DELETE FROM memories WHERE id=? AND room=?', id, room).changes;
    ensure(changes > 0, 'Memory entry not found.');
    run('DELETE FROM memories_fts WHERE memory_id=?', id);
    return { id };
  }

  // The human reviewed this specific entry. Check inside the same write
  // transaction, including on reconnect when a device may have missed events.
  function checkReviewed(room, id, expectedUpdated) {
    const row = one('SELECT updated_at FROM memories WHERE room=? AND id=?', room, id);
    ensure(row && row.updated_at === expectedUpdated, 'Memory changed or was removed. Review the latest entry.');
  }

  function onChatDeleted(chatId) {
    run(
      'UPDATE memories SET source_chat=NULL, source_title=NULL, source_available=0 WHERE source_chat=?',
      chatId,
    );
  }

  return {
    profile,
    profiles,
    setProfile,
    list,
    search,
    save,
    update,
    remove,
    checkReviewed,
    onChatDeleted,
    count,
  };
}
