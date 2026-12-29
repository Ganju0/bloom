import { mergeThemes } from '../server/desktop-surfaces.mjs';

export const LOOK_DEFAULTS = {
  adaptive: true,
  autoTint: true,
  opacity: 72,
  mobile: 22,
  blur: 16,
  bubble: 48,
  frost: 10,
  size: 14,
  font: '',
  x: 50,
  y: 42,
  zoom: 100,
  fit: '',
  frames: {},
  accent: '#aab8d4',
  icons: false,
  cards: true,
  scene: '',
  sceneStrength: 55,
};

export const CHROME_DEFAULTS = {
  material: 'glass',
  css: '',
  surface: '',
  popup: '',
  menuOpacity: 89,
  popOpacity: 94,
  menuBlur: 22,
  popBlur: 24,
};

function mergeFrames(...layers) {
  const frames = {};
  for (const layer of layers) {
    if (!layer?.frames) continue;
    for (const view of ['desktop', 'mobile']) {
      if (layer.frames[view]) {
        frames[view] = { ...(frames[view] || {}), ...layer.frames[view] };
      }
    }
  }
  return Object.keys(frames).length ? frames : undefined;
}

function mergeLook(base, ...layers) {
  let out = { ...base };
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue;
    const { frames: _f, ...rest } = layer;
    out = { ...out, ...rest };
  }
  const frames = mergeFrames(base, ...layers);
  if (frames) out.frames = frames;
  else delete out.frames;
  return out;
}

const isWindow = id => !['composer','dialogue','taskbar','popup'].includes(id);

// Per-app styles inherit the window finish. The composer and Dialogue
// remain independent even when the conversation floats like a window.
export function surfaceMaterial(theme, id) {
  return theme.surfaces?.[id]?.material ||
    (isWindow(id) && theme.surfaces?.windows?.material) || theme.material || 'glass';
}

export function materialTone(tone, material) {
  if (material === 'paper') return '#fbf6e9';
  if (material !== 'terminal') return tone;
  // Keep a hint of the room in the dark ink. Explicit colors win below.
  return '#' + [1,3,5].map(i=>
    (4 + Math.round(parseInt(tone.slice(i,i+2),16) * .34)).toString(16).padStart(2,'0')
  ).join('');
}

export function surfaceStyle(theme, id, editing = false, tone = '#1d1d1d') {
  const popup = id === 'popup';
  const window = isWindow(id);
  const overrides = theme.surfaces?.[id];
  const base = window ? theme.surfaces?.windows : null;
  const material = surfaceMaterial(theme, id);
  if (!editing && !overrides && !base && material === 'glass') return undefined;
  return {
    // Moving just the blur or opacity slider keeps following the room.
    color: (popup ? theme.popup : theme.surface) || materialTone(tone,material),
    opacity: popup ? theme.popOpacity : theme.menuOpacity,
    blur: popup ? theme.popBlur : theme.menuBlur,
    ...base, ...overrides,
  };
}

