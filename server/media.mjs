import { open } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyWorkflowValues,
  autoMapWorkflow,
  comfyEndpoint,
  compileWorkflow,
  createComfyClient,
  isUiWorkflow,
  listNodeInputs,
  sanitizeComfyError,
  validateBindings,
} from './comfy.mjs';
import {
  HORDE_ANON_KEY,
  HORDE_DEFAULT_URL,
  buildHordePayload,
  createHordeClient,
  detectImageMime,
  hordeEndpoint,
  sanitizeHordeError,
} from './horde.mjs';
import { generateThumbnail } from './thumbnails.mjs';
import {
  detectStabilityMatrixDir,
  resolveStabilityMatrixDir,
  scanStabilityMatrix,
  searchStabilityMatrixModels,
} from './stability-matrix.mjs';

const uid = () => globalThis.crypto.randomUUID();

export const mediaSchema = `
CREATE TABLE IF NOT EXISTS comfy_config(
  id INTEGER PRIMARY KEY CHECK(id=1),
  url TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sm_config(
  id INTEGER PRIMARY KEY CHECK(id=1),
  path TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS horde_config(
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0,
  api_key TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL DEFAULT '',
  default_model TEXT NOT NULL DEFAULT '',
  nsfw INTEGER NOT NULL DEFAULT 0,
  censor_nsfw INTEGER NOT NULL DEFAULT 0,
  trusted_workers INTEGER NOT NULL DEFAULT 0,
  slow_workers INTEGER NOT NULL DEFAULT 1,
  r2 INTEGER NOT NULL DEFAULT 1,
  shared INTEGER NOT NULL DEFAULT 0,
  allow_downgrade INTEGER NOT NULL DEFAULT 1,
  active_backend TEXT NOT NULL DEFAULT 'comfy',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS horde_presets(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  values_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comfy_grants(
  room TEXT PRIMARY KEY REFERENCES rooms ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  confirm INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS comfy_workflows(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'import',
  source_file TEXT,
  kind TEXT NOT NULL DEFAULT 'image',
  raw_json TEXT NOT NULL,
  api_json TEXT NOT NULL,
  notes_json TEXT NOT NULL DEFAULT '[]',
  bindings_json TEXT NOT NULL DEFAULT '[]',
  presets_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comfy_jobs(
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  chat TEXT,
  turn TEXT,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  status TEXT NOT NULL,
  prompt_id TEXT,
  stage TEXT NOT NULL DEFAULT '',
  progress INTEGER,
  prompt_text TEXT NOT NULL DEFAULT '',
  values_json TEXT NOT NULL DEFAULT '{}',
  raw_overrides_json TEXT NOT NULL DEFAULT '{}',
  media_ids_json TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comfy_jobs_room ON comfy_jobs(room, created_at DESC);
CREATE INDEX IF NOT EXISTS comfy_jobs_chat ON comfy_jobs(chat, created_at DESC);
CREATE TABLE IF NOT EXISTS comfy_job_options(
  job TEXT PRIMARY KEY REFERENCES comfy_jobs ON DELETE CASCADE,
  set_wallpaper TEXT
);
CREATE TABLE IF NOT EXISTS comfy_studio_drafts(
  room TEXT PRIMARY KEY REFERENCES rooms ON DELETE CASCADE,
  id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  values_json TEXT NOT NULL DEFAULT '{}',
  prompt_text TEXT NOT NULL DEFAULT '',
  chat TEXT,
  turn TEXT,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS media_assets(
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  shared_global INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'image',
  mime TEXT NOT NULL,
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  prompt TEXT NOT NULL DEFAULT '',
  workflow_id TEXT,
  workflow_name TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',
  job_id TEXT,
  chat_id TEXT,
  turn_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS media_room ON media_assets(room, created_at DESC);
CREATE INDEX IF NOT EXISTS media_turn ON media_assets(turn_id);
CREATE INDEX IF NOT EXISTS media_job ON media_assets(job_id) WHERE job_id IS NOT NULL;
`;

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

const SAFE_VIDEO_MIME = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ACTIVE_MARKUP_RE = /^\s*(?:<!doctype\b|<\?xml\b|<(?:html|head|body|script|svg|iframe|object|embed|meta|style)\b)/i;

function looksLikeActiveMarkup(bytes) {
  if (!bytes || !bytes.length) return false;
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) offset = 3;
  const head = Buffer.from(bytes.subarray(offset, Math.min(bytes.length, offset + 512))).toString('utf8');
  return ACTIVE_MARKUP_RE.test(head);
}

function sniffMediaBytes(bytes) {
  if (!bytes || bytes.length < 4) return '';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6) {
    const hdr6 = Buffer.from(bytes.subarray(0, 6)).toString('ascii');
    if (hdr6 === 'GIF87a' || hdr6 === 'GIF89a') return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' &&
    Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP'
  ) return 'image/webp';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('ascii') === 'ftyp') {
    const brand = Buffer.from(bytes.subarray(8, 12)).toString('ascii').toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  return '';
}

function resolveSafeMediaMime(bytes, mimeHint = '', filename = '', { requireImageMagic = true } = {}) {
  ensure(bytes && bytes.length > 0, 'Empty media payload.');
  ensure(!looksLikeActiveMarkup(bytes), 'Unsupported media type. Upload a PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, or MOV file.');
  const hint = String(mimeHint || '').split(';')[0].trim().toLowerCase();
  const sniffed = sniffMediaBytes(bytes);
  if (hint && hint !== 'application/octet-stream' && !MIME_EXT[hint]) {
    throw Error('Unsupported media type. Upload a PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, or MOV file.');
  }
  if (sniffed) return sniffed;
  if (hint && (SAFE_VIDEO_MIME.has(hint) || (!requireImageMagic && MIME_EXT[hint]))) return hint;
  const lower = String(filename || '').toLowerCase();
  if (/\.(mp4|webm|mov)$/.test(lower) && (!hint || hint === 'application/octet-stream')) {
    return lower.endsWith('.webm') ? 'video/webm' : lower.endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
  }
  throw Error('Unsupported media type. Upload a PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, or MOV file.');
}

function ensure(v, message) {
  if (!v) throw Error(message);
  return v;
}

function extFor(mime, filename = '') {
  const lower = String(filename || '').toLowerCase();
  for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm', '.mov']) {
    if (lower.endsWith(ext)) return ext === '.jpeg' ? '.jpg' : ext;
  }
  return MIME_EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || '.bin';
}

function kindFor(mime, filename = '') {
  const m = String(mime || '').toLowerCase();
  const f = String(filename || '').toLowerCase();
  if (m.startsWith('video/') || /\.(mp4|webm|mov)$/.test(f)) return 'video';
  return 'image';
}

