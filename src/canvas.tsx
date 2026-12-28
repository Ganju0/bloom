import { useLiveFrame } from './live-frame';
import { SceneDialogueButton } from './scene-dialogue';
import { canvasIssues } from '../server/canvas-issues.mjs';
import { extractCanvasHtml, canvasIntent } from '../server/canvas-html.mjs';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pausedBuiltins } from '../server/app-tools.mjs';
import { useEscapeLayer } from './ui';
import {
  api,
  branch,
  type Action,
  type CanvasLibrary,
  type CanvasSaveVersion,
  type InstalledApp,
  type Room,
  type Thread,
  type Turn,
  type VaultApp,
  type VaultLauncher,
} from './api';
import type { PromptProfile } from './inspector';
import { Btn, Icon } from './ui';
import './canvas.css';

export const htmlOf = extractCanvasHtml;

// Only explicit forks share a window. Regenerating similar HTML is a new app.
export function canvasOnPath(thread:Thread,id:string) {
  const copies=thread.canvasCopies || {};
  const original=copies[id] || id;
  return branch(thread).find(t=>(copies[t.id] || t.id)===original);
}

type Exposed = Record<string,unknown> | null;
function selectionText(value:Exposed) {
  if(value && Object.keys(value).length===1 && Array.isArray(value.selected) &&
    value.selected.every(item=>typeof item==='string' && item.trim() && !/[\n\r]/.test(item)))
    return value.selected.length ? value.selected.join('\n') : 'Nothing checked';
  return JSON.stringify(value,null,2);
}
// A fork or backup must wait for private saves as well as published choices.
const selectionWrites = new Map<string,Set<Promise<void>>>();
function pendingWrite(chat:string,write:Promise<void>){
  const writes=selectionWrites.get(chat) || new Set<Promise<void>>();
  selectionWrites.set(chat,writes);
  writes.add(write);
  const finish=()=>{
    writes.delete(write);
    if(!writes.size) selectionWrites.delete(chat);
  };
  void write.then(finish,finish);
}
export async function flushSelections(chat?:string) {
  if (chat && selectionWrites.has(chat)) await Promise.all(selectionWrites.get(chat)!);
}

type SelectionScope = {
  chat: string; leaf?: string | null; appId?: string; turn?: string; room?: string; branchLinked?: boolean;
};
function useSharedSelection(frame:React.RefObject<HTMLIFrameElement | null>,scope:SelectionScope,
    documentKey:string,active:boolean,paused:boolean,character:string,reload:()=>void) {
  const [exposed,displaySelection] = useState<Exposed>(null);
  const [selectionError,failSelection] = useState('');
  const [updating,showUpdating] = useState(false);
  const selectionRef = useRef<Exposed>(null);
  const pending = useRef(0);
  // A handler can update both the visible selection and a private save. A
  // successful app reply must wait for both, even if the save fails first.
  const lastSave=useRef<Promise<boolean>>(Promise.resolve(true));
  const trackSave=useCallback((write:Promise<void>)=>{
    lastSave.current=write.then(()=>true,()=>false);
    pendingWrite(scope.chat,write);
  },[scope.chat]);
  async function flush() {
    await flushSelections(scope.chat);
    if (!await lastSave.current) throw Error('The app could not save.');
  }
  useLayoutEffect(()=>{
    pending.current = 0;
    lastSave.current=Promise.resolve(true);
    selectionRef.current = null;
    displaySelection(null);
    failSelection('');
    showUpdating(false);
  },[documentKey]);
  const publishSelection = useCallback((value:Exposed, previous:Exposed)=>{
    const element = frame.current;
    const writes = selectionWrites.get(scope.chat) || [];
    const saved = lastSave.current;
    pending.current++;
    showUpdating(true);
    const task:Promise<void> = Promise.allSettled(writes).then(async()=>{
      try {
        if (scope.appId && !await saved) throw Error('The app could not save. Reload it before sharing changes.');
        await api(scope.appId ? 'vaultExpose' : 'canvasExpose',{...scope,previous,value});
        if (element === frame.current) {
          displaySelection(value);
          failSelection('');
        }
      } catch (e) {
        if (element === frame.current) failSelection((e as Error).message);
        throw e;
      } finally {
        if (element === frame.current && --pending.current === 0) showUpdating(false);
      }
    });
    pendingWrite(scope.chat,task);
  },[scope]);
  useLayoutEffect(()=>{
    function receive(e:MessageEvent) {
      if (!active || e.origin!=='null' || !frame.current || e.source!==frame.current.contentWindow) return;
      const data = e.data;
      if(data?.type==='bloom:selection-error') {
        failSelection('That choice would exceed 4 KB. Your previous selection is intact.');
        return;
      }
      if (data?.type !== 'bloom:expose' && data?.type !== 'bloom:selection-ready') return;
      let value:Exposed;
      try {
        const encoded=JSON.stringify(data.value);
        if (!encoded || new TextEncoder().encode(encoded).length>4096) throw Error();
        value=JSON.parse(encoded);
        if (value!==null && (typeof value!=='object' || Array.isArray(value))) throw Error();
      } catch {failSelection('Expose an object of up to 4 KB, or null.');return;}
      if (data.type==='bloom:selection-ready') {
        selectionRef.current = value;
        displaySelection(value);
        return;
      }
      if (paused) { failSelection('Canvas is paused.'); return; }
      // An app commonly publishes its saved selection while rendering. Replaying
      // it after another device has edited the same branch creates a false conflict.
      if (JSON.stringify(selectionRef.current) === JSON.stringify(value)) return;
      publishSelection(value,selectionRef.current);
      selectionRef.current=value;
    }
    window.addEventListener('message',receive);
    return ()=>window.removeEventListener('message',receive);
  },[active,publishSelection,paused]);

  // Another device or a second view may have changed the
  // checklist. Never replace an open document with unsaved inputs silently.
  useEffect(()=>{
    if(!active || paused) return;
    let current=true;
    async function check(event:Event) {
      const patch=(event as CustomEvent).detail;
      if (patch && (scope.appId
          ? patch.appId!==scope.appId || patch.room!==scope.room || patch.leaf!==(scope.branchLinked ? scope.leaf : null)
          : patch.turn!==scope.turn || patch.leaf!==scope.leaf)) return;
      if (pending.current || !frame.current) return;
      const previous=selectionRef.current;
      try {
        const result=await api<{exposed?:Exposed;stale?:boolean}>(scope.appId ? 'vaultSelection' : 'canvasReview',scope);
        if (current && previous===selectionRef.current &&
            (result.stale || JSON.stringify(previous)!==JSON.stringify(result.exposed ?? null)))
          failSelection('The selection changed in another window. Reload to see it.');
      } catch { /* A navigation can invalidate the snapshot while checking. */ }
    }
    window.addEventListener('bloom-canvas-selection',check);
    return ()=>{
      current=false;
      window.removeEventListener('bloom-canvas-selection',check);
    };
  },[scope,paused,active,documentKey]);

  const disclosure = active && (selectionError ? <div className="row canvasExposure" role="alert">
        <span>{selectionError}</span>
        <button onClick={reload}>{scope.appId ? 'Reload app' : 'Reload canvas'}</button>
      </div> : !paused && (exposed || updating) && <details className="canvasExposure">
        <summary>{updating ? 'Updating selection…' : character+' can read the selection'}</summary>
        <pre>{selectionText(exposed)}</pre>
        <button disabled={updating} onClick={()=>{
          publishSelection(null,selectionRef.current);
          selectionRef.current=null;
          frame.current?.contentWindow?.postMessage({type:'bloom:clear-selection'},'*');
        }}>Clear shared selection</button>
      </details>);
  return {error:selectionError, disclosure, trackSave, flush};
}