// Keep the selected hue. Limit brightness against white artwork so muted
// labels as well as main text stay readable at the chosen opacity.
export function readableSurface(color, opacity) {
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  // Below 82%, white wallpaper can overpower even black glass. Keep
  // the chosen hue stable as the owner makes the wallpaper more visible.
  const alpha = Math.max(82, opacity) / 100;
  const luminance = scale => rgb.reduce((sum, c, i) => {
    const channel = 1 - alpha + alpha * c / 255 * scale;
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  if (luminance(1) <= 0.065) return color;
  let lo = 0, hi = 1;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    if (luminance(mid) <= 0.065) lo = mid;
    else hi = mid;
  }
  return '#' + rgb.map(c => Math.floor(c * lo).toString(16).padStart(2, '0')).join('');
}

// Paper uses dark type. Preserve the hue while keeping inherited dark
// palettes from turning the sheet black under dark ink.
export function paperColor(color, ink = false) {
  if (ink) return readableSurface(color,100);
  const rgb = [1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
  const amount = Math.min(1,35/(255-Math.min(...rgb)));
  const hex = c=>Math.round(255-(255-c)*amount).toString(16).padStart(2,'0');
  return '#'+rgb.map(hex).join('');
}

export function surfaceVars(theme, id, prefix = '', tone) {
  const style = surfaceStyle(theme, id, false, tone);
  if (!style) return undefined;
  const material = surfaceMaterial(theme,id);
  const solid = material !== 'glass';
  const opacity = solid ? 100 : style.opacity;
  return {
    ['--' + prefix + 'base']: material === 'paper' ? paperColor(style.color) : readableSurface(style.color, opacity),
    ['--' + prefix + 'alpha']: opacity + '%',
    ['--' + prefix + 'soften']: (solid ? 0 : style.blur) + 'px',
    ...(!prefix && material !== 'paper' && { '--text': '#f4f4f6', '--muted': '#c8cbd4' }),
  };
}

function roomArtUrl(room) {
  return room?.art ? '/api/art?id=' + encodeURIComponent(room.id) + (room.png ? '&png=1' : '') + '&v=' + (room.editRevision || 'initial') : '';
}

function hasAnyKeys(obj) {
  return !!obj && typeof obj === 'object' && Object.keys(obj).length > 0;
}

/**
 * Resolves 3-tier desktop appearance inheritance:
 * Bloom default (global) -> Room default (room) -> Conversation override (chat).
 * Falls back to Bloom's automatically colored glass when no scope overrides it.
 */
export function resolveDesktopAppearance({
  data,
  room,
  chatId,
  view = 'desktop',
  localLook,
  localSurface,
  fromBloom = false,
  includeChat = true,
  optimistic = {},
}) {
  const rid = room?.id || '';
  const store = data?.desktopAppearances || { global: null, rooms: {}, chats: {} };
  const globalEntry = store.global || null;
  const roomEntry = rid ? store.rooms?.[rid] || null : null;
  const chatEntry = chatId ? store.chats?.[chatId] || null : null;

  const globalData = optimistic.global ?? globalEntry?.data ?? {};
  const roomData = optimistic.room ?? roomEntry?.data ?? {};
  const chatData = optimistic.chat ?? chatEntry?.data ?? {};

  // Preserve pre-upgrade device-local room preferences only when no server room row exists yet.
  const legacyRoomLook = !roomEntry && !optimistic.room && localLook ? localLook : undefined;
  const legacyRoomTheme = !roomEntry && !optimistic.room && localSurface ? localSurface : undefined;

  const original = room?.original;
  const openBloomBase = fromBloom && original?.look ? original.look : undefined;

  const effectiveLookFor = (scope) => {
    const layers =
      scope === 'global'
        ? [globalData.look]
        : scope === 'room'
          ? [openBloomBase, globalData.look, legacyRoomLook, roomData.look]
          : [openBloomBase, globalData.look, legacyRoomLook, roomData.look, chatData.look];
    const merged = mergeLook(LOOK_DEFAULTS, ...layers);
    // Native Cards no longer have a second tinted surface. Retain authored
    // and explicitly saved opacity, including a deliberately clear pane.
    if (merged.cards && !layers.some(layer => layer?.mobile != null)) {
      const theme = effectiveThemeFor(scope);
      if (theme.material === 'glass' && !theme.css) merged.mobile = 74;
    }
    const hasExplicitAutoTint = layers.some((l) => l && typeof l.autoTint === 'boolean');
    const hasExplicitAccent = layers.some(
      (l) => l && typeof l.accent === 'string' && l.accent !== LOOK_DEFAULTS.accent && l.accent !== '#ff9a64',
    );
    merged.autoTint = hasExplicitAutoTint
      ? merged.autoTint
      : !fromBloom && !hasExplicitAccent;
    return merged;
  };

  const effectiveThemeFor = (scope) => {
    const layers =
      scope === 'global'
        ? [globalData.theme]
        : scope === 'room'
          ? [globalData.theme, legacyRoomTheme, roomData.theme]
          : [globalData.theme, legacyRoomTheme, roomData.theme, chatData.theme];
    return mergeThemes(CHROME_DEFAULTS, ...layers);
  };

  const scopedWalls = data?.scopedWallpapers || [];
  const chatWall = chatId
    ? scopedWalls.find((w) => w.scopeType === 'chat' && w.scopeId === chatId && w.view === view)
    : undefined;
  const roomWall = rid
    ? (data?.wallpapers || []).find((w) => w.room === rid && w.view === view)
    : undefined;
  const globalWall = scopedWalls.find(
    (w) => w.scopeType === 'global' && w.scopeId === 'bloom' && w.view === view,
  );

  let wallpaper = {
    source: 'card',
    url: room ? roomArtUrl(room) : '',
    live: false,
    revision: '',
    custom: false,
  };

  if (includeChat && chatWall) {
    wallpaper = {
      source: 'chat',
      url: chatWall.live
        ? '/api/wallpaper?id=' + encodeURIComponent(rid) + '&view=' + view + '&scope=chat&chat=' + encodeURIComponent(chatId) + '&v=' + chatWall.revision
        : '/api/background?id=' + encodeURIComponent(rid) + '&view=' + view + '&scope=chat&chat=' + encodeURIComponent(chatId) + '&v=' + chatWall.revision,
      live: !!chatWall.live,
      revision: chatWall.revision,
      custom: true,
    };
  } else if (roomWall) {
    wallpaper = {
      source: 'room',
      url: roomWall.live
        ? '/api/wallpaper?id=' + encodeURIComponent(rid) + '&view=' + view + '&v=' + roomWall.revision
        : '/api/background?id=' + encodeURIComponent(rid) + '&view=' + view + '&v=' + roomWall.revision,
      live: !!roomWall.live,
      revision: roomWall.revision,
      custom: true,
    };
  } else if (globalWall) {
    wallpaper = {
      source: 'global',
      url: globalWall.live
        ? '/api/wallpaper?id=' + encodeURIComponent(rid) + '&view=' + view + '&scope=global&v=' + globalWall.revision
        : '/api/background?id=' + encodeURIComponent(rid) + '&view=' + view + '&scope=global&v=' + globalWall.revision,
      live: !!globalWall.live,
      revision: globalWall.revision,
      custom: true,
    };
  } else if (original?.live && !original[view]) {
    wallpaper = {
      source: 'original',
      url: '/api/wallpaper?id=' + encodeURIComponent(rid),
      live: true,
      revision: '',
      custom: false,
    };
  } else if (original?.[view]) {
    wallpaper = {
      source: 'original',
      url: '/api/art?id=' + encodeURIComponent(rid) + '&view=' + view,
      live: false,
      revision: '',
      custom: false,
    };
  }

  const hasChatWallAny = !!chatId && scopedWalls.some((w) => w.scopeType === 'chat' && w.scopeId === chatId);
  const hasRoomWallAny = !!rid && (data?.wallpapers || []).some((w) => w.room === rid);
  const hasGlobalWallAny = scopedWalls.some((w) => w.scopeType === 'global' && w.scopeId === 'bloom');

  const decorations = data?.desktopDecorations || [];
  const chatDeco = chatId
    ? decorations.find((d) => d.scopeType === 'chat' && d.scopeId === chatId)
    : undefined;
  const roomDeco = rid
    ? decorations.find((d) => d.scopeType === 'room' && d.scopeId === rid)
    : undefined;
  const decoration = includeChat && chatDeco
    ? {
        source: 'chat',
        url: '/api/decoration?id=' + encodeURIComponent(rid) + '&scope=chat&chat=' + encodeURIComponent(chatId) + '&v=' + chatDeco.revision,
        revision: chatDeco.revision,
        bindings: chatDeco.bindings || [],
      }
    : roomDeco
      ? {
          source: 'room',
          url: '/api/decoration?id=' + encodeURIComponent(rid) + '&scope=room&v=' + roomDeco.revision,
          revision: roomDeco.revision,
          bindings: roomDeco.bindings || [],
        }
      : null;

  return {
    look: effectiveLookFor(includeChat ? 'chat' : 'room'),
    theme: effectiveThemeFor(includeChat ? 'chat' : 'room'),
    wallpaper,
    decoration,
    scopeLook: effectiveLookFor,
    scopeTheme: effectiveThemeFor,
    scopeWallpaper: (scope) =>
      scope === 'chat' ? chatWall : scope === 'room' ? roomWall : globalWall,
    scopeDecoration: (scope) => (scope === 'chat' ? chatDeco : scope === 'room' ? roomDeco : undefined),
    hasChatOverride: hasAnyKeys(chatData.look) || hasAnyKeys(chatData.theme) || hasChatWallAny || !!chatDeco,
    hasRoomOverride: hasAnyKeys(roomData.look) || hasAnyKeys(roomData.theme) || hasAnyKeys(legacyRoomLook) ||
      hasAnyKeys(legacyRoomTheme) || hasRoomWallAny || !!roomDeco,
    hasGlobalOverride: hasAnyKeys(globalData.look) || hasAnyKeys(globalData.theme) || hasGlobalWallAny,
    revisions: {
      global: globalEntry?.revision || 'initial',
      room: roomEntry?.revision || 'initial',
      chat: chatEntry?.revision || 'initial',
    },
  };
}