function niceWorkflowName(filename) {
  return String(filename || '')
    .replace(/\.json$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function parsePresets(presets) {
  if (!Array.isArray(presets)) return [];
  const out = [];
  const seen = new Set();
  for (const item of presets.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const values = item.values && typeof item.values === 'object' && !Array.isArray(item.values) ? item.values : {};
    out.push({ name, values });
  }
  return out;
}

export function createMediaSystem({
  one,
  all,
  run,
  transaction,
  directory,
  fetcher = fetch,
  changed = () => {},
  applyWallpaper = () => {},
  onJobFailed = () => {},
  isPaused = () => false,
  hordeOptions = {},
}) {
  const mediaDir = directory ? join(directory, 'media') : null;
  const thumbDir = directory ? join(directory, 'thumbnails') : null;
  if (mediaDir) mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  if (thumbDir) mkdirSync(thumbDir, { recursive: true, mode: 0o700 });
  const memoryBlobs = new Map();
  const memoryThumbs = new Map();
  const client = createComfyClient({ fetcher });
  const hordeClient = createHordeClient({ fetcher, ...hordeOptions });
  const liveJobs = new Map();
  let cachedObjectInfo = { url: '', at: 0, data: {} };
  let cachedSm = { path: '', at: 0, data: null };
  let cachedHordeModels = { url: '', at: 0, data: [] };
  let cachedHordeStyles = { key: '', at: 0, data: [] };

  // Safe migration for existing databases adding dual-backend tracking
  const jobCols = new Set(all('PRAGMA table_info(comfy_jobs)').map((c) => c.name));
  if (!jobCols.has('backend')) {
    run("ALTER TABLE comfy_jobs ADD COLUMN backend TEXT NOT NULL DEFAULT 'comfy'");
  }
  const draftCols = new Set(all('PRAGMA table_info(comfy_studio_drafts)').map((c) => c.name));
  if (!draftCols.has('backend')) {
    run("ALTER TABLE comfy_studio_drafts ADD COLUMN backend TEXT NOT NULL DEFAULT 'comfy'");
  }

  // In-memory workers are gone. A submitted prompt can still be running remotely.
  run(`UPDATE comfy_jobs SET status='interrupted', stage='Interrupted', progress=NULL,
       error=CASE WHEN backend='horde'
         THEN 'Bloom restarted before completion. Check the AI Horde queue before running again.'
         ELSE 'Bloom restarted before completion. Check the ComfyUI queue before running again.'
       END,
       updated_at=? WHERE status IN ('running','queued')`, Date.now());

  // Earlier releases linked the batch only after its last download. Recover
  // existing local rows in insertion order without replaying any remote action.
  run(`UPDATE comfy_jobs SET media_ids_json=saved.ids FROM (
         SELECT j.id AS job, json_group_array(a.id ORDER BY a.rowid) AS ids
         FROM media_assets a JOIN comfy_jobs j ON j.id=a.job_id AND j.room=a.room
           AND j.chat IS a.chat_id AND j.turn IS a.turn_id AND j.workflow_id=a.workflow_id
         WHERE j.status IN ('failed','stopped','interrupted') AND j.media_ids_json='[]'
         GROUP BY j.id
       ) AS saved WHERE comfy_jobs.id=saved.job`);

  function saveBlob(filename, bytes) {
    if (mediaDir) writeFileSync(join(mediaDir, filename), bytes);
    else memoryBlobs.set(filename, Buffer.from(bytes));
  }

  function readBlob(filename) {
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
    if (mediaDir) {
      const full = join(mediaDir, filename);
      return existsSync(full) ? readFileSync(full) : null;
    }
    return memoryBlobs.get(filename) || null;
  }

  function deleteBlob(filename) {
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return;
    if (mediaDir) {
      const full = join(mediaDir, filename);
      if (existsSync(full)) unlinkSync(full);
    } else memoryBlobs.delete(filename);
  }

  function readThumb(id) {
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return null;
    if (thumbDir) {
      for (const [ext, mime] of [['.webp', 'image/webp'], ['.png', 'image/png']]) {
        const full = join(thumbDir, id + ext);
        if (existsSync(full)) return { bytes: readFileSync(full), mime };
      }
      return null;
    }
    return memoryThumbs.get(id) || null;
  }

  function saveThumb(id, bytes, ext, mime) {
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return;
    if (thumbDir) writeFileSync(join(thumbDir, id + ext), bytes);
    else memoryThumbs.set(id, { bytes: Buffer.from(bytes), mime });
  }

  function deleteThumb(id) {
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return;
    if (thumbDir) {
      for (const ext of ['.webp', '.png']) {
        const full = join(thumbDir, id + ext);
        if (existsSync(full)) unlinkSync(full);
      }
    } else memoryThumbs.delete(id);
  }

  function ensureThumb(id, bytes, mime) {
    try {
      const generated = generateThumbnail(bytes, mime);
      if (!generated) return null;
      saveThumb(id, generated.bytes, generated.ext, generated.mime);
      return { bytes: generated.bytes, mime: generated.mime };
    } catch {
      return null;
    }
  }

  function getSmConfig() {
    const row = one('SELECT path, updated_at FROM sm_config WHERE id=1');
    return { path: row?.path || '', updatedAt: row?.updated_at || 0 };
  }

  function scanSmCached(force = false) {
    const { path } = getSmConfig();
    if (!path) return null;
    if (!force && cachedSm.path === path && cachedSm.data && Date.now() - cachedSm.at < 15000) {
      return cachedSm.data;
    }
    try {
      const data = scanStabilityMatrix(path);
      cachedSm = { path, at: Date.now(), data };
      return data;
    } catch {
      return null;
    }
  }

  function getStabilityMatrix() {
    const { path } = getSmConfig();
    const detectedPath = path ? '' : detectStabilityMatrixDir();
    const scanned = scanSmCached();
    if (!scanned) {
      return {
        path,
        detectedPath,
        packages: [],
        workflowCount: 0,
        models: [],
      };
    }
    return {
      path: scanned.path,
      detectedPath: '',
      packages: scanned.packages,
      workflowCount: scanned.workflowFiles.length,
      models: scanned.models.slice(0, 400),
    };
  }

  function setStabilityMatrixPath(inputPath) {
    const trimmed = String(inputPath || '').trim();
    if (!trimmed) {
      run('INSERT OR REPLACE INTO sm_config VALUES(1,?,?)', '', Date.now());
      cachedSm = { path: '', at: 0, data: null };
      return getStabilityMatrix();
    }
    const resolved = resolveStabilityMatrixDir(trimmed);
    run('INSERT OR REPLACE INTO sm_config VALUES(1,?,?)', resolved, Date.now());
    cachedSm = { path: '', at: 0, data: null };
    return getStabilityMatrix();
  }

  async function syncStabilityMatrixWorkflows() {
    const scanned = scanSmCached(true);
    ensure(scanned, 'Configure a Stability Matrix Data folder first.');
    const objectInfo = await getObjectInfo();
    const synced = [];
    const skipped = [];
    for (const wf of scanned.workflowFiles) {
      try {
        const raw = JSON.parse(readFileSync(wf.fullPath, 'utf8'));
        const compiled = compileWorkflow(raw, objectInfo);
        const existing = one('SELECT * FROM comfy_workflows WHERE source_file=?', wf.key);
        const now = Date.now();
        if (existing) {
          let nextBindings;
          try {
            const prev = JSON.parse(existing.bindings_json || '[]');
            nextBindings = prev.length
              ? validateBindings(prev, compiled.api, objectInfo)
              : validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
          } catch {
            nextBindings = validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
          }
          transaction(() => {
            run(
              `UPDATE comfy_workflows
               SET kind=?, raw_json=?, api_json=?, notes_json=?, bindings_json=?, updated_at=?
               WHERE id=?`,
              compiled.kind,
              JSON.stringify(raw),
              JSON.stringify(compiled.api),
              JSON.stringify(compiled.notes),
              JSON.stringify(nextBindings),
              now,
              existing.id,
            );
          });
          synced.push(formatWorkflowSummary(one('SELECT * FROM comfy_workflows WHERE id=?', existing.id)));
        } else {
          const id = uid();
          const mapped = validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
          transaction(() => {
            run(
              `INSERT INTO comfy_workflows(id, name, source, source_file, kind, raw_json, api_json, notes_json, bindings_json, presets_json, updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
              id,
              niceWorkflowName(wf.name),
              'stability-matrix',
              wf.key,
              compiled.kind,
              JSON.stringify(raw),
              JSON.stringify(compiled.api),
              JSON.stringify(compiled.notes),
              JSON.stringify(mapped),
              '[]',
              now,
            );
          });
          synced.push(formatWorkflowSummary(one('SELECT * FROM comfy_workflows WHERE id=?', id)));
        }
      } catch (e) {
        skipped.push({ file: wf.relPath, error: sanitizeComfyError(e) });
      }
    }
    return { count: synced.length, workflows: synced, skipped };
  }

  function searchModels(opts = {}) {
    const scanned = scanSmCached();
    if (!scanned) return { configured: false, count: 0, models: [] };
    const found = searchStabilityMatrixModels(scanned.models, opts);
    return { configured: true, count: found.length, total: scanned.models.length, models: found };
  }

  function getConfig() {
    const row = one('SELECT url, updated_at FROM comfy_config WHERE id=1');
    return { url: row?.url || '', updatedAt: row?.updated_at || 0 };
  }

  async function setConfig(urlInput) {
    const trimmed = String(urlInput || '').trim();
    if (!trimmed) {
      run('INSERT OR REPLACE INTO comfy_config VALUES(1,?,?)', '', Date.now());
      cachedObjectInfo = { url: '', at: 0, data: {} };
      return { url: '', status: null };
    }
    const url = comfyEndpoint(trimmed);
    const st = await client.status(url);
    run('INSERT OR REPLACE INTO comfy_config VALUES(1,?,?)', url, Date.now());
    cachedObjectInfo = { url: '', at: 0, data: {} };
    return { url, status: st };
  }

  async function status() {
    const { url } = getConfig();
    if (!url) return { configured: false, ok: false };
    try {
      const st = await client.status(url);
      return { configured: true, url, ...st };
    } catch (e) {
      return { configured: true, url, ok: false, error: sanitizeComfyError(e) };
    }
  }

  async function getObjectInfo(force = false) {
    const { url } = getConfig();
    if (!url) return {};
    if (!force && cachedObjectInfo.url === url && Date.now() - cachedObjectInfo.at < 60000) {
      return cachedObjectInfo.data;
    }
    const data = await client.objectInfo(url);
    cachedObjectInfo = { url, at: Date.now(), data };
    return data;
  }

  function grant(room) {
    const row = one('SELECT enabled, confirm FROM comfy_grants WHERE room=?', room);
    if (!row) return { enabled: true, confirm: false, explicit: false };
    return { enabled: !!row.enabled, confirm: !!row.confirm, explicit: true };
  }

  function grants() {
    const map = new Map();
    for (const row of all('SELECT room, enabled, confirm FROM comfy_grants')) {
      map.set(row.room, { enabled: !!row.enabled, confirm: !!row.confirm, explicit: true });
    }
    return map;
  }

  function isComfyReady() {
    if (getConfig().url) return true;
    if (getSmConfig().path) return true;
    return !!one('SELECT id FROM comfy_workflows LIMIT 1');
  }

  function getHordeRawConfig() {
    const row = one('SELECT * FROM horde_config WHERE id=1');
    if (!row) {
      return {
        enabled: false,
        apiKey: '',
        baseUrl: HORDE_DEFAULT_URL,
        defaultModel: '',
        nsfw: false,
        censorNsfw: false,
        trustedWorkers: false,
        slowWorkers: true,
        r2: true,
        shared: false,
        allowDowngrade: true,
        activeBackend: 'comfy',
        updatedAt: 0,
      };
    }
    return {
      enabled: !!row.enabled,
      apiKey: row.api_key || '',
      baseUrl: row.base_url || HORDE_DEFAULT_URL,
      defaultModel: row.default_model || '',
      nsfw: !!row.nsfw,
      censorNsfw: !!row.censor_nsfw,
      trustedWorkers: !!row.trusted_workers,
      slowWorkers: !!row.slow_workers,
      r2: !!row.r2,
      shared: !!row.shared,
      allowDowngrade: !!row.allow_downgrade,
      activeBackend: row.active_backend === 'horde' ? 'horde' : 'comfy',
      updatedAt: row.updated_at || 0,
    };
  }

  function getHordeConfig() {
    const raw = getHordeRawConfig();
    const hasKey = Boolean(raw.apiKey && raw.apiKey !== HORDE_ANON_KEY);
    return {
      enabled: raw.enabled,
      hasKey,
      anonymous: !hasKey,
      baseUrl: raw.baseUrl,
      defaultModel: raw.defaultModel,
      nsfw: raw.nsfw,
      censorNsfw: raw.censorNsfw,
      trustedWorkers: raw.trustedWorkers,
      slowWorkers: raw.slowWorkers,
      r2: raw.r2,
      shared: raw.shared,
      allowDowngrade: raw.allowDowngrade,
      activeBackend: raw.activeBackend,
      updatedAt: raw.updatedAt,
    };
  }

  function isHordeReady() {
    return getHordeRawConfig().enabled;
  }

  function isReady() {
    return isComfyReady() || isHordeReady();
  }

  async function setHordeConfig(patch = {}) {
    const cur = getHordeRawConfig();
    const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled;
    const nextBaseUrl =
      patch.baseUrl !== undefined ? hordeEndpoint(patch.baseUrl) : cur.baseUrl || HORDE_DEFAULT_URL;
    // A saved credential belongs to its original endpoint.
    let nextKey = nextBaseUrl === cur.baseUrl ? cur.apiKey : '';
    if (patch.clearKey) {
      nextKey = '';
    } else if (patch.apiKey !== undefined) {
      const trimmed = String(patch.apiKey || '').trim();
      nextKey = trimmed === HORDE_ANON_KEY ? '' : trimmed;
    }
    const nextDefaultModel =
      patch.defaultModel !== undefined ? String(patch.defaultModel || '').trim().slice(0, 160) : cur.defaultModel;
    const nextNsfw = typeof patch.nsfw === 'boolean' ? patch.nsfw : cur.nsfw;
    const nextCensorNsfw = typeof patch.censorNsfw === 'boolean' ? patch.censorNsfw : cur.censorNsfw;
    const nextTrusted = typeof patch.trustedWorkers === 'boolean' ? patch.trustedWorkers : cur.trustedWorkers;
    const nextSlow = typeof patch.slowWorkers === 'boolean' ? patch.slowWorkers : cur.slowWorkers;
    const nextR2 = typeof patch.r2 === 'boolean' ? patch.r2 : cur.r2;
    const nextShared = typeof patch.shared === 'boolean' ? patch.shared : cur.shared;
    const nextDowngrade = typeof patch.allowDowngrade === 'boolean' ? patch.allowDowngrade : cur.allowDowngrade;
    const nextActiveBackend =
      patch.activeBackend === 'horde' || patch.activeBackend === 'comfy'
        ? patch.activeBackend
        : nextEnabled && !cur.enabled
          ? 'horde'
          : cur.activeBackend;

    let st = null;
    const shouldVerify =
      !patch.skipCheck &&
      nextEnabled &&
      (!cur.enabled || patch.apiKey !== undefined || patch.clearKey || patch.baseUrl !== undefined);
    if (shouldVerify) {
      st = await hordeClient.status(nextBaseUrl, nextKey || HORDE_ANON_KEY);
    }

    run(
      `INSERT OR REPLACE INTO horde_config(
        id, enabled, api_key, base_url, default_model, nsfw, censor_nsfw,
        trusted_workers, slow_workers, r2, shared, allow_downgrade, active_backend, updated_at
      ) VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      Number(nextEnabled),
      nextKey,
      nextBaseUrl,
      nextDefaultModel,
      Number(nextNsfw),
      Number(nextCensorNsfw),
      Number(nextTrusted),
      Number(nextSlow),
      Number(nextR2),
      Number(nextShared),
      Number(nextDowngrade),
      nextActiveBackend,
      Date.now(),
    );
    cachedHordeModels = { url: '', at: 0, data: [] };
    cachedHordeStyles = { key: '', at: 0, data: [] };
    return { config: getHordeConfig(), status: st };
  }

  function setActiveBackend(backend) {
    const clean = backend === 'horde' ? 'horde' : 'comfy';
    const cur = getHordeRawConfig();
    run(
      `INSERT OR REPLACE INTO horde_config(
        id, enabled, api_key, base_url, default_model, nsfw, censor_nsfw,
        trusted_workers, slow_workers, r2, shared, allow_downgrade, active_backend, updated_at
      ) VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      Number(cur.enabled),
      cur.apiKey,
      cur.baseUrl || HORDE_DEFAULT_URL,
      cur.defaultModel,
      Number(cur.nsfw),
      Number(cur.censorNsfw),
      Number(cur.trustedWorkers),
      Number(cur.slowWorkers),
      Number(cur.r2),
      Number(cur.shared),
      Number(cur.allowDowngrade),
      clean,
      Date.now(),
    );
    return { activeBackend: clean, config: getHordeConfig() };
  }

  async function hordeStatus() {
    const raw = getHordeRawConfig();
    if (!raw.enabled) return { configured: false, ok: false, anonymous: true };
    try {
      const st = await hordeClient.status(raw.baseUrl, raw.apiKey || HORDE_ANON_KEY);
      return { configured: true, ...st };
    } catch (e) {
      return {
        configured: true,
        ok: false,
        anonymous: !raw.apiKey || raw.apiKey === HORDE_ANON_KEY,
        baseUrl: raw.baseUrl,
        error: sanitizeHordeError(e, raw.apiKey),
      };
    }
  }

  async function listHordeModels({ query = '', limit = 80, force = false } = {}) {
    const raw = getHordeRawConfig();
    const base = raw.baseUrl || HORDE_DEFAULT_URL;
    let models = cachedHordeModels.data;
    if (force || cachedHordeModels.url !== base || !models.length || Date.now() - cachedHordeModels.at > 60000) {
      models = await hordeClient.listModels(base);
      cachedHordeModels = { url: base, at: Date.now(), data: models };
    }
    const q = String(query || '').trim().toLowerCase();
    const filtered = q ? models.filter((m) => m.name.toLowerCase().includes(q)) : models;
    const bounded = Math.max(1, Math.min(200, Number(limit) || 80));
    return { total: models.length, count: filtered.length, models: filtered.slice(0, bounded) };
  }

  async function listHordeStyles({ query = '', sort = 'popular', page = 1, tag = '', model = '', limit = 25, force = false } = {}) {
    const raw = getHordeRawConfig();
    const base = raw.baseUrl || HORDE_DEFAULT_URL;
    const cacheKey = `${base}|${sort}|${page}|${tag}|${model}`;
    let styles = cachedHordeStyles.data;
    if (force || cachedHordeStyles.key !== cacheKey || !styles.length || Date.now() - cachedHordeStyles.at > 120000) {
      styles = await hordeClient.listStyles(base, { sort, page, tag, model });
      cachedHordeStyles = { key: cacheKey, at: Date.now(), data: styles };
    }
    const q = String(query || '').trim().toLowerCase();
    const filtered = q
      ? styles.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.info.toLowerCase().includes(q) ||
            s.tags.some((t) => t.toLowerCase().includes(q)) ||
            s.models.some((m) => m.toLowerCase().includes(q)),
        )
      : styles;
    const bounded = Math.max(1, Math.min(50, Number(limit) || 25));
    return { total: styles.length, count: filtered.length, styles: filtered.slice(0, bounded) };
  }

  function listHordePresets() {
    return all('SELECT id, name, values_json, updated_at FROM horde_presets ORDER BY updated_at DESC, name COLLATE NOCASE').map(
      (r) => ({
        id: r.id,
        name: r.name,
        values: JSON.parse(r.values_json || '{}'),
        updatedAt: r.updated_at,
      }),
    );
  }

  function saveHordePreset({ name, values = {} }) {
    const cleanName = String(name || '').trim().slice(0, 80);
    ensure(cleanName, 'Enter a preset name.');
    const cleanValues = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
    const existing = one('SELECT id FROM horde_presets WHERE lower(name)=lower(?)', cleanName);
    const id = existing?.id || uid();
    const now = Date.now();
    run(
      `INSERT INTO horde_presets(id, name, values_json, updated_at) VALUES(?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, values_json=excluded.values_json, updated_at=excluded.updated_at`,
      id,
      cleanName,
      JSON.stringify(cleanValues),
      now,
    );
    return { id, name: cleanName, values: cleanValues, updatedAt: now };
  }

  function deleteHordePreset(id) {
    const res = run('DELETE FROM horde_presets WHERE id=?', id);
    ensure(res.changes > 0, 'Preset not found.');
    return { id };
  }

  function setGrant(room, patch = {}) {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
    const cur = grant(room);
    const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled;
    const confirm = typeof patch.confirm === 'boolean' ? patch.confirm : cur.confirm;
    run(
      `INSERT INTO comfy_grants(room, enabled, confirm) VALUES(?,?,?)
       ON CONFLICT(room) DO UPDATE SET enabled=excluded.enabled, confirm=excluded.confirm`,
      room,
      Number(enabled),
      Number(confirm),
    );
    return grant(room);
  }

  function formatWorkflowSummary(row) {
    return {
      id: row.id,
      name: row.name,
      source: row.source,
      sourceFile: row.source_file || null,
      kind: row.kind,
      notes: JSON.parse(row.notes_json || '[]'),
      bindings: JSON.parse(row.bindings_json || '[]'),
      presets: JSON.parse(row.presets_json || '[]'),
      updatedAt: row.updated_at,
    };
  }

  function listWorkflows() {
    return all(
      'SELECT id, name, source, source_file, kind, notes_json, bindings_json, presets_json, updated_at FROM comfy_workflows ORDER BY updated_at DESC, name COLLATE NOCASE',
    ).map(formatWorkflowSummary);
  }

  async function inspectWorkflow(id) {
    const row = ensure(one('SELECT * FROM comfy_workflows WHERE id=?', id), 'Workflow not found.');
    const api = JSON.parse(row.api_json);
    const objectInfo = await getObjectInfo();
    const nodes = listNodeInputs(api, {}, objectInfo);
    return {
      ...formatWorkflowSummary(row),
      nodes,
      nodeCount: Object.keys(api).length,
      api,
    };
  }

  async function importWorkflow({ name, workflowJson, bindings, source = 'import', sourceFile = null }) {
    const raw = typeof workflowJson === 'string' ? JSON.parse(workflowJson) : workflowJson;
    const objectInfo = await getObjectInfo();
    const compiled = compileWorkflow(raw, objectInfo);
    const cleanName = String(name || niceWorkflowName(sourceFile) || 'Untitled workflow').trim().slice(0, 120);
    ensure(cleanName, 'Enter a workflow name.');
    const mapped =
      Array.isArray(bindings) && bindings.length
        ? validateBindings(bindings, compiled.api, objectInfo)
        : validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
    const id = uid();
    const now = Date.now();
    transaction(() => {
      run(
        `INSERT INTO comfy_workflows(id, name, source, source_file, kind, raw_json, api_json, notes_json, bindings_json, presets_json, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        cleanName,
        source,
        sourceFile,
        compiled.kind,
        JSON.stringify(raw),
        JSON.stringify(compiled.api),
        JSON.stringify(compiled.notes),
        JSON.stringify(mapped),
        '[]',
        now,
      );
    });
    return formatWorkflowSummary(one('SELECT * FROM comfy_workflows WHERE id=?', id));
  }

  async function syncFromComfy() {
    const { url } = getConfig();
    ensure(url, 'Configure a ComfyUI URL first.');
    const objectInfo = await getObjectInfo(true);
    const files = await client.listUserWorkflows(url);
    const synced = [];
    const skipped = [];
    for (const file of files) {
      try {
        const raw = await client.readUserWorkflow(url, file);
        const compiled = compileWorkflow(raw, objectInfo);
        const existing = one('SELECT * FROM comfy_workflows WHERE source_file=?', file);
        const now = Date.now();
        if (existing) {
          let nextBindings;
          try {
            const prev = JSON.parse(existing.bindings_json || '[]');
            nextBindings = prev.length
              ? validateBindings(prev, compiled.api, objectInfo)
              : validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
          } catch {
            nextBindings = validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
          }
          transaction(() => {
            run(
              `UPDATE comfy_workflows
               SET kind=?, raw_json=?, api_json=?, notes_json=?, bindings_json=?, updated_at=?
               WHERE id=?`,
              compiled.kind,
              JSON.stringify(raw),
              JSON.stringify(compiled.api),
              JSON.stringify(compiled.notes),
              JSON.stringify(nextBindings),
              now,
              existing.id,
            );
          });
          synced.push(formatWorkflowSummary(one('SELECT * FROM comfy_workflows WHERE id=?', existing.id)));
        } else {
          const id = uid();
          const mapped = validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
          transaction(() => {
            run(
              `INSERT INTO comfy_workflows(id, name, source, source_file, kind, raw_json, api_json, notes_json, bindings_json, presets_json, updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
              id,
              niceWorkflowName(file),
              'comfy',
              file,
              compiled.kind,
              JSON.stringify(raw),
              JSON.stringify(compiled.api),
              JSON.stringify(compiled.notes),
              JSON.stringify(mapped),
              '[]',
              now,
            );
          });
          synced.push(formatWorkflowSummary(one('SELECT * FROM comfy_workflows WHERE id=?', id)));
        }
      } catch (e) {
        skipped.push({ file, error: sanitizeComfyError(e) });
      }
    }
    return { count: synced.length, workflows: synced, skipped };
  }

  async function configureWorkflow({ id, name, bindings, presets, autoMap }) {
    const row = ensure(one('SELECT * FROM comfy_workflows WHERE id=?', id), 'Workflow not found.');
    const api = JSON.parse(row.api_json);
    const raw = JSON.parse(row.raw_json);
    const objectInfo = await getObjectInfo();
    const nextName = name !== undefined ? String(name).trim().slice(0, 120) || row.name : row.name;
    let nextBindings = JSON.parse(row.bindings_json || '[]');
    if (autoMap) {
      const compiled = compileWorkflow(raw, objectInfo);
      nextBindings = validateBindings(autoMapWorkflow(compiled, objectInfo), compiled.api, objectInfo);
    } else if (bindings !== undefined) {
      nextBindings = validateBindings(bindings, api, objectInfo);
    }
    const nextPresets = presets !== undefined ? parsePresets(presets) : JSON.parse(row.presets_json || '[]');
    transaction(() => {
      run(
        'UPDATE comfy_workflows SET name=?, bindings_json=?, presets_json=?, updated_at=? WHERE id=?',
        nextName,
        JSON.stringify(nextBindings),
        JSON.stringify(nextPresets),
        Date.now(),
        id,
      );
    });
    return formatWorkflowSummary(one('SELECT * FROM comfy_workflows WHERE id=?', id));
  }

  function deleteWorkflow(id) {
    const res = run('DELETE FROM comfy_workflows WHERE id=?', id);
    ensure(res.changes > 0, 'Workflow not found.');
    return { id };
  }

  function formatAsset(row) {
    return {
      id: row.id,
      room: row.room,
      sharedGlobal: !!row.shared_global,
      kind: row.kind,
      mime: row.mime,
      filename: row.filename,
      sizeBytes: row.size_bytes,
      prompt: row.prompt || '',
      workflowId: row.workflow_id || null,
      workflowName: row.workflow_name || null,
      params: JSON.parse(row.params_json || '{}'),
      jobId: row.job_id || null,
      chatId: row.chat_id || null,
      turnId: row.turn_id || null,
      createdAt: row.created_at,
    };
  }

  function listMedia(limit = 200) {
    return all('SELECT * FROM media_assets ORDER BY created_at DESC, rowid DESC LIMIT ?', limit).map(
      formatAsset,
    );
  }

  function gallery({ room = '', kind = 'all', before = '' } = {}) {
    const size = 40;
    const filters = [];
    const values = [];
    if (room) {
      filters.push('(room=? OR shared_global=1)');
      values.push(room);
    }
    if (kind === 'image' || kind === 'video') {
      filters.push('kind=?');
      values.push(kind);
    }
    if (before) {
      let cursor;
      try { cursor = JSON.parse(Buffer.from(before, 'base64url').toString()); } catch {}
      if (!Array.isArray(cursor) || cursor.length !== 2 || !Number.isFinite(cursor[0]) || typeof cursor[1] !== 'string')
        throw Error('Invalid gallery page.');
      filters.push('(created_at < ? OR (created_at = ? AND id < ?))');
      values.push(cursor[0], cursor[0], cursor[1]);
    }
    const rows = all('SELECT * FROM media_assets ' + (filters.length ? 'WHERE ' + filters.join(' AND ') : '') + ' ORDER BY created_at DESC, id DESC LIMIT ?', ...values, size + 1);
    const more = rows.length > size;
    const items = rows.slice(0, size).map(formatAsset);
    const last = items.at(-1);
    return { items, next: more && last ? Buffer.from(JSON.stringify([last.createdAt, last.id])).toString('base64url') : null };
  }

  function listRoomMedia(room, limit = 12) {
    const bounded = Math.max(1, Math.min(30, Number(limit) || 12));
    return all(
      'SELECT * FROM media_assets WHERE room=? OR shared_global=1 ORDER BY created_at DESC, rowid DESC LIMIT ?',
      room,
      bounded,
    ).map(formatAsset);
  }

  function formatStudioDraft(row) {
    if (!row) return null;
    return {
      id: row.id,
      room: row.room,
      backend: row.backend || 'comfy',
      workflowId: row.workflow_id,
      workflowName: row.workflow_name,
      values: JSON.parse(row.values_json || '{}'),
      promptText: row.prompt_text || '',
      chat: row.chat || null,
      turn: row.turn || null,
      updatedAt: row.updated_at,
    };
  }

  function listStudioDrafts() {
    const out = {};
    for (const row of all('SELECT * FROM comfy_studio_drafts')) {
      out[row.room] = formatStudioDraft(row);
    }
    return out;
  }

  function saveStudioDraft({ room, workflowId, values = {}, preset, chat = null, turn = null, openStudio = false }) {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
    const wfRow = ensure(one('SELECT * FROM comfy_workflows WHERE id=?', workflowId), 'Workflow not found.');
    const bindings = JSON.parse(wfRow.bindings_json || '[]');
    const presets = JSON.parse(wfRow.presets_json || '[]');
    let merged = {};
    if (preset) {
      const found = presets.find((p) => p.name.toLowerCase() === String(preset).toLowerCase());
      if (found?.values) merged = { ...found.values };
    }
    // Map slot aliases (e.g. "prompt") to the workflow's actual binding keys.
    const bySlot = new Map();
    for (const b of bindings) if (!bySlot.has(b.slot)) bySlot.set(b.slot, b.key);
    for (const [k, v] of Object.entries(values || {})) {
      const key = bindings.some((b) => b.key === k) ? k : bySlot.get(k) || k;
      merged[key] = v;
    }
    const promptBinding = bindings.find((b) => b.slot === 'prompt');
    const promptText = String(
      merged[promptBinding?.key] ?? merged.prompt ?? promptBinding?.default ?? '',
    ).slice(0, 4000);
    const id = uid();
    const now = Date.now();
    transaction(() => {
      run(
        `INSERT OR REPLACE INTO comfy_studio_drafts(room, id, workflow_id, workflow_name, values_json, prompt_text, chat, turn, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?)`,
        room,
        id,
        wfRow.id,
        wfRow.name,
        JSON.stringify(merged),
        promptText,
        chat,
        turn,
        now,
      );
      if (chat && turn) {
        run(
          `INSERT INTO comfy_jobs(id, room, chat, turn, workflow_id, workflow_name, status, prompt_id, stage, progress, prompt_text, values_json, raw_overrides_json, media_ids_json, error, created_at, updated_at)
           VALUES(?,?,?,?,?,?,'studio_draft',NULL,'Sent to Media Studio',NULL,?,?,?,'[]',NULL,?,?)`,
          id,
          room,
          chat,
          turn,
          wfRow.id,
          wfRow.name,
          promptText,
          JSON.stringify(merged),
          '{}',
          now,
          now,
        );
      }
    });
    const draft = formatStudioDraft(one('SELECT * FROM comfy_studio_drafts WHERE room=?', room));
    changed(chat || '', 'studio', { room, draftId: id, openStudio: !!openStudio });
    return draft;
  }

  function saveHordeStudioDraft({ room, values = {}, preset, chat = null, turn = null, openStudio = false }) {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
    let merged = {};
    if (preset) {
      const found = listHordePresets().find((p) => p.name.toLowerCase() === String(preset).toLowerCase());
      if (found?.values) merged = { ...found.values };
    }
    merged = { ...merged, ...(values || {}) };
    delete merged.sourceImageBase64;
    delete merged.sourceMaskBase64;
    if (merged.sourceImage) {
      resolveHordeSourceImage(room, merged.sourceImage);
    }
    const promptText = String(merged.prompt ?? '').slice(0, 4000);
    const modelLabel = String(merged.model || getHordeRawConfig().defaultModel || 'AI Horde').trim();
    const id = uid();
    const now = Date.now();
    transaction(() => {
      run(
        `INSERT OR REPLACE INTO comfy_studio_drafts(room, id, workflow_id, workflow_name, values_json, prompt_text, chat, turn, updated_at, backend)
         VALUES(?,?,?,?,?,?,?,?,?,'horde')`,
        room,
        id,
        'horde',
        modelLabel,
        JSON.stringify(merged),
        promptText,
        chat,
        turn,
        now,
      );
      if (chat && turn) {
        run(
          `INSERT INTO comfy_jobs(id, room, chat, turn, workflow_id, workflow_name, status, prompt_id, stage, progress, prompt_text, values_json, raw_overrides_json, media_ids_json, error, created_at, updated_at, backend)
           VALUES(?,?,?,?,'horde',?,'studio_draft',NULL,'Sent to Media Studio',NULL,?,?,?,'[]',NULL,?,?,'horde')`,
          id,
          room,
          chat,
          turn,
          modelLabel,
          promptText,
          JSON.stringify(merged),
          '{}',
          now,
          now,
        );
      }
    });
    const draft = formatStudioDraft(one('SELECT * FROM comfy_studio_drafts WHERE room=?', room));
    changed(chat || '', 'studio', { room, draftId: id, openStudio: !!openStudio, backend: 'horde' });
    return draft;
  }

  function clearStudioDraft(room, id) {
    run('DELETE FROM comfy_studio_drafts WHERE room=? AND id=?', room, id || '');
    return { room };
  }

  async function openMedia(id, room = null) {
    const row = room === null
      ? one('SELECT filename,mime FROM media_assets WHERE id=?', id)
      : one('SELECT filename,mime FROM media_assets WHERE id=? AND (room=? OR shared_global=1)', id, room);
    if (!mediaDir || !row || !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(row.filename)) return null;
    try {
      return { file: await open(join(mediaDir, row.filename), 'r'), mime: row.mime };
    } catch {
      return null;
    }
  }

  function readMedia(id, { thumb = false } = {}) {
    const row = one('SELECT * FROM media_assets WHERE id=?', id);
    if (!row) return null;
    const asset = formatAsset(row);
    if (thumb && row.kind === 'image') {
      let cached = readThumb(row.id);
      if (!cached) {
        const orig = readBlob(row.filename);
        if (!orig) return null;
        cached = ensureThumb(row.id, orig, row.mime);
        if (!cached) return { asset, bytes: orig, isThumb: false };
      }
      return { asset: { ...asset, mime: cached.mime }, bytes: cached.bytes, isThumb: true };
    }
    const bytes = readBlob(row.filename);
    if (!bytes) return null;
    return { asset, bytes, isThumb: false };
  }

  function saveUploadedMedia(room, name, bytes, mimeHint = '') {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
    ensure(bytes && bytes.length > 0 && bytes.length <= 24 * 1024 * 1024, 'Upload a file up to 24 MB.');
    const mime = resolveSafeMediaMime(bytes, mimeHint, name);
    const ext = MIME_EXT[mime] || extFor(mime, name);
    const id = uid();
    const filename = id + ext;
    saveBlob(filename, bytes);
    if (kindFor(mime, filename) === 'image') ensureThumb(id, bytes, mime);
    const now = Date.now();
    transaction(() => {
      run(
        `INSERT INTO media_assets(id, room, shared_global, kind, mime, filename, size_bytes, prompt, workflow_id, workflow_name, params_json, job_id, chat_id, turn_id, created_at)
         VALUES(?,?,0,?,?,?,?,'',NULL,'Upload','{}',NULL,NULL,NULL,?)`,
        id,
        room,
        kindFor(mime, filename),
        mime,
        filename,
        bytes.length,
        now,
      );
    });
    changed('');
    return formatAsset(one('SELECT * FROM media_assets WHERE id=?', id));
  }

  function shareMedia(id, shared) {
    const res = run('UPDATE media_assets SET shared_global=? WHERE id=?', Number(!!shared), id);
    ensure(res.changes > 0, 'Media asset not found.');
    return formatAsset(one('SELECT * FROM media_assets WHERE id=?', id));
  }

  function deleteMedia(id) {
    const row = ensure(one('SELECT * FROM media_assets WHERE id=?', id), 'Media asset not found.');
    transaction(() => {
      run('DELETE FROM media_assets WHERE id=?', id);
      if (row.job_id) {
        const job = one('SELECT media_ids_json FROM comfy_jobs WHERE id=? AND room=?', row.job_id, row.room);
        if (job) {
          const remaining = JSON.parse(job.media_ids_json).filter(mid => mid !== id);
          run('UPDATE comfy_jobs SET media_ids_json=? WHERE id=?', JSON.stringify(remaining), row.job_id);
        }
      }
    });
    deleteBlob(row.filename);
    deleteThumb(row.id);
    return { id };
  }

  function formatJob(row) {
    const options = one('SELECT set_wallpaper FROM comfy_job_options WHERE job=?', row.id);
    return {
      id: row.id,
      room: row.room,
      backend: row.backend || 'comfy',
      chat: row.chat || null,
      turn: row.turn || null,
      workflowId: row.workflow_id,
      workflowName: row.workflow_name,
      status: row.status,
      promptId: row.prompt_id || null,
      stage: row.stage || '',
      progress: row.progress ?? null,
      promptText: row.prompt_text || '',
      values: JSON.parse(row.values_json || '{}'),
      rawOverrides: JSON.parse(row.raw_overrides_json || '{}'),
      mediaIds: JSON.parse(row.media_ids_json || '[]'),
      setWallpaper: options?.set_wallpaper || null,
      error: row.error || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listJobs(limit = 40) {
    return all('SELECT * FROM comfy_jobs ORDER BY created_at DESC, rowid DESC LIMIT ?', limit).map(
      formatJob,
    );
  }

  function jobsForChat(chatId) {
    return all('SELECT * FROM comfy_jobs WHERE chat=? ORDER BY created_at ASC, rowid ASC', chatId).map(
      formatJob,
    );
  }

  async function resolveInputImages(room, baseUrl, prompt, bindings) {
    const imageBindings = (bindings || []).filter((b) => b.slot === 'image' || b.type === 'image');
    for (const b of imageBindings) {
      const val = prompt[b.nodeId]?.inputs?.[b.input];
      if (typeof val !== 'string' || !val) continue;
      if (val.startsWith('media:')) {
        const assetId = val.slice(6);
        const found = readMedia(assetId);
        ensure(found, 'Referenced input image was not found in Gallery.');
        ensure(found.asset.room === room || found.asset.sharedGlobal, 'Share this image with this room before using it.');
        const uploaded = await client.uploadImage(
          baseUrl,
          found.asset.filename,
          found.asset.mime,
          found.bytes,
        );
        prompt[b.nodeId].inputs[b.input] = uploaded;
      } else if (val.startsWith('data:image/')) {
        const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(val);
        ensure(m, 'Choose a PNG, JPEG or WebP input image.');
        const bytes = Buffer.from(m[2], 'base64');
        const ext = extFor(m[1]);
        const uploaded = await client.uploadImage(baseUrl, 'bloom-' + uid().slice(0, 8) + ext, m[1], bytes);
        prompt[b.nodeId].inputs[b.input] = uploaded;
      }
    }
  }

  function startJobExecution(jobId) {
    const jobRow = ensure(one('SELECT * FROM comfy_jobs WHERE id=?', jobId), 'Job not found.');
    const wfRow = ensure(
      one('SELECT * FROM comfy_workflows WHERE id=?', jobRow.workflow_id),
      'Workflow not found.',
    );
    const { url } = getConfig();
    ensure(url, 'Configure a ComfyUI URL first.');

    const controller = new AbortController();
    const clientId = 'bloom-' + uid().slice(0, 12);
    let resolveSubmitted;
    const submitted = new Promise((resolve) => {
      resolveSubmitted = resolve;
    });
    const settleSubmitted = (outcome) => {
      if (!resolveSubmitted) return;
      const fn = resolveSubmitted;
      resolveSubmitted = null;
      fn(outcome);
    };
    const task = { id: jobId, controller, promptId: null, url, submitted };
    liveJobs.set(jobId, task);

    run(
      "UPDATE comfy_jobs SET status='running', stage='Submitting to ComfyUI', progress=NULL, error=NULL, updated_at=? WHERE id=?",
      Date.now(),
      jobId,
    );
    changed(jobRow.chat || '');

    task.done = (async () => {
      try {
        let api = JSON.parse(wfRow.api_json);
        try {
          const raw = JSON.parse(wfRow.raw_json || 'null');
          if (isUiWorkflow(raw)) {
            const objectInfo = await getObjectInfo();
            if (objectInfo && Object.keys(objectInfo).length) {
              const recompiled = compileWorkflow(raw, objectInfo);
              const nextApiJson = JSON.stringify(recompiled.api);
              api = recompiled.api;
              if (nextApiJson !== wfRow.api_json) {
                run('UPDATE comfy_workflows SET api_json=? WHERE id=?', nextApiJson, wfRow.id);
              }
            }
          }
        } catch {}
        const bindings = JSON.parse(wfRow.bindings_json || '[]');
        const values = JSON.parse(jobRow.values_json || '{}');
        const rawOverrides = JSON.parse(jobRow.raw_overrides_json || '{}');
        const { prompt, applied } = applyWorkflowValues(api, bindings, values, rawOverrides);
        await resolveInputImages(jobRow.room, url, prompt, bindings);
        controller.signal.throwIfAborted();

        if (jobRow.turn && isPaused()) throw Error('Media Studio is paused.');
        task.submitting = true;
        const promptId = await client.submitPrompt(url, prompt, clientId);
        task.promptId = promptId;
        task.submitting = false;
        run('UPDATE comfy_jobs SET prompt_id=? WHERE id=?', promptId, jobId);
        // A stop can arrive while /prompt is pending. Once the ID arrives, cancel
        // that exact ComfyUI job before reporting the submission outcome.
        if (controller.signal.aborted) {
          throw controller.signal.reason || new Error('Stopped by user.');
        }
        run(
          "UPDATE comfy_jobs SET stage='Queued in ComfyUI', updated_at=? WHERE id=?",
          Date.now(),
          jobId,
        );
        settleSubmitted({ ok: true, promptId });
        changed(jobRow.chat || '');

        let lastEmit = 0;
        const entry = await client.waitForPrompt(url, promptId, clientId, controller.signal, (prog) => {
          const now = Date.now();
          run(
            'UPDATE comfy_jobs SET stage=?, progress=?, updated_at=? WHERE id=?',
            prog.stage || 'Running',
            prog.percent ?? null,
            now,
            jobId,
          );
          if (now - lastEmit > 250) {
            lastEmit = now;
            changed(jobRow.chat || '', 'comfy', {
              jobId,
              status: 'running',
              stage: prog.stage || 'Running',
              progress: prog.percent ?? null,
            });
          }
        });
        controller.signal.throwIfAborted();

        const outputs = client.extractOutputs(entry);
        if (!outputs.length) {
          const err = Error('ComfyUI finished without producing an image or video output.');
          err.diagnostic = { stage: 'download_output', errorCode: 'no_output' };
          throw err;
        }

        const promptBinding = bindings.find((b) => b.slot === 'prompt');
        const promptText =
          (promptBinding && applied[promptBinding.key] ? String(applied[promptBinding.key]) : '') ||
          jobRow.prompt_text ||
          '';

        for (const out of outputs) {
          controller.signal.throwIfAborted();
          const file = await client.downloadOutput(url, out);
          controller.signal.throwIfAborted();
          const assetId = uid();
          const safeMime = resolveSafeMediaMime(file.bytes, file.mime, file.filename, { requireImageMagic: false });
          const ext = MIME_EXT[safeMime] || extFor(safeMime, file.filename);
          const filename = assetId + ext;
          saveBlob(filename, file.bytes);
          const kind = kindFor(safeMime, filename);
          if (kind === 'image') ensureThumb(assetId, file.bytes, safeMime);
          const now = Date.now();
          transaction(() => {
            run(
              `INSERT INTO media_assets(id, room, shared_global, kind, mime, filename, size_bytes, prompt, workflow_id, workflow_name, params_json, job_id, chat_id, turn_id, created_at)
               VALUES(?,?,0,?,?,?,?,?,?,?,?,?,?,?,?)`,
              assetId,
              jobRow.room,
              kind,
              safeMime,
              filename,
              file.bytes.length,
              promptText.slice(0, 4000),
              wfRow.id,
              wfRow.name,
              JSON.stringify(applied),
              jobId,
              jobRow.chat || null,
              jobRow.turn || null,
              now,
            );
            run(
              "UPDATE comfy_jobs SET media_ids_json=json_insert(media_ids_json, '$[#]', ?), updated_at=? WHERE id=?",
              assetId, now, jobId,
            );
          });
        }

        run(
          "UPDATE comfy_jobs SET status='done', stage='Completed', progress=100, values_json=?, updated_at=? WHERE id=?",
          JSON.stringify(applied),
          Date.now(),
          jobId,
        );
        const wpOpt = one('SELECT set_wallpaper FROM comfy_job_options WHERE job=?', jobId)?.set_wallpaper;
        if (wpOpt && !(jobRow.turn && isPaused())) {
          const mediaIds = JSON.parse(one('SELECT media_ids_json FROM comfy_jobs WHERE id=?', jobId).media_ids_json);
          const firstImg = mediaIds.map((mid) => readMedia(mid)).find((m) => m?.asset.kind === 'image');
          if (firstImg) {
            const views = wpOpt === 'both' ? ['desktop', 'mobile'] : [wpOpt];
            for (const view of views) {
              if (view === 'desktop' || view === 'mobile') {
                applyWallpaper(jobRow.room, view, firstImg.asset.mime, firstImg.bytes);
              }
            }
          }
        }
      } catch (e) {
        const aborted = controller.signal.aborted;
        const uncertain = aborted && (task.submitting ||
          (task.promptId && !(await client.interrupt(url, task.promptId))));
        const msg = uncertain ? 'Could not confirm cancellation. Check the ComfyUI queue.' :
          aborted ? null : sanitizeComfyError(e);
        settleSubmitted({ ok: false, error: msg || 'Stopped.' });
        const finalStatus = uncertain ? 'interrupted' : aborted ? 'stopped' : 'failed';
        run(
          'UPDATE comfy_jobs SET status=?, stage=?, error=?, updated_at=? WHERE id=?',
          finalStatus,
          uncertain ? 'Cancellation unconfirmed' : aborted ? 'Stopped' : 'Failed',
          msg,
          Date.now(),
          jobId,
        );
        if (finalStatus === 'failed' || finalStatus === 'interrupted') {
          onJobFailed(jobId, e?.diagnostic || {
            stage: finalStatus === 'interrupted' ? 'interrupted' : 'unknown',
            errorCode: finalStatus === 'interrupted' ? 'interrupted' : 'unknown_error',
            message: e?.message || '',
          });
        }
      } finally {
        settleSubmitted({ ok: false, error: 'Job finished.' });
        liveJobs.delete(jobId);
        changed(jobRow.chat || '');
      }
    })();

    return formatJob(one('SELECT * FROM comfy_jobs WHERE id=?', jobId));
  }

  function createJob({
    room,
    workflowId,
    values = {},
    preset,
    rawOverrides = {},
    chat = null,
    turn = null,
    awaitApproval = false,
    setWallpaper = null,
  }) {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
    const wfRow = ensure(one('SELECT * FROM comfy_workflows WHERE id=?', workflowId), 'Workflow not found.');
    const { url } = getConfig();
    ensure(url, 'Configure a ComfyUI URL in Media Studio first.');

    const bindings = JSON.parse(wfRow.bindings_json || '[]');
    const presets = JSON.parse(wfRow.presets_json || '[]');
    let mergedValues = {};
    if (preset) {
      const found = presets.find((p) => p.name.toLowerCase() === String(preset).toLowerCase());
      if (found?.values) mergedValues = { ...found.values };
    }
    mergedValues = { ...mergedValues, ...(values || {}) };

    const promptBinding = bindings.find((b) => b.slot === 'prompt');
    const promptText = String(
      mergedValues[promptBinding?.key] ?? mergedValues.prompt ?? promptBinding?.default ?? '',
    ).slice(0, 4000);

    const id = uid();
    const now = Date.now();
    run(
      `INSERT INTO comfy_jobs(id, room, chat, turn, workflow_id, workflow_name, status, prompt_id, stage, progress, prompt_text, values_json, raw_overrides_json, media_ids_json, error, created_at, updated_at)
       VALUES(?,?,?,?,?,?,?,NULL,?,NULL,?,?,?,'[]',NULL,?,?)`,
      id,
      room,
      chat,
      turn,
      wfRow.id,
      wfRow.name,
      awaitApproval ? 'awaiting_approval' : 'queued',
      awaitApproval ? 'Waiting for approval' : 'Queued',
      promptText,
      JSON.stringify(mergedValues),
      JSON.stringify(rawOverrides || {}),
      now,
      now,
    );
    if (setWallpaper && ['both', 'desktop', 'mobile'].includes(setWallpaper)) {
      run('INSERT OR REPLACE INTO comfy_job_options VALUES(?,?)', id, setWallpaper);
    }

    if (awaitApproval) {
      changed(chat || '');
      return formatJob(one('SELECT * FROM comfy_jobs WHERE id=?', id));
    }
    return startJobExecution(id);
  }

  function resolveHordeSourceImage(room, sourceImage) {
    const val = String(sourceImage || '').trim();
    if (!val) return null;
    if (val.startsWith('media:')) {
      const assetId = val.slice(6);
      const found = readMedia(assetId);
      ensure(found, 'Referenced input image was not found in Gallery.');
      ensure(found.asset.room === room || found.asset.sharedGlobal, 'Share this image with this room before using it.');
      ensure(found.asset.kind === 'image', 'AI Horde source image must be an image.');
      return found.bytes.toString('base64');
    }
    if (val.startsWith('data:image/')) {
      const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(val);
      ensure(m, 'Choose a PNG, JPEG or WebP input image.');
      const bytes = Buffer.from(m[2], 'base64');
      ensure(bytes.length > 0 && bytes.length <= 24 * 1024 * 1024, 'Input image must be under 24 MB.');
      ensure(detectImageMime(bytes), 'Choose a valid PNG, JPEG or WebP input image.');
      return m[2];
    }
    throw Error('Choose a Gallery image or upload a PNG, JPEG or WebP image.');
  }

  function startHordeJobExecution(jobId) {
    const jobRow = ensure(one('SELECT * FROM comfy_jobs WHERE id=?', jobId), 'Job not found.');
    const rawCfg = getHordeRawConfig();
    ensure(rawCfg.enabled, 'Enable AI Horde in Media Studio first.');
    const baseUrl = rawCfg.baseUrl || HORDE_DEFAULT_URL;
    const apiKey = rawCfg.apiKey || HORDE_ANON_KEY;

    const controller = new AbortController();
    let resolveSubmitted;
    const submitted = new Promise((resolve) => {
      resolveSubmitted = resolve;
    });
    const settleSubmitted = (outcome) => {
      if (!resolveSubmitted) return;
      const fn = resolveSubmitted;
      resolveSubmitted = null;
      fn(outcome);
    };
    const task = { id: jobId, backend: 'horde', controller, promptId: null, url: baseUrl, submitted };
    liveJobs.set(jobId, task);

    run(
      "UPDATE comfy_jobs SET status='running', stage='Submitting to AI Horde', progress=NULL, error=NULL, updated_at=? WHERE id=?",
      Date.now(),
      jobId,
    );
    changed(jobRow.chat || '');

    task.done = (async () => {
      try {
        const values = JSON.parse(jobRow.values_json || '{}');
        const input = { ...values };
        delete input.sourceImageBase64;
        delete input.sourceMaskBase64;
        if (input.sourceImage) {
          input.sourceImageBase64 = resolveHordeSourceImage(jobRow.room, input.sourceImage);
        }
        const { payload, applied } = buildHordePayload(input, rawCfg);
        controller.signal.throwIfAborted();

        task.submitting = true;
        const sub = await hordeClient.submitGeneration(baseUrl, apiKey, payload);
        task.promptId = sub.id;
        task.submitting = false;
        run('UPDATE comfy_jobs SET prompt_id=? WHERE id=?', sub.id, jobId);

        if (controller.signal.aborted) {
          throw controller.signal.reason || new Error('Stopped by user.');
        }

        const initStage = sub.kudos != null ? `Queued on AI Horde (~${Math.round(sub.kudos)} kudos)` : 'Queued on AI Horde';
        run(
          'UPDATE comfy_jobs SET stage=?, updated_at=? WHERE id=?',
          initStage,
          Date.now(),
          jobId,
        );
        settleSubmitted({ ok: true, promptId: sub.id, kudos: sub.kudos, warnings: sub.warnings });
        changed(jobRow.chat || '');

        let lastEmit = 0;
        const result = await hordeClient.waitForGeneration(baseUrl, sub.id, controller.signal, (prog) => {
          const now = Date.now();
          run(
            'UPDATE comfy_jobs SET stage=?, progress=?, updated_at=? WHERE id=?',
            prog.stage || 'Running',
            prog.percent ?? null,
            now,
            jobId,
          );
          if (now - lastEmit > 250) {
            lastEmit = now;
            changed(jobRow.chat || '', 'comfy', {
              jobId,
              backend: 'horde',
              status: 'running',
              stage: prog.stage || 'Running',
              progress: prog.percent ?? null,
            });
          }
        }, apiKey);
        controller.signal.throwIfAborted();

        const gens = Array.isArray(result?.generations) ? result.generations : [];
        if (!gens.length) {
          const err = Error('AI Horde finished without returning any images.');
          err.diagnostic = { stage: 'download_output', errorCode: 'no_output' };
          throw err;
        }

        const promptText = String(applied.prompt || jobRow.prompt_text || '');
        const resolvedModels = new Set();
        const resolvedWorkers = new Set();

        for (let i = 0; i < gens.length; i++) {
          controller.signal.throwIfAborted();
          const downloaded = await hordeClient.downloadGeneration(gens[i], i);
          controller.signal.throwIfAborted();
          const assetId = uid();
          const ext = extFor(downloaded.mime, downloaded.filename);
          const filename = assetId + ext;
          saveBlob(filename, downloaded.bytes);
          ensureThumb(assetId, downloaded.bytes, downloaded.mime);
          if (downloaded.model) resolvedModels.add(downloaded.model);
          if (downloaded.workerName) resolvedWorkers.add(downloaded.workerName);
          const assetParams = {
            ...applied,
            backend: 'horde',
            ...(downloaded.seed ? { seed: downloaded.seed } : {}),
            ...(downloaded.model ? { model: downloaded.model } : {}),
            ...(downloaded.workerName ? { worker: downloaded.workerName } : {}),
            ...(downloaded.censored ? { censored: true } : {}),
            ...(typeof result.kudos === 'number' ? { kudos: result.kudos } : {}),
            ...(downloaded.genMetadata?.length ? { genMetadata: downloaded.genMetadata } : {}),
          };
          const now = Date.now();
          transaction(() => {
            run(
              `INSERT INTO media_assets(id, room, shared_global, kind, mime, filename, size_bytes, prompt, workflow_id, workflow_name, params_json, job_id, chat_id, turn_id, created_at)
               VALUES(?,?,0,'image',?,?,?,?,?,?,?,?,?,?,?)`,
              assetId,
              jobRow.room,
              downloaded.mime,
              filename,
              downloaded.bytes.length,
              promptText.slice(0, 4000),
              'horde',
              downloaded.model || jobRow.workflow_name || 'AI Horde',
              JSON.stringify(assetParams),
              jobId,
              jobRow.chat || null,
              jobRow.turn || null,
              now,
            );
            run(
              "UPDATE comfy_jobs SET media_ids_json=json_insert(media_ids_json, '$[#]', ?), updated_at=? WHERE id=?",
              assetId,
              now,
              jobId,
            );
          });
        }

        const finalValues = {
          ...applied,
          ...(typeof result.kudos === 'number' ? { kudos: result.kudos } : {}),
          ...(resolvedModels.size ? { resolvedModel: [...resolvedModels][0] } : {}),
          ...(resolvedWorkers.size ? { worker: [...resolvedWorkers][0] } : {}),
        };
        const wfName = [...resolvedModels][0] || jobRow.workflow_name || 'AI Horde';
        run(
          "UPDATE comfy_jobs SET status='done', stage='Completed', progress=100, workflow_name=?, values_json=?, updated_at=? WHERE id=?",
          wfName,
          JSON.stringify(finalValues),
          Date.now(),
          jobId,
        );

        const wpOpt = one('SELECT set_wallpaper FROM comfy_job_options WHERE job=?', jobId)?.set_wallpaper;
        if (wpOpt) {
          const mediaIds = JSON.parse(one('SELECT media_ids_json FROM comfy_jobs WHERE id=?', jobId).media_ids_json);
          const firstImg = mediaIds.map((mid) => readMedia(mid)).find((m) => m?.asset.kind === 'image');
          if (firstImg) {
            const views = wpOpt === 'both' ? ['desktop', 'mobile'] : [wpOpt];
            for (const view of views) {
              if (view === 'desktop' || view === 'mobile') {
                applyWallpaper(jobRow.room, view, firstImg.asset.mime, firstImg.bytes);
              }
            }
          }
        }
      } catch (e) {
        const aborted = controller.signal.aborted;
        let cancelConfirmed = true;
        if (aborted && task.promptId) {
          const cancelled = await hordeClient.cancelGeneration(baseUrl, task.promptId, apiKey);
          cancelConfirmed = cancelled.ok;
        }
        const uncertain = aborted && (task.submitting || (task.promptId && !cancelConfirmed));
        const msg = uncertain
          ? 'Could not confirm cancellation with AI Horde.'
          : aborted
            ? null
            : sanitizeHordeError(e, apiKey);
        settleSubmitted({ ok: false, error: msg || 'Stopped.' });
        const finalStatus = uncertain ? 'interrupted' : aborted ? 'stopped' : 'failed';
        run(
          'UPDATE comfy_jobs SET status=?, stage=?, error=?, updated_at=? WHERE id=?',
          finalStatus,
          uncertain ? 'Cancellation unconfirmed' : aborted ? 'Stopped' : 'Failed',
          msg,
          Date.now(),
          jobId,
        );
        if (finalStatus === 'failed' || finalStatus === 'interrupted') {
          onJobFailed(
            jobId,
            e?.diagnostic || {
              stage: finalStatus === 'interrupted' ? 'interrupted' : 'unknown',
              errorCode: finalStatus === 'interrupted' ? 'interrupted' : 'unknown_error',
              message: sanitizeHordeError(e, apiKey),
            },
          );
        }
      } finally {
        settleSubmitted({ ok: false, error: 'Job finished.' });
        liveJobs.delete(jobId);
        changed(jobRow.chat || '');
      }
    })();

    return formatJob(one('SELECT * FROM comfy_jobs WHERE id=?', jobId));
  }

  function createHordeJob({
    room,
    values = {},
    preset,
    chat = null,
    turn = null,
    awaitApproval = false,
    setWallpaper = null,
  }) {
    ensure(one('SELECT id FROM rooms WHERE id=?', room), 'Room not found.');
    const rawCfg = getHordeRawConfig();
    ensure(rawCfg.enabled, 'Enable AI Horde in Media Studio first.');

    let mergedValues = {};
    if (preset) {
      const found = listHordePresets().find((p) => p.name.toLowerCase() === String(preset).toLowerCase());
      if (found?.values) mergedValues = { ...found.values };
    }
    mergedValues = { ...mergedValues, ...(values || {}) };
    delete mergedValues.sourceImageBase64;
    delete mergedValues.sourceMaskBase64;
    if (mergedValues.sourceImage) {
      resolveHordeSourceImage(room, mergedValues.sourceImage);
    }

    // Validate payload synchronously so bad parameters fail immediately
    const { applied } = buildHordePayload(mergedValues, rawCfg);
    const promptText = String(applied.prompt || '').slice(0, 4000);
    const modelLabel = String(applied.model || rawCfg.defaultModel || 'AI Horde').trim();

    const id = uid();
    const now = Date.now();
    run(
      `INSERT INTO comfy_jobs(id, room, chat, turn, workflow_id, workflow_name, status, prompt_id, stage, progress, prompt_text, values_json, raw_overrides_json, media_ids_json, error, created_at, updated_at, backend)
       VALUES(?,?,?,?,'horde',?,?,NULL,?,NULL,?,?,?,'[]',NULL,?,?,'horde')`,
      id,
      room,
      chat,
      turn,
      modelLabel,
      awaitApproval ? 'awaiting_approval' : 'queued',
      awaitApproval ? 'Waiting for approval' : 'Queued',
      promptText,
      JSON.stringify(mergedValues),
      '{}',
      now,
      now,
    );
    if (setWallpaper && ['both', 'desktop', 'mobile'].includes(setWallpaper)) {
      run('INSERT OR REPLACE INTO comfy_job_options VALUES(?,?)', id, setWallpaper);
    }

    if (awaitApproval) {
      changed(chat || '');
      return formatJob(one('SELECT * FROM comfy_jobs WHERE id=?', id));
    }
    return startHordeJobExecution(id);
  }

  function approveJob(id) {
    const row = ensure(one('SELECT * FROM comfy_jobs WHERE id=?', id), 'Job not found.');
    ensure(row.status === 'awaiting_approval', 'This job is not waiting for approval.');
    if (row.turn) ensure(!isPaused(), 'Media Studio is paused.');
    return row.backend === 'horde' ? startHordeJobExecution(id) : startJobExecution(id);
  }

  function dismissJob(id) {
    const row = ensure(one('SELECT * FROM comfy_jobs WHERE id=?', id), 'Job not found.');
    ensure(row.status === 'awaiting_approval', 'This job is not waiting for approval.');
    run(
      "UPDATE comfy_jobs SET status='dismissed', stage='Dismissed', updated_at=? WHERE id=?",
      Date.now(),
      id,
    );
    changed(row.chat || '');
    return formatJob(one('SELECT * FROM comfy_jobs WHERE id=?', id));
  }

  async function stopJob(id) {
    const targets = id ? [liveJobs.get(id)].filter(Boolean) : [...liveJobs.values()];
    for (const task of targets) {
      task.controller.abort(new Error('Stopped by user.'));
    }
    await Promise.all(targets.map((t) => t.done.catch(() => {})));
    if (id) {
      const row = one('SELECT * FROM comfy_jobs WHERE id=?', id);
      if (row && row.status === 'awaiting_approval') dismissJob(id);
    }
    return { stopped: targets.length };
  }

  async function awaitJobSubmission(id) {
    const task = liveJobs.get(id);
    if (!task?.submitted) {
      const row = one('SELECT status, prompt_id, error FROM comfy_jobs WHERE id=?', id);
      if (!row) return { ok: false, error: 'Job not found.' };
      if (row.status === 'failed') return { ok: false, error: row.error || 'ComfyUI rejected workflow.' };
      return { ok: true, promptId: row.prompt_id || null };
    }
    return task.submitted;
  }

  async function awaitJobCompletion(id, signal) {
    const task = liveJobs.get(id);
    if (task?.done) {
      if (signal) {
        signal.throwIfAborted();
        await new Promise((resolve, reject) => {
          const onAbort = () => reject(signal.reason || new DOMException('Aborted', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
          task.done.then(
            () => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            },
            (err) => {
              signal.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        });
      } else {
        await task.done;
      }
    }
    const row = one('SELECT * FROM comfy_jobs WHERE id=?', id);
    if (!row) return { ok: false, status: 'failed', error: 'Job not found.', media: [] };
    const job = formatJob(row);
    const items = job.mediaIds
      .map((mid) => one('SELECT id, kind, mime FROM media_assets WHERE id=?', mid))
      .filter(Boolean)
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        mime: a.mime,
        url: '/api/media?id=' + encodeURIComponent(a.id),
      }));
    return {
      ok: job.status === 'done',
      status: job.status,
      error: job.error || null,
      media: items,
    };
  }

  function onChatDeleted(chatId) {
    run('UPDATE comfy_jobs SET chat=NULL, turn=NULL WHERE chat=?', chatId);
    run('UPDATE media_assets SET chat_id=NULL, turn_id=NULL WHERE chat_id=?', chatId);
  }

  return {
    getConfig,
    setConfig,
    status,
    isComfyReady,
    isHordeReady,
    isReady,
    getHordeConfig,
    setHordeConfig,
    setActiveBackend,
    hordeStatus,
    listHordeModels,
    listHordeStyles,
    listHordePresets,
    saveHordePreset,
    deleteHordePreset,
    saveHordeStudioDraft,
    createHordeJob,
    getStabilityMatrix,
    setStabilityMatrixPath,
    syncStabilityMatrixWorkflows,
    searchModels,
    grant,
    grants,
    setGrant,
    listWorkflows,
    inspectWorkflow,
    importWorkflow,
    syncFromComfy,
    configureWorkflow,
    deleteWorkflow,
    listMedia,
    gallery,
    listRoomMedia,
    listStudioDrafts,
    saveStudioDraft,
    clearStudioDraft,
    readMedia,
    openMedia,
    saveUploadedMedia,
    shareMedia,
    deleteMedia,
    listJobs,
    jobsForChat,
    createJob,
    approveJob,
    dismissJob,
    stopJob,
    awaitJobSubmission,
    awaitJobCompletion,
    onChatDeleted,
    hasRunning: () => liveJobs.size > 0,
    close: async () => {
      await stopJob();
    },
  };
}
