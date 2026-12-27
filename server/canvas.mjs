import { extractCanvasHtml } from './canvas-html.mjs';
import { appActionBridge } from './app-action-bridge.mjs';
import { createHash, randomUUID } from 'node:crypto';

// An optimistic check on the exact private save loaded by an app frame.
// Reopening a frame or replaying an identical startup save does not create a new revision.
export function vaultSaveRevision(app, chat, leaf, state = app.state) {
  const branch = app.branch_linked ? [chat,leaf] : [];
  return createHash('sha256').update(JSON.stringify([
    app.id, app.room, app.version, app.world_save_id, ...branch, state ?? null,
  ])).digest('base64url');
}

export const canvasSchema = `
CREATE TABLE IF NOT EXISTS canvas_results (
  id TEXT PRIMARY KEY, chat TEXT REFERENCES chats ON DELETE CASCADE,
  turn TEXT REFERENCES turns ON DELETE CASCADE, revision TEXT NOT NULL,
  event TEXT NOT NULL, leaf TEXT REFERENCES turns ON DELETE CASCADE,
  contextId TEXT, value TEXT NOT NULL, status TEXT NOT NULL, message TEXT,
  UNIQUE(turn,revision,event)
);
CREATE INDEX IF NOT EXISTS canvas_chat ON canvas_results(chat);
CREATE INDEX IF NOT EXISTS canvas_scope ON canvas_results(turn,revision,leaf,contextId);

CREATE TABLE IF NOT EXISTS canvas_save_versions (
  id TEXT PRIMARY KEY,
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  turn TEXT NOT NULL REFERENCES turns ON DELETE CASCADE,
  state TEXT,
  summary TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'save',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS canvas_save_versions_turn ON canvas_save_versions(turn, created_at DESC);

CREATE TABLE IF NOT EXISTS canvas_hidden (
  turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE,
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  hidden_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS canvas_hidden_chat ON canvas_hidden(chat);

CREATE TABLE IF NOT EXISTS vault_apps (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  state TEXT,
  source_chat TEXT REFERENCES chats ON DELETE SET NULL,
  source_turn TEXT REFERENCES turns ON DELETE SET NULL,
  chat_id TEXT REFERENCES chats ON DELETE SET NULL,
  branch_linked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS vault_apps_room ON vault_apps(room, updated_at DESC);

CREATE TABLE IF NOT EXISTS vault_app_versions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  files_json TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vault_app_versions_app ON vault_app_versions(app_id, version DESC);

CREATE TABLE IF NOT EXISTS vault_app_branch_saves (
  app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  turn TEXT NOT NULL REFERENCES turns ON DELETE CASCADE,
  state TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, turn)
);
CREATE INDEX IF NOT EXISTS vault_app_branch_saves_chat ON vault_app_branch_saves(chat, app_id);

CREATE TABLE IF NOT EXISTS vault_app_availability (
  app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  chat_id TEXT REFERENCES chats ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, room)
);
CREATE INDEX IF NOT EXISTS vault_app_availability_room ON vault_app_availability(room, enabled);

CREATE TABLE IF NOT EXISTS vault_app_saves (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  chat_id TEXT REFERENCES chats ON DELETE SET NULL,
  label TEXT NOT NULL DEFAULT 'Default',
  state TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE (app_id, room)
);
CREATE INDEX IF NOT EXISTS vault_app_saves_room ON vault_app_saves(room, app_id);

CREATE TABLE IF NOT EXISTS vault_world_saves (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vault_world_saves_updated ON vault_world_saves(updated_at DESC);

CREATE TABLE IF NOT EXISTS vault_world_save_rooms (
  world_save_id TEXT NOT NULL REFERENCES vault_world_saves(id) ON DELETE CASCADE,
  room TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  access TEXT NOT NULL DEFAULT 'member',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (world_save_id, room)
);
CREATE INDEX IF NOT EXISTS vault_world_save_rooms_room ON vault_world_save_rooms(room);

CREATE TABLE IF NOT EXISTS vault_app_files (
  app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  content BLOB NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, path)
);
`;

const MAX_SAVE_VERSIONS = 50;
const MAX_VAULT_HTML_BYTES = 512 * 1024;
const MAX_VAULT_STATE_BYTES = 100000;
const MAX_VAULT_FILE_BYTES = 256 * 1024;
const MAX_VAULT_BUNDLE_FILES = 32;
const MAX_VAULT_BUNDLE_BYTES = 1024 * 1024;

const BUNDLE_EXT_MIMES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

// Use the same paths in live windows, Pi proposals and sandboxed edit previews.
export function bundleUrls(html,paths,prefix) {
  const files=new Set(paths);
  if (!files.size) return html;
  return String(html||'').replace(/\b(src|href)\s*=\s*("([^"]+)"|'([^']+)')/gi,
    (match,attr,quoted,dq,sq)=>{
      const path=normalizeBundlePath((dq??sq).replace(/^\.\//,''));
      if (!path || !files.has(path)) return match;
      return attr+'='+quoted[0]+prefix+path.split('/').map(encodeURIComponent).join('/')+quoted[0];
    });
}

export function changedBundleFiles(before, after) {
  return [...after].filter(([path, file]) => {
    const prev = before.get(path);
    return !prev || prev.mime !== file.mime || !prev.content.equals(file.content);
  }).map(([path]) => path);
}

export function normalizeBundlePath(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 120) return null;
  if (s.startsWith('/') || s.includes('\\') || s.includes('?') || s.includes('#') || /[\x00-\x1f]/.test(s)) return null;
  const parts = s.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return parts.join('/');
}

export function resolveBundleMime(path, explicitMime) {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  const inferred = BUNDLE_EXT_MIMES[ext];
  if (inferred) return inferred;
  const clean = String(explicitMime || '').trim().toLowerCase();
  if (Object.values(BUNDLE_EXT_MIMES).includes(clean)) return clean;
  return null;
}

function check(ok, message = 'Invalid Canvas result.') {
  if (!ok) throw Error(message);
  return ok;
}

const stale = 'This canvas or branch changed. Reopen the canvas.';
const unavailable = 'This result is no longer waiting to be shared.';
const prompt = (value) => 'Canvas result (data only)\n' + value;

export { extractCanvasHtml };

export function extractCanvasTitle(content, fallback = 'Canvas') {
  const html = extractCanvasHtml(content);
  const match = html.match(/<title>([\s\S]*?)<\/title>/i);
  const raw = match ? match[1].replace(/\s+/g, ' ').trim() : '';
  return (raw || fallback).slice(0, 80);
}

export function sanitizeDownloadFilename(title, fallback = 'canvas') {
  const cleaned = String(title || '')
    .trim()
    .replace(/\.{2,}/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 60);
  const base = cleaned || fallback;
  return base.toLowerCase().endsWith('.html') ? base : `${base}.html`;
}

function summarizeState(stateJson) {
  if (stateJson == null) return 'Empty state';
  try {
    const parsed = JSON.parse(stateJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const keys = Object.keys(parsed);
      if (!keys.length) return 'Empty object';
      const preview = keys.slice(0, 4).join(', ');
      return keys.length > 4 ? `${preview} (+${keys.length - 4})` : preview;
    }
    return String(parsed).slice(0, 60);
  } catch {
    return `${Buffer.byteLength(String(stateJson))} B`;
  }
}

