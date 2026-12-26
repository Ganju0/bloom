import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { usePref } from './api';
import { Btn, Icon, Pop } from './ui';

// The window owns the draft across pane changes. Only the editor subscribes:
// typing should never redraw workspaces, history, quick actions or the run log.
export function createDraft() {
  let value = '';
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: string) {
      if (next === value) return;
      value = next;
      listeners.forEach(fn => fn());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

export function OvisComposer({
  store, mobile, busy, title, placeholder, expandedDraft, setExpandedDraft, notice, send, submitOnEnter,
}: {
  store:ReturnType<typeof createDraft>;
  mobile:boolean;
  busy:boolean;
  title:string;
  placeholder:string;
  expandedDraft:boolean;
  setExpandedDraft:(open:boolean)=>void;
  notice:string;
  send:()=>Promise<void>;
  submitOnEnter?:boolean;
}) {
  // Let the browser own typing, composition, undo and selection. React only
  // needs to know when the Send button should change state.
  const canSend = useSyncExternalStore(store.subscribe, () => /\S/.test(store.get()));
  const inline = useRef<HTMLTextAreaElement>(null);
  const count = useRef<HTMLElement>(null);
  const popDraftRef = useRef<HTMLTextAreaElement>(null);
  const [promptHeight, setPromptHeight] = usePref('ovisPromptHeight', 52);
  const promptDrag = useRef<{ pointer: number; y: number; height: number } | null>(null);
  const promptSize = (height: number) => setPromptHeight(Math.max(42, Math.min(280, height)));
  useLayoutEffect(() => {
    const sync = () => {
      const text = store.get();
      // Mirror the other field and programmatic changes (quick actions, send).
      for (const field of [inline.current, popDraftRef.current]) {
        if (field && field.value !== text) field.value = text;
      }
      if (count.current) count.current.textContent = text.length ? text.length.toLocaleString()+' chars' : '';
    };
    sync();
    return store.subscribe(sync);
  }, [store, expandedDraft]);
  useEffect(() => {
    if (!expandedDraft) return;
    const element = popDraftRef.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, [expandedDraft]);

  const action = (
    <button type="submit" className="primary" aria-label={busy ? 'Sending…' : 'Send'}
      title={busy ? 'Sending…' : 'Send'} disabled={busy || !canSend}>
      <Icon name="Send" />
    </button>
  );
  return (
    <>
      <form
        className="ovisComposer"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="ovisDraftWrap">
          {!mobile && (
            <div
              className="ovisResize"
              role="separator"
              tabIndex={0}
              aria-label="Resize prompt"
              aria-orientation="horizontal"
              aria-valuemin={42} aria-valuemax={280} aria-valuenow={promptHeight}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                promptDrag.current = { pointer: e.pointerId, y: e.clientY, height: e.currentTarget.parentElement!.clientHeight };
              }}
              onPointerMove={(e) => {
                const start = promptDrag.current;
                if (start?.pointer === e.pointerId) promptSize(start.height + start.y - e.clientY);
              }}
              onLostPointerCapture={() => { promptDrag.current = null; }}
              onDoubleClick={() => promptSize(52)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                promptSize(promptHeight + (e.key === 'ArrowUp' ? 16 : -16));
              }}
            />
          )}
          <textarea
            style={mobile ? undefined : { height: promptHeight }}
            ref={inline}
            onKeyDown={event=>{
              if (submitOnEnter && !mobile && !event.shiftKey && !event.nativeEvent.isComposing && event.key==='Enter') {
                event.preventDefault();
                if (!busy && !event.repeat) void send();
              }
            }}
            onChange={(event) => store.set(event.target.value)}
            placeholder={placeholder}
            rows={2}
          />
          <Btn
            label="Expand prompt"
            icon="Maximize2"
            size={13}
            cls="ovisDraftExpand"
            run={() => setExpandedDraft(true)}
          />
        </div>
        {action}
      </form>
      {expandedDraft && (
        <Pop
          title={title}
          position="ovisDraftPop"
          close={() => setExpandedDraft(false)}
        >
          <form
            className="ovisExpandedComposer"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            {notice && (
              <div className="ovisNotice" role="alert">
                {notice}
              </div>
            )}
            <textarea
              ref={popDraftRef}
              aria-label="Prompt editor"
              onChange={(event) => store.set(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.repeat) return;
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder={placeholder}
            />
            <div className="row ovisExpandedFooter">
              <small ref={count} />
              <i />
              {action}
            </div>
          </form>
        </Pop>
      )}
    </>
  );
}
