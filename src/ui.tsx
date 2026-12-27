import { createPortal } from 'react-dom';
import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from 'react';
import { appList, type AppId } from './api';
import { isPhoneViewport } from './viewport';

const escapeStack: (() => void)[] = [];

export function pushEscapeLayer(close: () => void) {
  const closeRef = () => close();
  escapeStack.push(closeRef);
  const escape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && escapeStack[escapeStack.length - 1] === closeRef) {
      e.stopImmediatePropagation();
      closeRef();
    }
  };
  window.addEventListener('keydown', escape);
  return () => {
    const idx = escapeStack.lastIndexOf(closeRef);
    if (idx >= 0) escapeStack.splice(idx, 1);
    window.removeEventListener('keydown', escape);
  };
}
// A rerender must refresh the callback without moving the panel above a newer one.
export function useEscapeLayer(close: () => void) {
  const latest = useRef(close);
  useLayoutEffect(() => { latest.current = close; }, [close]);
  useEffect(() => pushEscapeLayer(() => latest.current()), []);
}

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <use href={'/icons.svg#' + name} />
    </svg>
  );
}
export function Star({ favorite }: { favorite: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill={favorite ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M12 2.5 15 9l7 .8-5.2 4.9 1.4 7L12 18l-6.2 3.7 1.4-7L2 9.8 9 9Z" />
    </svg>
  );
}
export function Btn({
  label,
  hint,
  icon,
  run,
  size,
  active,
  disabled,
  children,
  cls = '',
}: {
  label: string;
  hint?: string;
  icon: string;
  run?: () => void;
  size?: number;
  active?: boolean;
  disabled?: boolean;
  children?: ReactNode;
  cls?: string;
}) {
  return (
    <button
      type="button"
      title={hint || label}
      aria-description={hint}
      aria-label={label}
      aria-pressed={active}
      className={cls}
      disabled={disabled}
      onClick={run}
    >
      <Icon name={icon} size={size} />
      {children}
    </button>
  );
}
export function Badge({ id, title, mark, large = false }: { id: AppId; title?: string; mark?: string; large?: boolean }) {
  if (id.startsWith('vault-')) {
    const colors = ['#75e2ce','#ffb799','#aeccff','#eeafff','#ffe48d','#adafff'];
    const hash = Array.from(id).reduce((n,c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
    const color = colors[hash % colors.length];
    const initials = (title || 'HTML').split(/\s+/).slice(0,2).map(word => Array.from(word)[0]).join('');
    return <span className={large ? 'badge' : 'glyph'} aria-hidden="true"
      style={{color, borderColor:color+'60', fontSize:large ? 17 : 12, fontWeight:700}}>
      {mark || initials.toUpperCase()}
    </span>;
  }
  const [, icon, color] = appList[(id.startsWith('canvas-') ? 'canvas' : id) as keyof typeof appList];
  return (
    <span className={large ? 'badge' : 'glyph'} style={{ color, borderColor: color + '60' }}>
      <Icon name={icon} size={large ? 22 : 16} />
    </span>
  );
}
export function Pop({
  owner,
  title,
  close,
  children,
  position = '',
  focusOnOpen,
  className = '',
}: {
  owner?: string;
  title: string;
  close: () => void;
  children: ReactNode;
  position?: string;
  focusOnOpen?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const attached = !!owner && !isPhoneViewport();
  useLayoutEffect(() => {
    if (!focusOnOpen) return;
    const opener = document.activeElement;
    const dialog = ref.current!;
    dialog.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLButtonElement && dialog.contains(document.activeElement))
        opener.focus({ preventScroll: true });
    };
  }, [focusOnOpen]);
  useLayoutEffect(() => {
    if (!attached) return;
    const el = ref.current!;
    const pane = document.querySelector<HTMLElement>('[data-pane="' + owner + '"]');
    if (!pane) return;
    const place = () => {
      const box = pane.getBoundingClientRect();
      const left = box.left - el.offsetWidth - 6;
      const right = box.right + 6;
      el.style.left =
        Math.max(6, left >= 6 ? left : right + el.offsetWidth <= innerWidth - 6 ? right : 6) + 'px';
      el.style.top =
        Math.max(
          6,
          Math.min(
            innerHeight - el.offsetHeight - 60,
            position === 'bottom' ? box.bottom - el.offsetHeight : box.top,
          ),
        ) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(pane);
    const outside = (e: PointerEvent) => {
      const target = e.target as Element;
      if (
        !el.contains(target) &&
        !target.closest('.chat > header,.chatEdge') &&
        !(
          position === 'bottom' &&
          pane.contains(target) &&
          target.closest('button[aria-label="Chat menu"]')
        )
      )
        close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
    };
  });
  useEscapeLayer(close);
  return createPortal(
    <div
      className={'shade ' + position + (attached ? ' attached' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        ref={ref}
        className={'glass pop' + (className ? ' ' + className : '')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <strong>{title}</strong>
          <i />
          <Btn icon="X" label="Dismiss" run={close} />
        </header>
        <div className="interior">{children}</div>
      </section>
    </div>,
    document.querySelector('main')!,
  );
}
export type Rect = { x: number; y: number; w: number; h: number };
export type Win = { id: AppId; hidden: boolean; rect: Rect; restore?: Rect; maximized?: boolean; fullscreen?: boolean };
export function Window({
  win,
  mark,
  title,
  children,
  patch,
  focus,
  close,
  wide,
  offsetX=0,
  mobile,
  headerLeft,
  headerExtra,
  themeColor,
  surface,
  zIndex,
}: {
  win: Win;
  mark?: string;
  title: string;
  children: ReactNode;
  patch: (change: Partial<Win>) => void;
  focus: () => void;
  close: () => void;
  offsetX?: number;
  wide: number;
  mobile: boolean;
  headerLeft?: ReactNode;
  headerExtra?: ReactNode;
  themeColor?: string;
  surface?: React.CSSProperties;
  zIndex?: number;
}) {
  const frame = useRef<HTMLElement>(null);
  const [zone, setZone] = useState<Rect | null>(null);
  const workspace = () => ({ x: 6, y: 6, w: Math.max(280, wide - 12), h: window.innerHeight - 66 });
  function drag(e: React.PointerEvent, edge = '') {
    if (mobile || e.button !== 0 || (e.target as Element).closest('button')) return;
    e.preventDefault();
    const start = frame.current!.getBoundingClientRect();
    const a = workspace();
    let snap: Rect | null = null;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - e.clientX,
        dy = ev.clientY - e.clientY;
      let { x, y, width: w, height: h } = start;
      x -= offsetX;
      if (!edge) {
        x = Math.max(0, Math.min(wide - w, x + dx));
        y = Math.max(0, Math.min(innerHeight - 98, y + dy));
        snap =
          ev.clientY < 14
            ? a
            : ev.clientX < 14
              ? { ...a, w: Math.floor(a.w / 2) - 3 }
              : ev.clientX > innerWidth - 14
                ? { ...a, x: a.x + Math.ceil(a.w / 2) + 3, w: Math.floor(a.w / 2) - 3 }
                : null;
        setZone(snap);
      } else {
        if (edge.includes('l')) {
          x = Math.max(0, Math.min(x + w - 320, x + dx));
          w = start.right - offsetX - x;
        }
        if (edge.includes('r')) w = Math.min(wide - x, Math.max(320, w + dx));
        if (edge.includes('b')) h = Math.min(innerHeight - 54 - y, Math.max(220, h + dy));
      }
      patch({ rect: { x, y, w, h }, restore: undefined, maximized: undefined });
    };
    const end = () => {
      if (snap) patch({ rect: snap, restore: win.restore || win.rect, maximized: snap === a });
      setZone(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  // Maximize follows the available area as chat moves. Tiled windows
  // also have a restore rectangle but keep their own geometry.
  const { x, y, w, h } = win.maximized && win.restore ? workspace() : win.rect;
  const area = wide;
  const maximize = () =>
    patch(
      win.restore
        ? { rect: win.restore, restore: undefined, maximized: undefined }
        : { rect: workspace(), restore: win.rect, maximized: true },
    );
  return (
    <>
      {zone && (
        <div className="snap" style={{ left: zone.x + offsetX, top: zone.y, width: zone.w, height: zone.h }} />
      )}
      <section
        className={'glass window' + (win.fullscreen && !win.hidden ? ' fullscreen' : '')}
        ref={frame}
        data-surface={win.id.startsWith('vault-') ? 'app' : win.id.startsWith('canvas-') ? 'canvas' : win.id}
        aria-label={title}
        style={{
          ...surface,
          display: win.hidden ? 'none' : 'flex',
          left: offsetX + Math.max(0, Math.min(x, Math.max(0, area - Math.min(w, area)))),
          top: Math.max(0, Math.min(y, Math.max(0, innerHeight - 54 - Math.min(h, Math.max(120, innerHeight - 54))))),
          width: Math.min(w, Math.max(120, area)),
          height: Math.min(h, Math.max(120, innerHeight - 54)),
          ...(zIndex !== undefined ? { zIndex } : {}),
          ...(themeColor ? ({ '--app-theme': themeColor } as React.CSSProperties) : {}),
        }}
        onPointerDownCapture={focus}
      >
        <header
          onPointerDown={(e) => drag(e)}
          onDoubleClick={(e) => {
            if (!mobile && !(e.target as Element).closest('button')) maximize();
          }}
        >
          {headerLeft}
          <Badge id={win.id} title={title} mark={mark} />
          <strong>{title}</strong>
          <i />
          {headerExtra}
          {!mobile && (
            <>
              <Btn label={'Minimize ' + title} icon="Minus" run={() => patch({ hidden: true })} />
              <Btn
                label={(win.restore ? 'Restore ' : 'Maximize ') + title}
                icon={win.restore ? 'Minimize2' : 'Maximize2'}
                run={maximize}
                size={13}
              />
            </>
          )}
          <Btn label={'Close ' + title} icon="X" cls="danger" run={close} />
        </header>
        <div className="interior">{children}</div>
        {!mobile &&
          ['l', 'r', 'b', 'bl', 'br'].map((k) => (
            <div key={k} className={'edge ' + k} onPointerDown={(e) => drag(e, k)} />
          ))}
      </section>
    </>
  );
}
