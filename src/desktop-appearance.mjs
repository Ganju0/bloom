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

function mergeTheme(base, ...layers) {
  let out = { ...base };
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue;
    out = { ...out, ...layer };
  }
  return out;
}

function roomArtUrl(room) {
  return room?.art ? '/api/art?id=' + encodeURIComponent(room.id) + (room.png ? '&png=1' : '') : '';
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
    return mergeTheme(CHROME_DEFAULTS, ...layers);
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

  if (chatWall) {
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
  const decoration = chatDeco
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
    look: effectiveLookFor('chat'),
    theme: effectiveThemeFor('chat'),
    wallpaper,
    decoration,
    scopeLook: effectiveLookFor,
    scopeTheme: effectiveThemeFor,
    scopeWallpaper: (scope) =>
      scope === 'chat' ? chatWall : scope === 'room' ? roomWall : globalWall,
    scopeDecoration: (scope) => (scope === 'chat' ? chatDeco : scope === 'room' ? roomDeco : undefined),
    hasChatOverride: hasAnyKeys(chatData.look) || hasAnyKeys(chatData.theme) || hasChatWallAny || !!chatDeco,
    hasRoomOverride: hasAnyKeys(roomData.look) || hasAnyKeys(roomData.theme) || hasRoomWallAny || !!roomDeco,
    hasGlobalOverride: hasAnyKeys(globalData.look) || hasAnyKeys(globalData.theme) || hasGlobalWallAny,
    revisions: {
      global: globalEntry?.revision || 'initial',
      room: roomEntry?.revision || 'initial',
      chat: chatEntry?.revision || 'initial',
    },
  };
}