export function htmlProposal(text: string) {
  const html = htmlOf(text);
  if (!html) return;
  const intent = canvasIntent(html);
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1].replace(/\s+/g,' ').trim().slice(0,80);
  return {html, intent, title};
}

// Wallpaper selection remains an explicit destination choice on a wallpaper
// offer. Promotion of one-off HTML lives in the Canvas library.
function WallpaperOffer({turn,room,mobile,act,html}: {
  turn:Turn; room:Room; mobile:boolean; act:Action; html:string;
}) {
  const [choosing,choose]=useState(false);
  const [applied,appliedTo]=useState('');
  const [busy,setBusy]=useState(false);
  async function publish(view:string) {
    setBusy(true);
    try {
      if (await act('htmlWallpaper',{room:room.id,chat:turn.chat,turn:turn.id,reviewedHtml:html,view})) {
        appliedTo(view==='both' ? 'Phone and desktop' : view==='mobile' ? 'Phone' : 'Desktop');
        choose(false);
      }
    } finally { setBusy(false); }
  }
  return <div className="htmlActions">
    {choosing ? <>
      <small>Set wallpaper in {room.card.name}’s room</small>
      {((mobile ? ['mobile','desktop'] : ['desktop','mobile']).concat('both')).map(view =>
        <button key={view} disabled={busy} onClick={()=>void publish(view)}>
          {view==='mobile' ? 'Phone' : view==='desktop' ? 'Desktop' : 'Both'}
        </button>)}
      <button disabled={busy} onClick={()=>choose(false)}>Cancel</button>
    </> : <>
      <button className="suggested" onClick={()=>choose(true)}><Icon name="Image" size={14}/>Set wallpaper</button>
      {applied && <small role="status">Wallpaper applied · {applied}</small>}
    </>}
  </div>;
}

type ReplyCanvasProps = Props & {
  turn:Turn; room:Room; mobile:boolean; open:(name:string)=>void;
  proposal:NonNullable<ReturnType<typeof htmlProposal>>;
};

export function ReplyCanvas(props:ReplyCanvasProps) {
  const {turn,room,mobile,open,proposal,act}=props;
  const app=room.vaultApps?.find(a=>a.sourceTurn===turn.id);
  const title=proposal.title || 'Canvas';
  const manager=()=>open('canvas:'+turn.id);
  return <div className="game">
    {mobile && !app ? <PhoneCanvas {...props} /> : <div className="row">
      <button className="line" onClick={app ? ()=>open('vault-'+app.id) : manager}>
        <Icon name={app?'Play':'PanelsTopLeft'} />
        <span>{app ? app.title : title}</span>
        <small>{app ? 'Open app' : 'Open canvas'}</small>
      </button>
      {app && <Btn icon="PanelsTopLeft" label="Open original in Canvas" run={manager}/>}
    </div>}
    {proposal.intent==='wallpaper' && <WallpaperOffer {...{turn,room,mobile,act}} html={proposal.html}/>}
  </div>;
}

// Keep one iframe mounted while moving into and out of the browser's top
// layer. A portal swap would reload the document and erase unsaved inputs.
function PhoneCanvas(props:ReplyCanvasProps) {
  const {turn,proposal,open}=props;
  const dialog=useRef<HTMLDialogElement>(null);
  const [hidden,hide]=useState(false);
  const [popup,setPopup]=useState(false);
  const title=proposal.title || 'Canvas';
  useLayoutEffect(()=>{
    function present(event:Event) {
      if ((event as CustomEvent).detail===turn.id) { hide(false); setPopup(true); }
    }
    window.addEventListener('bloom-present-canvas',present);
    return ()=>window.removeEventListener('bloom-present-canvas',present);
  },[turn.id]);
  useLayoutEffect(()=>{
    const el=dialog.current;
    if (!el) return;
    if (el.open) el.close();
    if (popup) el.showModal();
    else if (!hidden) el.setAttribute('open','');
  },[popup,hidden]);
  return <>
    <div className="row">
      <button className="line" aria-expanded={!hidden} aria-label={hidden?'Show canvas':'Hide canvas'}
        onClick={()=>hide(!hidden)}>
        <Icon name="PanelsTopLeft"/><span>{title}</span><small>{hidden?'Show':'Hide'}</small>
      </button>
      <Btn icon="Maximize2" label="Expand canvas" run={()=>{hide(false);setPopup(true);}}/>
      <Btn icon="Layers" label="Open in Canvas app" run={()=>open('canvas:'+turn.id)}/>
    </div>
    <dialog ref={dialog} className="phoneCanvas" aria-label={title}
      onCancel={e=>{e.preventDefault();setPopup(false);}}
      onClick={e=>{if (popup && e.target===e.currentTarget) setPopup(false);}}>
      {popup && <header className="floatingCanvasBar">
        <strong>{title}</strong><i/>
        <Btn icon="X" label="Close canvas popup" run={()=>setPopup(false)}/>
      </header>}
      {!hidden && <Game {...props} lazy={!popup}/>}
    </dialog>
  </>;
}

