import { useState, type PointerEvent as ReactPointerEvent, type CSSProperties } from 'react';
import { type Rect } from './ui';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export function useChatWindows(
  split: boolean, width: number, dock: 'left'|'right',
  setDock: (side:'left'|'right')=>void, resizeDock: (width:number)=>void, maxDockWidth:number
) {
  const [frames, set] = useState<(Rect | undefined)[]>([]);
  const [focused, focus] = useState(0);
  const w = clamp(width, 326, innerWidth - (split ? 388 : 12));
  const height = innerHeight - 78;
  function computePrimaryRect(): Rect {
    const orig0 = { x: split || dock==='right' ? innerWidth - w - 12 : 12, y: 12, w, h: height };
    const saved0 = frames[0] || orig0;
    const maxW0 = Math.max(326, innerWidth - (split ? 344 : 12));
    const cw0 = clamp(saved0.w, 326, maxW0);
    const ch0 = clamp(saved0.h, 240, height);
    const minX0 = split ? Math.max(6, Math.min(innerWidth - cw0 - 6, 338)) : 6;
    return {
      x: clamp(saved0.x, minX0, Math.max(minX0, innerWidth - cw0 - 6)),
      y: clamp(saved0.y, 6, Math.max(6, innerHeight - ch0 - 60)),
      w: cw0,
      h: ch0,
    };
  }
  function frame(index: number) {
    const primaryRect = computePrimaryRect();
    let rect: Rect;
    let minX = 6;
    let maxRight = innerWidth - 6;
    if (index === 0) {
      rect = primaryRect;
      minX = split ? Math.max(6, Math.min(innerWidth - rect.w - 6, 338)) : 6;
      maxRight = innerWidth - 6;
    } else {
      const availW = Math.max(326, primaryRect.x - 12);
      const orig1 = {
        x: Math.max(6, primaryRect.x - Math.min(370, availW) - 6),
        y: 12,
        w: Math.min(370, availW),
        h: height,
      };
      const saved1 = frames[1] || orig1;
      const cw1 = clamp(saved1.w, 326, availW);
      const ch1 = clamp(saved1.h, 240, height);
      const maxX1 = Math.max(6, primaryRect.x - cw1 - 6);
      rect = {
        x: clamp(saved1.x, 6, maxX1),
        y: clamp(saved1.y, 6, Math.max(6, innerHeight - ch1 - 60)),
        w: cw1,
        h: ch1,
      };
      minX = 6;
      maxRight = Math.max(minX + 326, primaryRect.x - 6);
    }
    const update = (r?: Rect) =>
      set((prev) => {
        const next = prev.slice();
        next[index] = r;
        return next;
      });
    const fixed = !split && index === 0 && !frames[0];
    const adjust = (delta:number) => resizeDock(clamp(width + (dock==='left' ? delta : -delta),326,maxDockWidth));
    function drag(e: ReactPointerEvent, edge = '') {
      if (e.button !== 0 || (e.target as Element).closest('button,select,input')) return;
      e.preventDefault();
      const sx = e.clientX,
        sy = e.clientY;
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - sx,
          dy = ev.clientY - sy;
        if (!edge && Math.hypot(dx, dy) < 3) return;
        if (fixed && edge==='left') { adjust(dx); return; }
        const r = { ...rect };
        if (edge === 'left') {
          r.x = clamp(r.x + dx, minX, r.x + r.w - 326);
          r.w += rect.x - r.x;
        } else if (edge === 'corner') {
          r.w = clamp(r.w + dx, 326, Math.max(326, maxRight - r.x));
          r.h = clamp(r.h + dy, 240, innerHeight - r.y - 60);
        } else {
          r.x = clamp(r.x + dx, minX, Math.max(minX, maxRight - r.w));
          r.y = clamp(r.y + dy, 6, innerHeight - r.h - 60);
        }
        update(r);
      };
      const end = (ev: PointerEvent) => {
        if (!edge && ev.type === 'pointerup' && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) {
          if (ev.clientY < 15) update();
          else if (!split && (ev.clientX < 15 || ev.clientX > innerWidth - 15)) {
            setDock(ev.clientX < 15 ? 'left' : 'right');
            update();
          }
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
      dockSize: fixed ? { adjust, width, max: maxDockWidth, side:dock } : undefined,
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
    detach: () => {
      const h=Math.min(640, height), fw=Math.min(w,innerWidth-40);
      set([{x:Math.max(12,Math.round((innerWidth-fw)/2)),y:Math.max(12,Math.round((innerHeight-h-54)/2)),w:fw,h}]);
      focus(0);
    },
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
