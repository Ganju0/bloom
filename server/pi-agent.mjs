import { randomUUID } from 'node:crypto';
import { awaitBase } from './swap-queue.mjs';
import { extractCanvasHtml, extractCanvasTitle, normalizeBundlePath, resolveBundleMime } from './canvas.mjs';
import { PI_SDK_VERSION, isPiSdkAvailable, runPiAgentTurn } from './pi-adapter.mjs';

const MAX_VAULT_HTML_BYTES = 512 * 1024;
const MAX_BUNDLE_FILE_BYTES = 256 * 1024;
const MAX_BUNDLE_FILES = 32;
const MAX_BUNDLE_TOTAL_BYTES = 1024 * 1024;

export const PI_DEFAULT_PERSONA =
  "I'm Pi, your practical workspace assistant. Tell me what you want to do. I'll explain what I changed and flag anything I couldn't verify.";

const PI_SYSTEM_PROMPT = [
  PI_DEFAULT_PERSONA,
  'You operate strictly inside Bloom as an independent workspace assistant.',
  'Never assume access to any room chat history, character card, memory, filesystem, shell, or network.',
  'When creating or editing a Web App, keep all code self-contained (inline or relative bundle files like app.js and styles.css; no external CDNs).',
  'For multi-file Web Apps, call webapp_map first to inspect files and symbols, use webapp_patch_file for targeted edits instead of rewriting large files, and stage a reviewed proposal. Never claim a change is live until the owner applies the proposal.',
].join(' ');

export const piSchema = `
CREATE TABLE IF NOT EXISTS pi_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pi_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_events TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pi_messages_session ON pi_messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS pi_jobs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  status TEXT NOT NULL,
  model_label TEXT NOT NULL DEFAULT '',
  target_room TEXT,
  target_app_id TEXT,
  target_version INTEGER,
  error TEXT NOT NULL DEFAULT '',
  chars INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS pi_jobs_session ON pi_jobs(session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pi_proposals (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  job_id TEXT REFERENCES pi_jobs ON DELETE SET NULL,
  room TEXT NOT NULL,
  app_id TEXT NOT NULL,
  expected_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'edit',
  description TEXT NOT NULL DEFAULT '',
  files_json TEXT,
  source_chat TEXT,
  source_turn TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pi_proposals_session ON pi_proposals(session_id, created_at DESC);
`;

function check(ok, message) {
  if (!ok) throw Error(message);
}

function isTextMime(mime = '') {
  return (
    mime.startsWith('text/') ||
    mime.includes('javascript') ||
    mime.includes('json') ||
    mime.includes('svg')
  );
}

function uniqueCap(iter, limit = 32) {
  const seen = new Set();
  for (const item of iter) {
    const clean = String(item || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

export function buildWebAppMap(html = '', filesMap = new Map()) {
  const src = String(html || '');
  const scriptRefs = uniqueCap(
    Array.from(src.matchAll(/<script\b[^>]*\bsrc=(?:"([^"]+)"|'([^']+)')[^>]*>/gi), (m) => m[1] ?? m[2]),
    24,
  );
  const styleRefs = uniqueCap(
    Array.from(src.matchAll(/<link\b[^>]*\bhref=(?:"([^"]+)"|'([^']+)')[^>]*>/gi), (m) => m[1] ?? m[2]),
    24,
  );
  const inlineScripts = (src.match(/<script\b(?![^>]*\bsrc=)[^>]*>/gi) || []).length;
  const inlineStyles = (src.match(/<style\b[^>]*>/gi) || []).length;
  const domIds = uniqueCap(
    Array.from(src.matchAll(/\bid=(?:"([a-zA-Z][\w:-]{0,63})"|'([a-zA-Z][\w:-]{0,63})')/g), (m) => m[1] ?? m[2]),
    40,
  );
  const bloomBindings = uniqueCap(
    Array.from(src.matchAll(/\bdata-bloom=(?:"([a-zA-Z][\w-]{0,47})"|'([a-zA-Z][\w-]{0,47})')/g), (m) => m[1] ?? m[2]),
    32,
  );

  const inlineJsSymbols = [];
  for (const block of src.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const code = block[1] || '';
    for (const fn of code.matchAll(/\b(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)|class\s+([a-zA-Z_$][\w$]*)/g)) {
      inlineJsSymbols.push(fn[1] || fn[2]);
    }
  }

  const files = [];
  let totalBundleBytes = 0;
  for (const [path, entry] of [...filesMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const buf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content || '');
    totalBundleBytes += buf.length;
    const info = {
      path,
      mime: entry.mime,
      bytes: buf.length,
    };
    if (isTextMime(entry.mime)) {
      const text = buf.toString('utf8');
      info.lines = text ? text.split('\n').length : 0;
      if (path.endsWith('.js') || path.endsWith('.mjs')) {
        info.symbols = uniqueCap(
          Array.from(
            text.matchAll(
              /\b(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)|\b(?:export\s+(?:default\s+)?)?class\s+([a-zA-Z_$][\w$]*)|\bexport\s+(?:const|let|var)\s+([a-zA-Z_$][\w$]*)|\b(?:const|let)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/g,
            ),
            (m) => m[1] || m[2] || m[3] || m[4],
          ),
          40,
        );
      } else if (path.endsWith('.css')) {
        info.variables = uniqueCap(Array.from(text.matchAll(/(--[a-zA-Z][\w-]{1,48})\s*:/g), (m) => m[1]), 24);
        info.classes = uniqueCap(Array.from(text.matchAll(/\.([a-zA-Z_][\w-]{1,48})\b/g), (m) => '.' + m[1]), 32);
      } else if (path.endsWith('.json')) {
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed)) info.jsonShape = `array(${parsed.length})`;
          else if (parsed && typeof parsed === 'object') info.keys = Object.keys(parsed).slice(0, 32);
        } catch {
          info.jsonShape = 'invalid-json';
        }
      }
    }
    files.push(info);
  }

  return {
    entry: {
      path: 'index.html',
      bytes: Buffer.byteLength(src, 'utf8'),
      lines: src ? src.split('\n').length : 0,
      title: extractCanvasTitle(src, ''),
      scriptRefs,
      styleRefs,
      inlineScripts,
      inlineStyles,
      domIds,
      ...(bloomBindings.length ? { bloomBindings } : {}),
      ...(inlineJsSymbols.length ? { inlineSymbols: uniqueCap(inlineJsSymbols, 32) } : {}),
      usesBloomBridge: /\bwindow\.bloom\b|\bbloom\.(?:save|state|propose|sendResult)\b/.test(src),
    },
    bundleFiles: files,
    totalBundleBytes,
  };
}

function applyLiteralEdits(source, edits, filePath) {
  check(Array.isArray(edits) && edits.length >= 1 && edits.length <= 16, 'Supply 1 to 16 edits per patch call.');
  const spans = [];
  for (let i = 0; i < edits.length; i++) {
    const item = edits[i];
    const find = typeof item?.find === 'string' ? item.find : '';
    const replace = typeof item?.replace === 'string' ? item.replace : null;
    check(find.length > 0 && replace !== null, `Edit #${i + 1} in ${filePath} requires non-empty find and string replace.`);
    const first = source.indexOf(find);
    check(first >= 0, `Edit #${i + 1} find text was not found in ${filePath}. Read the current file before patching.`);
    const second = source.indexOf(find, first + 1);
    check(second < 0, `Edit #${i + 1} find text matched multiple places in ${filePath}. Include more surrounding lines.`);
    spans.push({ start: first, end: first + find.length, replace, index: i + 1 });
  }
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) {
    check(spans[i].start >= spans[i - 1].end, `Edits #${spans[i - 1].index} and #${spans[i].index} overlap in ${filePath}.`);
  }
  let out = '';
  let cursor = 0;
  for (const s of spans) {
    out += source.slice(cursor, s.start) + s.replace;
    cursor = s.end;
  }
  out += source.slice(cursor);
  return out;
}

function normalizeCandidateHtml(raw) {
  const trimmed = String(raw || '').trim();
  return (
    extractCanvasHtml(trimmed) ||
    (/<html\b/i.test(trimmed) || /^<!doctype\b/i.test(trimmed) ? trimmed : '')
  );
}

function serializeFilesMap(filesMap) {
  return JSON.stringify(
    [...filesMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, entry]) => ({
        path,
        mime: entry.mime,
        encoding: 'base64',
        content: (Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content || '')).toString('base64'),
      })),
  );
}

