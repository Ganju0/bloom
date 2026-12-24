import { useState, type PointerEvent as ReactPointerEvent, type CSSProperties } from 'react';
import { type Rect } from './ui';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export function useChatWindows(split: boolean, width: number) {
  const [frames, set] = useState<(Rect | undefined)[]>([]);
  const [focused, focus] = useState(0);
  const w = clamp(width, 326, innerWidth - (split ? 388 : 12));
  const height = innerHeight - 46;
  function frame(index: number) {
    const original = {
      x: index ? innerWidth - w - 382 : innerWidth - w - 6,
      y: 6,
      w: index ? 370 : w,
      h: height,
    };
    const saved = frames[index] || original;
    const maxW = Math.max(326, innerWidth - (split && index === 0 ? 388 : 12));
    const cw = clamp(saved.w, 326, maxW),
      ch = clamp(saved.h, 240, height);
    const minX = split && index === 0 ? Math.min(382, Math.max(6, innerWidth - cw - 6)) : 6;
    const rect = {
      x: clamp(saved.x, minX, Math.max(minX, innerWidth - cw - 6)),
      y: clamp(saved.y, 6, Math.max(6, innerHeight - ch - 40)),
      w: cw,
      h: ch,
    };
    const update = (r?: Rect) =>
      set((prev) => {
        const next = prev.slice();
        next[index] = r;
        return next;
      });
    function drag(e: ReactPointerEvent, edge = '') {
      if (e.button !== 0 || (e.target as Element).closest('button,select,input')) return;
      e.preventDefault();
      const sx = e.clientX,
        sy = e.clientY;
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - sx,
          dy = ev.clientY - sy;
        if (!edge && Math.hypot(dx, dy) < 3) return;
        const r = { ...rect };
        if (edge === 'left') {
          r.x = clamp(r.x + dx, 6, r.x + r.w - 326);
          r.w += rect.x - r.x;
        } else if (edge === 'corner') {
          r.w = clamp(r.w + dx, 326, innerWidth - r.x - 6);
          r.h = clamp(r.h + dy, 240, innerHeight - r.y - 40);
        } else {
          r.x = clamp(r.x + dx, 6, innerWidth - r.w - 6);
          r.y = clamp(r.y + dy, 6, innerHeight - r.h - 40);
        }
        update(r);
      };
      const end = (ev: PointerEvent) => {
        if (!edge && ev.type === 'pointerup' && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) {
          if (ev.clientY < 15) update();
          else if (ev.clientX < 15 || ev.clientX > innerWidth - 15)
            update({ ...rect, x: ev.clientX < 15 ? 6 : innerWidth - rect.w - 6, y: 6, h: height });
        }
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    }
    return {
      drag,
      focus: () => focus(index),
      reset: () => update(),
      style: {
        position: 'fixed',
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        zIndex: focused === index ? 3 : 2,
        '--wall-right': rect.x + rect.w - innerWidth - 1 + 'px',
        '--wall-bottom': rect.y + rect.h - innerHeight - 1 + 'px',
      } as CSSProperties,
    };
  }
  return {
    frame,
    frames,
    restore: (saved?: (Rect | undefined)[]) => {
      set(Array.isArray(saved) ? saved.slice(0, 2) : []);
      focus(0);
    },
    reset: () => {
      set([]);
      focus(0);
    },
  };
}

export type ChatFrame = ReturnType<ReturnType<typeof useChatWindows>['frame']>;
