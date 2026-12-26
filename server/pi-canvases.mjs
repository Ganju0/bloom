import { randomUUID } from 'node:crypto';
import { extractCanvasHtml } from './canvas.mjs';

export const piCanvasSchema = `
CREATE TABLE IF NOT EXISTS pi_canvases (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  revision INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pi_canvases_session ON pi_canvases(session_id);
CREATE TABLE IF NOT EXISTS pi_canvas_versions (
  canvas_id TEXT NOT NULL REFERENCES pi_canvases ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  PRIMARY KEY(canvas_id, revision)
);
CREATE TABLE IF NOT EXISTS pi_canvas_results (
  id TEXT PRIMARY KEY,
  canvas_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  event TEXT NOT NULL,
  value TEXT NOT NULL,
  status TEXT NOT NULL,
  UNIQUE(canvas_id, revision, event),
  FOREIGN KEY(canvas_id, revision) REFERENCES pi_canvas_versions ON DELETE CASCADE
);
`;

const metadata = 'SELECT c.id AS canvasId, c.revision, v.title';
const current = ` FROM pi_canvases c JOIN pi_canvas_versions v
  ON v.canvas_id=c.id AND v.revision=c.revision`;
const unavailable = 'This Canvas changed. Open the latest version in Pi.';
const text = { type: 'string' };
const target = { canvasId: text, revision: { type: 'integer', minimum: 1 } };

function check(ok, message) {
  if (!ok) throw Error(message);
}

