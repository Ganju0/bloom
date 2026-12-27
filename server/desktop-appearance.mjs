import { createHash, randomUUID as uid } from 'node:crypto';
import { decorationBindings } from './values.mjs';
import { desktopMaterials, mergeThemes, mergeSurfaces } from './desktop-surfaces.mjs';
import { validateThemeCSS } from './theme-css.mjs';

export const desktopAppearanceSchema = `
CREATE TABLE IF NOT EXISTS desktop_appearances (
  scope_type TEXT NOT NULL CHECK(scope_type IN ('global','room','chat')),
  scope_id TEXT NOT NULL,
  room TEXT REFERENCES rooms ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  revision TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (scope_type, scope_id)
);
CREATE INDEX IF NOT EXISTS desktop_appearances_room ON desktop_appearances(room);

CREATE TABLE IF NOT EXISTS desktop_visibility (
  scope_type TEXT NOT NULL CHECK(scope_type IN ('room','chat')),
  scope_id TEXT NOT NULL,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  hidden TEXT NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY (scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS scoped_wallpapers (
  scope_type TEXT NOT NULL CHECK(scope_type IN ('global','chat')),
  scope_id TEXT NOT NULL,
  room TEXT REFERENCES rooms ON DELETE CASCADE,
  view TEXT NOT NULL CHECK(view IN ('desktop','mobile')),
  revision TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (scope_type, scope_id, view)
);
CREATE INDEX IF NOT EXISTS scoped_wallpapers_room ON scoped_wallpapers(room);

CREATE TABLE IF NOT EXISTS desktop_decorations (
  scope_type TEXT NOT NULL CHECK(scope_type IN ('room','chat')),
  scope_id TEXT NOT NULL,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  revision TEXT NOT NULL,
  html TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (scope_type, scope_id)
);
CREATE INDEX IF NOT EXISTS desktop_decorations_room ON desktop_decorations(room);

CREATE TABLE IF NOT EXISTS desktop_blobs (
  hash TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS desktop_history (
  id TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK(scope_type IN ('room','chat')),
  scope_id TEXT NOT NULL,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  actor TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK(actor_kind IN ('user','ai')),
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  chat_turn TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS desktop_history_room ON desktop_history(room, created DESC);
CREATE INDEX IF NOT EXISTS desktop_history_scope ON desktop_history(scope_type, scope_id, created DESC);

CREATE TABLE IF NOT EXISTS desktop_configs (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'chat',
  look_json TEXT NOT NULL DEFAULT '{}',
  theme_json TEXT NOT NULL DEFAULT '{}',
  windows_json TEXT NOT NULL DEFAULT '[]',
  decoration_html TEXT,
  wallpapers_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (room, name)
);
CREATE INDEX IF NOT EXISTS desktop_configs_room ON desktop_configs(room, updated_at DESC);
`;

export const DESKTOP_PRESETS = {
  catppuccin: {
    look: { accent: '#cba6f7', autoTint: false },
    theme: { surface: '#1e1e2e', popup: '#181825', menuOpacity: 90, popOpacity: 94, menuBlur: 22, popBlur: 24 },
  },
  gruvbox: {
    look: { accent: '#fabd2f', autoTint: false },
    theme: { surface: '#282828', popup: '#1d2021', menuOpacity: 92, popOpacity: 95, menuBlur: 20, popBlur: 22 },
  },
  nord: {
    look: { accent: '#88c0d0', autoTint: false },
    theme: { surface: '#2e3440', popup: '#242933', menuOpacity: 90, popOpacity: 94, menuBlur: 22, popBlur: 24 },
  },
  dracula: {
    look: { accent: '#bd93f9', autoTint: false },
    theme: { surface: '#282a36', popup: '#1e1f29', menuOpacity: 90, popOpacity: 94, menuBlur: 22, popBlur: 24 },
  },
  'tokyo-night': {
    look: { accent: '#7aa2f7', autoTint: false },
    theme: { surface: '#1a1b26', popup: '#16161e', menuOpacity: 90, popOpacity: 94, menuBlur: 22, popBlur: 24 },
  },
  'one-dark': {
    look: { accent: '#61afef', autoTint: false },
    theme: { surface: '#282c34', popup: '#21252b', menuOpacity: 91, popOpacity: 95, menuBlur: 20, popBlur: 22 },
  },
  solarized: {
    look: { accent: '#2aa198', autoTint: false },
    theme: { surface: '#073642', popup: '#002b36', menuOpacity: 92, popOpacity: 95, menuBlur: 20, popBlur: 22 },
  },
  auto: {
    look: { autoTint: true, adaptive: true, scene: '' },
    theme: { surface: '', popup: '', css: '', menuOpacity: 89, popOpacity: 94, menuBlur: 22, popBlur: 24 },
  },
};

const clamp = (n, min, max) => Math.max(min, Math.min(max, Math.round(n)));
const validHex = (v) => v === '' || /^#[0-9a-f]{6}$/i.test(v);
const SCENES = new Set(['', 'vignette', 'hearth', 'paper', 'crt']);
const FITS = new Set(['', 'cover', 'contain']);
const MAX_DECORATION_BYTES = 128 * 1024;
const MAX_HTML_WALLPAPER_BYTES = 256 * 1024;

function sanitizeFrame(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const out = {};
  if (Number.isFinite(Number(raw.x))) out.x = clamp(Number(raw.x), 0, 100);
  if (Number.isFinite(Number(raw.y))) out.y = clamp(Number(raw.y), 0, 100);
  if (Number.isFinite(Number(raw.zoom))) out.zoom = clamp(Number(raw.zoom), 100, 250);
  if (typeof raw.fit === 'string' && FITS.has(raw.fit)) out.fit = raw.fit;
  return Object.keys(out).length ? out : undefined;
}

function sanitizeLook(raw, base = {}) {
  if (!raw || typeof raw !== 'object') return base;
  /** @type {Record<string, unknown>} */
  const next = { ...base };
  const numRanges = {
    opacity: [0, 100],
    mobile: [0, 100],
    blur: [0, 42],
    bubble: [0, 100],
    frost: [0, 42],
    size: [11, 24],
    x: [0, 100],
    y: [0, 100],
    zoom: [100, 250],
    sceneStrength: [0, 100],
  };
  for (const [k, [min, max]] of Object.entries(numRanges)) {
    if (raw[k] !== undefined && Number.isFinite(Number(raw[k]))) {
      next[k] = clamp(Number(raw[k]), min, max);
    }
  }
  for (const k of ['autoTint', 'adaptive', 'cards', 'icons']) {
    if (typeof raw[k] === 'boolean') next[k] = raw[k];
  }
  if (typeof raw.accent === 'string' && validHex(raw.accent.trim())) {
    const hex = raw.accent.trim();
    if (hex) next.accent = hex;
  }
  if (typeof raw.font === 'string') {
    next.font = raw.font.trim().slice(0, 120);
  }
  if (typeof raw.scene === 'string' && SCENES.has(raw.scene)) {
    next.scene = raw.scene;
  }
  if (typeof raw.fit === 'string' && FITS.has(raw.fit)) {
    next.fit = raw.fit;
  }
  if (raw.frames && typeof raw.frames === 'object') {
    const mergedFrames = { ...(base.frames || {}) };
    for (const view of ['desktop', 'mobile']) {
      if (raw.frames[view] === null) {
        delete mergedFrames[view];
      } else if (raw.frames[view] !== undefined) {
        const clean = sanitizeFrame({ ...(mergedFrames[view] || {}), ...raw.frames[view] });
        if (clean) mergedFrames[view] = clean;
      }
    }
    if (Object.keys(mergedFrames).length) next.frames = mergedFrames;
    else delete next.frames;
  }
  return next;
}

