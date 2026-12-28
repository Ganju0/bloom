import { useEffect, useRef, useState } from 'react';
import { api, type Room } from './api';
import { Btn } from './ui';

export type PiCanvasItem = {
  canvasId: string;
  sessionId: string;
  revision: number;
  title: string;
  resultId?: string;
  status?: 'pending' | 'shared' | 'dismissed';
  value?: string;
};

export function PiCanvas({ item, rooms, expanded, expand, reload, onPromote, send, disabled, model, pinned }: {
  item: PiCanvasItem;
  rooms: Room[];
  expanded: boolean;
  expand: () => void;
  reload: () => Promise<void>;
  onPromote: () => Promise<unknown>;
  send: () => void;
  disabled: boolean;
  model?: string;
  pinned: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { canvasId, sessionId, revision, title, status, value, resultId } = item;
  const [version, setVersion] = useState(revision - 1);
  const [room, setRoom] = useState(rooms[0]?.id || '');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const scope = { sessionId, canvasId, revision };

  useEffect(() => {
    if (status) frame.current?.contentWindow?.postMessage({ type: 'bloom:status', status }, '*');
  }, [status]);

  useEffect(() => {
    let closed = false;
    let waiting = false;
    let last = -Infinity;
    async function receive(e: MessageEvent) {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== 'null') return;
      const data = e.data;
      if (data?.type === 'bloom:pi-error' && typeof data.message === 'string') {
        setReport(previous => previous || data.message.slice(0, 320));
        return;
      }
      if (data?.type !== 'bloom:result' || waiting || performance.now() - last < 400) return;
      waiting = true;
      last = performance.now();
      try {
        if (typeof data.id !== 'string' || data.id.length > 80 || JSON.stringify(data.value)?.length > 2048)
          throw Error('Use a short event ID and up to 2 KB of result data.');
        // Frame messages can only stage an object for native review. Identity
        // always comes from this mounted frame, never from the message.
        const result = await api<{ status: string }>('piCanvasResult',
          { sessionId, canvasId, revision, event: data.id, value: data.value });
        if (!closed) {
          setError('');
          frame.current?.contentWindow?.postMessage({ type: 'bloom:status', status: result.status }, '*');
          await reloadRef.current();
        }
      } catch (err) {
        if (!closed) setError((err as Error).message);
      } finally {
        waiting = false;
      }
    }
    window.addEventListener('message', receive);
    return () => { closed = true; window.removeEventListener('message', receive); };
  }, [canvasId, sessionId, revision]);

  async function action(type: string, extra: object) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await api(type, { ...scope, ...extra });
      if (type === 'piCanvasPromote') {
        await onPromote();
        setNotice('Saved to Room apps in ' + rooms.find(r => r.id === room)?.card.name + '.');
        setShowOptions(false);
      }
      if (type === 'piCanvasResult') setReport('');
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={'stack compact piCanvas' + (expanded ? ' piExpanded' : '')} aria-label={title + ' Canvas'}>
      <div className="row">
        <strong>{title} · v{revision}</strong>
        <i />
        <button type="button" aria-expanded={showOptions} onClick={() => setShowOptions(!showOptions)}>Options</button>
        <Btn icon={expanded ? 'Minimize2' : 'Maximize2'} label={expanded ? 'Close expanded Canvas' : 'Expand Canvas'} run={expand} />
      </div>
      {showOptions && <div className="stack compact">
        {revision > 1 && <div className="row">
          <select value={version} aria-label="Earlier Canvas version" onChange={e => setVersion(Number(e.target.value))}>
            {Array.from({ length: revision - 1 }, (_, i) => revision - 1 - i).map(v => <option key={v} value={v}>Version {v}</option>)}
          </select>
          <button type="button" disabled={disabled || saving} onClick={() => void action('piCanvasRestore', { version })}>
            Restore
          </button>
        </div>}
        <div className="row">
          <select value={room} aria-label="Save Canvas to room" onChange={e => setRoom(e.target.value)}>
            {rooms.map(r => <option value={r.id} key={r.id}>{r.card.name}</option>)}
          </select>
          <button type="button" disabled={saving || !room} onClick={() => void action('piCanvasPromote', { room })}>
            Save to Room apps
          </button>
        </div>
      </div>}
      {notice && <small role="status">{notice}</small>}
      <iframe ref={frame} sandbox="allow-scripts" title={title + ' Canvas'}
        src={`/pi-canvas?id=${encodeURIComponent(canvasId)}&revision=${revision}`} />
      {error && <small role="alert">{error}</small>}
      {status === 'pending' && value && (
        <section className="stack compact piReview" aria-label="Review Canvas result">
          <strong>Review for Pi · {model || 'Choose a model'}</strong>
          <pre>{value}</pre>
          {pinned && <small>Unpin the HTML App to share with Pi.</small>}
          <div className="row">
            <button type="button" disabled={saving} onClick={() => void action('piCanvasDismiss', { resultId })}>Dismiss</button>
            <i />
            <button type="button" className="primary" disabled={pinned || !model || disabled || saving} onClick={send}>Send result</button>
          </div>
        </section>
      )}
      {report && status !== 'pending' && (
        <section className="stack compact">
          <small>Canvas script stopped · {report}</small>
          <div className="row">
            <button type="button" onClick={() => setReport('')}>Dismiss</button>
            <button type="button" disabled={saving} onClick={() => void action('piCanvasResult', {
              event: crypto.randomUUID(), value: { error: report },
            })}>Review report</button>
          </div>
        </section>
      )}
    </section>
  );
}
