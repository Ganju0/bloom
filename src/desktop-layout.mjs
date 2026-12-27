/**
 * Pure desktop window layout & focus-cycling helpers shared by src/main.tsx and unit tests.
 */

/**
 * Compute non-overlapping viewport-clamped rects for desktop windows.
 * Supports 1, 2, or 3 columns as well as a dedicated 4-window 2x2 grid ('grid4').
 * @param {number} count Number of visible windows to place
 * @param {number} areaWidth Available desktop width (excluding chat pane)
 * @param {number} areaHeight Available desktop height (excluding taskbar)
 * @param {1 | 2 | 3 | 'grid4'} mode
 * @returns {Array<{ x: number; y: number; w: number; h: number }>}
 */
export function gridRects(count, areaWidth, areaHeight, mode) {
  const n = Math.max(0, Math.floor(count));
  if (!n) return [];
  const gap = 6;
  const usableW = Math.max(240, areaWidth - gap * 2);
  const usableH = Math.max(200, areaHeight - gap * 2);

  const minCellW = 320;
  const maxColsForWidth = Math.max(1, Math.floor((usableW + gap) / (minCellW + gap)));

  if (mode === 'grid4') {
    const cols = Math.min(n === 1 ? 1 : 2, maxColsForWidth);
    const rows = Math.ceil(n / cols);
    const cellW = Math.floor((usableW - gap * (cols - 1)) / cols);
    const cellH = Math.floor((usableH - gap * (rows - 1)) / rows);
    return Array.from({ length: n }, (_, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      return {
        x: gap + col * (cellW + gap),
        y: gap + row * (cellH + gap),
        w: cellW,
        h: cellH,
      };
    });
  }

  const cols = Math.min(Math.max(1, Math.min(3, Number(mode) || 1)), maxColsForWidth);
  const rows = Math.ceil(n / cols);
  const cellW = Math.floor((usableW - gap * (cols - 1)) / cols);
  const cellH = Math.floor((usableH - gap * (rows - 1)) / rows);
  return Array.from({ length: n }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      x: gap + col * (cellW + gap),
      y: gap + row * (cellH + gap),
      w: cellW,
      h: cellH,
    };
  });
}

/**
 * Predictable round-robin focus cycling across open windows.
 * The last entry in `wins` is the currently focused (topmost) window.
 * - direction = 1 (Alt+`): moves current top to the bottom, bringing the next window to top.
 * - direction = -1 (Alt+Shift+`): moves bottom window to the top.
 * Hidden windows stay hidden unless all windows are hidden, in which case the target is unhidden.
 * @template {{ id: string; hidden?: boolean }} T
 * @param {T[]} wins
 * @param {1 | -1} [direction]
 * @returns {T[]}
 */
export function cycleWindowFocus(wins, direction = 1) {
  if (!Array.isArray(wins) || wins.length < 2) return wins;
  const visible = wins.filter((w) => !w.hidden);
  const hidden = wins.filter((w) => w.hidden);
  if (visible.length >= 2) {
    const rotated =
      direction >= 0
        ? [visible[visible.length - 1], ...visible.slice(0, -1)]
        : [...visible.slice(1), visible[0]];
    return [...hidden, ...rotated];
  }
  const rotated =
    direction >= 0
      ? [wins[wins.length - 1], ...wins.slice(0, -1)]
      : [...wins.slice(1), wins[0]];
  const last = rotated[rotated.length - 1];
  return [...rotated.slice(0, -1), { ...last, hidden: false }];
}

/**
 * Clamp a floating window rect inside the current desktop viewport (above the taskbar).
 * Guarantees width/height fit on smaller screens or after window resize/rotation.
 * @param {{ x: number; y: number; w: number; h: number }} rect
 * @param {number} viewportW
 * @param {number} viewportH
 * @param {number} [taskbarH]
 * @param {number} [minW]
 * @param {number} [minH]
 * @returns {{ x: number; y: number; w: number; h: number }}
 */
export function clampWindowRect(rect, viewportW, viewportH, taskbarH = 54, minW = 280, minH = 180) {
  const maxW = Math.max(0, Math.floor(Number(viewportW) || 1280));
  const maxH = Math.max(0, Math.floor((Number(viewportH) || 720) - taskbarH));
  const effMinW = Math.min(minW, maxW);
  const effMinH = Math.min(minH, maxH);
  const rawW = Number(rect?.w);
  const rawH = Number(rect?.h);
  const w = Math.round(Math.min(maxW, Math.max(effMinW, Number.isFinite(rawW) ? rawW : effMinW)));
  const h = Math.round(Math.min(maxH, Math.max(effMinH, Number.isFinite(rawH) ? rawH : effMinH)));
  const rawX = Number(rect?.x);
  const rawY = Number(rect?.y);
  const x = Math.round(Math.max(0, Math.min(Number.isFinite(rawX) ? rawX : 0, maxW - w)));
  const y = Math.round(Math.max(0, Math.min(Number.isFinite(rawY) ? rawY : 0, maxH - h)));
  return { x, y, w, h };
}

/**
 * Normalize a persisted per-chat window arrangement against currently installed app IDs
 * and the active viewport dimensions.
 * @param {any} raw
 * @param {Iterable<string>} allowedIds
 * @param {number} viewportW
 * @param {number} viewportH
 * @returns {{ wins: Array<{ id: string; rect: { x: number; y: number; w: number; h: number }; hidden?: boolean; fullscreen?: boolean; maximized?: boolean; restore?: { x: number; y: number; w: number; h: number } }>; chatFrames: Array<{ x: number; y: number; w: number; h: number } | undefined>; chatOpen: boolean }}
 */
