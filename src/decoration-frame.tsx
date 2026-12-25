import { useEffect, useRef, useState } from 'react';

type DecorationView = {
  source: 'chat' | 'room';
  url: string;
  revision: string;
  bindings?: string[];
};

export type VisualCheckPayload = {
  surface: 'live-view' | 'decoration';
  viewport: { width: number; height: number };
  overflowX: boolean;
  overflowY: boolean;
  clippedCount: number;
  hiddenBindings: string[];
  visibleBindings: string[];
  reducedMotion: boolean;
  revision: number;
  decorationRevision?: string;
};

export function DecorationFrame({ room, chatId, decoration, values, revision, onVisualCheck }: {
  room: string;
  chatId: string;
  decoration: DecorationView;
  values: Record<string, string | number>;
  revision: number;
  onVisualCheck?: (report: VisualCheckPayload) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [session, setSession] = useState('');
  const identity = decoration.source === 'chat' ? chatId : '';
  // Only names bound in this decoration's markup are delivered to its frame.
  const allowed: Record<string, string | number> = {};
  for (const name of decoration.bindings || []) {
    if (Object.hasOwn(values, name)) allowed[name] = values[name];
  }
  const payload = JSON.stringify({
    type: 'bloom:values',
    session,
    room,
    scope: decoration.source,
    chat: identity,
    revision,
    values: allowed,
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const el = frame.current;
      if (!el || event.source !== el.contentWindow) return;
      const message = event.data as {
        type?: string;
        room?: string;
        scope?: string;
        chat?: string;
        session?: string;
      } | null;
      if (message?.type === 'bloom:visual-check' && onVisualCheck) {
        if (!session || message.session !== session) return;
        if (message.room !== room || message.scope !== decoration.source || message.chat !== identity) return;
        const m = message as Record<string, unknown>;
        const reportedRev = typeof m.revision === 'number' && Number.isInteger(m.revision) ? m.revision : revision;
        if (reportedRev !== revision) return;
        onVisualCheck({
          surface: 'decoration',
          viewport: {
            width: Number((m.viewport as { width?: number })?.width || 0),
            height: Number((m.viewport as { height?: number })?.height || 0),
          },
          overflowX: m.overflowX === true,
          overflowY: m.overflowY === true,
          clippedCount: Number(m.clippedCount || 0),
          hiddenBindings: Array.isArray(m.hiddenBindings) ? m.hiddenBindings.map(String) : [],
          visibleBindings: Array.isArray(m.visibleBindings) ? m.visibleBindings.map(String) : [],
          reducedMotion: m.reducedMotion === true,
          revision: reportedRev,
          decorationRevision: decoration.revision,
        });
        return;
      }
      if (!message || message.type !== 'bloom:values-ready') return;
      if (message.room !== room || message.scope !== decoration.source || message.chat !== identity) return;
      if (typeof message.session !== 'string' || !message.session) return;
      setSession(message.session);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [room, identity, decoration.source, onVisualCheck, revision, session]);

  useEffect(() => {
    if (!session) return;
    frame.current?.contentWindow?.postMessage(JSON.parse(payload), '*');
  }, [session, payload]);

  return (
    <iframe
      ref={frame}
      className="decoration"
      title="Ambient desktop decoration"
      tabIndex={-1}
      aria-hidden="true"
      inert
      sandbox="allow-scripts"
      src={decoration.url}
    />
  );
}