function sanitizeTheme(raw, base = {}) {
  if (!raw || typeof raw !== 'object') return base;
  /** @type {Record<string, unknown>} */
  const next = { ...base };
  // Omission preserves an override. Null clears only this layer's material.
  const surfaces = raw.surfaces && typeof raw.surfaces === 'object' ? raw.surfaces : {};
  for (const style of [raw, ...Object.values(surfaces)]) {
    if (style?.material != null && !desktopMaterials.includes(style.material)) {
      throw Error('Choose a desktop style (' + desktopMaterials.join(', ') + ').');
    }
  }
  if (raw.material === null) delete next.material;
  else if (raw.material !== undefined) next.material = raw.material;
  // An empty sheet masks inherited rules. Clearing the field resumes inheritance.
  if (raw.css === null) delete next.css;
  else if (raw.css !== undefined) next.css = validateThemeCSS(raw.css);
  for (const k of ['surface', 'popup']) {
    if (typeof raw[k] === 'string' && validHex(raw[k].trim())) {
      next[k] = raw[k].trim();
    }
  }
  const numRanges = {
    menuOpacity: [0, 100],
    popOpacity: [0, 100],
    menuBlur: [0, 42],
    popBlur: [0, 42],
  };
  for (const [k, [min, max]] of Object.entries(numRanges)) {
    if (raw[k] !== undefined && Number.isFinite(Number(raw[k]))) {
      next[k] = clamp(Number(raw[k]), min, max);
    }
  }
  const merged = mergeSurfaces(base.surfaces, surfaces);
  if (Object.keys(merged).length) next.surfaces = merged;
  else delete next.surfaces;
  return next;
}

function cleanSummary(text, fallback) {
  const s = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  return s || fallback;
}

