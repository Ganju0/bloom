import { useState, type PointerEvent as ReactPointerEvent, type CSSProperties } from 'react';
import { type Rect } from './ui';
import { resizeRect, trackDrag, type ResizeEdge } from './window-drag';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export function useChatWindows(
  split: boolean, width: number, dock: 'left'|'right',
  setDock: (side:'left'|'right')=>void, resizeDock: (width:number)=>void, maxDockWidth:number
) {
  const [frames, set] = useState<(Rect | undefined)[]>([]);
  const [focused, focus] = useState(0);
  // Two 326px panes and three 6px gutters need 670px. Share the deficit
  // on the smallest tablets so the trailing controls stay reachable.
  const minWidth = split ? Math.min(326, Math.floor((innerWidth - 18) / 2)) : 326;
  const leftLimit = split ? minWidth + 12 : 6;
  const w = clamp(width, minWidth, Math.max(minWidth, innerWidth - (split ? 388 : 12)));
  const height = innerHeight - 78;
  const maxHeight = innerHeight - 66;
  function computePrimaryRect(): Rect {
    const orig0 = { x: split || dock==='right' ? innerWidth - w - 12 : 12, y: 12, w, h: height };
    const saved0 = frames[0] || orig0;
    const maxW0 = innerWidth - leftLimit - 6;
    const cw0 = clamp(saved0.w, minWidth, maxW0);
    const ch0 = clamp(saved0.h, 240, maxHeight);
    return {
      x: clamp(saved0.x, leftLimit, innerWidth - cw0 - 6),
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
      minX = leftLimit;
      maxRight = innerWidth - 6;
    } else {
      const availW = Math.max(minWidth, primaryRect.x - 12);
      const orig1 = {
        x: Math.max(6, primaryRect.x - Math.min(370, availW) - 6),
        y: 12,
        w: Math.min(370, availW),
        h: height,
      };
      const saved1 = frames[1] || orig1;
      const cw1 = clamp(saved1.w, minWidth, availW);
      const ch1 = clamp(saved1.h, 240, maxHeight);
      const maxX1 = Math.max(6, primaryRect.x - cw1 - 6);
      rect = {
        x: clamp(saved1.x, 6, maxX1),
        y: clamp(saved1.y, 6, Math.max(6, innerHeight - ch1 - 60)),
        w: cw1,
        h: ch1,
      };
      minX = 6;
      maxRight = Math.max(minX + minWidth, primaryRect.x - 6);
    }
    const update = (r?: Rect) =>
      set((prev) => {
        const next = prev.slice();
        next[index] = r;
        return next;
      });
    const fixed = !split && index === 0 && !frames[0];
    const adjust = (delta:number) => resizeDock(clamp(width + (dock==='left' ? delta : -delta),326,maxDockWidth));
    function drag(e: ReactPointerEvent, edge?: ResizeEdge) {
      if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button,select,input')) return;
      e.preventDefault();
      const bounds = { x: minX, y: 6, w: maxRight - minX, h: maxHeight };
      trackDrag(e, ev => {
        const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
        if (edge) {
          if (fixed) adjust(dx);
          else update(resizeRect(rect, edge, dx, dy, bounds, minWidth, 240));
          return;
        }
        if (Math.hypot(dx, dy) < 3) return;
        update({
          ...rect,
          x: clamp(rect.x + dx, minX, Math.max(minX, maxRight - rect.w)),
          y: clamp(rect.y + dy, 6, innerHeight - rect.h - 60),
        });
      }, release => {
        if (edge || !release || Math.hypot(release.clientX - e.clientX, release.clientY - e.clientY) <= 4) return;
        if (release.clientY < 15) update();
        else if (!split && (release.clientX < 15 || release.clientX > innerWidth - 15)) {
          setDock(release.clientX < 15 ? 'left' : 'right');
          update();
        }
      });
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