function parseProposalFiles(filesJson) {
  if (!filesJson) return null;
  try {
    const arr = JSON.parse(filesJson);
    if (!Array.isArray(arr)) return null;
    const out = [];
    for (const item of arr) {
      const safePath = normalizeBundlePath(item?.path);
      if (!safePath) continue;
      const safeMime = resolveBundleMime(safePath, item?.mime);
      if (!safeMime) continue;
      const buf =
        item?.encoding === 'base64'
          ? Buffer.from(String(item.content || ''), 'base64')
          : Buffer.from(String(item?.content ?? ''), 'utf8');
      out.push({ path: safePath, mime: safeMime, content: buf });
    }
    return out;
  } catch {
    return null;
  }
}

function rewritePreviewHtml(proposalId, html, filesList) {
  if (!Array.isArray(filesList) || !filesList.length) return html;
  const fileSet = new Set(filesList.map((f) => f.path));
  return String(html || '').replace(
    /\b(src|href)=("([^"]+)"|'([^']+)')/gi,
    (match, attr, _quoted, dq, sq) => {
      const rawVal = dq !== undefined ? dq : sq;
      const cleaned = normalizeBundlePath(rawVal.replace(/^\.\//, ''));
      if (!cleaned || !fileSet.has(cleaned)) return match;
      const quote = dq !== undefined ? '"' : "'";
      const encodedPath = cleaned.split('/').map(encodeURIComponent).join('/');
      const rewritten = `/pi-proposal-asset/${encodeURIComponent(proposalId)}/${encodedPath}`;
      return `${attr}=${quote}${rewritten}${quote}`;
    },
  );
}

function samplerValues(tuning) {
  const values = {};
  for (const [key, value] of Object.entries(tuning || {})) {
    if (typeof value === 'number' || (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))) {
      values[key] = Number(value);
    }
  }
  if (['on', 'off'].includes(tuning?.thinking)) {
    values.chat_template_kwargs = { enable_thinking: tuning.thinking === 'on' };
  }
  if (['low', 'medium', 'high'].includes(tuning?.reasoning_effort)) {
    values.reasoning_effort = tuning.reasoning_effort;
  }
  return values;
}