export function normalizeWindowArrangement(raw, allowedIds, viewportW, viewportH, workspaceW = viewportW) {
  const allowed = new Set(allowedIds || []);
  const seen = new Set();
  const wins = [];
  const winAreaW = Number.isFinite(Number(workspaceW)) && Number(workspaceW) > 0 ? Number(workspaceW) : viewportW;
  if (raw && Array.isArray(raw.wins)) {
    for (const item of raw.wins) {
      if (!item || typeof item.id !== 'string' || !allowed.has(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      const entry = {
        id: item.id,
        rect: clampWindowRect(item.rect, winAreaW, viewportH),
      };
      if (item.hidden) entry.hidden = true;
      if (item.fullscreen) entry.fullscreen = true;
      if (
        item.restore &&
        typeof item.restore === 'object' &&
        !Array.isArray(item.restore) &&
        typeof item.restore.x === 'number' &&
        typeof item.restore.y === 'number' &&
        typeof item.restore.w === 'number' &&
        typeof item.restore.h === 'number' &&
        Number.isFinite(item.restore.x) &&
        Number.isFinite(item.restore.y) &&
        Number.isFinite(item.restore.w) &&
        Number.isFinite(item.restore.h)
      ) {
        entry.restore = clampWindowRect(item.restore, winAreaW, viewportH);
        if (item.maximized === true) entry.maximized = true;
      }
      wins.push(entry);
    }
  }
  const chatFrames = [];
  if (raw && Array.isArray(raw.chatFrames)) {
    for (let i = 0; i < Math.min(2, raw.chatFrames.length); i++) {
      const f = raw.chatFrames[i];
      if (f && typeof f === 'object' && Number.isFinite(Number(f.w)) && Number.isFinite(Number(f.h))) {
        chatFrames[i] = clampWindowRect(f, viewportW, viewportH, 60, 326, 240);
      } else {
        chatFrames[i] = undefined;
      }
    }
    if (chatFrames[0] && chatFrames[1]) {
      const p0 = chatFrames[0];
      const maxW0 = Math.max(326, viewportW - 344);
      const cw0 = Math.min(p0.w, maxW0);
      const minX0 = Math.max(6, Math.min(viewportW - cw0 - 6, 338));
      const x0 = Math.min(Math.max(p0.x, minX0), Math.max(minX0, viewportW - cw0 - 6));
      chatFrames[0] = { ...p0, x: x0, w: cw0 };
      const p1 = chatFrames[1];
      const availW1 = Math.max(326, x0 - 12);
      const cw1 = Math.min(p1.w, availW1);
      const maxX1 = Math.max(6, x0 - cw1 - 6);
      const x1 = Math.min(Math.max(p1.x, 6), maxX1);
      chatFrames[1] = { ...p1, x: x1, w: cw1 };
    }
  }
  const chatOpen = raw && typeof raw.chatOpen === 'boolean' ? raw.chatOpen : true;
  return { wins, chatFrames, chatOpen };
}

/**
 * Serialize open desktop windows and chat pane frames for per-chat persistence.
 * @param {Array<any>} wins
 * @param {Array<any>} chatFrames
 * @param {boolean} chatOpen
 */
export function serializeWindowArrangement(wins, chatFrames = [], chatOpen = true) {
  const cleanWins = Array.isArray(wins)
    ? wins.map((w) => ({
        id: w.id,
        rect: {
          x: Math.round(w.rect.x),
          y: Math.round(w.rect.y),
          w: Math.round(w.rect.w),
          h: Math.round(w.rect.h),
        },
        ...(w.hidden ? { hidden: true } : {}),
        ...(w.fullscreen ? { fullscreen: true } : {}),
        ...(w.restore && w.maximized ? { maximized: true } : {}),
        ...(w.restore
          ? {
              restore: {
                x: Math.round(w.restore.x),
                y: Math.round(w.restore.y),
                w: Math.round(w.restore.w),
                h: Math.round(w.restore.h),
              },
            }
          : {}),
      }))
    : [];
  const cleanFrames = Array.isArray(chatFrames)
    ? chatFrames.slice(0, 2).map((f) =>
        f
          ? {
              x: Math.round(f.x),
              y: Math.round(f.y),
              w: Math.round(f.w),
              h: Math.round(f.h),
            }
          : null,
      )
    : [];
  const hasFrames = cleanFrames.some(Boolean);
  return {
    wins: cleanWins,
    ...(hasFrames ? { chatFrames: cleanFrames } : {}),
    chatOpen: !!chatOpen,
  };
}

export function canvasWindowId(turnId) {
  return `canvas-${turnId}`;
}

export function isCanvasWindowId(id) {
  return typeof id === 'string' && id.startsWith('canvas-') && id.length > 7;
}

export function canvasTurnFromWindowId(id) {
  return isCanvasWindowId(id) ? id.slice(7) : '';
}

export function titleOfHtml(content, fallback = 'Canvas') {
  const m = String(content || '').match(/<title>([\s\S]*?)<\/title>/i);
  const cleaned = m?.[1]?.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 48) : fallback;
}

/**
 * Decide whether the desktop window-arrangement persist effect should write to storage.
 * Skips writes in mobile mode, on the immediate mobile -> desktop viewport transition
 * (so transient desktop widths of a mobile page do not pollute or wipe saved desktop layouts),
 * or before the room's arrangement has finished initializing.
 * @param {{ mobile: boolean; wasMobile: boolean; roomKey: string; loadedRoom: string }} state
 * @returns {boolean}
 */
export function shouldPersistWindowArrangement({ mobile, wasMobile, roomKey, loadedRoom }) {
  if (mobile || wasMobile) return false;
  return !!roomKey && loadedRoom === roomKey;
}
