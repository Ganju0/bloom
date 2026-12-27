import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Rect } from './ui';

export type ResizeEdge = 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'bl' | 'br';

export function resizeRect(
  start: Rect, edge: ResizeEdge, dx: number, dy: number,
  bounds: Rect, minWidth: number, minHeight: number,
): Rect {
  // Move only the grabbed edge. The opposite edge stays put even at a limit.
  minWidth = Math.min(minWidth, start.w);
  minHeight = Math.min(minHeight, start.h);
  let { x, y } = start;
  let right = x + start.w, bottom = y + start.h;
  if (edge.includes('l')) x = Math.max(bounds.x, Math.min(x + dx, right - minWidth));
  if (edge.includes('r')) right = Math.min(bounds.x + bounds.w, Math.max(right + dx, x + minWidth));
  if (edge.includes('t')) y = Math.max(bounds.y, Math.min(y + dy, bottom - minHeight));
  if (edge.includes('b')) bottom = Math.min(bounds.y + bounds.h, Math.max(bottom + dy, y + minHeight));
  return { x, y, w: right - x, h: bottom - y };
}

// Keep the gesture on the original handle across app frames. A cancelled
// gesture drops the preview without snapping, docking or toggling a sheet.
export function trackDrag(
  down: ReactPointerEvent,
  move: (event: PointerEvent) => void,
  end?: (release?: PointerEvent) => void,
) {
  const handle = down.currentTarget;
  const { pointerId } = down;
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  const finish = (release?: PointerEvent) => {
    controller.abort();
    document.documentElement.removeAttribute('data-window-drag');
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    end?.(release);
  };
  const cancel = () => finish();
  const interrupted = (e: PointerEvent) => {
    if (e.pointerId === pointerId) cancel();
  };
  window.addEventListener('pointermove', e => {
    if (e.pointerId !== pointerId) return;
    // A browser can lose the release outside its window or on a focus switch.
    if (!handle.isConnected || (e.pointerType === 'mouse' && !(e.buttons & 1))) return cancel();
    move(e);
  }, options);
  window.addEventListener('pointerup', e => {
    if (e.pointerId === pointerId) finish(e);
  }, options);
  window.addEventListener('pointercancel', interrupted, options);
  window.addEventListener('lostpointercapture', e => {
    if (e.target === handle || e.target === document) interrupted(e);
  }, options);
  window.addEventListener('pointerdown', cancel, options);
  window.addEventListener('blur', cancel, { signal: controller.signal });
  window.addEventListener('pagehide', cancel, options);
  document.addEventListener('visibilitychange', cancel, options);
  document.documentElement.setAttribute('data-window-drag', '');
  try {
    handle.setPointerCapture(pointerId);
  } catch {
    // If capture is unavailable, keep the window listeners and frame guard.
  }
}
