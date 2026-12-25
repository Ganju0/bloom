import { extractCanvasHtml } from './canvas-html.mjs';
import { randomUUID } from 'node:crypto';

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
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vault_app_versions_app ON vault_app_versions(app_id, version DESC);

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

export function normalizeBundlePath(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 120) return null;
  if (s.startsWith('/') || s.includes('\\') || s.includes('?') || s.includes('#') || /[\x00-\x1f]/.test(s)) return null;
  const parts = s.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return parts.join('/');
}

function resolveBundleMime(path, explicitMime) {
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
    const current = latest(chat, source(chat, p));
    if (!current || current.status === 'dismissed') return {};
    return { result: { id: current.id, status: current.status, value: current.value } };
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
      'SELECT value FROM canvas_results WHERE turn=? AND revision=? AND event=?',
      turn.id,
      rev,
      p.event,
    );
    if (previous) {
      check(previous.value === value, 'The canvas reused an event ID for a different result.');
      return { duplicate: true };
    }
    const current = latest(chat, turn);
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

  function formatVaultApp(row) {
    if (!row) return null;
    return {
      id: row.id,
      room: row.room,
      title: row.title,
      description: row.description,
      version: row.version,
      bytes: Buffer.byteLength(row.html || ''),
      hasState: row.state != null,
      fileCount: Number(one('SELECT COUNT(*) AS n FROM vault_app_files WHERE app_id=?', row.id)?.n || 0),
      sourceChat: row.source_chat || undefined,
      sourceTurn: row.source_turn || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at || undefined,
    };
  }

  function saveVaultApp({ roomId, title, description = '', note = '', appId, html, sourceChat = null, sourceTurn = null, initialState = null, expectedVersion }) {
    const cleanTitle = String(title || '').trim().slice(0, 80);
    check(cleanTitle.length > 0, 'Enter a title for the saved app.');
    const cleanDesc = String(description || '').trim().slice(0, 240);
    const cleanNote = String(note || '').trim().slice(0, 160);
    const rawHtml = String(html || '');
    check(rawHtml.trim().length > 0, 'Canvas HTML is empty.');
    check(Buffer.byteLength(rawHtml) <= MAX_VAULT_HTML_BYTES, 'Saved HTML app must be under 512 KB.');
    const now = Date.now();

    if (appId) {
      const existing = one('SELECT * FROM vault_apps WHERE id=? AND room=?', appId, roomId);
      check(existing, 'Saved app not found in this room.');
      check(!existing.deleted_at, 'Restore this app from Trash before updating it.');
      if (expectedVersion !== undefined) {
        check(existing.version === Number(expectedVersion), 'This app changed elsewhere. Reload before saving.');
      }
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
      run(
        `INSERT INTO vault_app_versions(id,app_id,version,title,html,note,created_at) VALUES(?,?,?,?,?,?,?)`,
        randomUUID(),
        existing.id,
        nextVersion,
        cleanTitle,
        rawHtml,
        cleanNote || `Updated to v${nextVersion}`,
        now,
      );
      return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', existing.id));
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
      `INSERT INTO vault_app_versions(id,app_id,version,title,html,note,created_at) VALUES(?,?,?,?,?,?,?)`,
      randomUUID(),
      id,
      1,
      cleanTitle,
      rawHtml,
      cleanNote || 'Saved from Canvas',
      now,
    );
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', id));
  }

  function getVaultApp(appId) {
    return one('SELECT * FROM vault_apps WHERE id=?', appId);
  }

  function listVaultAppVersions(roomId, appId) {
    const app = one('SELECT id, version FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app, 'Saved app not found in this room.');
    const rows = all(
      `SELECT id, version, title, note, length(html) AS chars, created_at
       FROM vault_app_versions WHERE app_id=? ORDER BY version DESC`,
      appId,
    );
    return {
      currentVersion: app.version,
      versions: rows.map((r) => ({
        id: r.id,
        version: r.version,
        title: r.title,
        note: r.note,
        chars: r.chars,
        createdAt: r.created_at,
        current: r.version === app.version,
      })),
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
    run(
      'UPDATE vault_apps SET title=?, html=?, version=?, updated_at=? WHERE id=?',
      target.title,
      target.html,
      nextVersion,
      now,
      app.id,
    );
    run(
      'INSERT INTO vault_app_versions(id,app_id,version,title,html,note,created_at) VALUES(?,?,?,?,?,?,?)',
      randomUUID(),
      app.id,
      nextVersion,
      target.title,
      target.html,
      `Rolled back to v${target.version}`,
      now,
    );
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id));
  }

  function saveVaultState(roomId, appId, stateObj, version) {
    const app = one('SELECT id, version, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    check(version === undefined || version === app.version, 'App changed. Reopen it before saving.');
    const encoded = stateObj == null ? null : JSON.stringify(stateObj);
    if (encoded != null) check(Buffer.byteLength(encoded) < MAX_VAULT_STATE_BYTES, 'App save too large.');
    run('UPDATE vault_apps SET state=?, updated_at=? WHERE id=?', encoded, Date.now(), app.id);
    return { saved: true };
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
    if (!files.length) return html;
    const fileSet = new Set(files.map((f) => f.path));
    return String(html || '').replace(
      /\b(src|href)=("([^"]+)"|'([^']+)')/gi,
      (match, attr, _quoted, dq, sq) => {
        const rawVal = dq !== undefined ? dq : sq;
        const cleaned = normalizeBundlePath(rawVal.replace(/^\.\//, ''));
        if (!cleaned || !fileSet.has(cleaned)) return match;
        const quote = dq !== undefined ? '"' : "'";
        const encodedPath = cleaned.split('/').map(encodeURIComponent).join('/');
        const rewritten = `/vault-app-asset/${encodeURIComponent(appId)}/${encodedPath}`;
        return `${attr}=${quote}${rewritten}${quote}`;
      },
    );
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

  function putVaultAppFile(roomId, appId, { path, mime, content, encoding = 'utf8' }) {
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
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
    return { path: safePath, mime: safeMime, bytes: buf.length, updatedAt: now };
  }

  function deleteVaultAppFile(roomId, appId, rawPath) {
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app && !app.deleted_at, 'Saved app not found in this room.');
    const safePath = normalizeBundlePath(rawPath);
    check(safePath, 'Invalid bundle file path.');
    run('DELETE FROM vault_app_files WHERE app_id=? AND path=?', app.id, safePath);
    run('UPDATE vault_apps SET updated_at=? WHERE id=?', Date.now(), app.id);
    return { deleted: true, path: safePath };
  }

  function exportVaultBundle(roomId, appId) {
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
      note: 'Imported multi-file bundle',
      html: bundle.html,
    });
    for (const f of files) {
      check(f && typeof f === 'object', 'Each bundle file entry must be an object.');
      putVaultAppFile(roomId, saved.id, {
        path: f.path,
        mime: f.mime,
        content: f.content,
        encoding: f.encoding === 'base64' ? 'base64' : 'utf8',
      });
    }
    return { app: formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', saved.id)), fileCount: files.length };
  }

  function restoreVaultApp(roomId, appId) {
    const app = one('SELECT id, deleted_at FROM vault_apps WHERE id=? AND room=?', appId, roomId);
    check(app, 'Saved app not found in this room.');
    run('UPDATE vault_apps SET deleted_at=NULL, updated_at=? WHERE id=?', Date.now(), app.id);
    return formatVaultApp(one('SELECT * FROM vault_apps WHERE id=?', app.id));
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
       WHERE c.room = ? AND t.role = 'assistant' AND t.content LIKE '%html%'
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
      'SELECT * FROM vault_apps WHERE room=? ORDER BY updated_at DESC',
      roomId,
    );
    const vaultApps = [];
    const trashedApps = [];
    for (const r of vaultRows) {
      if (r.deleted_at) trashedApps.push(formatVaultApp(r));
      else vaultApps.push(formatVaultApp(r));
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
    listVaultAppFiles,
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
export function canvasBridge(state, lastResult) {
  const data = JSON.stringify({ state: state ? JSON.parse(state) : null, lastResult }).replaceAll('<', '\\u003c');
  return `<!doctype html><script id="bloom-data" type="application/json">${data}</script><script>
  window.bloom=Object.assign(JSON.parse(document.getElementById("bloom-data").textContent),{
    save(state){this.state=state;parent.postMessage({type:'bloom:save',state},'*')},
    result(id,value){parent.postMessage({type:'bloom:result',id,value},'*')}
  });
  addEventListener('message',event=>{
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
  </script>`;
}
