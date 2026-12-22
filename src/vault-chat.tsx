import { useLayoutEffect, useRef, useState } from 'react';
import { api, type Chat, type VaultApp } from './api';
import { VaultFrame } from './canvas';
import { Icon } from './ui';
import type { PromptProfile } from './inspector';

type Props = {
  app: Pick<VaultApp, 'id' | 'version' | 'title' | 'room'>;
  chat: Chat;
  paused: boolean;
  canFollow: boolean;
  model: string;
  busy: boolean;
  profile: PromptProfile;
  onFollowing: (leaf:string) => void;
  sync: () => Promise<unknown>;
};
type Ticket = {ticket: string; job: string; leaf: string; contextId: string | null};
type Snapshot = {text: string; status: string};
const revoke = (ticket:string) => void api('vaultRevoke',{ticket}).catch(()=>{});

export function StandaloneApp(props: Props) {
  const [port, connect] = useState<MessagePort | null>(null);
  return <div className="standaloneHtml">
    {props.paused ? <small>Chat sharing paused in Settings → Apps</small> :
      port && <ChatBar key={props.chat.id} {...props} port={port}/>}
    <VaultFrame roomId={props.app.room} app={props.app} reloadKey={0} onPort={connect}/>
  </div>;
}

function ChatBar({app,chat,model,busy,canFollow,profile,port,sync,onFollowing}:Props & {port:MessagePort}) {
  const [review, show] = useState(false);
  const [draft, edit] = useState('');
  const [message, report] = useState('');
  const [pending, wait] = useState(false);
  const [active, follow] = useState<Ticket>();
  const current = useRef(true);
  const scope = {room:app.room,appId:app.id,version:app.version,chat:chat.id};
  const cursor = {leaf:chat.leaf,contextId:chat.contextId};
  const [target, select] = useState(cursor);
  const stale = target.leaf !== chat.leaf || target.contextId !== chat.contextId;

  useLayoutEffect(()=>{
    current.current = true;
    return () => { current.current = false; };
  },[]);

  useLayoutEffect(()=>{
    function propose({data}: MessageEvent) {
      if (review || pending || active || data?.type !== 'propose' || typeof data.text !== 'string' ||
          !data.text.trim() || data.text.length > 8000) return;
      select(cursor);
      edit(data.text);
      report('');
      show(true);
    }
    port.addEventListener('message',propose);
    port.start();
    return ()=>port.removeEventListener('message',propose);
  },[port,review,pending,active,chat.leaf,chat.contextId]);

  // Fetch only this authorized reply. Polling also covers a buffered event stream
  // and resumes from the latest saved checkpoint when a phone comes back.
  useLayoutEffect(()=>{
    if (!active) return;
    let disposed = false, reading = false, last: string | undefined;
    let timer: number;
    async function read() {
      if (disposed || reading || document.hidden) return;
      clearTimeout(timer);
      reading = true;
      try {
        const snapshot = await api<Snapshot>('vaultReply',{...scope,ticket:active!.ticket});
        if (disposed || document.hidden) return;
        if (snapshot.status !== 'running' || snapshot.text !== last) {
          port.postMessage({text:snapshot.text,status:snapshot.status});
          last = snapshot.text;
        }
        if (snapshot.status !== 'running') {
          report(snapshot.status === 'done' ? 'Reply shared' : 'Reply '+snapshot.status);
          follow(undefined);
          void sync().catch(()=>{});
          return;
        }
        report('Sharing reply');
        timer = window.setTimeout(read,250);
      } catch (error) {
        if (disposed) return;
        if (error instanceof TypeError) {
          report('Reconnecting…');
          timer = window.setTimeout(read,1500);
        } else {
          report((error as Error).message);
          follow(undefined);
        }
      } finally { reading = false; }
    }
    void read();
    document.addEventListener('visibilitychange',read);
    window.addEventListener('online',read);
    return ()=>{
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',read);
      window.removeEventListener('online',read);
      revoke(active.ticket);
    };
  },[active,port]);

  async function authorize(send:boolean) {
    if (pending || active || stale) return;
    wait(true);
    report('');
    try {
      const issued = await api<Ticket>(send ? 'vaultSend' : 'vaultFollow',{
        ...scope,...target,...(send ? {text:draft,profile} : {}),
      });
      if (!current.current) { revoke(issued.ticket); return; }
      edit('');
      show(false);
      onFollowing(issued.leaf);
      follow(issued);
      void sync().catch(()=>{});
    } catch(error) {
      report((error as Error).message);
    } finally {
      if (current.current) wait(false);
    }
  }

  async function stop() {
    try {
      if (!active?.job) return;
      await api('stop',{job:active.job});
      await sync();
    } catch(error) { report((error as Error).message); }
  }

  return <div className="vaultChat">
    <div className="row">
      {active ? <>
        <span role="status">{message || 'Connecting…'}</span><i/>
        <button onClick={()=>{follow(undefined);report('Sharing ended');}}>End sharing</button>
        <button onClick={()=>void stop()}>Stop</button>
      </> : <>
        <button disabled={pending} aria-expanded={review} onClick={()=>{
          select(cursor);show(!review);edit('');report('');
        }}><Icon name={review?'X':'MessageCircle'} size={14}/>{review?'Cancel':'App chat'}</button>
        <span role="status">{message || chat.title}</span>
      </>}
    </div>
    {review && <>
      <div>Share one reply from <strong>{chat.title}</strong> with {app.title}. The app can save it.</div>
      {stale ? <div role="alert">Chat changed. Cancel and review again.</div> : <>
        <textarea aria-label="Message from app" rows={2} maxLength={8000} value={draft} disabled={pending}
          placeholder="Write a message or share the current reply" onChange={e=>edit(e.target.value)}/>
        <div className="row">
          <span>{model || 'Select a model in chat'}</span>
          {draft.trim() ?
            <button className="primary" disabled={!model || busy || pending} onClick={()=>void authorize(true)}>Send &amp; share reply</button> :
            <button disabled={!canFollow || pending} onClick={()=>void authorize(false)}>Share current reply</button>}
        </div>
      </>}
    </>}
  </div>;
}