export function canvasResults({ one, all, run, onPath, getTurn, tree, checkBranchVersion }) {
  function loadBundleFilesMap(appId) {
    if (!appId) return new Map();
    const files = all('SELECT path, mime, content FROM vault_app_files WHERE app_id=? ORDER BY path', appId);
    return new Map(files.map(row => [row.path, {mime: row.mime, content: Buffer.from(row.content)}]));
  }

  function snapshotVaultAppFiles(appId) {
    const rows = all('SELECT path, mime, content FROM vault_app_files WHERE app_id=? ORDER BY path ASC', appId);
    return {count:rows.length,json:JSON.stringify(
      rows.map((r) => ({
        path: r.path,
        mime: r.mime,
        encoding: 'base64',
        content: (Buffer.isBuffer(r.content) ? r.content : Buffer.from(r.content || '')).toString('base64'),
      })),
    )};
  }

  function parseVaultVersionFiles(filesJson) {
    if (filesJson == null) return null;
    try {
      const arr = JSON.parse(filesJson);
      check(Array.isArray(arr) && arr.length<=MAX_VAULT_BUNDLE_FILES,'Invalid asset snapshot.');
      const out = [];
      for (const item of arr) {
        const safePath = normalizeBundlePath(item?.path);
        check(safePath,'Invalid asset path.');
        const safeMime = resolveBundleMime(safePath, item?.mime);
        check(safeMime,'Invalid asset type.');
        const buf =
          item?.encoding === 'base64'
            ? Buffer.from(String(item.content || ''), 'base64')
            : Buffer.from(String(item?.content ?? ''), 'utf8');
        out.push({ path: safePath, mime: safeMime, content: buf });
      }
      return out;
    } catch {
      throw Error('Saved app files could not be restored. No changes were made.');
    }
  }

  function syncCurrentVersionFilesSnapshot(appId, version) {
    const snapshot = snapshotVaultAppFiles(appId);
    run(
      'UPDATE vault_app_versions SET files_json=?,file_count=? WHERE app_id=? AND version=?',
      snapshot.json,snapshot.count,
      appId,
      version,
    );
  }
  function source(chat, p) {
    checkBranchVersion(chat, p);
    check(typeof p.turn === 'string' && onPath(chat, p.turn), stale);
    const t = tree.resolve(chat, getTurn(chat.id, p.turn));
    check(
      t.role === 'assistant' &&
        extractCanvasHtml(t.content) &&
        (p.revision ?? '') === (t.revision ?? ''),
      stale,
    );
    return t;
  }

  // Exposed fields are opt-in data, separate from the private game save.
  // Inherit from the nearest ancestor until the app changes or clears them.
  function selection(turn, leaf) {
    const revision = turn.revision || '';
    if (!one('SELECT 1 FROM canvas_selections WHERE turn=? AND revision=? LIMIT 1',turn.id,revision)) return null;
    // Stop at the first stored point, including an explicit clear. A long
    // conversation need not be transferred to JS for every checkbox click.
    const row = one(`WITH RECURSIVE ancestors(id,parent,found,value) AS (
      SELECT t.id,t.parent,s.leaf,s.value FROM turns t
      LEFT JOIN canvas_selections s ON s.turn=? AND s.revision=? AND s.leaf=t.id WHERE t.id=?
      UNION
      SELECT t.id,t.parent,s.leaf,s.value FROM ancestors a JOIN turns t ON t.id=a.parent
      LEFT JOIN canvas_selections s ON s.turn=? AND s.revision=? AND s.leaf=t.id
      WHERE a.found IS NULL AND a.id<>?
    ) SELECT value FROM ancestors WHERE found IS NOT NULL LIMIT 1`,
      turn.id,revision,leaf,turn.id,revision,turn.id);
    return row?.value ? JSON.parse(row.value) : null;
  }
  function selectionChange(p, previous) {
    check(p.value === null || (p.value && typeof p.value === 'object' && !Array.isArray(p.value)),
      'Expose a selection object or null.');
    const encoded = JSON.stringify(p.value);
    check(Buffer.byteLength(encoded) <= 4096,'Keep the selection under 4 KB.');
    if (encoded === JSON.stringify(previous)) return;
    check(JSON.stringify(p.previous ?? null) === JSON.stringify(previous),
      'This selection changed elsewhere. Reload to see it.');
    return p.value === null ? null : encoded;
  }
  function expose(chat,p) {
    const turn = source(chat,p);
    const rev = turn.revision || '';
    const previous = selection(turn,chat.leaf);
    const encoded = selectionChange(p,previous);
    if (encoded === undefined) return {changed:false};
    // Editing an earlier point must not change already-existing continuations.
    run(`INSERT OR IGNORE INTO canvas_selections(turn,revision,leaf,value)
      SELECT ?,?,id,? FROM turns WHERE chat=? AND parent=?`,
      turn.id,rev,previous === null ? null : JSON.stringify(previous),chat.id,chat.leaf);
    run('INSERT OR REPLACE INTO canvas_selections VALUES(?,?,?,?)',
      turn.id,rev,chat.leaf,encoded);
    return {changed:true};
  }
  function copySelections(from,to,isCanvas) {
    if (isCanvas) run(`INSERT INTO canvas_copies VALUES(?,coalesce(
      (SELECT original FROM canvas_copies WHERE turn=?),?))`,to,from,from);
    run(`INSERT INTO canvas_selections(turn,revision,leaf,value)
      SELECT CASE WHEN turn=? THEN ? ELSE turn END,revision,?,value
      FROM canvas_selections WHERE leaf=?`,from,to,to,from);
    run(`INSERT INTO vault_app_selections(app_id,room,version,world,chat,leaf,value)
      SELECT app_id,room,version,world,chat,?,value FROM vault_app_selections WHERE leaf=?`,to,from);
  }
  function copies(chat) {
    return Object.fromEntries(all(`SELECT c.turn,c.original FROM canvas_copies c
      JOIN turns t ON c.turn=t.id WHERE t.chat=?`,chat.id).map(c=>[c.turn,c.original]));
  }

  // Pending results stay on the exact branch tip. A sent result follows the
  // visible user message. Neither a sibling nor an edited canvas can claim it.
  function latest(chat, turn) {
    const rev = turn.revision || '';
    const here = one(
      `SELECT * FROM canvas_results WHERE turn=? AND revision=? AND leaf=? AND contextId IS ?
      ORDER BY rowid DESC LIMIT 1`,
      turn.id,
      rev,
      chat.leaf,
      chat.contextId,
    );
    if (here && here.status !== 'shared') return here;
    return one(
      `WITH RECURSIVE path(id) AS (
      SELECT ? UNION SELECT parent FROM turns JOIN path ON turns.id=path.id WHERE turns.chat=?
    ) SELECT * FROM canvas_results WHERE turn=? AND revision=? AND status='shared'
      AND message IN (SELECT id FROM path) ORDER BY rowid DESC LIMIT 1`,
      chat.leaf,
      chat.id,
      turn.id,
      rev,
    );
  }

  function review(chat, p) {
    const turn = source(chat,p);
    const current = latest(chat,turn);
    const exposed = selection(turn,chat.leaf);
    const fields = exposed ? {exposed} : {};
    if (!current || current.status === 'dismissed') return fields;
    return { ...fields, result: { id: current.id, status: current.status, value: current.value } };
  }

  function stage(chat, p) {
    const turn = source(chat, p);
    check(
      typeof p.event === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(p.event),
      'Use a short, unique Canvas event ID.',
    );
    check(
      p.value && typeof p.value === 'object' && !Array.isArray(p.value) && Object.keys(p.value).length,
      'The canvas must provide a JSON object.',
    );
    const value = JSON.stringify(p.value);
    check(Buffer.byteLength(value) <= 2048, 'Canvas results must fit in 2 KB.');
    const rev = turn.revision || '';
    const previous = one(
      'SELECT value FROM canvas_results WHERE turn=? AND revision=? AND event=? AND leaf=? AND contextId IS ?',
      turn.id,
      rev,
      p.event,
      chat.leaf,
      chat.contextId,
    );
    if (previous) {
      check(previous.value === value, 'The canvas reused an event ID for a different result.');
      return { duplicate: true };
    }
    const current = latest(chat, turn);
    if (current?.status === 'shared' && current.event === p.event && current.value === value &&
        one(`SELECT 1 FROM turns t JOIN jobs j ON j.target=t.id WHERE t.id=? AND t.parent=?`,
          chat.leaf,current.message)) return { duplicate:true };
    check(current?.status !== 'pending', 'Send or dismiss the current result first.');
    run(
      `INSERT INTO canvas_results VALUES(?,?,?,?,?,?,?,?,'pending',NULL)`,
      randomUUID(),
      chat.id,
      turn.id,
      rev,
      p.event,
      chat.leaf,
      chat.contextId,
      value,
    );
    return {};
  }

  function pending(chat, p) {
    const turn = source(chat, p);
    const row = one(
      `SELECT * FROM canvas_results WHERE id=? AND chat=? AND turn=? AND revision=?
      AND leaf=? AND contextId IS ? AND status='pending'`,
      p.result,
      chat.id,
      turn.id,
      turn.revision || '',
      chat.leaf,
      chat.contextId,
    );
    return check(row, unavailable);
  }
  function dismiss(chat, p) {
    const row = pending(chat, p);
    run("UPDATE canvas_results SET status='dismissed' WHERE id=?", row.id);
  }
  function text(chat, p) {
    return prompt(pending(chat, p).value);
  }
  // Called in the same SQLite transaction as the user turn and generation job.
  function claim(id, message) {
    check(
      run(
        "UPDATE canvas_results SET status='shared',message=? WHERE id=? AND status='pending'",
        message,
        id,
      ).changes === 1,
      unavailable,
    );
  }
  function lastResult(chat, turn) {
    const result = latest(chat, turn);
    return result ? { id: result.event, value: JSON.parse(result.value), status: result.status } : null;
  }
  function version(chat) {
    const row = one(
      `SELECT max(rowid) AS latest,count(*) AS total,sum(status='pending') AS waiting
      FROM canvas_results WHERE chat=?`,
      chat.id,
    );
    return row.total ? [row.latest, row.total, row.waiting].join('.') : undefined;
  }

  // --- Versioned canvas state saves & undo ---

  function pruneSaveVersions(turnId) {
    const overflow = all(
      `SELECT id FROM canvas_save_versions WHERE turn=? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?`,
      turnId,
      MAX_SAVE_VERSIONS,
    );
    for (const row of overflow) {
      run('DELETE FROM canvas_save_versions WHERE id=?', row.id);
    }
  }

  function recordSave(chatId, turnId, stateJson, kind = 'save') {
    const existing = one('SELECT state FROM games WHERE turn=?', turnId);
    const prevLatest = one(
      'SELECT id, state FROM canvas_save_versions WHERE turn=? ORDER BY created_at DESC, rowid DESC LIMIT 1',
      turnId,
    );
    // Avoid duplicate consecutive save entries when state did not change
    if (kind === 'save' && existing && existing.state === stateJson && prevLatest?.state === stateJson) {
      return { id: prevLatest.id, duplicate: true };
    }
    // If there was a legacy unversioned save before this change, preserve it as v0 so Undo works
    if (existing && existing.state != null && !prevLatest) {
      run(
        'INSERT INTO canvas_save_versions(id,chat,turn,state,summary,kind,created_at) VALUES(?,?,?,?,?,?,?)',
        randomUUID(),
        chatId,
        turnId,
        existing.state,
        summarizeState(existing.state),
        'save',
        Date.now() - 1,
      );
    }
    const id = randomUUID();
    const now = Date.now();
    if (stateJson == null) {
      run('DELETE FROM games WHERE turn=?', turnId);
    } else {
      run('INSERT OR REPLACE INTO games VALUES(?,?)', turnId, stateJson);
    }
    run(
      'INSERT INTO canvas_save_versions(id,chat,turn,state,summary,kind,created_at) VALUES(?,?,?,?,?,?,?)',
      id,
      chatId,
      turnId,
      stateJson,
      summarizeState(stateJson),
      kind,
      now,
    );
    pruneSaveVersions(turnId);
    return { id, createdAt: now };
  }

  function listSaveVersions(chatId, turnId) {
    const turn = getTurn(chatId, turnId);
    check(turn && turn.role === 'assistant' && extractCanvasHtml(turn.content), 'Canvas not found.');
    const rows = all(
      `SELECT id, state, summary, kind, created_at FROM canvas_save_versions
       WHERE chat=? AND turn=? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      chatId,
      turnId,
      MAX_SAVE_VERSIONS,
    );
    const current =
      one('SELECT g.state FROM games g JOIN turns t ON t.id=g.turn WHERE g.turn=? AND t.chat=?', turnId, chatId)
        ?.state ?? null;
    return {
      currentState: current,
      versions: rows.map((r, idx) => ({
        id: r.id,
        kind: r.kind,
        summary: r.summary,
        bytes: r.state == null ? 0 : Buffer.byteLength(r.state),
        hasState: r.state != null,
        createdAt: r.created_at,
        current: idx === 0,
      })),
    };
  }

  function activeCanvasTurn(chat, p) {
    if (p.leaf !== undefined) return source(chat, p);
    check(typeof p.turn === 'string' && onPath(chat, p.turn), stale);
    const turn = tree.resolve(chat, getTurn(chat.id, p.turn));
    check(turn && turn.role === 'assistant' && extractCanvasHtml(turn.content), 'Select a game canvas.');
    return turn;
  }

  function restoreSave(chat, p) {
    const turn = activeCanvasTurn(chat, p);
    const rows = all(
      `SELECT id, state FROM canvas_save_versions WHERE chat=? AND turn=? ORDER BY created_at DESC, rowid DESC`,
      chat.id,
      turn.id,
    );
    let target;
    if (p.versionId) {
      target = rows.find((r) => r.id === p.versionId);
      check(target, 'Selected save version was not found.');
    } else {
      // Undo: pick the previous snapshot before the current one
      check(rows.length >= 2, 'No earlier save version to undo to.');
      target = rows[1];
    }
    const recorded = recordSave(chat.id, turn.id, target.state, 'restore');
    return { restoredFrom: target.id, versionId: recorded.id, hasState: target.state != null };
  }

  function clearSave(chat, p) {
    const turn = activeCanvasTurn(chat, p);
    const existing = one('SELECT state FROM games WHERE turn=?', turn.id);
    if (!existing) return { cleared: false };
    const recorded = recordSave(chat.id, turn.id, null, 'clear');
    return { cleared: true, versionId: recorded.id };
  }

  function copySaveHistory(fromTurnId, toChatId, toTurnId) {
    const rows = all(
      `SELECT state, summary, kind, created_at FROM canvas_save_versions
       WHERE turn=? ORDER BY created_at ASC, rowid ASC`,
      fromTurnId,
    );
    for (const r of rows) {
      run(
        'INSERT INTO canvas_save_versions(id,chat,turn,state,summary,kind,created_at) VALUES(?,?,?,?,?,?,?)',
        randomUUID(),
        toChatId,
        toTurnId,
        r.state,
        r.summary,
        r.kind,
        r.created_at,
      );
    }
  }

  // --- Soft-hide / restore canvas entries in Canvas library ---

  function hideCanvas(chat, turnId) {
    const turn = getTurn(chat.id, turnId);
    check(turn && turn.role === 'assistant' && extractCanvasHtml(turn.content), 'Canvas not found.');
    run(
      'INSERT OR REPLACE INTO canvas_hidden(turn, chat, hidden_at) VALUES(?,?,?)',
      turn.id,
      chat.id,
      Date.now(),
    );
    return { hidden: true, turn: turn.id };
  }

  function unhideCanvas(chat, turnId) {
    const res = run('DELETE FROM canvas_hidden WHERE chat=? AND turn=?', chat.id, turnId);
    return { restored: res.changes > 0, turn: turnId };
  }

  // --- HTML Vault (Save to Apps) ---

  // An app's code can be shared across rooms. Its published selection never
  // travels with that code, with a world save, or into another bound chat.
  function vaultSelectionScope({id,room,version},chatId,leafId) {
    const row = one(`SELECT (a.branch_linked AND av.room=a.room) AS branch_linked, a.world_save_id,
        coalesce(av.chat_id,CASE WHEN a.room=av.room THEN a.chat_id END) AS bound
      FROM vault_apps a JOIN vault_app_availability av ON av.app_id=a.id
      WHERE a.id=? AND a.version=? AND av.room=? AND av.enabled=1 AND a.deleted_at IS NULL
        AND av.room NOT IN (SELECT room FROM room_trash)
        AND (a.world_save_id IS NULL OR EXISTS (
          SELECT 1 FROM vault_world_save_rooms WHERE world_save_id=a.world_save_id AND room=av.room
        ))`,id,version,room);
    if (!row || (row.bound && row.bound!==chatId)) return null;
    if (chatId && !one(`SELECT 1 FROM chats WHERE id=? AND room=?
        AND id NOT IN (SELECT chat FROM chat_trash)`,chatId,room)) return null;
    if (row.branch_linked && (!chatId || !leafId ||
        !one('SELECT 1 FROM turns WHERE id=? AND chat=?',leafId,chatId))) return null;
    return {id,room,version,world:row.world_save_id || '',bound:row.bound,
      chat:row.branch_linked ? chatId : row.bound,leaf:row.branch_linked ? leafId : null};
  }
  function readVaultSelection({id,room,version,world,chat,leaf}) {
    const scope = [id,room,version,world,chat || ''];
    const where = `s.app_id=? AND s.room=? AND s.version=? AND s.world=? AND ifnull(s.chat,'')=?`;
    if (!leaf) {
      const row=one(`SELECT value FROM vault_app_selections s WHERE ${where} AND ifnull(s.leaf,'')=''`,...scope);
      return row?.value ? JSON.parse(row.value) : null;
    }
    if (!one(`SELECT 1 FROM vault_app_selections s WHERE ${where} AND s.leaf IS NOT NULL LIMIT 1`,...scope)) return null;
    // An explicit null ends inheritance just like a nonempty choice.
    const row=one(`WITH RECURSIVE path(id,parent,found,value) AS (
      SELECT t.id,t.parent,s.leaf,s.value FROM turns t
        LEFT JOIN vault_app_selections s ON ${where} AND ifnull(s.leaf,'')=t.id WHERE t.id=?
      UNION
      SELECT t.id,t.parent,s.leaf,s.value FROM path p JOIN turns t ON t.id=p.parent
        LEFT JOIN vault_app_selections s ON ${where} AND ifnull(s.leaf,'')=t.id WHERE p.found IS NULL
    ) SELECT value FROM path WHERE found IS NOT NULL LIMIT 1`,...scope,leaf,...scope);
    return row?.value ? JSON.parse(row.value) : null;
  }
  function vaultSelection(app,chatId,leafId) {
    const scope=vaultSelectionScope(app,chatId,leafId);
    return scope ? readVaultSelection(scope) : null;
  }
  function vaultReview(chat,p,write=false) {
    check(chat.room===p.room,'Choose an app in this room.');
    const scope=vaultSelectionScope({id:p.appId,room:p.room,version:p.version},chat.id,p.leaf);
    const matches = scope && scope.bound===(p.boundChat ?? null) && !!scope.leaf===!!p.branchLinked &&
      scope.world===(p.worldSaveId || '');
    // A change event can race the replacement of a frame on another device.
    // A stale probe returns no data. A stale write must still fail.
    if (!write && (!matches || (scope.leaf && (chat.leaf!==p.leaf || chat.contextId!==p.contextId))))
      return {stale:true};
    check(matches,'App or chat changed. Reload the app.');
    if (scope.leaf) checkBranchVersion(chat,p);
    const previous=readVaultSelection(scope);
    if (!write) return {exposed:previous};
    const encoded=selectionChange(p,previous);
    if (encoded===undefined) return {changed:false};
    writeVaultSelection(scope, encoded, previous);
    return {changed:true};
  }
  function writeVaultSelection(scope, encoded, previous = readVaultSelection(scope)) {
    const key=[scope.id,scope.room,scope.version,scope.world,scope.chat];
    // Editing an ancestor must preserve its existing continuations.
    if (scope.leaf) run(`INSERT OR IGNORE INTO vault_app_selections(app_id,room,version,world,chat,leaf,value)
      SELECT ?,?,?,?,?,id,? FROM turns WHERE chat=? AND parent=?`,
      ...key,previous===null ? null : JSON.stringify(previous),scope.chat,scope.leaf);
    run(`INSERT OR REPLACE INTO vault_app_selections(app_id,room,version,world,chat,leaf,value)
      VALUES(?,?,?,?,?,?,?)`,...key,scope.leaf,encoded);
  }

  function readRoomState(appId, roomId) {
    const row = one('SELECT state FROM vault_app_saves WHERE app_id=? AND room=?', appId, roomId);
    if (row) return row.state;
    const app = one('SELECT room, state FROM vault_apps WHERE id=?', appId);
    if (app && app.room === roomId) return app.state ?? null;
    return null;
  }

  function isAvailableInRoom(appId, roomId) {
    const app = one('SELECT id, room, deleted_at FROM vault_apps WHERE id=?', appId);
    if (!app || app.deleted_at) return false;
    if (one('SELECT 1 FROM room_trash WHERE room=?', roomId)) return false;
    if (app.room === roomId) return true;
    return Boolean(one('SELECT 1 FROM vault_app_availability WHERE app_id=? AND room=? AND enabled=1', appId, roomId));
  }

  function webBuild(appId,version) {
    return one('SELECT folder AS id,release AS version,digest,description FROM web_app_builds WHERE app_id=? AND version=?',appId,version);
  }
  function recordBuild(appId,version,build) {
    if (build) run('INSERT INTO web_app_builds(app_id,version,folder,release,digest,description) VALUES(?,?,?,?,?,?)',
      appId,version,build.id,build.version,build.digest,build.description);
  }
  function requireHtmlApp(appId) {
    check(!one('SELECT 1 FROM web_app_builds WHERE app_id=? LIMIT 1',appId),
      'This Web App is built separately. Use Update from folder in its menu.');
  }

  function formatVaultApp(row, forRoom = null) {
    if (!row) return null;
    const room = forRoom || row.room;
    const roomState = readRoomState(row.id, room);
    const build = webBuild(row.id,row.version);
    const sharedRooms = all(
      'SELECT room FROM vault_app_availability WHERE app_id=? AND enabled=1 ORDER BY created_at',
      row.id,
    ).map((r) => r.room);
    const ws = row.world_save_id
      ? one('SELECT id, name, state, revision FROM vault_world_saves WHERE id=?', row.world_save_id)
      : null;
    return {
      id: row.id,
      room,
      homeRoom: row.room,
      ...(build && {webApp:{id:build.id,version:build.version}}),
      shared: room !== row.room,
      sharedRooms: sharedRooms.length ? sharedRooms : [row.room],
      title: row.title,
      description: row.description,
      version: row.version,
      bytes: Buffer.byteLength(row.html || ''),
      hasState: ws ? ws.state != null : roomState != null,
      branchLinked: room === row.room && Boolean(row.branch_linked),
      worldSaveId: ws ? ws.id : undefined,
      worldSaveName: ws ? ws.name : undefined,
      worldSaveRevision: ws ? ws.revision : undefined,
      forkedFrom: row.forked_from || undefined,
      fileCount: Number(one('SELECT COUNT(*) AS n FROM vault_app_files WHERE app_id=?', row.id)?.n || 0),
      sourceChat: row.source_chat || undefined,
      sourceTurn: row.source_turn || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at || undefined,
    };
  }

  function saveVaultApp({ roomId, title, description = '', note = '', appId = undefined, html, sourceChat = null, sourceTurn = null, initialState = null, expectedVersion = undefined }, build = null) {
    const cleanTitle = String(title || '').trim().slice(0, 80);
    check(cleanTitle.length > 0, 'Enter a title for the saved app.');
    const cleanDesc = String(description || '').trim().slice(0, 240);
    const cleanNote = String(note || '').trim().slice(0, 160);
    const rawHtml = String(html || '');
    check(build || rawHtml.trim().length > 0, 'Canvas HTML is empty.');
    check(Buffer.byteLength(rawHtml) <= MAX_VAULT_HTML_BYTES, 'Saved HTML app must be under 512 KB.');
    const now = Date.now();

    if (appId) {
      const existing = one('SELECT * FROM vault_apps WHERE id=? AND room=?', appId, roomId);
      check(existing, 'Saved app not found in this room.');
      check(!existing.deleted_at, 'Restore this app from Trash before updating it.');
      if (expectedVersion !== undefined) {
        check(existing.version === Number(expectedVersion), 'This app changed elsewhere. Reload before saving.');
      }
      if (build) {
        const current = webBuild(existing.id,existing.version);
        check(current?.id === build.id, 'Choose this Web App’s original folder.');
        if (current.digest === build.digest) return formatVaultApp(existing,roomId);
      } else requireHtmlApp(existing.id);
      const nextVersion = existing.version + 1;
      run(
        `UPDATE vault_apps SET title=?, description=?, html=?, version=?, source_chat=?, source_turn=?, updated_at=?
         WHERE id=?`,
        cleanTitle,
        cleanDesc,
        rawHtml,
        nextVersion,
        sourceChat ?? existing.source_chat,
        sourceTurn ?? existing.source_turn,
        now,
        existing.id,
      );
      const filesJson = snapshotVaultAppFiles(existing.id);
      run(
        `INSERT INTO vault_app_versions(id,app_id,version,title,html,files_json,file_count,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
        randomUUID(),
        existing.id,
        nextVersion,
        cleanTitle,
        rawHtml,
        filesJson.json,filesJson.count,
        cleanNote || `Updated to v${nextVersion}`,
        now,
      );
      run(
        'INSERT OR IGNORE INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at) VALUES(?,?,1,NULL,?,?)',
        existing.id,
        roomId,
        now,
        now,
      );
      recordBuild(existing.id,nextVersion,build);
      return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', existing.id), roomId);
    }

    const id = randomUUID();
    run(
      `INSERT INTO vault_apps(id,room,title,description,html,version,state,source_chat,source_turn,created_at,updated_at,deleted_at)
       VALUES(?,?,?,?,?,1,?,?,?,?,?,NULL)`,
      id,
      roomId,
      cleanTitle,
      cleanDesc,
      rawHtml,
      initialState,
      sourceChat,
      sourceTurn,
      now,
      now,
    );
    run(
      `INSERT INTO vault_app_versions(id,app_id,version,title,html,files_json,file_count,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      id,
      1,
      cleanTitle,
      rawHtml,
      '[]',0,
      cleanNote || 'Saved from Canvas',
      now,
    );
    run(
      'INSERT OR IGNORE INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at) VALUES(?,?,1,NULL,?,?)',
      id,
      roomId,
      now,
      now,
    );
    if (initialState != null) {
      run(
        'INSERT OR REPLACE INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at) VALUES(?,?,?,NULL,?,?,?)',
        randomUUID(),
        id,
        roomId,
        'Default',
        initialState,
        now,
      );
    }
    recordBuild(id,1,build);
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', id), roomId);
  }

  function getVaultApp(appId, roomId = '', { allowHomeFallback = false } = {}) {
    const app = one('SELECT * FROM vault_apps WHERE id=?', appId);
    if (!app || app.deleted_at) return null;
    const targetRoom = roomId || (allowHomeFallback ? app.room : '');
    if (!targetRoom || !isAvailableInRoom(appId, targetRoom)) return null;
    let state = readRoomState(appId, targetRoom);
    let extra = {};
    if (app.world_save_id) {
      const ws = one(`SELECT w.id,w.name,w.state,w.revision FROM vault_world_saves w
        JOIN vault_world_save_rooms m ON m.world_save_id=w.id WHERE w.id=? AND m.room=?`,
        app.world_save_id,targetRoom);
      if (!ws) return null;
      state = ws.state;
      extra = { world_save_name: ws.name, world_save_revision: ws.revision };
    }
    // Sharing code keeps the other room's private save independent of the home story.
    return { ...app, room: targetRoom, homeRoom: app.room,
      branch_linked: targetRoom === app.room ? app.branch_linked : 0, state, ...extra };
  }

  function currentCopyState(src,chat,leaf) {
    check(src, 'Saved app not found in this room.');
    if (!src.branch_linked) return src.state;
    check(chat && leaf && vaultSelectionScope(src,chat,leaf) &&
      one('SELECT 1 FROM chats WHERE id=? AND leaf=?',chat,leaf),
      'The branch changed. Reopen the app before copying it.');
    return readBranchState(src.id,chat,leaf,src.room);
  }

  function shareVaultApp(appId, targetRoomId, { copyState = false, fromRoom = null, overwriteState = false, chat = null, leaf = null } = {}) {
    const app = one('SELECT * FROM vault_apps WHERE id=? AND deleted_at IS NULL', appId);
    check(app, 'Saved app not found.');
    check(targetRoomId && targetRoomId !== app.room, 'App is already in its home room.');
    const target = one('SELECT id FROM rooms WHERE id=? AND id NOT IN (SELECT room FROM room_trash)', targetRoomId);
    check(target, 'Target room not found.');
    if (copyState) {
      check(typeof fromRoom === 'string' && fromRoom.trim(), 'Specify a source room when copying save state.');
    }
    const sourceRoom = (typeof fromRoom === 'string' && fromRoom.trim()) ? fromRoom.trim() : app.room;
    const src = one('SELECT id FROM rooms WHERE id=? AND id NOT IN (SELECT room FROM room_trash)', sourceRoom);
    check(src && isAvailableInRoom(app.id, sourceRoom), 'Source room does not have this app.');
    const now = Date.now();
    const hadSave = Boolean(one('SELECT 1 FROM vault_app_saves WHERE app_id=? AND room=?', app.id, targetRoomId));
    run(
      `INSERT INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at)
       VALUES(?,?,1,NULL,?,?)
       ON CONFLICT(app_id,room) DO UPDATE SET enabled=1, updated_at=excluded.updated_at`,
      app.id,
      targetRoomId,
      now,
      now,
    );
    if (copyState && (!hadSave || overwriteState)) {
      const sourceState = currentCopyState(getVaultApp(appId,sourceRoom),chat,leaf);
      if (sourceState != null) {
        run(
          `INSERT INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at)
           VALUES(?,?,?,NULL,'Default',?,?)
           ON CONFLICT(app_id,room) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at`,
          randomUUID(),
          app.id,
          targetRoomId,
          sourceState,
          now,
        );
      }
    }
    return formatVaultApp(app, targetRoomId);
  }

  function unshareVaultApp(appId, roomId) {
    const app = one('SELECT * FROM vault_apps WHERE id=?', appId);
    check(app, 'Saved app not found.');
    check(app.room !== roomId, 'Use Trash to remove an app from its home room.');
    run('DELETE FROM vault_app_availability WHERE app_id=? AND room=?', app.id, roomId);
    run('DELETE FROM vault_app_saves WHERE app_id=? AND room=?', app.id, roomId);
    run('DELETE FROM vault_app_selections WHERE app_id=? AND room=?', app.id, roomId);
    try {
      run('DELETE FROM vault_tasks WHERE app=? AND room=?', app.id, roomId);
    } catch {}
    try {
      run('UPDATE vault_links SET value=NULL WHERE (source=? OR target=?) AND room=? AND value IS NOT NULL', app.id, app.id, roomId);
      run('DELETE FROM vault_link_revisions WHERE app=? AND room=?', app.id, roomId);
    } catch {}
    return { unshared: true, appId: app.id, room: roomId };
  }

  function listVaultAppVersions(roomId, appId) {
    check(isAvailableInRoom(appId, roomId), 'Saved app not found in this room.');
    const app = one('SELECT id, version FROM vault_apps WHERE id=?', appId);
    check(app, 'Saved app not found in this room.');
    const rows = all(
      `SELECT id, version, title, note, length(html) AS chars, file_count, created_at
       FROM vault_app_versions WHERE app_id=? ORDER BY version DESC`,
      appId,
    );
    return {
      currentVersion: app.version,
      versions: rows.map((r) => {
        return {
          id: r.id,
          version: r.version,
          title: r.title,
          note: r.note,
          chars: r.chars,
          fileCount: r.file_count,
          createdAt: r.created_at,
          current: r.version === app.version,
        };
      }),
    };
  }

  function rollbackVaultApp(roomId, appId, targetVersionId) {
    const app = one('SELECT * FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    const target = one(
      'SELECT * FROM vault_app_versions WHERE id=? AND app_id=?',
      targetVersionId,
      appId,
    );
    check(target, 'Selected app version not found.');
    const nextVersion = app.version + 1;
    const now = Date.now();
    const build = webBuild(app.id,target.version);
    if (!build) requireHtmlApp(app.id);
    const targetFiles = parseVaultVersionFiles(target.files_json);
    if (targetFiles !== null) {
      run('DELETE FROM vault_app_files WHERE app_id=?', app.id);
      for (const f of targetFiles) {
        run(
          'INSERT INTO vault_app_files(app_id, path, mime, content, updated_at) VALUES(?,?,?,?,?)',
          app.id,
          f.path,
          f.mime,
          f.content,
          now,
        );
      }
    }
    const nextFilesJson = snapshotVaultAppFiles(app.id);
    run(
      'UPDATE vault_apps SET title=?, description=?, html=?, version=?, updated_at=? WHERE id=?',
      target.title,
      build?.description ?? app.description,
      target.html,
      nextVersion,
      now,
      app.id,
    );
    run(
      'INSERT INTO vault_app_versions(id,app_id,version,title,html,files_json,file_count,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      randomUUID(),
      app.id,
      nextVersion,
      target.title,
      target.html,
      nextFilesJson.json,nextFilesJson.count,
      `Rolled back to v${target.version}`,
      now,
    );
    recordBuild(app.id,nextVersion,build);
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id), roomId);
  }

  function saveVaultState(roomId, appId, stateObj, version, expectedWorldRevision) {
    check(isAvailableInRoom(appId, roomId), 'Saved app not found in this room.');
    const app = one('SELECT id, room, version, branch_linked, deleted_at, world_save_id FROM vault_apps WHERE id=?', appId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    check(!app.branch_linked || app.room !== roomId, 'Branch-linked app saves require an active chat branch.');
    check(version === undefined || version === app.version, 'App changed. Reopen it before saving.');
    const encoded = stateObj == null ? null : JSON.stringify(stateObj);
    if (encoded != null) check(Buffer.byteLength(encoded) < MAX_VAULT_STATE_BYTES, 'App save too large.');
    const now = Date.now();
    if (app.world_save_id) {
      const ws = one('SELECT id, revision FROM vault_world_saves WHERE id=?', app.world_save_id);
      check(ws, 'Linked shared world save no longer exists.');
      const member = one(
        'SELECT 1 FROM vault_world_save_rooms WHERE world_save_id=? AND room=?',
        app.world_save_id,
        roomId,
      );
      check(member, 'This room is not an approved participant in that shared world save.');
      check(
        typeof expectedWorldRevision === 'number' && Number.isInteger(expectedWorldRevision) && expectedWorldRevision >= 1,
        'Shared world save requires an integer expectedWorldRevision.',
      );
      const upd = run(
        'UPDATE vault_world_saves SET state=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?',
        encoded,
        now,
        ws.id,
        expectedWorldRevision,
      );
      if (upd.changes !== 1) {
        const err = new Error('Shared world save changed elsewhere. Reload before saving.');
        throw Object.assign(err, { code: 'WORLD_SAVE_CONFLICT' });
      }
      run('UPDATE vault_apps SET updated_at=? WHERE id=?', now, app.id);
      return { saved: true, worldSaveId: ws.id, worldSaveRevision: expectedWorldRevision + 1 };
    }
    run(
      `INSERT INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at)
       VALUES(?,?,?,NULL,'Default',?,?)
       ON CONFLICT(app_id,room) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at`,
      randomUUID(),
      app.id,
      roomId,
      encoded,
      now,
    );
    if (app.room === roomId) {
      run('UPDATE vault_apps SET state=?, updated_at=? WHERE id=?', encoded, now, app.id);
    }
    return { saved: true };
  }

  function readBranchState(appId, chatId, leafId, targetRoom = '') {
    const app = one('SELECT id, room, state, branch_linked, deleted_at FROM vault_apps WHERE id=?', appId);
    if (!app || app.deleted_at) return null;
    const baseState = readRoomState(app.id, targetRoom || app.room);
    if (targetRoom && targetRoom !== app.room) return baseState;
    if (!app.branch_linked || !chatId || !leafId) return baseState;
    const chatRow = one('SELECT id, room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', chatId);
    if (!chatRow || chatRow.room !== app.room) return baseState;
    // Stop at the first explicit save (including a cleared save). Avoid
    // concatenating the whole path on every step of a long conversation.
    const hit = one(
      `WITH RECURSIVE path(id,parent,found,state) AS (
         SELECT t.id,t.parent,s.turn,s.state FROM turns t
         LEFT JOIN vault_app_branch_saves s ON s.turn=t.id AND s.app_id=?
         WHERE t.id=? AND t.chat=?
         UNION
         SELECT t.id,t.parent,s.turn,s.state FROM turns t JOIN path p ON t.id=p.parent
         LEFT JOIN vault_app_branch_saves s ON s.turn=t.id AND s.app_id=?
         WHERE p.found IS NULL AND t.chat=?
       ) SELECT state FROM path WHERE found IS NOT NULL LIMIT 1`,
      app.id, leafId, chatId, app.id, chatId,
    );
    return hit ? hit.state : baseState;
  }

  function writeBranchState(appId, chatId, leafId, encoded, previous) {
    const now = Date.now();
    // A past turn may already have several continuations. Preserve what
    // each one inherited before replacing its parent, even an empty save.
    run(`INSERT OR IGNORE INTO vault_app_branch_saves(app_id,chat,turn,state,updated_at)
      SELECT ?,?,id,?,? FROM turns WHERE chat=? AND parent=?`,
      appId, chatId, previous, now, chatId, leafId);
    run(`INSERT OR REPLACE INTO vault_app_branch_saves(app_id,chat,turn,state,updated_at)
      VALUES(?,?,?,?,?)`,appId,chatId,leafId,encoded,now);
  }

  function saveVaultBranchState(roomId, appId, chatId, leafId, stateObj, version) {
    const app = one('SELECT id, room, version, branch_linked, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    check(app.branch_linked === 1, 'App is not linked to story branches.');
    check(version === undefined || version === app.version, 'App changed. Reopen it before saving.');
    const chatRow = one('SELECT id, room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', chatId);
    check(chatRow && chatRow.room === roomId, 'Chat does not belong to this room.');
    getTurn(chatId, leafId);
    const encoded = stateObj == null ? null : JSON.stringify(stateObj);
    if (encoded != null) check(Buffer.byteLength(encoded) < MAX_VAULT_STATE_BYTES, 'App save too large.');
    const previous = readBranchState(app.id,chatId,leafId,roomId);
    if (encoded !== previous) writeBranchState(app.id,chatId,leafId,encoded,previous);
    return { saved: true, branchLinked: true };
  }

  function setVaultBranchLinked(roomId, appId, enabled, seedChatId = null, seedLeafId = null) {
    const app = one('SELECT * FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    check(typeof enabled === 'boolean', 'Choose whether branch-linked saves are enabled.');
    check(Boolean(seedChatId) === Boolean(seedLeafId), 'Provide both chat and branch turn.');
    const nextFlag = enabled ? 1 : 0;
    const now = Date.now();
    if (seedChatId && seedLeafId) {
      const chatRow = one('SELECT id, room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', seedChatId);
      check(chatRow && chatRow.room === roomId, 'Chat does not belong to this room.');
      getTurn(seedChatId, seedLeafId);
    }
    if (nextFlag === 1 && !app.branch_linked) {
      check(!app.world_save_id, 'Unlink the shared world save before using branch saves.');
      const currentState = readRoomState(app.id, roomId);
      if (seedChatId && seedLeafId) {
        run('UPDATE vault_apps SET branch_linked=1 WHERE id=?',app.id);
        const previous = readBranchState(app.id,seedChatId,seedLeafId,roomId);
        writeBranchState(app.id,seedChatId,seedLeafId,currentState,previous);
        // A room selection is not an opt-in for this path. Clear only this
        // turn's old disclosure, preserving already played continuations.
        const scope=vaultSelectionScope({id:app.id,room:roomId,version:app.version},seedChatId,seedLeafId);
        if (scope && readVaultSelection(scope)!==null) writeVaultSelection(scope,null);
      }
    } else if (nextFlag === 0 && app.branch_linked && seedChatId && seedLeafId) {
      // Freeze each existing tree's fallback before changing the shared
      // baseline. Subsequent room saves must not rewrite an earlier route.
      run(`INSERT OR IGNORE INTO vault_app_branch_saves(app_id,chat,turn,state,updated_at)
        SELECT ?,t.chat,t.id,?,? FROM turns t JOIN chats c ON c.id=t.chat
        WHERE c.room=? AND t.parent IS NULL`,app.id,readRoomState(app.id,roomId),now,roomId);
      const resolved = readBranchState(app.id, seedChatId, seedLeafId);
      run(
        `INSERT INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at)
         VALUES(?,?,?,NULL,'Default',?,?)
         ON CONFLICT(app_id,room) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at`,
        randomUUID(),
        app.id,
        roomId,
        resolved,
        now,
      );
      run('UPDATE vault_apps SET state=?, updated_at=? WHERE id=?', resolved, now, app.id);
      // Never surface an old room choice, or publish private branch data to the room.
      run("DELETE FROM vault_app_selections WHERE app_id=? AND room=? AND leaf IS NULL AND world=''",app.id,roomId);
    }
    run('UPDATE vault_apps SET branch_linked=?, updated_at=? WHERE id=?', nextFlag, now, app.id);
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id));
  }

  function copyBranchSavesForTurn(fromTurnId, toChatId, toTurnId) {
    run(
      `INSERT OR REPLACE INTO vault_app_branch_saves (app_id, chat, turn, state, updated_at)
       SELECT app_id, ?, ?, state, updated_at
       FROM vault_app_branch_saves WHERE turn = ?`,
      toChatId,
      toTurnId,
      fromTurnId,
    );
  }

  function listWorldSaves(roomId) {
    check(typeof roomId === 'string' && roomId.trim().length > 0, 'Room is required to list shared world saves.');
    const rows = all(
      `SELECT w.id, w.name, w.state, w.revision, w.created_at, w.updated_at,
              (SELECT COUNT(*) FROM vault_apps a WHERE a.world_save_id = w.id AND a.deleted_at IS NULL) AS linked_count
       FROM vault_world_saves w
       JOIN vault_world_save_rooms m ON m.world_save_id = w.id AND m.room = ?
       ORDER BY w.updated_at DESC`,
      roomId,
    );
    return rows.map((w) => ({
      id: w.id,
      name: w.name,
      revision: w.revision,
      hasState: w.state != null,
      stateBytes: w.state != null ? Buffer.byteLength(w.state) : 0,
      linkedAppCount: Number(w.linked_count || 0),
      rooms: all('SELECT room FROM vault_world_save_rooms WHERE world_save_id=? ORDER BY created_at ASC', w.id).map((r) => r.room),
      createdAt: w.created_at,
      updatedAt: w.updated_at,
    }));
  }

  function createWorldSave({ roomId, name, initialState = null, participantRooms = [] }) {
    check(typeof roomId === 'string' && roomId.trim().length > 0, 'Room is required to create a shared world save.');
    const cleanName = String(name || '').trim().slice(0, 80);
    check(cleanName.length > 0, 'Enter a name for the shared world save.');
    let encoded = null;
    if (initialState != null) {
      if (typeof initialState === 'string') {
        try {
          JSON.parse(initialState);
        } catch {
          check(false, 'Shared world save initial state must be valid JSON.');
        }
        encoded = initialState;
      } else {
        encoded = JSON.stringify(initialState);
      }
    }
    if (encoded != null) check(Buffer.byteLength(encoded) < MAX_VAULT_STATE_BYTES, 'Shared world save too large.');
    const id = randomUUID();
    const now = Date.now();
    run(
      'INSERT INTO vault_world_saves(id, name, state, revision, created_at, updated_at) VALUES(?,?,?,1,?,?)',
      id,
      cleanName,
      encoded,
      now,
      now,
    );
    run(
      "INSERT INTO vault_world_save_rooms(world_save_id, room, access, created_at) VALUES(?, ?, 'owner', ?)",
      id,
      roomId,
      now,
    );
    const rooms = [roomId];
    for (const extra of Array.isArray(participantRooms) ? participantRooms : []) {
      if (typeof extra === 'string' && extra.trim() && extra !== roomId && !rooms.includes(extra)) {
        run(
          "INSERT OR IGNORE INTO vault_world_save_rooms(world_save_id, room, access, created_at) VALUES(?, ?, 'member', ?)",
          id,
          extra,
          now,
        );
        rooms.push(extra);
      }
    }
    return {
      id,
      name: cleanName,
      revision: 1,
      hasState: encoded != null,
      stateBytes: encoded != null ? Buffer.byteLength(encoded) : 0,
      linkedAppCount: 0,
      rooms,
      createdAt: now,
      updatedAt: now,
    };
  }

  function shareWorldSave(roomId, worldSaveId, targetRoomId) {
    const ws = one('SELECT id FROM vault_world_saves WHERE id=?', worldSaveId);
    check(ws, 'Shared world save not found.');
    const member = one(
      'SELECT 1 FROM vault_world_save_rooms WHERE world_save_id=? AND room=?',
      worldSaveId,
      roomId,
    );
    check(member, 'This room is not an approved participant in that shared world save.');
    run(
      "INSERT OR IGNORE INTO vault_world_save_rooms(world_save_id, room, access, created_at) VALUES(?, ?, 'member', ?)",
      worldSaveId,
      targetRoomId,
      Date.now(),
    );
    return {
      id: worldSaveId,
      rooms: all('SELECT room FROM vault_world_save_rooms WHERE world_save_id=? ORDER BY created_at ASC', worldSaveId).map((r) => r.room),
    };
  }

  function linkWorldSave(roomId, appId, worldSaveId) {
    const app = one('SELECT * FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    if (!worldSaveId) {
      run('UPDATE vault_apps SET world_save_id=NULL, updated_at=? WHERE id=?', Date.now(), app.id);
      return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id));
    }
    check(!app.branch_linked, 'Turn off branch saves before linking a shared world save.');
    const ws = one('SELECT id FROM vault_world_saves WHERE id=?', worldSaveId);
    check(ws, 'Shared world save not found.');
    const member = one(
      'SELECT 1 FROM vault_world_save_rooms WHERE world_save_id=? AND room=?',
      ws.id,
      roomId,
    );
    check(member, 'This room is not an approved participant in that shared world save.');
    run('UPDATE vault_apps SET world_save_id=?, updated_at=? WHERE id=?', ws.id, Date.now(), app.id);
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id));
  }

  function forkVaultApp(roomId, appId, { targetRoomId = undefined, title = undefined, copyState = false, chat = null, leaf = null } = {}) {
    const src = getVaultApp(appId, roomId);
    check(src && !src.deleted_at, 'Saved app not found in this room.');
    const destRoom = targetRoomId || roomId;
    const fallbackTitle = `${src.title} (Fork)`.trim().slice(0, 80);
    const forkTitle = String(title || '').trim().slice(0, 80) || fallbackTitle;
    const newId = randomUUID();
    const now = Date.now();
    const initialState = copyState ? currentCopyState(src,chat,leaf) : null;
    run(
      `INSERT INTO vault_apps(id,room,title,description,html,version,state,source_chat,source_turn,created_at,updated_at,world_save_id,forked_from)
       VALUES(?,?,?,?,?,1,?,?,?,?,?,NULL,?)`,
      newId,
      destRoom,
      forkTitle,
      src.description || '',
      src.html,
      initialState,
      null,
      null,
      now,
      now,
      src.id,
    );
    const srcFiles = all('SELECT path, mime, content FROM vault_app_files WHERE app_id=? ORDER BY path ASC', src.id);
    for (const f of srcFiles) {
      run(
        'INSERT INTO vault_app_files(app_id, path, mime, content, updated_at) VALUES(?,?,?,?,?)',
        newId,
        f.path,
        f.mime,
        f.content,
        now,
      );
    }
    const forkFilesJson = snapshotVaultAppFiles(newId);
    run(
      `INSERT INTO vault_app_versions(id,app_id,version,title,html,files_json,file_count,note,created_at) VALUES(?,?,1,?,?,?,?,?,?)`,
      randomUUID(),
      newId,
      forkTitle,
      src.html,
      forkFilesJson.json,forkFilesJson.count,
      `Forked from ${src.title} v${src.version}`,
      now,
    );
    run(
      `INSERT OR REPLACE INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at)
       VALUES(?,?,1,NULL,?,?)`,
      newId,
      destRoom,
      now,
      now,
    );
    if (initialState != null) {
      run(
        `INSERT INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at)
         VALUES(?,?,?,NULL,'Default',?,?)`,
        randomUUID(),
        newId,
        destRoom,
        initialState,
        now,
      );
    }
    recordBuild(newId,1,webBuild(src.id,src.version));
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', newId), destRoom);
  }

  function deleteVaultApp(roomId, appId, permanent = false) {
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app, 'Saved app not found in this room.');
    if (permanent) {
      run('DELETE FROM vault_apps WHERE id=?', app.id);
      return { deleted: true, permanent: true };
    }
    run('UPDATE vault_apps SET deleted_at=? WHERE id=?', Date.now(), app.id);
    return { deleted: true, permanent: false };
  }

  function listVaultAppFiles(roomId, appId) {
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    return all(
      'SELECT path, mime, length(content) AS bytes, updated_at FROM vault_app_files WHERE app_id=? ORDER BY path ASC',
      app.id,
    ).map((r) => ({
      path: r.path,
      mime: r.mime,
      bytes: Number(r.bytes || 0),
      updatedAt: r.updated_at,
    }));
  }

  function rewriteBundleHtml(appId, html) {
    const files = all('SELECT path FROM vault_app_files WHERE app_id=?', appId);
    return bundleUrls(html,files.map(f=>f.path),'/vault-app-asset/'+encodeURIComponent(appId)+'/');
  }

  function getVaultAppFile(appId, rawPath) {
    const safePath = normalizeBundlePath(rawPath);
    if (!safePath) return null;
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=?', appId);
    if (!app || app.deleted_at) return null;
    const row = one('SELECT path, mime, content, updated_at FROM vault_app_files WHERE app_id=? AND path=?', appId, safePath);
    if (!row) return null;
    return {
      path: row.path,
      mime: row.mime,
      content: Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content),
      updatedAt: row.updated_at,
    };
  }

  function putVaultAppFile(roomId, appId, { path, mime, content, encoding = 'utf8' }, snapshot=true) {
    requireHtmlApp(appId);
    const app = one('SELECT id, version, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    const safePath = normalizeBundlePath(path);
    check(safePath, 'Invalid bundle file path.');
    const safeMime = resolveBundleMime(safePath, mime);
    check(safeMime, 'Unsupported bundle file type.');
    const buf = encoding === 'base64'
      ? Buffer.from(String(content || ''), 'base64')
      : Buffer.from(String(content ?? ''), 'utf8');
    check(buf.length <= MAX_VAULT_FILE_BYTES, 'Bundle file must be under 256 KB.');
    const existing = one('SELECT length(content) AS bytes FROM vault_app_files WHERE app_id=? AND path=?', app.id, safePath);
    const stats = one('SELECT COUNT(*) AS n, COALESCE(SUM(length(content)), 0) AS total FROM vault_app_files WHERE app_id=?', app.id);
    if (!existing) {
      check(Number(stats?.n || 0) < MAX_VAULT_BUNDLE_FILES, 'A bundle can contain at most 32 files.');
    }
    const nextTotal = Number(stats?.total || 0) - Number(existing?.bytes || 0) + buf.length;
    check(nextTotal <= MAX_VAULT_BUNDLE_BYTES, 'Total bundle size must be under 1 MB.');
    const now = Date.now();
    run(
      `INSERT INTO vault_app_files(app_id, path, mime, content, updated_at) VALUES(?,?,?,?,?)
       ON CONFLICT(app_id, path) DO UPDATE SET mime=excluded.mime, content=excluded.content, updated_at=excluded.updated_at`,
      app.id,
      safePath,
      safeMime,
      buf,
      now,
    );
    run('UPDATE vault_apps SET updated_at=? WHERE id=?', now, app.id);
    if (snapshot) syncCurrentVersionFilesSnapshot(app.id, app.version);
    return { path: safePath, mime: safeMime, bytes: buf.length, updatedAt: now };
  }

  function deleteVaultAppFile(roomId, appId, rawPath) {
    requireHtmlApp(appId);
    const app = one('SELECT id, version, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    const safePath = normalizeBundlePath(rawPath);
    check(safePath, 'Invalid bundle file path.');
    run('DELETE FROM vault_app_files WHERE app_id=? AND path=?', app.id, safePath);
    run('UPDATE vault_apps SET updated_at=? WHERE id=?', Date.now(), app.id);
    syncCurrentVersionFilesSnapshot(app.id, app.version);
    return { deleted: true, path: safePath };
  }

  function exportVaultBundle(roomId, appId) {
    requireHtmlApp(appId);
    const app = one('SELECT * FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    const files = all('SELECT path, mime, content FROM vault_app_files WHERE app_id=? ORDER BY path ASC', app.id).map((r) => ({
      path: r.path,
      mime: r.mime,
      encoding: 'base64',
      content: (Buffer.isBuffer(r.content) ? r.content : Buffer.from(r.content)).toString('base64'),
    }));
    return {
      format: 'bloom-vault-bundle',
      version: 1,
      title: app.title,
      description: app.description || '',
      entry: 'index.html',
      html: app.html,
      files,
    };
  }

  function importVaultBundle(roomId, bundle) {
    check(bundle && typeof bundle === 'object', 'Bundle payload must be an object.');
    check(bundle.format === 'bloom-vault-bundle' && Number(bundle.version) === 1, 'Unsupported Vault bundle format.');
    const files = Array.isArray(bundle.files) ? bundle.files : [];
    check(files.length <= MAX_VAULT_BUNDLE_FILES, 'A bundle can contain at most 32 files.');
    const saved = saveVaultApp({
      roomId,
      title: bundle.title || 'Imported App',
      description: bundle.description || '',
      note: files.length ? 'Imported multi-file bundle' : 'Imported HTML',
      html: bundle.html,
    });
    for (const f of files) {
      check(f && typeof f === 'object', 'Each bundle file entry must be an object.');
      putVaultAppFile(roomId, saved.id, {
        path: f.path,
        mime: f.mime,
        content: f.content,
        encoding: f.encoding === 'base64' ? 'base64' : 'utf8',
      }, false);
    }
    if (files.length) syncCurrentVersionFilesSnapshot(saved.id, saved.version);
    return { app: formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', saved.id)), fileCount: files.length };
  }

  function restoreVaultApp(roomId, appId) {
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app, 'Saved app not found in this room.');
    const now = Date.now();
    run('UPDATE vault_apps SET deleted_at=NULL, updated_at=? WHERE id=?', now, app.id);
    run(
      'INSERT OR IGNORE INTO vault_app_availability(app_id,room,enabled,created_at,updated_at) VALUES(?,?,1,?,?)',
      app.id,
      roomId,
      now,
      now,
    );
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id), roomId);
  }

  function listLibrary(roomId, currentChatId) {
    const hiddenRows = all('SELECT turn FROM canvas_hidden WHERE chat=?', currentChatId || '');
    const hiddenSet = new Set(hiddenRows.map((r) => r.turn));

    const allRoomTurns = all(
      `SELECT t.id, t.chat, t.content, t.at, c.title AS chat_title,
              g.state AS game_state,
              (SELECT COUNT(*) FROM canvas_save_versions v WHERE v.turn = t.id) AS version_count,
              (SELECT 1 FROM canvas_hidden h WHERE h.turn = t.id) AS is_hidden
       FROM turns t
       JOIN chats c ON c.id = t.chat
       LEFT JOIN games g ON g.turn = t.id
       WHERE c.room = ? AND c.id NOT IN (SELECT chat FROM chat_trash) AND t.role = 'assistant' AND t.content LIKE '%html%'
       ORDER BY t.at DESC, t.rowid DESC`,
      roomId,
    );

    const chatCanvases = [];
    const roomCanvases = [];
    const hiddenCanvases = [];

    for (const row of allRoomTurns) {
      if (!extractCanvasHtml(row.content)) continue;
      const entry = {
        turnId: row.id,
        chatId: row.chat,
        chatTitle: row.chat_title || 'Chat',
        title: extractCanvasTitle(row.content, 'Canvas'),
        createdAt: row.at,
        hasSave: row.game_state != null,
        versionCount: Number(row.version_count || 0),
      };
      if (row.chat === currentChatId) {
        if (hiddenSet.has(row.id) || row.is_hidden) hiddenCanvases.push(entry);
        else chatCanvases.push(entry);
      } else if (!row.is_hidden) {
        roomCanvases.push(entry);
      }
    }

    const vaultRows = all(
      `SELECT DISTINCT a.* FROM vault_apps a
       LEFT JOIN vault_app_availability av ON av.app_id = a.id AND av.room = ? AND av.enabled = 1
       WHERE a.room = ? OR (av.room IS NOT NULL AND a.deleted_at IS NULL)
       ORDER BY a.updated_at DESC`,
      roomId,
      roomId,
    );
    const vaultApps = [];
    const trashedApps = [];
    for (const r of vaultRows) {
      if (r.deleted_at) trashedApps.push(formatVaultApp(r, roomId));
      else vaultApps.push(formatVaultApp(r, roomId));
    }

    return {
      chatCanvases,
      roomCanvases,
      hiddenCanvases,
      vaultApps,
      trashedApps,
    };
  }

  return {
    selection, expose, copySelections, copies, vaultSelection, vaultReview, webBuild, requireHtmlApp,
    stage,
    review,
    dismiss,
    text,
    claim,
    lastResult,
    version,
    source,
    activeCanvasTurn,
    recordSave,
    listSaveVersions,
    restoreSave,
    clearSave,
    copySaveHistory,
    hideCanvas,
    unhideCanvas,
    saveVaultApp,
    getVaultApp,
    listVaultAppVersions,
    rollbackVaultApp,
    saveVaultState,
    readBranchState,
    saveVaultBranchState,
    setVaultBranchLinked,
    copyBranchSavesForTurn,
    readRoomState,
    isAvailableInRoom,
    shareVaultApp,
    unshareVaultApp,
    listWorldSaves,
    createWorldSave,
    shareWorldSave,
    linkWorldSave,
    forkVaultApp,
    listVaultAppFiles,
    loadBundleFilesMap,
    getVaultAppFile,
    rewriteBundleHtml,
    putVaultAppFile,
    deleteVaultAppFile,
    exportVaultBundle,
    importVaultBundle,
    deleteVaultApp,
    restoreVaultApp,
    listLibrary,
  };
}

// Pass data through an inert JSON block so a result cannot close the script
// element or turn a JSON key into JavaScript object-literal syntax.
export function canvasBridge(state, lastResult, exposed = null) {
  const data = JSON.stringify({ state: state ? JSON.parse(state) : null, lastResult, exposed }).replaceAll('<', '\\u003c');
  return `<!doctype html><script id="bloom-data" type="application/json">${data}</script><script>
  window.bloom=Object.assign(JSON.parse(document.getElementById("bloom-data").textContent),{
    save(state){this.state=state;parent.postMessage({type:'bloom:save',state},'*')},
    ${arguments.length >= 3 ? `expose(value){
      const encoded=JSON.stringify(value);
      if((value!==null && (!value || typeof value!=='object' || Array.isArray(value))) ||
          new TextEncoder().encode(encoded).length>4096) throw Error('Expose an object of up to 4 KB, or null.');
      this.exposed=JSON.parse(encoded);
      // A click may call expose before save. Queue its published snapshot
      // after synchronous saves so the parent can withhold it on conflict.
      queueMicrotask(()=>parent.postMessage({type:'bloom:expose',value:JSON.parse(encoded)},'*'));
    },` : ''}
    result(id,value){parent.postMessage({type:'bloom:result',id,value},'*')}
  });
  if(window.bloom.expose){
    if(window.bloom.exposed)parent.postMessage({type:'bloom:selection-ready',value:window.bloom.exposed},'*');
    const selector='input[type="checkbox"][data-bloom-choice]';
    const choices=()=>Array.from(document.querySelectorAll(selector));
    function restoreChoices(){
      const selected=window.bloom.exposed?.selected;
      for(const box of choices())box.checked=Array.isArray(selected)&&selected.includes(box.dataset.bloomChoice);
    }
    document.addEventListener('DOMContentLoaded',restoreChoices,{once:true});
    window.addEventListener('bloom:selection-cleared',restoreChoices);
    document.addEventListener('change',e=>{
      if(!e.target.matches?.(selector))return;
      const selected=choices().filter(box=>box.checked).map(box=>box.dataset.bloomChoice);
      try {window.bloom.expose({selected})}
      catch {
        restoreChoices();
        parent.postMessage({type:'bloom:selection-error'},'*');
      }
    },true);
  }
  addEventListener('message',event=>{
    if(event.source===parent && event.data?.type==='bloom:clear-selection'){
      window.bloom.exposed=null;
      dispatchEvent(new Event('bloom:selection-cleared'));
      return;
    }
    if(event.source!==parent || event.data?.type!=='bloom:status') return;
    const status=event.data.status;
    if(!['pending','shared','dismissed','error'].includes(status) || status===window.bloom.status) return;
    window.bloom.status=status;
    dispatchEvent(new CustomEvent('bloom:status',{detail:status}));
  });
  window.bloom.status=window.bloom.lastResult?.status;
  // Sandboxed frames intentionally omit allow-forms (with form-action 'none').
  // Dispatch synthetic submit events so JS form handlers work without network submission.
  const fireSubmit=(f,submitter)=>{
    if(typeof f.checkValidity==='function'&&!f.checkValidity()){f.reportValidity?.();return;}
    let ev;
    try{ev=typeof SubmitEvent==='function'?new SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:submitter||null}):new Event('submit',{bubbles:true,cancelable:true});}
    catch{ev=new Event('submit',{bubbles:true,cancelable:true});}
    f.dispatchEvent(ev);
  };
  document.addEventListener('click',e=>{
    if(e.defaultPrevented)return;
    const b=e.target?.closest?.('button,input');
    if(!b||b.disabled)return;
    const f=b.form||b.closest('form');
    if(!f)return;
    const raw=b.getAttribute('type');
    const t=(raw===null?(b.tagName==='BUTTON'?'submit':''):raw).toLowerCase();
    if(t!=='submit')return;
    e.preventDefault();
    fireSubmit(f,b);
  });
  document.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||e.defaultPrevented||e.isComposing||e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)return;
    const el=e.target;
    if(!el||el.tagName!=='INPUT')return;
    const f=el.form||el.closest('form');
    if(!f)return;
    if(['button','submit','reset','checkbox','radio','file','image','range','color'].includes((el.type||'').toLowerCase()))return;
    e.preventDefault();
    const submitter=f.querySelector('button:not([type]),button[type="submit" i],input[type="submit" i]');
    fireSubmit(f,submitter&&!submitter.disabled?submitter:null);
  });
  </script>` + (arguments.length >= 3 ? appActionBridge : '');
}