type Props = {
  thread: Thread;
  act: Action;
  profile: PromptProfile;
  model: string;
  character: string;
  busy: boolean;
  installedApps?: InstalledApp[];
  readOnly?: boolean;
};
type Receipt = { id: string; status: 'pending' | 'shared'; value: string };

// Only this component can turn a widget event into a review. Sending is a
// separate native button action. The frame never chooses the target or model.
export function Game({
  turn,
  thread,
  act,
  profile,
  model,
  character,
  busy,
  installedApps,
  readOnly,
  reloadKey = 0,
  lazy = false,
  onSaved,
}: Props & { turn: Turn; lazy?:boolean; reloadKey?: number; onSaved?: () => void }) {
  const { chat } = thread;
  const paused = pausedBuiltins(installedApps).canvas;
  const frame = useRef<HTMLIFrameElement>(null);
  const issueSent = useRef('');
  const [error, report] = useState('');
  const [saving, wait] = useState(false);
  const [receipt, show] = useState<Receipt>();
  const sequence = useRef(0);
  const path = useMemo(() => new Set(branch(thread).map((t) => t.id)), [thread]);
  const active = !readOnly && path.has(turn.id);
  // Keep the live document when a reply is appended. Loading an earlier
  // branch or a sibling must restore its own result, even for a shared turn.
  const sourceKey = [turn.id, turn.revision, reloadKey].join(':');
  const [view, setView] = useState({ leaf: chat.leaf, mounted:chat.leaf, turns:thread.turns, sourceKey, epoch:0 });
  if (view.leaf !== chat.leaf || view.sourceKey !== sourceKey) {
    const appended = view.sourceKey===sourceKey && path.has(view.leaf) && !view.turns.some(t=>t.id===chat.leaf);
    setView({leaf:chat.leaf, mounted:appended ? view.mounted : chat.leaf, turns:thread.turns,
      sourceKey, epoch:appended ? view.epoch : view.epoch+1});
  }
  const scope = useMemo(
    () => ({
      turn: turn.id,
      revision: turn.revision,
      chat: chat.id,
      leaf: chat.leaf,
      contextId: chat.contextId,
    }),
    [turn.id, turn.revision, chat.id, chat.leaf, chat.contextId],
  );
  const [retryFrame,reloadFrame] = useState(0);
  const documentKey = [sourceKey, view.epoch, retryFrame].join(':');
  const selection = useSharedSelection(frame,scope,documentKey,active,paused,character,()=>{
    setView({...view,mounted:chat.leaf});
    reloadFrame(v=>v+1);
  });
  useLiveFrame(frame,{kind:'canvas',flush:selection.flush,id:turn.id,chat:chat.id,leaf:chat.leaf,room:chat.room,
    enabled:active && !paused && !selection.error,title:'Canvas',version:turn.revision || ''},documentKey);

  const notify = useCallback((status: 'pending' | 'shared' | 'dismissed' | 'error') => {
    // Sandboxed frames have an opaque origin. Return only the state of
    // their own handoff, never a chat ID, model, transcript or host token.
    frame.current?.contentWindow?.postMessage({ type: 'bloom:status', status }, '*');
  }, []);
  const review=useRef<AbortController|null>(null);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    review.current?.abort();
    const controller=review.current=new AbortController();
    try {
      const response = await api<{ result?: Receipt }>('canvasReview', scope,controller.signal);
      if (request === sequence.current) {
        show(response.result);
        if (response.result) notify(response.result.status);
        else notify('dismissed');
      }
    } catch (e) {
      if (request === sequence.current) report((e as Error).message);
    }
  }, [scope, notify]);
  useEffect(() => {
    show(undefined);
    report('');
  }, [scope]);
  useEffect(() => {
    const cancelReview=()=>{
      sequence.current++;
      review.current?.abort();
    };
    if (!active || !thread.canvasVersion) {
      show(undefined);
      return cancelReview;
    }
    const restore=(e:PageTransitionEvent)=>{if(e.persisted) void refresh()};
    window.addEventListener('pagehide',cancelReview);
    window.addEventListener('pageshow',restore);
    void refresh();
    return ()=>{
      cancelReview();
      window.removeEventListener('pagehide',cancelReview);
      window.removeEventListener('pageshow',restore);
    };
  }, [active, refresh, thread.canvasVersion]);

  useEffect(() => {
    let stopped = false;
    let last = -Infinity;
    let outstanding = false;
    let savingStateNow = false;
    let queuedSave: string | undefined;
    const writeSave = async (encoded: string) => {
      queuedSave = encoded;
      if (savingStateNow) return;
      savingStateNow = true;
      try {
        while (!stopped && queuedSave !== undefined) {
          const next: string = queuedSave;
          queuedSave = undefined;
          await api('game', { ...scope, state: JSON.parse(next) });
          if (!stopped) onSaved?.();
        }
      } finally {
        savingStateNow = false;
      }
    };
    const receive = async (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== 'null') return;
      const data = e.data;
      if (data?.type==='bloom:canvas-issue') {
        const key=JSON.stringify([scope.turn,scope.revision]);
        if (active && !paused && issueSent.current!==key && canvasIssues.includes(data.kind)) {
          issueSent.current=key;
          void api('canvasIssue',{...scope,kind:data.kind}).catch(()=>{});
        }
        return;
      }
      if (!data || !['bloom:save', 'bloom:result'].includes(data.type)) return;
      const savingState = data.type === 'bloom:save';
      if (!active || (!savingState && (outstanding || performance.now() - last < 400))) return;
      try {
        if (savingState) {
          const running=savingStateNow;
          const save=(async()=>{
            const encoded = JSON.stringify(data.state);
            if (!encoded || encoded.length >= 100000) throw Error('Game save too large.');
            await writeSave(encoded);
          })();
          if (!running) selection.trackSave(save);
          await save;
        } else {
          last = performance.now();
          outstanding = true;
          if (typeof data.id !== 'string' || data.id.length > 80 || JSON.stringify(data.value)?.length > 2048)
            throw Error('Use a short event ID and up to 2 KB of result data.');
          await api('canvasResult', { ...scope, event: data.id, value: data.value });
          if (!stopped) {
            report('');
            await refresh();
          }
        }
      } catch (e) {
        if (!stopped && !savingState) notify('error');
        if (!stopped) report(savingState ? 'Game save failed.' : (e as Error).message);
      } finally {
        if (!savingState) outstanding = false;
      }
    };
    window.addEventListener('message', receive);
    return () => {
      stopped = true;
      window.removeEventListener('message', receive);
    };
  }, [scope, active, paused, refresh, notify, onSaved]);

  const decide = async (send: boolean) => {
    if (!receipt || saving) return;
    wait(true);
    report('');
    const result = await act(send ? 'shareCanvas' : 'canvasDismiss', {
      ...scope,
      result: receipt.id,
      ...(send ? { profile } : {}),
    });
    if (result) {
      notify(send ? 'shared' : 'dismissed');
      if (!send) show(undefined);
    } else await refresh();
    wait(false);
  };
  return (
    <>
      <iframe
        title="Game canvas"
        loading={lazy ? 'lazy' : 'eager'}
        sandbox="allow-scripts"
        ref={frame}
        key={documentKey}
        src={'/canvas?id=' + encodeURIComponent(turn.id) + (view.mounted ? '&leaf='+encodeURIComponent(view.mounted) : '') + (reloadKey ? '&r=' + reloadKey : '')}
      />
      {selection.disclosure}
      {error && <small role="alert">{error}</small>}
      {!active && <small>Preview only. Open this branch in Chat to save or share results.</small>}
      {active && receipt && (
        <section className="canvasResult" aria-label="Canvas result">
          {receipt.status === 'shared' ? (
            <small role="status">Result sent to chat</small>
          ) : (
            <>
              <strong>Canvas result</strong>
              <pre tabIndex={0}>{JSON.stringify(JSON.parse(receipt.value), null, 2)}</pre>
              <small>
                {paused
                  ? 'Canvas result handoff is paused in Apps.'
                  : model
                    ? character + ' will reply once using ' + model + '.'
                    : 'Choose a chat model to send this result.'}
              </small>
              <div className="row">
                <button disabled={saving} onClick={() => decide(false)}>
                  Dismiss
                </button>
                <i />
                <button className="primary" disabled={saving || busy || !model || paused} onClick={() => decide(true)}>
                  Send to chat
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}

export function VaultFrame({
  roomId,
  app,
  chatId,
  leafId,
  contextId,
  paused,
  reloadKey,
  onSaved,
  onReload,
  onIssue,
  onPort,
}: {
  onIssue?: (kind:string)=>void;
  onPort?: (port: MessagePort | null) => void;
  roomId: string;
  app: Pick<VaultLauncher, 'id' | 'webApp' | 'title' | 'version' | 'branchLinked' | 'worldSaveId' | 'worldSaveRevision' | 'chatId'>;
  chatId: string;
  leafId?: string;
  contextId?: string | null;
  paused: boolean;
  reloadKey: number;
  onSaved?: () => void;
  onReload: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState('');
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  // An unbound room app stays mounted when the user switches chats. A
  // different binding, branch-linked save or world needs a fresh document.
  const branchScope = [roomId,app.chatId,app.worldSaveId,...(app.branchLinked ? [chatId,leafId] : [])].join(':');
  const documentKey = app.version + ':' + reloadKey + ':' + branchScope;
  const scope = useMemo(()=>({
    room:roomId, appId:app.id, version:app.version, chat:chatId, leaf:leafId || null,
    contextId:contextId ?? null, boundChat:app.chatId, branchLinked:app.branchLinked, worldSaveId:app.worldSaveId,
  }),[roomId,app.id,app.version,app.chatId,app.branchLinked,app.worldSaveId,chatId,leafId,contextId]);
  const [conflict, setConflict] = useState(false);
  const active = !conflict && (!app.chatId || app.chatId===chatId);
  const selection = useSharedSelection(frame,scope,documentKey,active,paused,'The assistant',onReload);
  const saveTracker=useRef(selection.trackSave);
  saveTracker.current=selection.trackSave;
  useLiveFrame(frame,{kind:'app',onIssue,flush:selection.flush,id:app.id,title:app.title,version:app.version,chat:chatId,leaf:leafId,
    room:roomId,enabled:active && !paused && !selection.error,branchLinked:app.branchLinked},documentKey);
  const worldRevRef = useRef<number | undefined>(app.worldSaveRevision);
  const latestPropRevRef = useRef<number | undefined>(app.worldSaveRevision);
  latestPropRevRef.current = app.worldSaveRevision;
  useEffect(() => {
    worldRevRef.current = app.worldSaveId ? undefined : latestPropRevRef.current;
    setConflict(false);
    setError('');
  }, [roomId, app.id, app.version, app.worldSaveId, documentKey]);
  useEffect(() => {
    if (
      app.worldSaveId &&
      typeof app.worldSaveRevision === 'number' &&
      typeof worldRevRef.current === 'number' &&
      app.worldSaveRevision !== worldRevRef.current
    ) {
      setConflict(true);
      setError('Shared world save changed elsewhere. Reload before saving.');
    }
  }, [app.worldSaveId, app.worldSaveRevision]);

  useLayoutEffect(() => {
    if (!onPort) return;
    let port: MessagePort | undefined;
    const connect = (event: MessageEvent) => {
      if (port || !frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null' ||
          event.data?.type !== 'bloom:viewer' || event.data.version !== app.version || event.ports.length !== 1) return;
      port = event.ports[0];
      onPort(port);
    };
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      port?.close();
      onPort(null);
    };
  }, [onPort, app.id, app.version, reloadKey, branchScope]);

  useLayoutEffect(() => {
    let stopped = false;
    let queue = Promise.resolve();
    let revision:string|undefined;
    // Already queued writes belong to this exact document, even if the
    // window closes while its previous write is in flight.
    let worldRevision:number|undefined;
    const receive = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== 'null') return;
      if (e.data?.type === 'bloom:vault-loaded') {
        if (
          e.data.appId === app.id &&
          (e.data.worldSaveId || '') === (app.worldSaveId || '') &&
          String(e.data.reloadKey ?? '0') === String(reloadKey) &&
          typeof e.data.saveRevision === 'string' && !revision
        ) {
          revision=e.data.saveRevision;
          if (!app.worldSaveId) return;
          worldRevRef.current = worldRevision = e.data.worldSaveRevision;
          if (!stopped) {
            if (
              typeof latestPropRevRef.current === 'number' &&
              latestPropRevRef.current !== e.data.worldSaveRevision
            ) {
              setConflict(true);
              setError('Shared world save changed elsewhere. Reload before saving.');
            } else {
              setConflict(false);
              setError('');
            }
          }
        }
        return;
      }
      if (e.data?.type !== 'bloom:save') return;
      const rawState = e.data.state;
      const save = queue.then(async () => {
        try {
          if (!revision) throw Error('App save changed elsewhere. Reload before saving.');
          const encoded = JSON.stringify(rawState);
          if (!encoded || encoded.length >= 100000) throw Error('App save too large.');
          const payload: Record<string, unknown> = {
            room: roomId,
            appId: app.id,
            version: app.version,
            expectedSave: revision,
            ...(app.branchLinked && chatId && leafId ? { chat: chatId, leaf: leafId } : {}),
            state: JSON.parse(encoded),
          };
          if (app.worldSaveId) payload.expectedWorldRevision = worldRevision;
          const res = await api<{ worldSaveRevision?: number; saveRevision:string }>('vaultSaveState', payload);
          revision=res.saveRevision;
          worldRevision=res.worldSaveRevision;
          if (!stopped) {
            if (typeof worldRevision === 'number') worldRevRef.current=worldRevision;
            setError('');
            setConflict(false);
            onSavedRef.current?.();
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'App save failed.';
          const isConflict = /changed elsewhere|conflict/i.test(msg);
          if (!stopped) try {
            frame.current?.contentWindow?.postMessage(
              { type: 'bloom:save-error', conflict: isConflict, error: msg },
              '*',
            );
          } catch {}
          if (!stopped) {
            setConflict(isConflict);
            setError(msg);
          }
          throw err;
        }
      });
      saveTracker.current(save);
      queue=save.catch(()=>{});
    };
    window.addEventListener('message', receive);
    return () => {
      stopped = true;
      window.removeEventListener('message', receive);
    };
  }, [roomId, app.id, app.version, app.branchLinked, branchScope, app.worldSaveId, reloadKey]);

  if (app.branchLinked && !leafId) return (
    <div className="libraryEmpty" role="status">Send the first message to start a branch save for {app.title}.</div>
  );
  return (
    <>
      <iframe
        title={app.title}
        sandbox={app.webApp ? 'allow-scripts allow-pointer-lock' : 'allow-scripts'}
        ref={frame}
        key={`vault:${app.id}:${app.version}:${documentKey}`}
        src={`${app.webApp ? '/web-app/'+encodeURIComponent(app.id)+'/'+app.version+'/index.html' : '/vault-app'}?id=${encodeURIComponent(app.id)}&room=${encodeURIComponent(roomId)}&v=${app.version}&r=${reloadKey}&viewer=${onPort ? 1 : 0}${app.branchLinked || app.chatId ? '&chat='+encodeURIComponent(chatId) : ''}${app.branchLinked && leafId ? '&leaf='+encodeURIComponent(leafId) : ''}`}
      />
      {!error && selection.disclosure}
      {error && (
        <div className="row" role="alert" style={{ gap: 6, padding: '4px 8px', alignItems: 'center' }}>
          <small style={{ flex: '1 1 auto' }}>{error}</small>
          {conflict && onReload && (
            <button
              type="button"
              onClick={() => {
                setError('');
                setConflict(false);
                onReload();
              }}
            >
              Reload latest
            </button>
          )}
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setError('');
              setConflict(false);
            }}
          >
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}

function titleOfTurn(turn: Turn, index: number) {
  return turn.content.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim() || 'Canvas ' + (index + 1);
}

function formatTime(ms: number) {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

// Full screen resizes the existing window. Reparenting the document
// through a portal would reset its inputs, media and JavaScript state.
export function CanvasFullscreenControls({ close }: { close: () => void }) {
  useEscapeLayer(close);
  return <div className="vaultFsBar">
    <SceneDialogueButton/>
    <Btn icon="Minimize2" label="Close fullscreen HTML" cls="vaultFsBtn" run={close}/>
  </div>;
}

export function Canvas({
  roomId,
  selected,
  libraryRevision,
  pinned = false,
  menuOpen = false,
  onOpenApp,
  roomApps,
  onOpenPi,
  onPopOut,
  onCloseWindow,
  onFullscreen,
  ...props
}: Props & { onFullscreen: () => void; roomId?: string; selected: string; libraryRevision?: string; pinned?: boolean; menuOpen?: boolean; onOpenApp?: (appId: string) => void; roomApps?: VaultLauncher[]; onOpenPi?: () => void; onPopOut?: (turnId: string) => void; onCloseWindow?: () => void }) {
  const effectiveRoom = roomId || props.thread.chat.room;
  const chatId = props.thread.chat.id;
  const allChatTurns = useMemo(
    () => props.thread.turns.filter(t => t.role === 'assistant' && (t.hasCanvas || htmlOf(t.content)) && (!pinned || t.id===selected)),
    [props.thread.turns,pinned,selected],
  );

  const [library, setLibrary] = useState<CanvasLibrary | null>(null);
  const titles = useMemo(()=>new Map(library?.chatCanvases.map(entry=>[entry.turnId,entry.title])),[library]);
  const titleFor = (turn:Turn, index:number) =>
    turn.bodyDeferred && titles.has(turn.id) ? titles.get(turn.id)! : titleOfTurn(turn,index);
  const initial = selected && !selected.startsWith('vault-') ? 'turn:' + selected : '';
  const [selection, setSelection] = useState(initial);
  const [panel, setPanel] = useState<'none' | 'versions' | 'saveApp' | 'trash' | 'actions'>('none');
  const [saveVersions, setSaveVersions] = useState<CanvasSaveVersion[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [savedAppNotice, setSavedAppNotice] = useState<{ id: string; title: string } | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [undoAction, setUndoAction] = useState<{ kind: 'unhide'; turnId: string; title: string } | null>(null);

  // Save-to-Apps form state
  const [appTitle, setAppTitle] = useState('');
  const [appDesc, setAppDesc] = useState('');
  const [appNote, setAppNote] = useState('');
  const [targetAppId, setTargetAppId] = useState('');
  const [savingApp, setSavingApp] = useState(false);

  const loadLibrary = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/canvas-library?room=${encodeURIComponent(effectiveRoom)}&chat=${encodeURIComponent(chatId)}`,
      );
      if (res.ok) {
        const data = (await res.json()) as CanvasLibrary;
        setLibrary(data);
      }
    } catch {
      // Keep working with local chat turns if library fetch fails
    }
  }, [effectiveRoom, chatId]);

  useEffect(() => {
    if (pinned && !menuOpen) { setPanel('none'); return; }
    void loadLibrary();
  }, [loadLibrary, libraryRevision, props.thread.turns.length, props.thread.chat.leaf, pinned, menuOpen]);

  useEffect(() => {
    if (initial) setSelection(initial);
  }, [initial]);

  const hiddenIds = useMemo(
    () => new Set((library?.hiddenCanvases || []).map((h) => h.turnId)),
    [library?.hiddenCanvases],
  );
  const visibleChatTurns = useMemo(
    () => allChatTurns.filter((t) => !hiddenIds.has(t.id)),
    [allChatTurns, hiddenIds],
  );
  const roomCanvases = library?.roomCanvases || [];
  const vaultApps = library?.vaultApps.filter(a=>!a.webApp) || [];
  const hiddenCanvases = library?.hiddenCanvases || [];
  const trashedApps = library?.trashedApps || [];

  // Resolve current selection cleanly (quick chat canvases & room history only; saved apps run standalone)
  const resolved = useMemo(() => {
    if (pinned) {
      const turn = visibleChatTurns.find(t=>t.id===selected);
      return turn ? {kind:'chat' as const,turn} : null;
    }
    if (selection.startsWith('room:')) {
      const rest = selection.slice(5);
      const entry = roomCanvases.find((c) => `${c.chatId}:${c.turnId}` === rest);
      if (entry) return { kind: 'room' as const, entry };
    }
    if (selection.startsWith('turn:')) {
      const turnId = selection.slice(5);
      const turn = visibleChatTurns.find((t) => t.id === turnId);
      if (turn) return { kind: 'chat' as const, turn };
    }
    if (visibleChatTurns.length) return { kind: 'chat' as const, turn: visibleChatTurns[visibleChatTurns.length - 1] };
    if (roomCanvases.length) return { kind: 'room' as const, entry: roomCanvases[0] };
    return null;
  }, [selection, selected, visibleChatTurns, roomCanvases, pinned]);

  const pickerValue =
    resolved?.kind === 'chat'
      ? `turn:${resolved.turn.id}`
      : resolved?.kind === 'room'
        ? `room:${resolved.entry.chatId}:${resolved.entry.turnId}`
        : '';

  const [versionsState, setVersionsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [versionsError, setVersionsError] = useState('');

  const loadVersions = useCallback(async () => {
    if (!resolved) return;
    setVersionsState('loading');
    setVersionsError('');
    try {
      if (resolved.kind === 'chat') {
        const res = await api<{ versions: CanvasSaveVersion[] }>('canvasSaveVersions', {
          chat: chatId,
          turn: resolved.turn.id,
        });
        setSaveVersions(res.versions || []);
      } else {
        setSaveVersions([]);
      }
      setVersionsState('ready');
    } catch {
      setVersionsState('error');
      setVersionsError('Could not load saved versions.');
    }
  }, [resolved, chatId]);

  useEffect(() => {
    if (panel === 'versions') void loadVersions();
  }, [panel, loadVersions]);

  const currentChatMeta =
    resolved?.kind === 'chat'
      ? library?.chatCanvases.find((c) => c.turnId === resolved.turn.id)
      : undefined;

  const openSaveToApps = () => {
    if (!resolved) return;
    const defaultTitle =
      resolved.kind === 'chat'
        ? titleFor(resolved.turn, visibleChatTurns.indexOf(resolved.turn))
        : resolved.entry.title;
    setAppTitle(defaultTitle);
    setAppDesc('');
    setAppNote('');
    setTargetAppId('');
    setErrMsg('');
    setPanel(panel === 'saveApp' ? 'none' : 'saveApp');
  };

  const submitSaveToApps = async () => {
    if (!resolved || savingApp) return;
    setSavingApp(true);
    setErrMsg('');
    try {
      const existing = targetAppId ? vaultApps.find((a) => a.id === targetAppId) : undefined;
      const res = await api<{ app: VaultApp }>('vaultSaveApp', {
        room: effectiveRoom,
        title: appTitle.trim() || existing?.title || 'Saved App',
        description: appDesc.trim(),
        note: appNote.trim(),
        appId: existing?.id,
        expectedVersion: existing?.version,
        chat: resolved.kind === 'chat' ? chatId : resolved.entry.chatId,
        turn: resolved.kind === 'chat' ? resolved.turn.id : resolved.entry.turnId,
      });
      await loadLibrary();
      setPanel('none');
      setUndoAction(null);
      setSavedAppNotice({ id: res.app.id, title: res.app.title });
      setStatusMsg(`Saved "${res.app.title}" (v${res.app.version}) to Apps.`);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not save app.');
    } finally {
      setSavingApp(false);
    }
  };

  const restoreSaveVersion = async (versionId?: string) => {
    if (resolved?.kind !== 'chat') return;
    setErrMsg('');
    try {
      await api('canvasRestoreSave', {
        chat: chatId,
        turn: resolved.turn.id,
        revision: resolved.turn.revision,
        leaf: props.thread.chat.leaf,
        contextId: props.thread.chat.contextId,
        ...(versionId ? { versionId } : {}),
      });
      setReloadKey((k) => k + 1);
      await Promise.all([loadVersions(), loadLibrary()]);
      setStatusMsg(versionId ? 'Restored selected save snapshot.' : 'Undid last canvas save.');
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not restore save.');
    }
  };

  const clearSaveState = async () => {
    if (resolved?.kind !== 'chat') return;
    setErrMsg('');
    try {
      await api('canvasClearSave', {
        chat: chatId,
        turn: resolved.turn.id,
        revision: resolved.turn.revision,
        leaf: props.thread.chat.leaf,
        contextId: props.thread.chat.contextId,
      });
      setReloadKey((k) => k + 1);
      await Promise.all([loadVersions(), loadLibrary()]);
      setStatusMsg('Cleared saved state. You can undo from Versions.');
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not clear save.');
    }
  };

  const deleteCurrent = async () => {
    if (!resolved || resolved.kind !== 'chat') return;
    setErrMsg('');
    try {
      const title = titleFor(resolved.turn, visibleChatTurns.indexOf(resolved.turn));
      await api('canvasHide', { chat: chatId, turn: resolved.turn.id });
      setSavedAppNotice(null);
      setUndoAction({ kind: 'unhide', turnId: resolved.turn.id, title });
      setStatusMsg(`Removed "${title}" from Canvas list (chat message kept).`);
      setPanel('none');
      await loadLibrary();
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not delete item.');
    }
  };

  const runUndo = async () => {
    if (!undoAction) return;
    setErrMsg('');
    try {
      await api('canvasUnhide', { chat: chatId, turn: undoAction.turnId });
      setSelection(`turn:${undoAction.turnId}`);
      setStatusMsg(`Restored "${undoAction.title}" to Canvas list.`);
      setUndoAction(null);
      await loadLibrary();
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Undo failed.');
    }
  };

  const downloadHref =
    resolved?.kind === 'chat'
      ? `/api/canvas-download?id=${encodeURIComponent(resolved.turn.id)}`
      : resolved?.kind === 'room'
        ? `/api/canvas-download?id=${encodeURIComponent(resolved.entry.turnId)}`
        : '';

  const trashCount = hiddenCanvases.length + trashedApps.length;

  if (!resolved) {
    if (pinned) {
      return (
        <div className="stack fill pad canvasEmpty">
          <p className="empty">This canvas is no longer visible on its original turn.</p>
          <div className="row">
            {undoAction && (
              <button type="button" onClick={runUndo}>
                Undo delete
              </button>
            )}
            {onCloseWindow && (
              <button type="button" onClick={onCloseWindow}>
                Close window
              </button>
            )}
          </div>
        </div>
      );
    }
    return (
      <div className="stack fill canvasApp canvasStart">
        <div className="libraryEmpty">
          <Icon name="PanelsTopLeft" size={28}/>
          <strong>No canvases yet</strong>
          <p>Ask {props.character} for an interactive preview in chat. Save it to Room apps to open it on its own.</p>
          {onOpenPi && <Btn icon="Brain" label="Open Pi Agent" run={onOpenPi}>Open Pi Agent</Btn>}
        </div>
        {!!roomApps?.length && onOpenApp && (
          <section className="canvasRoomApps" aria-label="Room apps">
            <strong>Room apps</strong>
            {roomApps.map(app => (
              <button className="settingRow" key={app.id} onClick={() => onOpenApp(app.id)}>
                <Icon name="PanelsTopLeft" size={16}/><span>{app.title}</span><i/><Icon name="ChevronRight" size={16}/>
              </button>
            ))}
          </section>
        )}
        {trashCount > 0 && (
          <div className="stack compact canvasPanel">
            <strong>Trash ({trashCount})</strong>
            {hiddenCanvases.map((h) => (
              <div className="row canvasVersionRow" key={h.turnId}>
                <span>{h.title}</span>
                <i />
                <button
                  type="button"
                  onClick={async () => {
                    await api('canvasUnhide', { chat: chatId, turn: h.turnId });
                    setSelection(`turn:${h.turnId}`);
                    await loadLibrary();
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
            {trashedApps.map((a) => (
              <div className="row canvasVersionRow" key={a.id}>
                <span>{a.title} (App)</span>
                <i />
                <button
                  type="button"
                  onClick={async () => {
                    await api('vaultRestoreApp', { room: effectiveRoom, appId: a.id });
                    await loadLibrary();
                    onOpenApp?.(a.id);
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const expand = <Btn icon="Maximize2" label="Fullscreen HTML" cls="canvasFullBtn" size={14} run={onFullscreen} />;
  return (
    <div className="stack fill canvasApp">
      {(!pinned || menuOpen) && <div className="canvasToolbar">
        {!pinned && <div className="canvasTopRow">
            <select
              className="canvasPicker"
              value={pickerValue}
              aria-label="Canvas"
              onChange={(e) => {
                setSelection(e.target.value);
                setPanel('none');
                setErrMsg('');
              }}
            >
              {visibleChatTurns.length > 0 && (
                <optgroup label="This chat">
                  {visibleChatTurns.map((m, i) => (
                    <option key={m.id} value={`turn:${m.id}`}>
                      {titleFor(m, i)}
                    </option>
                  ))}
                </optgroup>
              )}
              {roomCanvases.length > 0 && (
                <optgroup label="Room history">
                  {roomCanvases.map((c) => (
                    <option key={c.turnId} value={`room:${c.chatId}:${c.turnId}`}>
                      {c.title} · {c.chatTitle}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          {expand}
        </div>}

        <div className="canvasActions">
          {pinned && expand}
          {resolved.kind === 'chat' && (
            <button
              type="button"
              aria-expanded={panel === 'versions'}
              onClick={() => setPanel(panel === 'versions' ? 'none' : 'versions')}
            >
              <Icon name="RotateCcw" />
              Versions
              {currentChatMeta?.versionCount ? ` (${currentChatMeta.versionCount})` : ''}
            </button>
          )}
          <button
            type="button"
            aria-expanded={panel === 'saveApp'}
            onClick={openSaveToApps}
          >
            <Icon name="AppWindow" />
            Save to Room apps
          </button>
          {trashCount > 0 && (
            <button
              type="button"
              aria-expanded={panel === 'trash'}
              onClick={() => setPanel(panel === 'trash' ? 'none' : 'trash')}
            >
              Trash ({trashCount})
            </button>
          )}
          {resolved.kind === 'chat' ? (
            <button type="button" aria-label="More canvas actions" title="More canvas actions"
              aria-expanded={panel === 'actions'} onClick={() => setPanel(panel === 'actions' ? 'none' : 'actions')}>
              <Icon name="Ellipsis"/>
            </button>
          ) : downloadHref && (
            <a className="button" download href={downloadHref}><Icon name="Download"/>Download HTML</a>
          )}
        </div>
        {panel === 'actions' && resolved.kind === 'chat' && (
          <div className="canvasActions canvasMore" role="group" aria-label="Canvas actions">
            {downloadHref && (
              <a className="button" download href={downloadHref}><Icon name="Download"/>Download HTML</a>
            )}
            {onPopOut && (
              <button type="button" aria-label="Pop out into new window"
                onClick={() => {setPanel('none');onPopOut(resolved.turn.id);}}>
                <Icon name="ExternalLink"/>Pop out
              </button>
            )}
            <button type="button" className="danger" aria-label="Delete" onClick={deleteCurrent}>
              <Icon name="Trash2"/>Delete
            </button>
          </div>
        )}
      </div>}

      {statusMsg && (
        <div className="row canvasNotice" role="status">
          <small>{statusMsg}</small>
          <i />
          {savedAppNotice && onOpenApp && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                onOpenApp(savedAppNotice.id);
                setSavedAppNotice(null);
              }}
            >
              Open app
            </button>
          )}
          {undoAction && (
            <button type="button" className="primary" onClick={runUndo}>
              Undo
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => {
              setStatusMsg('');
              setUndoAction(null);
              setSavedAppNotice(null);
            }}
          >
            <Icon name="X" />
          </button>
        </div>
      )}
      {errMsg && <small role="alert">{errMsg}</small>}

      {panel === 'versions' && resolved.kind === 'chat' && (
        <section className="stack compact canvasPanel" aria-label="Canvas save versions">
          <div className="row">
            <strong>Save versions</strong>
            <i />
            <button
              type="button"
              disabled={saveVersions.length < 2}
              onClick={() => restoreSaveVersion()}
            >
              <Icon name="RotateCcw" />
              Undo last
            </button>
            <button
              type="button"
              disabled={!saveVersions.some((v) => v.current && v.hasState)}
              onClick={clearSaveState}
            >
              Clear save
            </button>
          </div>
          {versionsError && (
            <div className="row" role="alert">
              <small>{versionsError}</small>
              <button type="button" onClick={() => void loadVersions()}>
                Retry
              </button>
            </div>
          )}
          {versionsState === 'loading' && !saveVersions.length ? (
            <small>Loading saved versions…</small>
          ) : versionsState === 'ready' && !saveVersions.length ? (
            <small>No saved state snapshots yet for this canvas.</small>
          ) : !saveVersions.length ? null : (
            <div className="stack compact canvasVersionList">
              {saveVersions.map((v) => (
                <div className="row canvasVersionRow" key={v.id}>
                  <div className="stack compact canvasVersionMeta">
                    <span>
                      {v.current ? 'Current · ' : ''}
                      {v.kind} · {v.summary}
                    </span>
                    <small>
                      {formatTime(v.createdAt)} · {v.bytes} B
                    </small>
                  </div>
                  <i />
                  {!v.current && (
                    <button type="button" onClick={() => restoreSaveVersion(v.id)}>
                      Restore
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {panel === 'saveApp' && (
        <section className="stack compact canvasPanel" aria-label="Save to Room apps">
          <strong>Save to Room apps</strong>
          <small>
            Open this copy from Room apps. Your chat keeps the original. The app runs in a sandbox without host credentials or automatic model access.
          </small>
          {vaultApps.some((a) => !a.shared) && (
            <label className="stack compact">
              <small>Destination</small>
              <select
                aria-label="Room app destination"
                value={targetAppId}
                onChange={(e) => {
                  const val = e.target.value;
                  setTargetAppId(val);
                  const existing = vaultApps.find((a) => !a.shared && a.id === val);
                  if (existing) {
                    setAppTitle(existing.title);
                    setAppDesc(existing.description);
                  }
                }}
              >
                <option value="">Create new room app</option>
                {vaultApps.filter((a) => !a.shared).map((a) => (
                  <option key={a.id} value={a.id}>
                    Update “{a.title}” (v{a.version} → v{a.version + 1})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="stack compact">
            <small>App title</small>
            <input
              type="text"
              value={appTitle}
              maxLength={80}
              placeholder="Dice Roller"
              onChange={(e) => setAppTitle(e.target.value)}
            />
          </label>
          <label className="stack compact">
            <small>Version note (optional)</small>
            <input
              type="text"
              value={appNote}
              maxLength={160}
              placeholder="Initial save or what changed"
              onChange={(e) => setAppNote(e.target.value)}
            />
          </label>
          <div className="row">
            <button type="button" onClick={() => setPanel('none')}>
              Cancel
            </button>
            <i />
            <button
              type="button"
              className="primary"
              disabled={savingApp || !appTitle.trim()}
              onClick={submitSaveToApps}
            >
              {savingApp ? 'Saving…' : targetAppId ? 'Save new version' : 'Save app'}
            </button>
          </div>
        </section>
      )}

      {panel === 'trash' && (
        <section className="stack compact canvasPanel" aria-label="Canvas Trash">
          <strong>Hidden canvases &amp; room app Trash</strong>
          {hiddenCanvases.map((h) => (
            <div className="row canvasVersionRow" key={h.turnId}>
              <span>{h.title} (hidden chat canvas)</span>
              <i />
              <button
                type="button"
                onClick={async () => {
                  await api('canvasUnhide', { chat: chatId, turn: h.turnId });
                  setSelection(`turn:${h.turnId}`);
                  setPanel('none');
                  await loadLibrary();
                }}
              >
                Restore
              </button>
            </div>
          ))}
          {trashedApps.map((a) => (
            <div className="row canvasVersionRow" key={a.id}>
              <span>
                {a.title} (v{a.version} · room app)
              </span>
              <i />
              <button
                type="button"
                onClick={async () => {
                  await api('vaultRestoreApp', { room: effectiveRoom, appId: a.id });
                  setPanel('none');
                  await loadLibrary();
                  setSavedAppNotice({ id: a.id, title: a.title });
                  setStatusMsg(`Restored "${a.title}" from Trash.`);
                }}
              >
                Restore
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api('vaultDeleteApp', { room: effectiveRoom, appId: a.id, permanent: true });
                  await loadLibrary();
                }}
              >
                Purge
              </button>
            </div>
          ))}
        </section>
      )}

      {resolved.kind === 'chat' && (
        <Game
          key={resolved.turn.id}
          {...props}
          turn={resolved.turn}
          reloadKey={reloadKey}
          onSaved={() => {
            if (!pinned || menuOpen) void loadLibrary();
            if (panel === 'versions') void loadVersions();
          }}
        />
      )}

      {resolved.kind === 'room' && (
        <>
          <small>
            Viewing room history from “{resolved.entry.chatTitle}”. Save to Room apps or download HTML to reuse it.
          </small>
          <iframe
            title={resolved.entry.title}
            sandbox="allow-scripts"
            key={`room:${resolved.entry.turnId}`}
            src={'/canvas?id=' + encodeURIComponent(resolved.entry.turnId)}
          />
        </>
      )}

    </div>
  );
}
