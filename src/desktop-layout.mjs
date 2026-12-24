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