export function desktopAppearances({ one, all, run, getRoom, getChat, ensure }) {
  function resolveTarget(p) {
    const scopeType = p.scope || 'room';
    ensure(['global', 'room', 'chat'].includes(scopeType), 'Unknown desktop scope.');
    if (scopeType === 'global') {
      return { scopeType: 'global', scopeId: 'bloom', roomId: null };
    }
    const room = getRoom(p.room);
    ensure(!one('SELECT 1 FROM room_trash WHERE room=?', room.id), 'Restore this character from Trash first.');
    if (scopeType === 'room') {
      return { scopeType: 'room', scopeId: room.id, roomId: room.id };
    }
    const chat = getChat(p.chat);
    ensure(chat.room === room.id, 'Choose a chat from this room.');
    return { scopeType: 'chat', scopeId: chat.id, roomId: room.id };
  }

  function checkRevision(existing, expectedRevision) {
    if (expectedRevision === undefined) return;
    const current = existing?.revision || 'initial';
    ensure(
      current === expectedRevision,
      'Desktop appearance changed on another device. Reload the latest settings before saving.',
    );
  }

  function storeBlob(mime, bytes) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const hash = createHash('sha256').update(String(mime || '')).update('\0').update(buf).digest('hex');
    run('INSERT OR IGNORE INTO desktop_blobs(hash,mime,bytes) VALUES(?,?,?)', hash, mime, buf);
    return { hash, mime };
  }

  function loadBlob(hash) {
    return one('SELECT mime,bytes FROM desktop_blobs WHERE hash=?', hash);
  }

  function captureSnapshot(scopeType, scopeId, roomId) {
    if (scopeType === 'global') return null;
    const appear = one(
      'SELECT data FROM desktop_appearances WHERE scope_type=? AND scope_id=?',
      scopeType,
      scopeId,
    );
    const data = appear ? JSON.parse(appear.data || '{}') : {};
    const wallpapers = {};
    for (const view of ['desktop', 'mobile']) {
      const row =
        scopeType === 'room'
          ? one('SELECT mime,bytes FROM wallpapers WHERE room=? AND view=?', roomId, view)
          : one(
              'SELECT mime,bytes FROM scoped_wallpapers WHERE scope_type=? AND scope_id=? AND view=?',
              scopeType,
              scopeId,
              view,
            );
      if (row) {
        wallpapers[view] = storeBlob(row.mime, row.bytes);
      }
    }
    const deco = one(
      'SELECT html FROM desktop_decorations WHERE scope_type=? AND scope_id=?',
      scopeType,
      scopeId,
    );
    const decoration = deco ? storeBlob('text/html', Buffer.from(deco.html, 'utf8')) : null;
    return { data, wallpapers, decoration };
  }

  function applySnapshot(scopeType, scopeId, roomId, snap) {
    const now = Date.now();
    const data = snap?.data && typeof snap.data === 'object' ? snap.data : {};
    const revision = Object.keys(data).length ? uid() : 'initial';
    if (Object.keys(data).length) {
      run(
        'INSERT OR REPLACE INTO desktop_appearances(scope_type,scope_id,room,data,revision,updated) VALUES(?,?,?,?,?,?)',
        scopeType,
        scopeId,
        roomId,
        JSON.stringify(data),
        revision,
        now,
      );
    } else {
      run('DELETE FROM desktop_appearances WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
    }

    const walls = snap?.wallpapers && typeof snap.wallpapers === 'object' ? snap.wallpapers : {};
    for (const view of ['desktop', 'mobile']) {
      const ref = walls[view];
      const blob = ref?.hash ? loadBlob(ref.hash) : null;
      if (scopeType === 'room') {
        if (blob) {
          run(
            'INSERT OR REPLACE INTO wallpapers(room,view,revision,mime,bytes) VALUES(?,?,?,?,?)',
            roomId,
            view,
            uid(),
            blob.mime,
            blob.bytes,
          );
        } else {
          run('DELETE FROM wallpapers WHERE room=? AND view=?', roomId, view);
        }
      } else {
        if (blob) {
          run(
            'INSERT OR REPLACE INTO scoped_wallpapers(scope_type,scope_id,room,view,revision,mime,bytes) VALUES(?,?,?,?,?,?,?)',
            scopeType,
            scopeId,
            roomId,
            view,
            uid(),
            blob.mime,
            blob.bytes,
          );
        } else {
          run(
            'DELETE FROM scoped_wallpapers WHERE scope_type=? AND scope_id=? AND view=?',
            scopeType,
            scopeId,
            view,
          );
        }
      }
    }

    const decoBlob = snap?.decoration?.hash ? loadBlob(snap.decoration.hash) : null;
    if (decoBlob) {
      run(
        'INSERT OR REPLACE INTO desktop_decorations(scope_type,scope_id,room,revision,html,updated) VALUES(?,?,?,?,?,?)',
        scopeType,
        scopeId,
        roomId,
        uid(),
        Buffer.from(decoBlob.bytes).toString('utf8'),
        now,
      );
    } else {
      run('DELETE FROM desktop_decorations WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
    }
    return revision;
  }

  // Group creation runs in a transaction. Reuse immutable blobs, but mint new
  // revisions and keep the room fallback distinct from the selected chat.
  function cloneAppearance(sourceRoom, sourceChat, room, chat) {
    resolveTarget({ scope: 'chat', room: sourceRoom, chat: sourceChat });
    resolveTarget({ scope: 'chat', room, chat });
    run(
      `INSERT INTO openbloom(room,source,style,desktop,mobile,live)
       SELECT ?,?,style,desktop,mobile,live FROM openbloom WHERE room=?`,
      room, 'clone:' + room, sourceRoom,
    );
    applySnapshot('room', room, room, captureSnapshot('room', sourceRoom, sourceRoom));
    applySnapshot('chat', chat, room, captureSnapshot('chat', sourceChat, sourceRoom));
  }

  function recordHistory({
    scopeType,
    scopeId,
    roomId,
    actor = 'You',
    actorKind = 'user',
    action = 'style',
    summary = 'Updated desktop',
    before,
    after,
    chatTurn = null,
  }) {
    if (scopeType === 'global' || !roomId || !before || !after) return null;
    const beforeJson = JSON.stringify(before);
    const afterJson = JSON.stringify(after);
    if (beforeJson === afterJson) return null;
    const now = Date.now();
    // Coalesce rapid manual slider drags on the same scope within 2 seconds.
    if (actorKind === 'user' && action === 'style') {
      const latest = one(
        `SELECT id,actor_kind,action,created FROM desktop_history
         WHERE scope_type=? AND scope_id=? ORDER BY created DESC, rowid DESC LIMIT 1`,
        scopeType,
        scopeId,
      );
      if (latest && latest.actor_kind === 'user' && latest.action === 'style' && now - latest.created < 2000) {
        run(
          'UPDATE desktop_history SET summary=?, after_json=?, created=? WHERE id=?',
          cleanSummary(summary, 'Updated desktop'),
          afterJson,
          now,
          latest.id,
        );
        return latest.id;
      }
    }
    const id = uid();
    run(
      `INSERT INTO desktop_history(id,scope_type,scope_id,room,actor,actor_kind,action,summary,before_json,after_json,chat_turn,created)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      scopeType,
      scopeId,
      roomId,
      String(actor || (actorKind === 'ai' ? 'Assistant' : 'You')).slice(0, 80),
      actorKind,
      action,
      cleanSummary(summary, 'Updated desktop'),
      beforeJson,
      afterJson,
      chatTurn,
      now,
    );
    return id;
  }

  function save(p, meta = {}) {
    const { scopeType, scopeId, roomId } = resolveTarget(p);
    const existing = one(
      'SELECT data,revision FROM desktop_appearances WHERE scope_type=? AND scope_id=?',
      scopeType,
      scopeId,
    );
    checkRevision(existing, p.expectedRevision);
    const prev = existing ? JSON.parse(existing.data || '{}') : {};
    // Reusing a style (including its Undo) leaves the current artwork,
    // framing, reading preferences and windows completely untouched.
    const palette = ['accent', 'autoTint'];
    const capture = data => meta.styleOnly
      ? { styleOnly: { look: pickKeys(data.look, palette), theme: data.theme || null } }
      : captureSnapshot(scopeType, scopeId, roomId);
    const before = capture(prev);
    const nextData = {};
    let look = p.look === null
      ? undefined
      : p.look !== undefined
        ? sanitizeLook(p.look, p.replace ? {} : prev.look || {})
        : prev.look;
    if (meta.styleOnly) {
      const keep = { ...prev.look };
      for (const key of palette) delete keep[key];
      look = { ...keep, ...pickKeys(look, palette) };
    }
    const theme = p.theme === null
      ? undefined
      : p.theme !== undefined
        ? sanitizeTheme(p.theme, p.replace ? {} : prev.theme || {})
        : prev.theme;
    if (look && Object.keys(look).length) nextData.look = look;
    if (theme && Object.keys(theme).length) nextData.theme = theme;

    const revision = uid();
    const updated = Date.now();
    if (!Object.keys(nextData).length) {
      run('DELETE FROM desktop_appearances WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
      const after = capture(nextData);
      const historyId = recordHistory({
        scopeType,
        scopeId,
        roomId,
        actor: meta.actor || 'You',
        actorKind: meta.actorKind || 'user',
        action: meta.action || 'style',
        summary: meta.summary || 'Updated appearance',
        before,
        after,
        chatTurn: meta.chatTurn || null,
      });
      return { scopeType, scopeId, data: {}, revision: 'initial', updated, historyId };
    }
    run(
      'INSERT OR REPLACE INTO desktop_appearances(scope_type,scope_id,room,data,revision,updated) VALUES(?,?,?,?,?,?)',
      scopeType,
      scopeId,
      roomId,
      JSON.stringify(nextData),
      revision,
      updated,
    );
    const after = capture(nextData);
    const historyId = recordHistory({
      scopeType,
      scopeId,
      roomId,
      actor: meta.actor || 'You',
      actorKind: meta.actorKind || 'user',
      action: meta.action || 'style',
      summary: meta.summary || 'Updated appearance',
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    return { scopeType, scopeId, data: nextData, revision, updated, historyId };
  }

  function reset(p, meta = {}) {
    const { scopeType, scopeId, roomId } = resolveTarget(p);
    const existing = one(
      'SELECT revision FROM desktop_appearances WHERE scope_type=? AND scope_id=?',
      scopeType,
      scopeId,
    );
    checkRevision(existing, p.expectedRevision);
    const before = captureSnapshot(scopeType, scopeId, roomId);
    run('DELETE FROM desktop_appearances WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
    if (scopeType !== 'global') {
      run('DELETE FROM desktop_decorations WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
    }
    if (p.includeWallpaper !== false) {
      if (scopeType === 'room') {
        run('DELETE FROM wallpapers WHERE room=?', roomId);
      } else {
        run('DELETE FROM scoped_wallpapers WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
      }
    }
    const after = captureSnapshot(scopeType, scopeId, roomId);
    const historyId = recordHistory({
      scopeType,
      scopeId,
      roomId,
      actor: meta.actor || 'You',
      actorKind: meta.actorKind || 'user',
      action: 'reset',
      summary: meta.summary || (scopeType === 'chat' ? 'Returned chat to room default' : 'Reset room desktop'),
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    return { scopeType, scopeId, revision: 'initial', historyId };
  }

  function setScopedWallpaper({ scopeType, scopeId, roomId, view, mime, bytes }, meta = {}) {
    ensure(['desktop', 'mobile'].includes(view), 'Unknown display.');
    ensure(scopeType === 'chat', 'Wallpapers can only be scoped to a room or chat.');
    const before = captureSnapshot(scopeType, scopeId, roomId);
    let out;
    if (bytes === null) {
      run(
        'DELETE FROM scoped_wallpapers WHERE scope_type=? AND scope_id=? AND view=?',
        scopeType,
        scopeId,
        view,
      );
      out = { cleared: true };
    } else {
      const revision = uid();
      run(
        'INSERT OR REPLACE INTO scoped_wallpapers(scope_type,scope_id,room,view,revision,mime,bytes) VALUES(?,?,?,?,?,?,?)',
        scopeType,
        scopeId,
        roomId,
        view,
        revision,
        mime,
        bytes,
      );
      out = { revision };
    }
    const after = captureSnapshot(scopeType, scopeId, roomId);
    const historyId = recordHistory({
      scopeType,
      scopeId,
      roomId,
      actor: meta.actor || 'You',
      actorKind: meta.actorKind || 'user',
      action: 'wallpaper',
      summary: meta.summary || (bytes === null ? `Reset ${view} wallpaper` : `Updated ${view} wallpaper`),
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    return { ...out, historyId };
  }

  function setRoomWallpaper({ roomId, views, mime, bytes }, meta = {}) {
    const before = captureSnapshot('room', roomId, roomId);
    let lastRev = null;
    for (const view of views) {
      ensure(['desktop', 'mobile'].includes(view), 'Unknown display.');
      if (bytes === null) {
        run('DELETE FROM wallpapers WHERE room=? AND view=?', roomId, view);
      } else {
        lastRev = uid();
        run('INSERT OR REPLACE INTO wallpapers(room,view,revision,mime,bytes) VALUES(?,?,?,?,?)', roomId, view, lastRev, mime, bytes);
      }
    }
    const after = captureSnapshot('room', roomId, roomId);
    const historyId = recordHistory({
      scopeType: 'room',
      scopeId: roomId,
      roomId,
      actor: meta.actor || 'You',
      actorKind: meta.actorKind || 'user',
      action: 'wallpaper',
      summary: meta.summary || (bytes === null ? 'Reset room wallpaper' : 'Updated room wallpaper'),
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    return { revision: lastRev, cleared: bytes === null, historyId };
  }

  function setChatWallpapers({ chatId, roomId, views, mime, bytes }, meta = {}) {
    const before = captureSnapshot('chat', chatId, roomId);
    let lastRev = null;
    for (const view of views) {
      ensure(['desktop', 'mobile'].includes(view), 'Unknown display.');
      if (bytes === null) {
        run("DELETE FROM scoped_wallpapers WHERE scope_type='chat' AND scope_id=? AND view=?", chatId, view);
      } else {
        lastRev = uid();
        run(
          'INSERT OR REPLACE INTO scoped_wallpapers(scope_type,scope_id,room,view,revision,mime,bytes) VALUES(?,?,?,?,?,?,?)',
          'chat',
          chatId,
          roomId,
          view,
          lastRev,
          mime,
          bytes,
        );
      }
    }
    const after = captureSnapshot('chat', chatId, roomId);
    const historyId = recordHistory({
      scopeType: 'chat',
      scopeId: chatId,
      roomId,
      actor: meta.actor || 'You',
      actorKind: meta.actorKind || 'user',
      action: 'wallpaper',
      summary: meta.summary || (bytes === null ? 'Reset chat wallpaper' : 'Updated chat wallpaper'),
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    return { revision: lastRev, cleared: bytes === null, historyId };
  }

  function readScopedWallpaper(scopeType, scopeId, roomId, view) {
    if (!['desktop', 'mobile'].includes(view)) return null;
    if (scopeType === 'chat') {
      if (!scopeId || !roomId) return null;
      const chat = one('SELECT room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', scopeId);
      if (!chat || chat.room !== roomId) return null;
      return one(
        "SELECT mime,bytes FROM scoped_wallpapers WHERE scope_type='chat' AND scope_id=? AND room=? AND view=?",
        scopeId,
        roomId,
        view,
      );
    }
    return null;
  }

  function validateHtml(html, maxBytes, label) {
    const text = String(html || '').trim();
    ensure(text.length > 0, `${label} HTML cannot be empty.`);
    ensure(Buffer.byteLength(text, 'utf8') <= maxBytes, `${label} HTML is too large (max ${Math.round(maxBytes / 1024)} KB).`);
    ensure(/<[a-z]/i.test(text), `${label} must contain HTML markup.`);
    return text;
  }

  function setDecoration(p, meta = {}) {
    const scope = p.scope || 'chat';
    ensure(scope === 'room' || scope === 'chat', 'Decorations can only be scoped to a room or chat.');
    const { scopeType, scopeId, roomId } = resolveTarget({ ...p, scope });
    const before = captureSnapshot(scopeType, scopeId, roomId);
    const clearing = p.html === null || p.html === undefined || String(p.html).trim() === '';
    let revision = null;
    if (clearing) {
      run('DELETE FROM desktop_decorations WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
    } else {
      const html = validateHtml(p.html, MAX_DECORATION_BYTES, 'Decoration');
      revision = uid();
      run(
        'INSERT OR REPLACE INTO desktop_decorations(scope_type,scope_id,room,revision,html,updated) VALUES(?,?,?,?,?,?)',
        scopeType,
        scopeId,
        roomId,
        revision,
        html,
        Date.now(),
      );
    }
    const after = captureSnapshot(scopeType, scopeId, roomId);
    const historyId = recordHistory({
      scopeType,
      scopeId,
      roomId,
      actor: meta.actor || 'You',
      actorKind: meta.actorKind || 'user',
      action: 'decoration',
      summary: meta.summary || (clearing ? 'Cleared decoration' : 'Updated decoration'),
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    return { scopeType, scopeId, revision, cleared: clearing, historyId };
  }

  function readDecoration(scopeType, scopeId, roomId) {
    if (!roomId) return null;
    if (scopeType === 'chat') {
      if (!scopeId) return null;
      const chat = one('SELECT room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', scopeId);
      if (!chat || chat.room !== roomId) return null;
      return one(
        "SELECT html,revision FROM desktop_decorations WHERE scope_type='chat' AND scope_id=? AND room=?",
        scopeId,
        roomId,
      );
    }
    if (scopeType === 'room') {
      return one(
        "SELECT html,revision FROM desktop_decorations WHERE scope_type='room' AND scope_id=? AND room=?",
        roomId,
        roomId,
      );
    }
    return null;
  }

  // Only metadata enters the normal prompt. Source is fetched explicitly by a scoped tool.
  function promptAccess(chat) {
    const active = one(
      `SELECT scope_type, html FROM desktop_decorations WHERE room=? AND
       ((scope_type='chat' AND scope_id=?) OR (scope_type='room' AND scope_id=?))
       ORDER BY scope_type='chat' DESC LIMIT 1`,
      chat.room, chat.id, chat.room,
    );
    // A reply can narrate an action that never happened. Check only this branch tip.
    const unwritten = active && chat.leaf && one(
      `SELECT j.target FROM jobs j WHERE j.chat=? AND j.target=? AND j.status='done'
       AND j.mode IN ('send','regen','guided','correct','retry')
       AND NOT EXISTS (SELECT 1 FROM app_activity a WHERE a.job=j.id AND a.tool='values_set')
       AND NOT EXISTS (SELECT 1 FROM app_activity a WHERE a.job=j.id AND a.tool IN ('desktop_update','desktop_config'))
       ORDER BY j.at DESC LIMIT 1`, chat.id, chat.leaf,
    );
    return {
      enabled: true,
      decorationScope: active?.scope_type,
      decorationBindings: decorationBindings(active?.html || ''),
      noUpdateTurn: unwritten?.target,
    };
  }

  function effectiveDecoration(scope, room, chat) {
    ensure(scope === 'chat' || scope === 'room', 'Choose chat or room decoration.');
    if (scope === 'chat') {
      const own = readDecoration('chat', chat, room);
      if (own) return { ...own, source: 'chat' };
    }
    const shared = readDecoration('room', room, room);
    return shared ? { ...shared, source: 'room' } : null;
  }

  function decorationPage(chat, scope, offset = 0) {
    const current = effectiveDecoration(scope, chat.room, chat.id);
    ensure(current, 'No decoration in that scope. Use desktop_update with decoration to create one.');
    const { html, revision, source } = current;
    ensure(Number.isSafeInteger(offset) && offset >= 0 && offset < html.length, 'Invalid decoration offset.');
    let end = Math.min(offset + 6144, html.length);
    if (end < html.length && /[\uD800-\uDBFF]/.test(html[end - 1])) end--;
    return { source, revision, html: html.slice(offset, end), ...(end < html.length && { nextOffset: end }) };
  }

  function patchDecoration(current, revision, edits) {
    ensure(current, 'No decoration to edit. Create one with desktop_update using decoration and omit decorationEdits and decorationRevision.');
    ensure(revision === current.revision, 'Decoration changed or revision missing. Read it again with desktop_read.');
    ensure(Array.isArray(edits) && edits.length > 0 && edits.length <= 32, 'Supply 1–32 decoration edits.');
    const { html } = current;
    const spans = edits.map(edit => {
      ensure(typeof edit?.find === 'string' && edit.find && typeof edit.replace === 'string',
        'Each edit needs nonempty find text and a replacement string.');
      const start = html.indexOf(edit.find);
      ensure(start >= 0 && start === html.lastIndexOf(edit.find),
        'Each find must match exactly once. Read the decoration and include enough surrounding markup.');
      return { start, end: start + edit.find.length, replace: edit.replace };
    }).sort((a,b) => a.start - b.start);
    let cursor = 0;
    let result = '';
    for (const span of spans) {
      ensure(span.start >= cursor, 'Decoration edits must not overlap.');
      result += html.slice(cursor, span.start) + span.replace;
      cursor = span.end;
    }
    result = validateHtml(result + html.slice(cursor), MAX_DECORATION_BYTES, 'Decoration');
    ensure(result !== html, 'The decoration is unchanged.');
    return result;
  }

  function listHistory(roomId, chatId = null, limit = 60) {
    const room = getRoom(roomId);
    const max = Math.max(1, Math.min(200, Number(limit) || 60));
    const rows = chatId
      ? all(
          `SELECT id,scope_type AS scopeType,scope_id AS scopeId,room,actor,actor_kind AS actorKind,action,summary,chat_turn AS chatTurn,created
           FROM desktop_history
           WHERE room=? AND (scope_type!='chat' OR scope_id NOT IN (SELECT chat FROM chat_trash)) AND (scope_type='room' OR (scope_type='chat' AND scope_id=?))
           ORDER BY created DESC, rowid DESC LIMIT ?`,
          room.id,
          chatId,
          max,
        )
      : all(
          `SELECT id,scope_type AS scopeType,scope_id AS scopeId,room,actor,actor_kind AS actorKind,action,summary,chat_turn AS chatTurn,created
           FROM desktop_history
           WHERE room=? AND (scope_type!='chat' OR scope_id NOT IN (SELECT chat FROM chat_trash))
           ORDER BY created DESC, rowid DESC LIMIT ?`,
          room.id,
          max,
        );
    return rows;
  }

  function undo(p) {
    const room = getRoom(p.room);
    ensure(!one('SELECT 1 FROM room_trash WHERE room=?', room.id), 'Restore this character from Trash first.');
    let row;
    if (p.entryId) {
      row = one('SELECT * FROM desktop_history WHERE id=? AND room=?', p.entryId, room.id);
      ensure(row, 'That desktop history version was not found in this room.');
      if (row.scope_type === 'chat' && p.chat) {
        ensure(row.scope_id === p.chat, 'Choose a desktop version from this chat.');
      }
    } else {
      const scopeType = p.scope || 'chat';
      ensure(scopeType === 'room' || scopeType === 'chat', 'Choose this chat or room default.');
      const scopeId = scopeType === 'room' ? room.id : getChat(p.chat).id;
      if (scopeType === 'chat') {
        ensure(getChat(scopeId).room === room.id, 'Choose a chat from this room.');
      }
      row = one(
        `SELECT * FROM desktop_history WHERE scope_type=? AND scope_id=? AND room=?
         ORDER BY created DESC, rowid DESC LIMIT 1`,
        scopeType,
        scopeId,
        room.id,
      );
      ensure(row, 'No desktop changes to undo yet.');
    }
    const mode = p.mode === 'restore' ? 'restore' : 'undo';
    const targetSnap = JSON.parse(mode === 'restore' ? row.after_json : row.before_json);
    if (Object.hasOwn(targetSnap, 'savedConfig')) return undoConfigSave(row, mode, targetSnap);
    if (targetSnap.styleOnly) {
      return save({
        room: room.id, scope: row.scope_type, chat: row.scope_id, replace: true, ...targetSnap.styleOnly,
      }, { styleOnly: true, action: mode, summary: mode === 'restore' ? 'Restored style' : 'Undid style' });
    }
    const currentBefore = captureSnapshot(row.scope_type, row.scope_id, room.id);
    if (Array.isArray(targetSnap.windows) && Array.isArray(p.currentWindows)) currentBefore.windows = sanitizeWindows(p.currentWindows);
    if (targetSnap.presentation && p.currentPresentation)
      currentBefore.presentation = presentationFor(room.id, p.currentPresentation);
    const revision = applySnapshot(row.scope_type, row.scope_id, room.id, targetSnap);
    const currentAfter = captureSnapshot(row.scope_type, row.scope_id, room.id);
    const restoredWindows = Array.isArray(targetSnap?.windows) ? sanitizeWindows(targetSnap.windows) : undefined;
    if (restoredWindows) currentAfter.windows = restoredWindows;
    if (restoredWindows && targetSnap.presentation)
      currentAfter.presentation = presentationFor(room.id, targetSnap.presentation);
    const historyId = recordHistory({
      scopeType: row.scope_type,
      scopeId: row.scope_id,
      roomId: room.id,
      actor: 'You',
      actorKind: 'user',
      action: mode,
      summary: mode === 'restore' ? `Restored: ${row.summary}` : `Undid: ${row.summary}`,
      before: currentBefore,
      after: currentAfter,
    });
    const out = { scopeType: row.scope_type, scopeId: row.scope_id, revision, historyId };
    if (restoredWindows) out.windows = restoredWindows;
    if (currentAfter.presentation) out.presentation = currentAfter.presentation;
    return out;
  }

  // Launcher preferences never change tool grants, running windows or app saves.
  function setVisibility(p) {
    ensure(p.scope === 'chat' || p.scope === 'room', 'Choose this chat or room default.');
    const { scopeType, scopeId, roomId } = resolveTarget(p);
    const current = (type, id) => one(
      'SELECT revision FROM desktop_visibility WHERE scope_type=? AND scope_id=?', type, id,
    )?.revision || 'initial';
    const revision = current(scopeType, scopeId);
    ensure(revision === p.expectedRevision &&
      (scopeType !== 'chat' || revision !== 'initial' || current('room', roomId) === p.inheritedRevision),
      'Visible apps changed on another device. Review the latest list and try again.');
    if (p.hidden === null && scopeType === 'chat') {
      run("DELETE FROM desktop_visibility WHERE scope_type='chat' AND scope_id=?", scopeId);
      return { revision: 'initial' };
    }
    ensure(Array.isArray(p.hidden) && p.hidden.length <= 1024 && p.hidden.every(id =>
      typeof id === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(id) && id !== 'rooms' && id !== 'settings'),
      'Choose apps from this launcher.');
    const next = uid();
    run('INSERT OR REPLACE INTO desktop_visibility(scope_type,scope_id,room,hidden,revision) VALUES(?,?,?,?,?)',
      scopeType, scopeId, roomId, JSON.stringify([...new Set(p.hidden)]), next);
    return { revision: next };
  }

  function state() {
    const rows = all(
      `SELECT scope_type,scope_id,data,revision,updated FROM desktop_appearances
       WHERE (room IS NULL OR room NOT IN (SELECT room FROM room_trash)) AND (scope_type!='chat' OR scope_id NOT IN (SELECT chat FROM chat_trash))`,
    );
    let global = null;
    const rooms = {};
    const chats = {};
    for (const row of rows) {
      const entry = { data: JSON.parse(row.data || '{}'), revision: row.revision, updated: row.updated };
      if (row.scope_type === 'global') global = entry;
      else if (row.scope_type === 'room') rooms[row.scope_id] = entry;
      else if (row.scope_type === 'chat') chats[row.scope_id] = entry;
    }
    const appVisibility = { rooms: {}, chats: {} };
    for (const row of all(`SELECT * FROM desktop_visibility WHERE room NOT IN (SELECT room FROM room_trash) AND (scope_type!='chat' OR scope_id NOT IN (SELECT chat FROM chat_trash))`)) {
      const entries = row.scope_type === 'room' ? appVisibility.rooms : appVisibility.chats;
      entries[row.scope_id] = { hidden: JSON.parse(row.hidden), revision: row.revision };
    }
    const scopedWallpapers = all(
      `SELECT scope_type AS scopeType,scope_id AS scopeId,room,view,revision,mime='text/html' AS live
       FROM scoped_wallpapers
       WHERE (room IS NULL OR room NOT IN (SELECT room FROM room_trash)) AND (scope_type!='chat' OR scope_id NOT IN (SELECT chat FROM chat_trash))`,
    );
    const desktopDecorations = all(
      `SELECT scope_type AS scopeType,scope_id AS scopeId,room,revision,updated,html
       FROM desktop_decorations
       WHERE room NOT IN (SELECT room FROM room_trash) AND (scope_type!='chat' OR scope_id NOT IN (SELECT chat FROM chat_trash))`,
    ).map(({ html, ...meta }) => ({ ...meta, bindings: decorationBindings(html) }));
    const histMeta = one(
      `SELECT count(*) AS count, coalesce(max(rowid), 0) AS latest
       FROM desktop_history
       WHERE room NOT IN (SELECT room FROM room_trash)`,
    );
    return {
      desktopAppearances: { global, rooms, chats },
      appVisibility,
      scopedWallpapers,
      desktopDecorations,
      desktopHistoryVersion: `${histMeta?.count || 0}:${histMeta?.latest || 0}`,
    };
  }

  function onChatDeleted(chatId) {
    run("DELETE FROM desktop_visibility WHERE scope_type='chat' AND scope_id=?", chatId);
    run("DELETE FROM desktop_appearances WHERE scope_type='chat' AND scope_id=?", chatId);
    run("DELETE FROM scoped_wallpapers WHERE scope_type='chat' AND scope_id=?", chatId);
    run("DELETE FROM desktop_decorations WHERE scope_type='chat' AND scope_id=?", chatId);
    run("DELETE FROM desktop_history WHERE scope_type='chat' AND scope_id=?", chatId);
  }

  function applyComposite(
    { scope = 'chat', room, chat, look, theme, replace = false, beforeWindows, afterWindows, wallpaper, decoration, decorationRevision, decorationEdits },
    meta = {},
  ) {
    ensure(scope === 'room' || scope === 'chat', 'Desktop updates can only target this chat or room default.');
    const { scopeType, scopeId, roomId } = resolveTarget({ scope, room, chat });
    const before = captureSnapshot(scopeType, scopeId, roomId);
    if (Array.isArray(beforeWindows)) before.windows = sanitizeWindows(beforeWindows);
    let revision = one(
      'SELECT revision FROM desktop_appearances WHERE scope_type=? AND scope_id=?',
      scopeType,
      scopeId,
    )?.revision || 'initial';

    if (look !== undefined || theme !== undefined) {
      const existing = one(
        'SELECT data FROM desktop_appearances WHERE scope_type=? AND scope_id=?',
        scopeType,
        scopeId,
      );
      const prev = existing ? JSON.parse(existing.data || '{}') : {};
      const nextData = {};
      const nextLook = look === null ? undefined : look !== undefined ? sanitizeLook(look, replace ? {} : prev.look || {}) : prev.look;
      const nextTheme = theme === null ? undefined : theme !== undefined ? sanitizeTheme(theme, replace ? {} : prev.theme || {}) : prev.theme;
      if (nextLook && Object.keys(nextLook).length) nextData.look = nextLook;
      if (nextTheme && Object.keys(nextTheme).length) nextData.theme = nextTheme;
      const now = Date.now();
      if (!Object.keys(nextData).length) {
        run('DELETE FROM desktop_appearances WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
        revision = 'initial';
      } else {
        revision = uid();
        run(
          'INSERT OR REPLACE INTO desktop_appearances(scope_type,scope_id,room,data,revision,updated) VALUES(?,?,?,?,?,?)',
          scopeType,
          scopeId,
          roomId,
          JSON.stringify(nextData),
          revision,
          now,
        );
      }
    }

    if (wallpaper) {
      const { views, mime, bytes } = wallpaper;
      for (const view of views) {
        ensure(['desktop', 'mobile'].includes(view), 'Unknown display.');
        if (scopeType === 'room') {
          if (bytes === null) run('DELETE FROM wallpapers WHERE room=? AND view=?', roomId, view);
          else run('INSERT OR REPLACE INTO wallpapers(room,view,revision,mime,bytes) VALUES(?,?,?,?,?)', roomId, view, uid(), mime, bytes);
        } else {
          if (bytes === null) run("DELETE FROM scoped_wallpapers WHERE scope_type='chat' AND scope_id=? AND view=?", scopeId, view);
          else run('INSERT OR REPLACE INTO scoped_wallpapers(scope_type,scope_id,room,view,revision,mime,bytes) VALUES(?,?,?,?,?,?,?)', 'chat', scopeId, roomId, view, uid(), mime, bytes);
        }
      }
    }

    if (decorationEdits !== undefined) {
      ensure(decoration === undefined, 'Choose a full decoration or targeted edits, not both.');
      decoration = patchDecoration(effectiveDecoration(scope, roomId, chat), decorationRevision, decorationEdits);
    } else if (decorationRevision !== undefined) {
      const current = effectiveDecoration(scope, roomId, chat);
      ensure(current, 'No decoration to replace. Create one with desktop_update using decoration and omit decorationRevision.');
      ensure(decoration !== undefined && current.revision === decorationRevision,
        'Decoration changed. Read the decoration before replacing it.');
    }
    if (decoration !== undefined) {
      const clearing = decoration === null || String(decoration).trim() === '';
      if (clearing) {
        run('DELETE FROM desktop_decorations WHERE scope_type=? AND scope_id=?', scopeType, scopeId);
      } else {
        const html = validateHtml(decoration, MAX_DECORATION_BYTES, 'Decoration');
        run(
          'INSERT OR REPLACE INTO desktop_decorations(scope_type,scope_id,room,revision,html,updated) VALUES(?,?,?,?,?,?)',
          scopeType,
          scopeId,
          roomId,
          uid(),
          html,
          Date.now(),
        );
      }
    }

    const after = captureSnapshot(scopeType, scopeId, roomId);
    if (Array.isArray(afterWindows)) after.windows = sanitizeWindows(afterWindows);
    const historyId = recordHistory({
      scopeType,
      scopeId,
      roomId,
      actor: meta.actor || 'Assistant',
      actorKind: meta.actorKind || 'ai',
      action: meta.action || 'style',
      summary: meta.summary || 'Styled desktop',
      before,
      after,
      chatTurn: meta.chatTurn || null,
    });
    const result = { scopeType, scopeId, revision, historyId };
    if (decoration !== undefined) {
      result.decorationRevision = readDecoration(scopeType, scopeId, roomId)?.revision ?? null;
      result.decorationChanged = before.decoration?.hash !== after.decoration?.hash;
    }
    return result;
  }

  const GLOBAL_THEME_LOOK_KEYS = [
    'adaptive', 'autoTint', 'opacity', 'mobile', 'blur', 'bubble', 'frost',
    'size', 'font', 'accent', 'icons', 'cards', 'scene', 'sceneStrength',
  ];
  const GLOBAL_THEME_CHROME_KEYS = [
    'material', 'css', 'surface', 'popup', 'menuOpacity', 'popOpacity', 'menuBlur', 'popBlur', 'surfaces',
  ];

  function pickKeys(obj, keys) {
    if (!obj || typeof obj !== 'object') return {};
    const out = {};
    for (const k of keys) {
      if (Object.hasOwn(obj, k) && obj[k] !== undefined) out[k] = obj[k];
    }
    return out;
  }

  function sanitizeWindows(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const w of list.slice(0, 16)) {
      if (!w || typeof w.id !== 'string' || !w.id.trim()) continue;
      const r = w.rect || {};
      const x = Number.isFinite(Number(r.x)) ? Math.round(Number(r.x)) : 20;
      const y = Number.isFinite(Number(r.y)) ? Math.round(Number(r.y)) : 22;
      const width = Number.isFinite(Number(r.w)) ? Math.max(220, Math.min(2400, Math.round(Number(r.w)))) : 640;
      const height = Number.isFinite(Number(r.h)) ? Math.max(180, Math.min(1800, Math.round(Number(r.h)))) : 520;
      out.push({ id: w.id.slice(0, 80), rect: { x, y, w: width, h: height }, hidden: Boolean(w.hidden) });
    }
    return out;
  }

  function matchGlobalRevision(existingGlobal, expectedRevision) {
    if (expectedRevision === undefined) return true;
    const current = existingGlobal?.revision ?? null;
    if (current === null && (expectedRevision === null || expectedRevision === 'initial')) return true;
    return current === expectedRevision;
  }

  function saveAsDefaultTheme(p = {}) {
    const srcScope = p.sourceScope === 'chat' ? 'chat' : 'room';
    const target = resolveTarget({ scope: srcScope, room: p.room, chat: p.chat });
    const existingGlobal = one("SELECT data, revision FROM desktop_appearances WHERE scope_type='global' AND scope_id='bloom'");
    ensure(matchGlobalRevision(existingGlobal, p.expectedRevision), 'Bloom default theme changed elsewhere. Reload and try again.');
    const gData = existingGlobal ? JSON.parse(existingGlobal.data || '{}') : {};
    const rRow = one("SELECT data FROM desktop_appearances WHERE scope_type='room' AND scope_id=?", target.roomId);
    const rData = rRow ? JSON.parse(rRow.data || '{}') : {};
    const cRow = srcScope === 'chat'
      ? one("SELECT data FROM desktop_appearances WHERE scope_type='chat' AND scope_id=?", target.scopeId)
      : null;
    const cData = cRow ? JSON.parse(cRow.data || '{}') : {};
    const baseLook = p.snapshot?.baseLook ? sanitizeLook(pickKeys(p.snapshot.baseLook, GLOBAL_THEME_LOOK_KEYS), {}) : {};
    const snapLook = p.snapshot?.look ? sanitizeLook(pickKeys(p.snapshot.look, GLOBAL_THEME_LOOK_KEYS), {}) : {};
    const snapTheme = p.snapshot?.theme ? sanitizeTheme(pickKeys(p.snapshot.theme, GLOBAL_THEME_CHROME_KEYS), {}) : {};

    const mergedLook = sanitizeLook({
      ...baseLook,
      ...pickKeys(gData.look, GLOBAL_THEME_LOOK_KEYS),
      ...snapLook,
      ...pickKeys(rData.look, GLOBAL_THEME_LOOK_KEYS),
      ...pickKeys(cData.look, GLOBAL_THEME_LOOK_KEYS),
    }, {});
    const mergedTheme = sanitizeTheme(mergeThemes(
      pickKeys(gData.theme, GLOBAL_THEME_CHROME_KEYS),
      snapTheme,
      pickKeys(rData.theme, GLOBAL_THEME_CHROME_KEYS),
      pickKeys(cData.theme, GLOBAL_THEME_CHROME_KEYS),
    ));
    // Room-specific Web App IDs must not travel into the global theme.
    if (mergedTheme.surfaces) {
      for (const id of Object.keys(mergedTheme.surfaces)) {
        if (id.startsWith('vault-')) delete mergedTheme.surfaces[id];
      }
      if (!Object.keys(mergedTheme.surfaces).length) delete mergedTheme.surfaces;
    }
    if (!Object.keys(mergedLook).length && !Object.keys(mergedTheme).length) {
      return {
        scopeType: 'global',
        scopeId: 'bloom',
        revision: existingGlobal?.revision ?? null,
        data: existingGlobal ? gData : {},
        empty: true,
      };
    }
    const payload = { ...gData };
    if (Object.keys(mergedLook).length) payload.look = mergedLook;
    else delete payload.look;
    if (Object.keys(mergedTheme).length) payload.theme = mergedTheme;
    else delete payload.theme;
    const revision = uid();
    const now = Date.now();
    run(
      `INSERT OR REPLACE INTO desktop_appearances(scope_type,scope_id,room,data,revision,updated)
       VALUES('global','bloom',NULL,?,?,?)`,
      JSON.stringify(payload),
      revision,
      now,
    );
    return { scopeType: 'global', scopeId: 'bloom', revision, data: payload };
  }

  function resetDefaultTheme(p = {}) {
    const existingGlobal = one("SELECT data, revision FROM desktop_appearances WHERE scope_type='global' AND scope_id='bloom'");
    ensure(matchGlobalRevision(existingGlobal, p.expectedRevision), 'Bloom default theme changed elsewhere. Reload and try again.');
    let revision = null;
    let data = {};
    if (existingGlobal) {
      const remaining = JSON.parse(existingGlobal.data || '{}');
      delete remaining.look;
      delete remaining.theme;
      if (Object.keys(remaining).length) {
        revision = uid();
        data = remaining;
        run(
          "UPDATE desktop_appearances SET data=?, revision=?, updated=? WHERE scope_type='global' AND scope_id='bloom'",
          JSON.stringify(remaining),
          revision,
          Date.now(),
        );
      } else {
        run("DELETE FROM desktop_appearances WHERE scope_type='global' AND scope_id='bloom'");
      }
    }
    return { scopeType: 'global', scopeId: 'bloom', cleared: true, revision, data };
  }

  // The desktop refers to an installed app in this room, never a copy of
  // its code, chat binding or save. Sharing can be revoked between devices.
  function presentationFor(room, value, saving = false) {
    ensure(value && ['chat', 'studio', 'dialogue'].includes(value.mode), 'Choose Chat, Studio or Dialogue.');
    const { mode, desktopApp } = value;
    if (desktopApp === null) return { mode, desktopApp };
    ensure(typeof desktopApp === 'string' && desktopApp.startsWith('vault-'), 'Choose an installed desktop app.');
    const available = one(`SELECT 1 FROM vault_apps a JOIN vault_app_availability av ON av.app_id=a.id
      WHERE a.id=? AND av.room=? AND av.enabled=1 AND a.deleted_at IS NULL`, desktopApp.slice(6), room);
    ensure(available || !saving, 'This desktop app is unavailable in this room.');
    return available ? { mode, desktopApp } : { mode, desktopApp: null, missing: true };
  }

  function formatConfig(row) {
    if (!row) return null;
    // Original manual layouts are arrays. Character-created looks store null.
    const layout = JSON.parse(row.windows_json || '[]');
    return {
      id: row.id,
      room: row.room,
      name: row.name,
      scope: row.scope === 'room' ? 'room' : 'chat',
      look: JSON.parse(row.look_json || '{}'),
      theme: JSON.parse(row.theme_json || '{}'),
      windows: Array.isArray(layout) ? layout : layout?.windows ?? [],
      ...(layout?.presentation && { presentation: layout.presentation }),
      appearanceOnly: layout === null,
      hasDecoration: Boolean(row.decoration_html),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listConfigs(roomId) {
    if (!roomId) {
      const grouped = {};
      for (const r of all(
        `SELECT * FROM desktop_configs
         WHERE room NOT IN (SELECT room FROM room_trash)
         ORDER BY updated_at DESC, rowid DESC`,
      )) {
        (grouped[r.room] ||= []).push(formatConfig(r));
      }
      return grouped;
    }
    getRoom(roomId);
    return all('SELECT * FROM desktop_configs WHERE room=? ORDER BY updated_at DESC, rowid DESC', roomId).map(formatConfig);
  }

  function mergeFrames(...layers) {
    const out = {};
    for (const view of ['desktop', 'mobile']) {
      let merged = null;
      for (const layer of layers) {
        if (layer?.[view] && typeof layer[view] === 'object') {
          merged = { ...(merged || {}), ...layer[view] };
        }
      }
      if (merged && Object.keys(merged).length) out[view] = merged;
    }
    return Object.keys(out).length ? out : undefined;
  }

  function writeConfig(row) {
    run(
      `INSERT INTO desktop_configs(id,room,name,scope,look_json,theme_json,windows_json,decoration_html,wallpapers_json,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(room,name) DO UPDATE SET
         scope=excluded.scope,
         look_json=excluded.look_json,
         theme_json=excluded.theme_json,
         windows_json=excluded.windows_json,
         decoration_html=excluded.decoration_html,
         wallpapers_json=excluded.wallpapers_json,
         updated_at=excluded.updated_at`,
      row.id, row.room, row.name, row.scope, row.look_json, row.theme_json, row.windows_json,
      row.decoration_html, row.wallpapers_json, row.created_at, row.updated_at,
    );
  }

  // Saving a new name is independent of changing the active desktop. Its
  // undo must never rewind newer edits or remove a replacement with that name.
  function undoConfigSave(row, mode, target) {
    const original = JSON.parse(row.after_json).savedConfig || JSON.parse(row.before_json).savedConfig;
    const current = one('SELECT * FROM desktop_configs WHERE room=? AND name=?', row.room, original.name);
    ensure(!current || Object.keys(original).every(key => current[key] === original[key]),
      'This saved desktop changed. Keep the newer version or choose a different name.');
    if (target.savedConfig) writeConfig(target.savedConfig);
    else run('DELETE FROM desktop_configs WHERE id=? AND room=?', original.id, row.room);
    const historyId = recordHistory({
      scopeType: row.scope_type, scopeId: row.scope_id, roomId: row.room, action: mode,
      summary: target.savedConfig ? `Restored saved desktop "${original.name}"` : `Undid save of "${original.name}"`,
      before: { savedConfig: current || null }, after: target,
    });
    return { scopeType: row.scope_type, scopeId: row.scope_id, historyId };
  }

  function saveConfig(p = {}, meta = {}) {
    const scope = p.scope === 'room' ? 'room' : 'chat';
    const target = resolveTarget({ scope, room: p.room, chat: p.chat });
    const name = String(p.name || '').trim().slice(0, 64);
    ensure(name.length > 0, 'Enter a name for this desktop configuration.');
    const gRow = one("SELECT data FROM desktop_appearances WHERE scope_type='global' AND scope_id='bloom'");
    const rRow = one("SELECT data FROM desktop_appearances WHERE scope_type='room' AND scope_id=?", target.roomId);
    const cRow = scope === 'chat'
      ? one("SELECT data FROM desktop_appearances WHERE scope_type='chat' AND scope_id=?", target.scopeId)
      : null;
    const gData = gRow ? JSON.parse(gRow.data || '{}') : {};
    const rData = rRow ? JSON.parse(rRow.data || '{}') : {};
    const cData = cRow ? JSON.parse(cRow.data || '{}') : {};
    const look = { ...(gData.look || {}), ...(rData.look || {}), ...(cData.look || {}) };
    const frames = mergeFrames(gData.look?.frames, rData.look?.frames, cData.look?.frames);
    if (frames) look.frames = frames;
    else delete look.frames;
    // Capture the original glass even if a different default is chosen later.
    const theme = mergeThemes({ material: 'glass', css: '' }, gData.theme, rData.theme, cData.theme);
    const dec = readDecoration(scope, target.scopeId, target.roomId) || readDecoration('room', target.roomId, target.roomId);
    const automatic = meta.actorKind === 'ai';
    const existing = one('SELECT id,created_at,updated_at FROM desktop_configs WHERE room=? AND name=?', target.roomId, name);
    ensure(!automatic || !existing, 'That name is already saved. Choose another name or apply the saved desktop.');
    ensure(p.expectedUpdated === undefined || p.expectedUpdated === (existing?.updated_at ?? null),
      'This desktop changed on another device. Check the latest version before saving.');
    // Characters can change presentation only. An absent window list leaves
    // device-local arrangements untouched, even during a later manual restore.
    const windows = automatic ? null : sanitizeWindows(Array.isArray(p.windows) ? p.windows.filter(w => w?.id !== 'settings' && w?.id !== 'themes') : []);
    const layout = !automatic && p.presentation !== undefined
      ? { windows, presentation: presentationFor(target.roomId, p.presentation, true) }
      : windows;
    const wallpapers = {
      ...captureSnapshot('room', target.roomId, target.roomId).wallpapers,
      ...(scope === 'chat' && captureSnapshot('chat', target.scopeId, target.roomId).wallpapers),
    };
    const now = Date.now();
    const row = {
      id: existing?.id || uid(), room: target.roomId, name, scope,
      look_json: JSON.stringify(look), theme_json: JSON.stringify(theme),
      windows_json: JSON.stringify(layout), decoration_html: dec?.html ?? null,
      wallpapers_json: JSON.stringify(wallpapers), created_at: existing?.created_at ?? now,
      updated_at: Math.max(now, (existing?.updated_at || 0) + 1),
    };
    writeConfig(row);
    const historyId = automatic ? recordHistory({
      ...target, ...meta, action: 'configSave', summary: `Saved desktop "${name}"`,
      before: { savedConfig: null }, after: { savedConfig: row },
    }) : undefined;
    return { config: formatConfig(row), updated: Boolean(existing), historyId };
  }

  function applyConfig(p = {}, meta = {}) {
    const scope = p.scope === 'room' ? 'room' : 'chat';
    const target = resolveTarget({ scope, room: p.room, chat: p.chat });
    const row = one('SELECT * FROM desktop_configs WHERE id=? AND room=?', p.id, target.roomId);
    ensure(row, 'Saved desktop configuration not found in this room.');
    ensure(p.expectedUpdated === undefined || p.expectedUpdated === row.updated_at,
      'This desktop changed on another device. Check the latest version before restoring.');
    const config = formatConfig(row);
    ensure(p.styleOnly === undefined || typeof p.styleOnly === 'boolean', 'Choose whether to apply just the style.');
    if (p.styleOnly) {
      const saved = save({
        scope, room: target.roomId, chat: p.chat, expectedRevision: p.expectedRevision,
        replace: true, look: config.look, theme: config.theme,
      }, { ...meta, styleOnly: true, action: 'configStyle', summary: `Applied style “${row.name}”` });
      return { applied: true, styleOnly: true, config, ...saved };
    }
    const before = captureSnapshot(scope, target.scopeId, target.roomId);
    const data = {};
    if (Object.keys(config.look).length) data.look = sanitizeLook(config.look);
    if (Object.keys(config.theme).length) data.theme = sanitizeTheme(config.theme);
    const after = {
      data,
      // Older configurations did not capture backgrounds. Preserve the current ones.
      wallpapers: row.wallpapers_json ? JSON.parse(row.wallpapers_json) : before.wallpapers,
      decoration: row.decoration_html ? storeBlob('text/html', Buffer.from(row.decoration_html)) : null,
    };
    if (!config.appearanceOnly && meta.actorKind !== 'ai') {
      if (Array.isArray(p.currentWindows)) before.windows = sanitizeWindows(p.currentWindows.filter(w => w?.id !== 'settings' && w?.id !== 'themes'));
      after.windows = sanitizeWindows(config.windows);
      if (config.presentation) {
        if (p.currentPresentation) before.presentation = presentationFor(target.roomId, p.currentPresentation);
        after.presentation = presentationFor(target.roomId, config.presentation);
      }
    }
    const revision = applySnapshot(scope, target.scopeId, target.roomId, after);
    const historyId = recordHistory({
      ...target, ...meta, action: 'config', summary: `Restored "${row.name}"`, before, after,
    });
    return { applied: true, scopeType: scope, scopeId: target.scopeId, revision, historyId, config,
      windows: after.windows, presentation: after.presentation };
  }

  function configNames(room, offset = 0) {
    ensure(Number.isSafeInteger(offset) && offset >= 0, 'Choose an offset from the last list.');
    const rows = all(
      `SELECT name,scope,id,updated_at FROM desktop_configs WHERE room=?
       ORDER BY updated_at DESC, rowid DESC LIMIT 21 OFFSET ?`, room, offset,
    );
    return {
      configs: rows.slice(0, 20).map(r => ({ name: r.name, scope: r.scope, revision: r.id + ':' + r.updated_at })),
      ...(rows.length > 20 && { nextConfigOffset: offset + 20 }),
    };
  }

  function characterConfig(chat, args, meta) {
    ensure(args && Object.keys(args).every(k => ['action', 'name', 'scope', 'revision'].includes(k)),
      'Only a saved desktop name, action, scope and optional revision are supported.');
    const { action, scope = 'chat', revision } = args;
    ensure(['save', 'apply', 'style'].includes(action), 'Choose save, apply or style.');
    ensure(['chat', 'room'].includes(scope), 'Choose this chat or its room default.');
    ensure(typeof args.name === 'string' && args.name.trim() && args.name.length <= 64 && !/[\x00-\x1f\x7f]/.test(args.name),
      'Choose a desktop name up to 64 characters on one line.');
    const name = args.name.trim();
    const p = { room: chat.room, chat: chat.id, name, scope };
    let saved;
    if (action === 'save') saved = saveConfig(p, meta);
    else {
      const row = one('SELECT id,updated_at FROM desktop_configs WHERE room=? AND name=?', chat.room, name);
      ensure(row, 'That name is not saved in this room. Check desktop_read.');
      ensure(revision === undefined || revision === row.id + ':' + row.updated_at,
        'This desktop changed. Check desktop_read for its latest revision.');
      saved = applyConfig({ ...p, id: row.id, styleOnly: action === 'style' }, meta);
    }
    return { ok: true, action, name, scope, historyId: saved.historyId,
      revision: saved.config.id + ':' + saved.config.updatedAt };
  }

  function deleteConfig(p = {}) {
    const room = getRoom(p.room).id;
    const res = run('DELETE FROM desktop_configs WHERE id=? AND room=?', p.id, room);
    ensure(res.changes > 0, 'Saved desktop configuration not found.');
    return { deleted: true, id: p.id };
  }

  return {
    resolveTarget,
    cloneAppearance,
    setVisibility,
    save,
    reset,
    saveAsDefaultTheme,
    resetDefaultTheme,
    listConfigs,
    configNames,
    characterConfig,
    saveConfig,
    applyConfig,
    deleteConfig,
    applyComposite,
    setScopedWallpaper,
    setRoomWallpaper,
    setChatWallpapers,
    readScopedWallpaper,
    setDecoration,
    readDecoration,
    promptAccess,
    decorationPage,
    listHistory,
    undo,
    validateHtml,
    MAX_HTML_WALLPAPER_BYTES,
    state,
    onChatDeleted,
  };
}