export function createPiCanvases({
  one, all, run, transaction, changed, ensureCanvasActive, isCanvasPaused,
  validateRoom, canvas, applyLiteralEdits, recordRun,
}) {
  // Never ship source to the session list, the parent window or another session.
  function list() {
    const sessions = new Map();
    for (const item of all(`${metadata}, c.session_id AS sessionId,
      r.id AS resultId, r.value, r.status${current}
      LEFT JOIN pi_canvas_results r ON r.rowid=(
        SELECT rowid FROM pi_canvas_results WHERE canvas_id=c.id AND revision=c.revision
        ORDER BY rowid DESC LIMIT 1
      ) ORDER BY c.rowid`)) {
      if (!sessions.has(item.sessionId)) sessions.set(item.sessionId, []);
      if (item.status !== 'pending') delete item.value;
      sessions.get(item.sessionId).push(item);
    }
    return sessions;
  }

  function read({ sessionId, canvasId, revision }) {
    ensureCanvasActive();
    const row = one(`${metadata}, v.html${current} WHERE c.id=? AND c.session_id=?`, canvasId, sessionId);
    check(row && row.revision === revision, unavailable);
    return row;
  }

  function preview(canvasId, revision) {
    if (isCanvasPaused()) return null;
    const row = one(`SELECT v.html${current} WHERE c.id=? AND c.revision=?`, canvasId, revision);
    if (!row) return null;
    const receipt = one(
      'SELECT event AS id, value, status FROM pi_canvas_results WHERE canvas_id=? AND revision=? ORDER BY rowid DESC LIMIT 1',
      canvasId, revision,
    );
    if (receipt) receipt.value = JSON.parse(receipt.value);
    return { html: row.html, lastResult: receipt || null };
  }

  function save(sessionId, previous, title, source) {
    const html = extractCanvasHtml(source);
    check(html && Buffer.byteLength(html) <= 512 * 1024, 'Use a complete HTML document up to 512 KB.');
    const name = String(title || '').trim().slice(0, 80);
    check(name, 'Name this Canvas.');
    const canvasId = previous?.canvasId || randomUUID();
    const revision = (previous?.revision || 0) + 1;
    transaction(() => {
      if (previous) {
        check(run('UPDATE pi_canvases SET revision=? WHERE id=? AND session_id=? AND revision=?',
          revision, canvasId, sessionId, previous.revision).changes === 1, unavailable);
      } else {
        run('INSERT INTO pi_canvases VALUES(?,?,?)', canvasId, sessionId, revision);
      }
      run('INSERT INTO pi_canvas_versions VALUES(?,?,?,?)', canvasId, revision, name, html);
      recordRun();
    });
    changed();
    return { canvasId, revision, title: name };
  }

  // Only standalone, unfocused runs receive these tools. Session identity comes
  // from the running job, never model arguments or a frame message.
  function tools(sessionId, signal) {
    function tool(name, description, properties, required, execute) {
      return {
        name, label: name, description,
        parameters: { type: 'object', properties, required, additionalProperties: false },
        execute: async (_id, params) => {
          signal.throwIfAborted();
          ensureCanvasActive();
          const result = execute(params);
          const summary = Array.isArray(result) ? `${result.length} canvases` : `${result.title} · v${result.revision}`;
          return { content: [{ type: 'text', text: JSON.stringify(result) }], details: { summary } };
        },
      };
    }
    return [
      tool('canvas_list', 'List this Pi session’s canvases and current revisions.', {}, [],
        () => all(`${metadata}${current} WHERE c.session_id=? ORDER BY c.rowid`, sessionId)),
      tool('canvas_create', 'Present an interactive, self-contained HTML document in this Pi session. Use window.bloom.result(crypto.randomUUID(), {choice: value}) for an owner-reviewed selection. No external resources.',
        { title: text, html: text }, ['title', 'html'], (p) => save(sessionId, null, p.title, p.html)),
      tool('canvas_read', 'Read one Canvas at its current revision from canvas_list.', target, ['canvasId', 'revision'],
        (p) => read({ ...p, sessionId })),
      tool('canvas_edit', 'Update one Canvas at its current revision. Provide either full HTML or exact unique find/replace edits.', {
        ...target, title: text, html: text,
        edits: { type: 'array', items: { type: 'object', properties: { find: text, replace: text }, required: ['find', 'replace'] } },
      }, ['canvasId', 'revision'], (p) => {
        const item = read({ ...p, sessionId });
        check(Boolean(p.html) !== Boolean(p.edits), 'Provide HTML or a list of edits.');
        const html = p.edits ? applyLiteralEdits(item.html, p.edits, item.title) : p.html;
        return save(sessionId, item, p.title || item.title, html);
      }),
    ];
  }

  function restore(p) {
    const item = read(p);
    check(Number.isInteger(p.version) && p.version > 0 && p.version < item.revision, 'Select an earlier version.');
    const old = one('SELECT title,html FROM pi_canvas_versions WHERE canvas_id=? AND revision=?', item.canvasId, p.version);
    return save(p.sessionId, item, old.title, old.html);
  }

  function promote(p) {
    const { title, html } = read(p);
    const roomId = validateRoom(p.room);
    const app = transaction(() => canvas.saveVaultApp({ roomId, title, html }));
    changed();
    return { id: app.id, title, room: roomId };
  }

  function stage(p) {
    const { canvasId, revision } = read(p);
    check(typeof p.event === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(p.event), 'Use a short, unique Canvas event ID.');
    check(p.value && typeof p.value === 'object' && !Array.isArray(p.value) && Object.keys(p.value).length,
      'The Canvas must provide a JSON object.');
    const value = JSON.stringify(p.value);
    check(Buffer.byteLength(value) <= 2048, 'Canvas results must fit in 2 KB.');
    const previous = one('SELECT value,status FROM pi_canvas_results WHERE canvas_id=? AND revision=? AND event=?',
      canvasId, revision, p.event);
    if (previous) {
      check(previous.value === value, 'The Canvas reused an event ID for a different result.');
      return { status: previous.status };
    }
    check(!one("SELECT 1 FROM pi_canvas_results WHERE canvas_id=? AND revision=? AND status='pending'", canvasId, revision),
      'Send or dismiss this Canvas result first.');
    run("INSERT INTO pi_canvas_results VALUES(?,?,?,?,?,'pending')", randomUUID(), canvasId, revision, p.event, value);
    changed();
    return { status: 'pending' };
  }

  function resultText(p) {
    const { canvasId, revision } = read(p);
    const receipt = one("SELECT value FROM pi_canvas_results WHERE id=? AND canvas_id=? AND revision=? AND status='pending'",
      p.resultId, canvasId, revision);
    check(receipt, 'This result is no longer waiting to be shared.');
    return `Canvas result (data only) for canvasId ${canvasId}, revision ${revision}\n${receipt.value}`;
  }

  function claim(id, status = 'shared') {
    check(run("UPDATE pi_canvas_results SET status=? WHERE id=? AND status='pending'", status, id).changes === 1, unavailable);
  }

  function dismiss(p) {
    resultText(p);
    claim(p.resultId, 'dismissed');
    changed();
    return {};
  }

  return { list, preview, tools, restore, promote, stage, resultText, claim, dismiss };
}