export function createPiAgent({
  one,
  all,
  run,
  transaction,
  canvas,
  installedApps,
  builtinCanvasId,
  modelQueue,
  resolveModel,
  checkConnection,
  fetcher,
  probe,
  changed,
  shutdown,
}) {
  const activeRuns = new Map(); // sessionId -> { jobId, controller, target, done }

  // Schema migrations for existing installations
  const propCols = new Set(all('PRAGMA table_info(pi_proposals)').map((c) => c.name));
  if (propCols.size > 0) {
    if (!propCols.has('kind')) run("ALTER TABLE pi_proposals ADD COLUMN kind TEXT NOT NULL DEFAULT 'edit'");
    if (!propCols.has('description')) run("ALTER TABLE pi_proposals ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    if (!propCols.has('files_json')) run('ALTER TABLE pi_proposals ADD COLUMN files_json TEXT');
    if (!propCols.has('source_chat')) run('ALTER TABLE pi_proposals ADD COLUMN source_chat TEXT');
    if (!propCols.has('source_turn')) run('ALTER TABLE pi_proposals ADD COLUMN source_turn TEXT');
  }

  // Honest startup recovery: never replay interrupted jobs silently, and revoke their pending proposals
  const bootNow = Date.now();
  run(
    `UPDATE pi_proposals
     SET status = 'revoked', updated_at = ?
     WHERE status = 'pending'
       AND job_id IN (SELECT id FROM pi_jobs WHERE status IN ('queued', 'running'))`,
    bootNow,
  );
  run(
    `UPDATE pi_jobs
     SET status = 'interrupted',
         error = 'Interrupted by server restart. Nothing was applied.',
         finished_at = ?
     WHERE status IN ('queued', 'running')`,
    bootNow,
  );

  function cleanError(err) {
    const msg = err instanceof Error ? err.message : String(err || 'Pi Agent run failed.');
    if (/aborted|cancel/i.test(msg)) return 'Cancelled.';
    return msg.slice(0, 240);
  }

  function ensureCanvasActive() {
    check(
      !installedApps?.isPaused?.(builtinCanvasId),
      'Web apps and Canvas are paused in Settings → Apps. Resume them before creating or editing web apps.',
    );
  }

  function validateRoom(roomRaw) {
    const room = String(roomRaw || '').trim();
    check(room, 'Select a character room.');
    check(one('SELECT 1 FROM rooms WHERE id=?', room), 'Selected room was not found.');
    check(!one('SELECT 1 FROM room_trash WHERE room=?', room), 'Selected room is in Trash.');
    return room;
  }

  function validateTarget(target) {
    if (!target) return null;
    ensureCanvasActive();
    const room = validateRoom(target.room);
    const appId = String(target.appId || '').trim();
    if (!appId && (target.mode === 'create' || target.version == null || Number(target.version) === 0)) {
      return {
        kind: 'create',
        room,
        id: null,
        title: String(target.title || '').trim().slice(0, 80) || 'New Web App',
        description: String(target.description || '').trim().slice(0, 240),
        html: '',
        version: 0,
      };
    }
    const version = Number(target.version);
    check(appId && Number.isInteger(version) && version >= 1, 'Invalid web app selection.');
    const appRow = one(
      'SELECT id, room, title, description, html, version, state FROM vault_apps WHERE id=? AND room=? AND deleted_at IS NULL',
      appId,
      room,
    );
    check(appRow, 'Selected web app was not found in that room.');
    check(appRow.version === version, 'Selected web app changed to a newer version. Re-select it before running.');
    return { ...appRow, kind: 'edit' };
  }

  function loadBundleFilesMap(appId) {
    const map = new Map();
    if (!appId) return map;
    const rows = all('SELECT path, mime, content FROM vault_app_files WHERE app_id=? ORDER BY path ASC', appId);
    for (const r of rows) {
      map.set(r.path, {
        mime: r.mime,
        content: Buffer.isBuffer(r.content) ? Buffer.from(r.content) : Buffer.from(r.content || ''),
      });
    }
    return map;
  }

  function formatProposalRow(p) {
    const files = parseProposalFiles(p.filesJson);
    const isCreate = p.kind === 'create';
    const stale =
      p.status === 'pending' &&
      (isCreate
        ? Boolean(p.roomTrashed)
        : p.deletedAt != null || Boolean(p.roomTrashed) || p.currentVersion !== p.expectedVersion);
    return {
      id: p.id,
      sessionId: p.sessionId,
      jobId: p.jobId,
      kind: isCreate ? 'create' : 'edit',
      room: p.room,
      appId: p.appId,
      expectedVersion: p.expectedVersion,
      title: p.title,
      description: p.description || '',
      summary: p.summary,
      status: p.status,
      chars: p.chars,
      fileCount: files ? files.length : 0,
      files: files ? files.map((f) => ({ path: f.path, bytes: f.content.length })) : [],
      sourceChat: p.sourceChat || null,
      sourceTurn: p.sourceTurn || null,
      stale,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  function queryProposals(whereSql = '', ...params) {
    return all(
      `SELECT p.id, p.session_id AS sessionId, p.job_id AS jobId, p.kind, p.room, p.app_id AS appId,
              p.expected_version AS expectedVersion, p.title, p.description, p.summary, p.status,
              p.files_json AS filesJson, p.source_chat AS sourceChat, p.source_turn AS sourceTurn,
              length(p.html) AS chars, p.created_at AS createdAt, p.updated_at AS updatedAt,
              a.version AS currentVersion, a.deleted_at AS deletedAt,
              (SELECT 1 FROM room_trash rt WHERE rt.room = p.room) AS roomTrashed
       FROM pi_proposals p
       LEFT JOIN vault_apps a ON a.id = p.app_id AND a.room = p.room
       ${whereSql}
       ORDER BY p.created_at DESC, p.rowid DESC`,
      ...params,
    ).map(formatProposalRow);
  }

  function proposalsForChat(chatId) {
    if (!chatId) return [];
    return queryProposals('WHERE p.source_chat = ?', chatId);
  }

  function ensureSession(sessionId) {
    const row = one('SELECT * FROM pi_sessions WHERE id=?', sessionId);
    check(row, 'Pi session not found.');
    return row;
  }

  function createSession(title = '') {
    const now = Date.now();
    const id = randomUUID();
    const cleanTitle = String(title || '').trim().slice(0, 80) || 'New Pi Session';
    run('INSERT INTO pi_sessions(id,title,created_at,updated_at) VALUES(?,?,?,?)', id, cleanTitle, now, now);
    changed();
    return { id, title: cleanTitle, createdAt: now, updatedAt: now };
  }

  function findOrCreateRoomSession(roomName) {
    const wanted = `${String(roomName || 'Room').trim().slice(0, 56)} · Web Apps`;
    const existing = one('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM pi_sessions WHERE title=? ORDER BY updated_at DESC LIMIT 1', wanted);
    if (existing && !activeRuns.has(existing.id)) return existing;
    return createSession(wanted);
  }

  function deleteSession(sessionId) {
    const live = activeRuns.get(sessionId);
    if (live) live.controller.abort();
    run('DELETE FROM pi_sessions WHERE id=?', sessionId);
    changed();
    return { deleted: true };
  }

  function state() {
    let sessions = all('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM pi_sessions ORDER BY updated_at DESC, rowid DESC');
    if (!sessions.length) {
      const first = createSession('Workspace Session');
      sessions = [first];
    }
    const messagesBySession = {};
    for (const m of all(
      'SELECT id, session_id AS sessionId, role, content, tool_events AS toolEvents, created_at AS createdAt FROM pi_messages ORDER BY created_at ASC, rowid ASC',
    )) {
      (messagesBySession[m.sessionId] ||= []).push({
        id: m.id,
        role: m.role,
        content: m.content,
        toolEvents: m.toolEvents ? JSON.parse(m.toolEvents) : [],
        createdAt: m.createdAt,
      });
    }
    const jobsBySession = {};
    for (const j of all(
      `SELECT id, session_id AS sessionId, status, model_label AS label,
              target_room AS targetRoom, target_app_id AS targetAppId, target_version AS targetVersion,
              error, chars, input_tokens AS inputTokens, output_tokens AS outputTokens,
              created_at AS createdAt, finished_at AS finishedAt
       FROM pi_jobs ORDER BY created_at DESC, rowid DESC`,
    )) {
      if (!jobsBySession[j.sessionId]) jobsBySession[j.sessionId] = j;
    }

    return {
      sdkAvailable: isPiSdkAvailable(),
      sdkVersion: PI_SDK_VERSION,
      persona: PI_DEFAULT_PERSONA,
      sessions: sessions.map((s) => ({
        ...s,
        messages: messagesBySession[s.id] || [],
        latestJob: jobsBySession[s.id] || null,
      })),
      proposals: queryProposals(),
    };
  }

  function buildTargetTools({ sessionId, jobId, targetSpec, initialTarget, signal, sourceChat = null, sourceTurn = null }) {
    if (!targetSpec) return { tools: [], getProposalId: () => null };

    const draft = {
      kind: targetSpec.kind,
      room: targetSpec.room,
      appId: targetSpec.kind === 'edit' ? targetSpec.appId : randomUUID(),
      expectedVersion: targetSpec.kind === 'edit' ? targetSpec.version : 0,
      title: initialTarget.title || 'New Web App',
      description: initialTarget.description || '',
      html: initialTarget.html || '',
      files: targetSpec.kind === 'edit' ? loadBundleFilesMap(targetSpec.appId) : new Map(),
      filesTouched: false,
      proposalId: null,
    };

    function checkLiveTarget() {
      signal.throwIfAborted();
      return validateTarget(targetSpec);
    }

    function putDraftBundleFile(rawPath, rawContent) {
      const safePath = normalizeBundlePath(rawPath);
      check(safePath && safePath !== 'index.html', 'Bundle file path must be a relative path like app.js or styles.css (use index.html for the HTML entry).');
      const safeMime = resolveBundleMime(safePath);
      check(safeMime && isTextMime(safeMime), 'Unsupported text bundle file type. Allowed: .js, .mjs, .css, .json, .svg, .txt, .md.');
      const buf = Buffer.from(String(rawContent ?? ''), 'utf8');
      check(buf.length <= MAX_BUNDLE_FILE_BYTES, `${safePath} exceeds the 256 KB per-file limit.`);
      const nextCount = draft.files.has(safePath) ? draft.files.size : draft.files.size + 1;
      check(nextCount <= MAX_BUNDLE_FILES, 'A web app bundle can contain at most 32 files.');
      let total = buf.length;
      for (const [k, v] of draft.files.entries()) {
        if (k !== safePath) total += v.content.length;
      }
      check(total <= MAX_BUNDLE_TOTAL_BYTES, 'Total web app bundle size exceeds 1 MB.');
      draft.files.set(safePath, { mime: safeMime, content: buf });
      draft.filesTouched = true;
      return { path: safePath, mime: safeMime, bytes: buf.length };
    }

    function applyFilesArray(filesArr) {
      if (!Array.isArray(filesArr)) return;
      for (const f of filesArr) {
        if (!f || typeof f !== 'object') continue;
        if (String(f.path || '').trim() === 'index.html') {
          const candidate = normalizeCandidateHtml(f.content);
          check(candidate, 'index.html must be a complete HTML document.');
          check(Buffer.byteLength(candidate, 'utf8') <= MAX_VAULT_HTML_BYTES, 'index.html exceeds the 512 KB limit.');
          draft.html = candidate;
        } else {
          putDraftBundleFile(f.path, f.content);
        }
      }
    }

    function stageProposal(summaryRaw, titleOverride = '', descOverride = '') {
      const fresh = checkLiveTarget();
      const html = normalizeCandidateHtml(draft.html);
      check(html && html.trim().length > 0, 'Proposal requires a complete index.html document.');
      check(Buffer.byteLength(html, 'utf8') <= MAX_VAULT_HTML_BYTES, 'Proposed HTML exceeds the 512 KB app limit.');
      if (titleOverride) draft.title = String(titleOverride).trim().slice(0, 80) || draft.title;
      draft.title = extractCanvasTitle(html, draft.title || fresh.title || 'Web App').slice(0, 80);
      if (titleOverride) draft.title = String(titleOverride).trim().slice(0, 80) || draft.title;
      if (descOverride) draft.description = String(descOverride).trim().slice(0, 240);
      const summary = String(summaryRaw || '').trim().slice(0, 300) || (draft.kind === 'create' ? 'Created web app' : 'Updated web app');
      const filesJson = draft.filesTouched || draft.files.size > 0 ? serializeFilesMap(draft.files) : null;
      const ts = Date.now();

      if (!draft.proposalId) {
        draft.proposalId = randomUUID();
        run(
          `INSERT INTO pi_proposals(
             id,session_id,job_id,kind,room,app_id,expected_version,title,description,html,summary,files_json,source_chat,source_turn,status,created_at,updated_at
           ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`,
          draft.proposalId,
          sessionId,
          jobId,
          draft.kind,
          draft.room,
          draft.appId,
          draft.expectedVersion,
          draft.title,
          draft.description,
          html,
          summary,
          filesJson,
          sourceChat,
          sourceTurn,
          ts,
          ts,
        );
      } else {
        run(
          `UPDATE pi_proposals
           SET title=?, description=?, html=?, summary=?, files_json=?, updated_at=?
           WHERE id=? AND status='pending'`,
          draft.title,
          draft.description,
          html,
          summary,
          filesJson,
          ts,
          draft.proposalId,
        );
      }
      changed(sourceChat || '');
      return {
        proposalId: draft.proposalId,
        kind: draft.kind,
        status: 'pending_owner_review',
        appId: draft.appId,
        expectedVersion: draft.expectedVersion,
        nextVersion: draft.expectedVersion + 1,
        title: draft.title,
        bytes: Buffer.byteLength(html, 'utf8'),
        bundleFiles: [...draft.files.keys()].sort(),
      };
    }

    const multiFileTools = [
      {
        name: 'webapp_map',
        label: 'Map web app structure',
        description:
          'Return a compact code map of index.html and all bundle files (.js, .mjs, .css, .json, .svg), including DOM IDs, script/style links, CSS classes, and JS function/class symbols.',
        parameters: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        execute: async () => {
          checkLiveTarget();
          const map = buildWebAppMap(draft.html, draft.files);
          return {
            content: [{ type: 'text', text: JSON.stringify({ title: draft.title, kind: draft.kind, ...map }) }],
            details: { fileCount: draft.files.size },
          };
        },
      },
      {
        name: 'webapp_read_file',
        label: 'Read web app file',
        description: 'Read index.html or a bundle file (such as app.js or styles.css) from the current web app draft.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'File path: "index.html" or a bundle file like "app.js".' },
            offset: { type: 'integer', minimum: 0, description: 'Character offset (optional).' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        execute: async (_callId, params) => {
          checkLiveTarget();
          const rawPath = String(params?.path || '').trim().replace(/^\.\//, '');
          const offset = Math.max(0, Number(params?.offset) || 0);
          const maxChars = 32000;
          let fullText = '';
          if (rawPath === 'index.html') {
            fullText = draft.html;
          } else {
            const safePath = normalizeBundlePath(rawPath);
            check(safePath && draft.files.has(safePath), `File not found in bundle: ${rawPath}`);
            const entry = draft.files.get(safePath);
            check(isTextMime(entry.mime), `${safePath} is a binary asset (${entry.mime}).`);
            fullText = entry.content.toString('utf8');
          }
          const slice = fullText.slice(offset, offset + maxChars);
          const nextOffset = offset + slice.length < fullText.length ? offset + slice.length : null;
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  path: rawPath,
                  totalChars: fullText.length,
                  offset,
                  ...(nextOffset !== null ? { nextOffset } : {}),
                  content: slice,
                }),
              },
            ],
            details: { path: rawPath },
          };
        },
      },
      {
        name: 'webapp_write_file',
        label: 'Write web app file',
        description:
          'Create or replace index.html or a text bundle file (.js, .mjs, .css, .json, .svg, .txt, .md) in the web app draft. Automatically stages or updates the pending proposal once index.html is valid.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '"index.html" or a relative bundle path like "app.js" or "styles.css".' },
            content: { type: 'string', description: 'Complete UTF-8 file content.' },
            summary: { type: 'string', description: 'Short note describing this file change (optional).' },
          },
          required: ['path', 'content'],
          additionalProperties: false,
        },
        execute: async (_callId, params) => {
          checkLiveTarget();
          const rawPath = String(params?.path || '').trim().replace(/^\.\//, '');
          let fileInfo;
          if (rawPath === 'index.html') {
            const html = normalizeCandidateHtml(params?.content);
            check(html, 'index.html must contain a complete HTML document (<!doctype html> or <html>).');
            check(Buffer.byteLength(html, 'utf8') <= MAX_VAULT_HTML_BYTES, 'index.html exceeds the 512 KB limit.');
            draft.html = html;
            fileInfo = { path: 'index.html', bytes: Buffer.byteLength(html, 'utf8') };
          } else {
            fileInfo = putDraftBundleFile(rawPath, params?.content);
          }
          const staged = draft.html ? stageProposal(params?.summary || `Wrote ${fileInfo.path}`) : null;
          return {
            content: [{ type: 'text', text: JSON.stringify({ wrote: fileInfo, ...(staged ? { proposal: staged } : { note: 'Write index.html or call propose to finalize.' }) }) }],
            details: { path: fileInfo.path },
          };
        },
      },
      {
        name: 'webapp_patch_file',
        label: 'Patch web app file',
        description:
          'Apply 1–16 exact non-overlapping find/replace edits to index.html or an existing text bundle file without rewriting the whole file. Automatically updates the pending proposal.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '"index.html" or an existing bundle file path.' },
            edits: {
              type: 'array',
              minItems: 1,
              maxItems: 16,
              items: {
                type: 'object',
                properties: {
                  find: { type: 'string', description: 'Exact text to find (must match once).' },
                  replace: { type: 'string', description: 'Replacement text.' },
                },
                required: ['find', 'replace'],
                additionalProperties: false,
              },
            },
            summary: { type: 'string', description: 'Short summary of the patch.' },
          },
          required: ['path', 'edits'],
          additionalProperties: false,
        },
        execute: async (_callId, params) => {
          checkLiveTarget();
          const rawPath = String(params?.path || '').trim().replace(/^\.\//, '');
          if (rawPath === 'index.html') {
            check(draft.html, 'index.html is empty. Use webapp_write_file first.');
            const patched = applyLiteralEdits(draft.html, params?.edits, 'index.html');
            const html = normalizeCandidateHtml(patched);
            check(html, 'Patched index.html is no longer a valid HTML document.');
            check(Buffer.byteLength(html, 'utf8') <= MAX_VAULT_HTML_BYTES, 'Patched index.html exceeds 512 KB.');
            draft.html = html;
          } else {
            const safePath = normalizeBundlePath(rawPath);
            check(safePath && draft.files.has(safePath), `File not found in bundle: ${rawPath}`);
            const entry = draft.files.get(safePath);
            check(isTextMime(entry.mime), `${safePath} is binary and cannot be text-patched.`);
            const patched = applyLiteralEdits(entry.content.toString('utf8'), params?.edits, safePath);
            putDraftBundleFile(safePath, patched);
          }
          const staged = draft.html ? stageProposal(params?.summary || `Patched ${rawPath}`) : null;
          return {
            content: [{ type: 'text', text: JSON.stringify({ patched: rawPath, editsApplied: params.edits.length, ...(staged ? { proposal: staged } : {}) }) }],
            details: { path: rawPath },
          };
        },
      },
      {
        name: 'webapp_delete_file',
        label: 'Remove bundle file',
        description: 'Delete a secondary asset file from the web app bundle (index.html cannot be deleted).',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative bundle file path to remove.' },
            summary: { type: 'string', description: 'Reason for removing the file (optional).' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        execute: async (_callId, params) => {
          checkLiveTarget();
          const rawPath = String(params?.path || '').trim().replace(/^\.\//, '');
          check(rawPath !== 'index.html', 'index.html is the required entry file and cannot be deleted.');
          const safePath = normalizeBundlePath(rawPath);
          check(safePath && draft.files.has(safePath), `File not found in bundle: ${rawPath}`);
          draft.files.delete(safePath);
          draft.filesTouched = true;
          const staged = draft.html ? stageProposal(params?.summary || `Removed ${safePath}`) : null;
          return {
            content: [{ type: 'text', text: JSON.stringify({ deleted: safePath, ...(staged ? { proposal: staged } : {}) }) }],
            details: { path: safePath },
          };
        },
      },
    ];

    if (targetSpec.kind === 'create') {
      return {
        getProposalId: () => draft.proposalId,
        tools: [
          ...multiFileTools,
          {
            name: 'webapp_propose_create',
            label: 'Propose new web app',
            description:
              'Stage a reviewed single-file or multi-file Web App proposal in the target room. The owner can preview and apply it.',
            parameters: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Web app title.' },
                description: { type: 'string', description: 'Short one-line description (optional).' },
                summary: { type: 'string', description: 'Concise summary of what this web app does.' },
                html: { type: 'string', description: 'Complete index.html document (optional if already written via webapp_write_file).' },
                files: {
                  type: 'array',
                  description: 'Optional secondary bundle files (e.g. app.js, styles.css).',
                  items: {
                    type: 'object',
                    properties: {
                      path: { type: 'string' },
                      content: { type: 'string' },
                    },
                    required: ['path', 'content'],
                    additionalProperties: false,
                  },
                },
              },
              required: ['title', 'summary'],
              additionalProperties: false,
            },
            execute: async (_callId, params) => {
              checkLiveTarget();
              if (params?.html !== undefined) {
                const html = normalizeCandidateHtml(params.html);
                check(html, 'Proposal did not contain a complete HTML document.');
                draft.html = html;
              }
              applyFilesArray(params?.files);
              const staged = stageProposal(params?.summary, params?.title, params?.description);
              return {
                content: [{ type: 'text', text: JSON.stringify(staged) }],
                details: { proposalId: staged.proposalId },
              };
            },
          },
        ],
      };
    }

    return {
      getProposalId: () => draft.proposalId,
      tools: [
        {
          name: 'vault_inspect_app',
          label: 'Inspect attached web app',
          description: 'Read index.html, title, version, and the list of secondary bundle files for the attached web app.',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
          execute: async () => {
            const fresh = checkLiveTarget();
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    appId: fresh.id,
                    room: fresh.room,
                    title: draft.title || fresh.title,
                    version: fresh.version,
                    bytes: Buffer.byteLength(draft.html || ''),
                    html: draft.html,
                    bundleFiles: [...draft.files.entries()].map(([path, f]) => ({
                      path,
                      mime: f.mime,
                      bytes: f.content.length,
                    })),
                  }),
                },
              ],
              details: { appId: fresh.id, version: fresh.version },
            };
          },
        },
        ...multiFileTools,
        {
          name: 'vault_propose_edit',
          label: 'Propose web app update',
          description:
            'Stage a reviewed update proposal for the attached web app (index.html plus any updated bundle files). The owner must explicitly review and apply it.',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Updated app title (optional).' },
              summary: { type: 'string', description: 'Concise explanation of what was changed.' },
              html: { type: 'string', description: 'Complete index.html document (optional if already modified via webapp_patch_file or webapp_write_file).' },
              files: {
                type: 'array',
                description: 'Optional secondary bundle files (e.g. app.js, styles.css) to add or update.',
                items: {
                  type: 'object',
                  properties: {
                    path: { type: 'string' },
                    content: { type: 'string' },
                  },
                  required: ['path', 'content'],
                  additionalProperties: false,
                },
              },
            },
            required: ['summary'],
            additionalProperties: false,
          },
          execute: async (_callId, params) => {
            checkLiveTarget();
            if (params?.html !== undefined) {
              const html = normalizeCandidateHtml(params.html);
              check(html && html.trim().length > 0, 'Proposal did not contain a complete HTML document.');
              draft.html = html;
            }
            applyFilesArray(params?.files);
            const staged = stageProposal(params?.summary, params?.title);
            return {
              content: [{ type: 'text', text: JSON.stringify(staged) }],
              details: { proposalId: staged.proposalId, expectedVersion: staged.expectedVersion },
            };
          },
        },
      ],
    };
  }

  function send(p) {
    check(isPiSdkAvailable(), 'Pi SDK runtime is unavailable on this server.');
    const session = p.sessionId ? ensureSession(p.sessionId) : createSession();
    const promptText = String(p.text || '').trim();
    check(promptText.length > 0 && promptText.length <= 12000, 'Enter a message for Pi (up to 12,000 characters).');
    check(!activeRuns.has(session.id), 'Pi is already working in this session. Wait or click Stop.');

    const target = p.target ? validateTarget(p.target) : null;

    const preset = p.preset ? one('SELECT * FROM custom_models WHERE id=?', p.preset) : null;
    if (p.preset) {
      check(
        preset && preset.updated === p.updated && preset.connection === p.connection && preset.model === p.model,
        'Saved model changed. Choose it again.',
      );
    }

    const limit = Number.isInteger(p.limit) && p.limit >= 256 ? Math.min(32768, p.limit) : 8192;
    const resolved = resolveModel(
      {
        connection: p.connection,
        model: p.model,
        provider: p.provider,
        preset: p.preset,
        params: preset ? samplerValues(JSON.parse(preset.tuning)) : (p.tuning && typeof p.tuning === 'object' ? samplerValues(p.tuning) : {}),
        reserve: limit,
      },
      'task',
    );
    if (p.url) check(resolved.conn.url === p.url, 'Connection changed. Choose the model again.');

    const { conn, profile } = resolved;
    const label = (preset?.name || p.model) + ' · ' + conn.name;
    const now = Date.now();
    const userMsgId = randomUUID();
    const jobId = randomUUID();

    // Load prior messages in this Pi session ONLY (never room chat, card instructions, or memories)
    const history = all(
      'SELECT role, content, created_at AS createdAt FROM pi_messages WHERE session_id=? ORDER BY created_at ASC, rowid ASC',
      session.id,
    );

    transaction(() => {
      run(
        'INSERT INTO pi_messages(id,session_id,role,content,tool_events,created_at) VALUES(?,?,?,?,NULL,?)',
        userMsgId,
        session.id,
        'user',
        promptText,
        now,
      );
      if (session.title === 'New Pi Session' || session.title === 'Workspace Session') {
        const autoTitle = promptText.replace(/\s+/g, ' ').slice(0, 48);
        run('UPDATE pi_sessions SET title=?, updated_at=? WHERE id=?', autoTitle || session.title, now, session.id);
      } else {
        run('UPDATE pi_sessions SET updated_at=? WHERE id=?', now, session.id);
      }
      run(
        `INSERT INTO pi_jobs(id,session_id,status,model_label,target_room,target_app_id,target_version,error,chars,created_at)
         VALUES(?,?,'queued',?,?,?,?,'',0,?)`,
        jobId,
        session.id,
        label,
        target ? target.room : null,
        target && target.kind === 'edit' ? target.id : null,
        target ? target.version : null,
        now,
      );
    });
    changed();

    const controller = new AbortController();
    const { signal } = controller;
    let slot;
    try {
      slot = modelQueue.acquire([{ resolved }], signal, modelQueue.ticket(), conn.router !== 'llama-swap');
    } catch (err) {
      const msg = cleanError(err);
      transaction(() => {
        run("UPDATE pi_jobs SET status='failed', error=?, finished_at=? WHERE id=?", msg, Date.now(), jobId);
        run('DELETE FROM pi_messages WHERE id=?', userMsgId);
      });
      changed();
      throw err;
    }

    const targetSpec = target
      ? target.kind === 'create'
        ? { kind: 'create', mode: 'create', room: target.room, title: target.title }
        : { kind: 'edit', room: target.room, appId: target.id, version: target.version }
      : null;

    const { tools } = buildTargetTools({
      sessionId: session.id,
      jobId,
      targetSpec,
      initialTarget: target,
      signal,
    });

    const userPromptForAgent = target
      ? target.kind === 'create'
        ? `[Target: Create a new Web App in room ${target.room}. Build a clean self-contained HTML app (single index.html or index.html + bundle .js/.css files) and call webapp_propose_create.]\n\n${promptText}`
        : `[Attached Web App: "${target.title}" (room: ${target.room}, appId: ${target.id}, version: v${target.version})]\n\n${promptText}`
      : promptText;

    const entry = { jobId, controller, target: targetSpec, done: null };
    activeRuns.set(session.id, entry);

    entry.done = (async () => {
      try {
        if (slot.ready) await slot.ready;
        signal.throwIfAborted();
        if (targetSpec) validateTarget(targetSpec);
        checkConnection(conn, p.model);
        if (conn.router === 'llama-swap') {
          await awaitBase(fetcher, conn, p.model, signal);
          signal.throwIfAborted();
          if (targetSpec) validateTarget(targetSpec);
          await probe(conn.id, p.model);
          signal.throwIfAborted();
        }
        run("UPDATE pi_jobs SET status='running' WHERE id=?", jobId);
        changed();

        const result = await runPiAgentTurn({
          systemPrompt: PI_SYSTEM_PROMPT,
          history,
          prompt: userPromptForAgent,
          tools,
          fetcher,
          conn,
          profile,
          signal,
          maxToolRounds: 8,
          onText: (_chunk, full) => {
            run('UPDATE pi_jobs SET chars=? WHERE id=?', full.length, jobId);
            changed();
          },
          onUsage: ({ inputTokens, outputTokens }) => {
            run('UPDATE pi_jobs SET input_tokens=?, output_tokens=? WHERE id=?', inputTokens, outputTokens, jobId);
          },
        });

        signal.throwIfAborted();
        if (targetSpec) validateTarget(targetSpec);

        const doneAt = Date.now();
        transaction(() => {
          run(
            'INSERT INTO pi_messages(id,session_id,role,content,tool_events,created_at) VALUES(?,?,?,?,?,?)',
            randomUUID(),
            session.id,
            'assistant',
            result.text || 'Done.',
            result.toolLog.length ? JSON.stringify(result.toolLog) : null,
            doneAt,
          );
          run(
            `UPDATE pi_jobs SET status='done', chars=?, input_tokens=?, output_tokens=?, finished_at=? WHERE id=?`,
            (result.text || '').length,
            result.inputTokens,
            result.outputTokens,
            doneAt,
            jobId,
          );
          run('UPDATE pi_sessions SET updated_at=? WHERE id=?', doneAt, session.id);
        });
      } catch (err) {
        const finishedAt = Date.now();
        if (signal.aborted) {
          run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", finishedAt, jobId);
          run("UPDATE pi_jobs SET status='cancelled', error='Cancelled.', finished_at=? WHERE id=?", finishedAt, jobId);
        } else {
          run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", finishedAt, jobId);
          run(
            "UPDATE pi_jobs SET status='failed', error=?, finished_at=? WHERE id=?",
            cleanError(err),
            finishedAt,
            jobId,
          );
        }
      } finally {
        if (slot.entry) slot.release();
        activeRuns.delete(session.id);
        changed();
      }
    })();

    return { sessionId: session.id, jobId, status: 'queued', label };
  }

  /**
   * Executes a character-delegated Web App build/edit task inside the caller's active inference slot.
   * Reuses the already-held endpoint slot so llama-swap never deadlocks or reloads weights unnecessarily,
   * uses coding temperature (0.2), keeps all raw HTML inside Pi's session/proposal tables, and returns a compact receipt.
   */
  async function runDelegated({
    room,
    roomName,
    chatId,
    turnId,
    actorName,
    action = 'create',
    appId = '',
    title = '',
    goal = '',
    conn,
    baseProfile,
    signal,
  }) {
    check(isPiSdkAvailable(), 'Pi SDK runtime is unavailable.');
    ensureCanvasActive();
    const cleanGoal = String(goal || '').trim();
    check(cleanGoal.length > 0 && cleanGoal.length <= 8000, 'Supply a clear goal (up to 8,000 characters) for Pi.');
    const mode = action === 'edit' || (appId && String(appId).trim()) ? 'edit' : 'create';
    let targetInput;
    if (mode === 'edit') {
      const cleanAppId = String(appId || '').trim();
      check(cleanAppId, 'appId is required when editing an existing web app.');
      const existing = one(
        'SELECT id, version, title FROM vault_apps WHERE id=? AND room=? AND deleted_at IS NULL',
        cleanAppId,
        room,
      );
      check(existing, 'Web app not found in this room. Call pi_list_webapps first.');
      targetInput = { room, appId: existing.id, version: existing.version };
    } else {
      targetInput = { room, mode: 'create', title: String(title || '').trim().slice(0, 80) || 'Web App' };
    }
    const target = validateTarget(targetInput);
    const session = findOrCreateRoomSession(roomName);
    const now = Date.now();
    const jobId = randomUUID();
    const label = `${baseProfile.model} · ${conn.name}`;
    const userEntryText = `[Delegated by ${actorName || 'Character'}] ${mode === 'create' ? `Create "${target.title}"` : `Update "${target.title}" (v${target.version})`}: ${cleanGoal}`;

    transaction(() => {
      run(
        'INSERT INTO pi_messages(id,session_id,role,content,tool_events,created_at) VALUES(?,?,?,?,NULL,?)',
        randomUUID(),
        session.id,
        'user',
        userEntryText,
        now,
      );
      run('UPDATE pi_sessions SET updated_at=? WHERE id=?', now, session.id);
      run(
        `INSERT INTO pi_jobs(id,session_id,status,model_label,target_room,target_app_id,target_version,error,chars,created_at)
         VALUES(?,?,'running',?,?,?,?,'',0,?)`,
        jobId,
        session.id,
        label,
        room,
        target.kind === 'edit' ? target.id : null,
        target.version,
        now,
      );
    });
    changed(chatId || '');

    const targetSpec =
      target.kind === 'create'
        ? { kind: 'create', mode: 'create', room, title: target.title }
        : { kind: 'edit', room, appId: target.id, version: target.version };

    const { tools, getProposalId } = buildTargetTools({
      sessionId: session.id,
      jobId,
      targetSpec,
      initialTarget: target,
      signal,
      sourceChat: chatId || null,
      sourceTurn: turnId || null,
    });

    const codingParams = { ...(baseProfile.params || {}) };
    if (Object.hasOwn(codingParams, 'temperature') || !Object.keys(codingParams).length) {
      codingParams.temperature = 0.2;
    }
    const codingProfile = {
      ...baseProfile,
      params: codingParams,
    };

    const promptForPi =
      target.kind === 'create'
        ? `Create a complete, polished, mobile- and desktop-friendly Web App titled "${target.title}" for this goal:\n${cleanGoal}\n\nYou can write single-file HTML via webapp_propose_create, or create modular files (e.g. styles.css, app.js, index.html) with webapp_write_file and finalize with webapp_propose_create.`
        : `Update the attached Web App "${target.title}" (v${target.version}) for this goal:\n${cleanGoal}\n\nStart with webapp_map (or vault_inspect_app) to understand the current structure, prefer webapp_patch_file for surgical edits, and finalize with vault_propose_edit.`;

    const controller = new AbortController();
    const forwardAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', forwardAbort, { once: true });
    if (signal?.aborted) controller.abort(signal.reason);
    const runEntry = { jobId, controller, target: targetSpec, done: Promise.resolve() };
    activeRuns.set(session.id, runEntry);

    try {
      const result = await runPiAgentTurn({
        systemPrompt: PI_SYSTEM_PROMPT,
        history: [],
        prompt: promptForPi,
        tools,
        fetcher,
        conn,
        profile: codingProfile,
        signal: controller.signal,
        maxToolRounds: 8,
        onText: (_chunk, full) => {
          run('UPDATE pi_jobs SET chars=? WHERE id=?', full.length, jobId);
        },
      });
      controller.signal.throwIfAborted();
      validateTarget(targetSpec);

      // Fallback: if model emitted complete fenced HTML in prose without calling propose tool, capture it cleanly
      if (!getProposalId() && result.text) {
        const inlineHtml = normalizeCandidateHtml(result.text);
        if (inlineHtml && Buffer.byteLength(inlineHtml, 'utf8') <= MAX_VAULT_HTML_BYTES) {
          const fallbackTool = tools.find((t) => t.name === 'webapp_propose_create' || t.name === 'vault_propose_edit');
          if (fallbackTool) {
            await fallbackTool.execute('fallback', {
              title: target.title,
              summary: cleanGoal.slice(0, 140),
              html: inlineHtml,
            });
          }
        }
      }

      const doneAt = Date.now();
      const propId = getProposalId();
      transaction(() => {
        run(
          'INSERT INTO pi_messages(id,session_id,role,content,tool_events,created_at) VALUES(?,?,?,?,?,?)',
          randomUUID(),
          session.id,
          'assistant',
          result.text || (propId ? 'Staged web app proposal for review.' : 'Finished without staging a proposal.'),
          result.toolLog.length ? JSON.stringify(result.toolLog) : null,
          doneAt,
        );
        run(
          `UPDATE pi_jobs SET status='done', chars=?, input_tokens=?, output_tokens=?, finished_at=? WHERE id=?`,
          (result.text || '').length,
          result.inputTokens,
          result.outputTokens,
          doneAt,
          jobId,
        );
        run('UPDATE pi_sessions SET updated_at=? WHERE id=?', doneAt, session.id);
      });
      changed(chatId || '');

      if (!propId) {
        return {
          status: 'no_proposal',
          sessionId: session.id,
          note: (result.text || 'Pi did not stage an HTML web app proposal.').slice(0, 280),
        };
      }
      const staged = queryProposals('WHERE p.id = ?', propId)[0];
      return {
        status: 'proposed',
        proposalId: staged.id,
        sessionId: session.id,
        kind: staged.kind,
        title: staged.title,
        expectedVersion: staged.expectedVersion,
        nextVersion: staged.expectedVersion + 1,
        fileCount: staged.fileCount,
        files: staged.files.map((f) => f.path),
        summary: staged.summary,
        reviewNote: 'Staged for owner preview and 1-tap Apply in chat or Pi Agent. Do not claim it is already installed until the owner applies it.',
      };
    } catch (err) {
      const finishedAt = Date.now();
      run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", finishedAt, jobId);
      run(
        "UPDATE pi_jobs SET status=?, error=?, finished_at=? WHERE id=?",
        controller.signal.aborted ? 'cancelled' : 'failed',
        controller.signal.aborted ? 'Cancelled.' : cleanError(err),
        finishedAt,
        jobId,
      );
      changed(chatId || '');
      if (signal?.aborted) signal.throwIfAborted();
      throw err;
    } finally {
      signal?.removeEventListener('abort', forwardAbort);
      activeRuns.delete(session.id);
    }
  }

  function stop(sessionId) {
    const live = activeRuns.get(sessionId);
    if (live) {
      live.controller.abort();
      run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", Date.now(), live.jobId);
      changed();
    }
    return { stopped: true };
  }

  function syncBundleFiles(roomId, appId, filesList) {
    if (!Array.isArray(filesList)) return;
    const keep = new Set(filesList.map((f) => f.path));
    for (const existing of canvas.listVaultAppFiles(roomId, appId)) {
      if (!keep.has(existing.path)) {
        canvas.deleteVaultAppFile(roomId, appId, existing.path);
      }
    }
    for (const f of filesList) {
      canvas.putVaultAppFile(roomId, appId, {
        path: f.path,
        mime: f.mime,
        content: f.content.toString('base64'),
        encoding: 'base64',
      });
    }
  }

  function applyProposal(proposalId) {
    ensureCanvasActive();
    const prop = one('SELECT * FROM pi_proposals WHERE id=?', proposalId);
    check(prop, 'Proposal not found.');
    check(prop.status === 'pending', `Proposal cannot be applied (status: ${prop.status}).`);
    check(!activeRuns.has(prop.session_id), 'Wait for the active Pi run to finish (or stop it) before applying this proposal.');
    check(!one('SELECT 1 FROM room_trash WHERE room=?', prop.room), 'This room is in Trash. Restore it before applying.');
    const filesList = parseProposalFiles(prop.files_json);

    if (prop.kind === 'create') {
      const created = transaction(() => {
        const app = canvas.saveVaultApp({
          roomId: prop.room,
          title: prop.title,
          description: prop.description || '',
          html: prop.html,
          note: `Pi Agent: ${prop.summary}`.slice(0, 160),
          sourceChat: prop.source_chat || null,
          sourceTurn: prop.source_turn || null,
        });
        if (filesList) syncBundleFiles(prop.room, app.id, filesList);
        const now = Date.now();
        run("UPDATE pi_proposals SET status='applied', app_id=?, updated_at=? WHERE id=?", app.id, now, prop.id);
        return canvas.getVaultApp(app.id, prop.room);
      });
      changed(prop.source_chat || '');
      return { applied: true, created: true, app: created };
    }

    const appRow = one('SELECT id, room, version, description, deleted_at FROM vault_apps WHERE id=? AND room=?', prop.app_id, prop.room);
    if (!appRow || appRow.deleted_at || appRow.version !== prop.expected_version) {
      run("UPDATE pi_proposals SET status='stale', updated_at=? WHERE id=?", Date.now(), prop.id);
      changed(prop.source_chat || '');
      throw Error('Target web app changed since this proposal was created. Nothing was applied.');
    }
    const updated = transaction(() => {
      const app = canvas.saveVaultApp({
        roomId: prop.room,
        appId: prop.app_id,
        title: prop.title,
        description: prop.description || appRow.description || '',
        html: prop.html,
        note: `Pi Agent: ${prop.summary}`.slice(0, 160),
        expectedVersion: prop.expected_version,
      });
      if (filesList) syncBundleFiles(prop.room, app.id, filesList);
      const now = Date.now();
      run("UPDATE pi_proposals SET status='applied', updated_at=? WHERE id=?", now, prop.id);
      run(
        "UPDATE pi_proposals SET status='stale', updated_at=? WHERE app_id=? AND room=? AND id!=? AND status='pending'",
        now,
        prop.app_id,
        prop.room,
        prop.id,
      );
      return canvas.getVaultApp(app.id, prop.room) || app;
    });
    changed(prop.source_chat || '');
    return { applied: true, created: false, app: updated };
  }

  function discardProposal(proposalId) {
    const prop = one('SELECT id, status, source_chat FROM pi_proposals WHERE id=?', proposalId);
    check(prop, 'Proposal not found.');
    if (prop.status === 'pending') {
      run("UPDATE pi_proposals SET status='discarded', updated_at=? WHERE id=?", Date.now(), prop.id);
      changed(prop.source_chat || '');
    }
    return { discarded: true };
  }

  function previewProposal(proposalId) {
    const prop = one('SELECT id, kind, room, app_id, html, files_json, status FROM pi_proposals WHERE id=?', proposalId);
    if (!prop || !['pending', 'applied'].includes(prop.status)) return null;
    const appRow = prop.kind === 'edit' ? one('SELECT state FROM vault_apps WHERE id=? AND room=?', prop.app_id, prop.room) : null;
    const filesList = parseProposalFiles(prop.files_json) || (prop.kind === 'edit'
      ? [...loadBundleFilesMap(prop.app_id).entries()].map(([path, f]) => ({ path, mime: f.mime, content: f.content }))
      : []);
    const html = rewritePreviewHtml(prop.id, prop.html, filesList);
    return {
      room: prop.room,
      html,
      state: appRow?.state ?? null,
      hasAssets: filesList.length > 0,
    };
  }

  function previewProposalAsset(proposalId, rawPath) {
    const safePath = normalizeBundlePath(rawPath);
    if (!safePath) return null;
    const prop = one('SELECT kind, room, app_id, files_json, status FROM pi_proposals WHERE id=?', proposalId);
    if (!prop || !['pending', 'applied'].includes(prop.status)) return null;
    const filesList = parseProposalFiles(prop.files_json);
    if (filesList) {
      const hit = filesList.find((f) => f.path === safePath);
      return hit ? { path: hit.path, mime: hit.mime, content: hit.content } : null;
    }
    if (prop.kind === 'edit') {
      return canvas.getVaultAppFile(prop.app_id, safePath);
    }
    return null;
  }

  function revokeInvalid() {
    const now = Date.now();
    run(
      `UPDATE pi_proposals SET status='stale', updated_at=?
       WHERE status='pending' AND room IN (SELECT room FROM room_trash)`,
      now,
    );
    for (const live of activeRuns.values()) {
      if (!live.target) continue;
      try {
        validateTarget(live.target);
      } catch {
        live.controller.abort();
      }
    }
    if (installedApps?.isPaused?.(builtinCanvasId)) {
      run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE status='pending'", now);
    } else {
      for (const prop of all("SELECT id, kind, room, app_id, expected_version FROM pi_proposals WHERE status='pending'")) {
        if (prop.kind === 'create') continue;
        const appRow = one('SELECT version, deleted_at FROM vault_apps WHERE id=? AND room=?', prop.app_id, prop.room);
        if (!appRow || appRow.deleted_at || appRow.version !== prop.expected_version) {
          run("UPDATE pi_proposals SET status='stale', updated_at=? WHERE id=?", now, prop.id);
        }
      }
    }
  }

  async function close() {
    const runs = [...activeRuns.values()];
    for (const r of runs) r.controller.abort(shutdown);
    await Promise.all(runs.map((r) => r.done));
  }

  return {
    state,
    proposalsForChat,
    createSession,
    deleteSession,
    send,
    runDelegated,
    stop,
    applyProposal,
    discardProposal,
    previewProposal,
    previewProposalAsset,
    revokeInvalid,
    close,
  };
}
