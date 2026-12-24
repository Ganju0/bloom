import { useEffect, useRef, useState } from 'react';

type DecorationView = {
  source: 'chat' | 'room';
  url: string;
  revision: string;
  bindings?: string[];
};

export function DecorationFrame({ room, chatId, decoration, values, revision }: {
  room: string;
  chatId: string;
  decoration: DecorationView;
  values: Record<string, string | number>;
  revision: number;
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
      if (!message || message.type !== 'bloom:values-ready') return;
      if (message.room !== room || message.scope !== decoration.source || message.chat !== identity) return;
      if (typeof message.session !== 'string' || !message.session) return;
      setSession(message.session);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [room, identity, decoration.source]);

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
