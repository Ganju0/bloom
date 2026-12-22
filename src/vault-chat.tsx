import { useLayoutEffect, useRef, useState } from 'react';
import { LinkPanel, useReceived, type Proposal } from './vault-links';
import { api, type Chat, type VaultLauncher } from './api';
import { TaskPanel, type TaskProps } from './vault-task';
import { VaultFrame } from './canvas';
import { Icon } from './ui';
import type { PromptProfile } from './inspector';

type Props = TaskProps & {
  app: VaultLauncher;
  apps: VaultLauncher[];
  launch: (id:string)=>void;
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
  const inbox=useReceived(props.app,port,props.paused);
  return <div className="standaloneHtml">
    {props.paused ? <small>Chat sharing paused in Settings → Apps</small> :
      port && <ChatBar key={props.chat.id} {...props} inbox={inbox} port={port}/>}
    <VaultFrame roomId={props.app.room} app={props.app} reloadKey={0} onPort={connect}/>
  </div>;
}

function ChatBar({app,chat,model,busy,canFollow,profile,port,sync,onFollowing,choices,preferred,connections,
  apps,launch,inbox}:Props & {port:MessagePort;inbox:ReturnType<typeof useReceived>}) {
  const [proposal,proposeEvent]=useState<Proposal>();
  const [links,showLinks]=useState(false);
  const [taskDraft, openTask] = useState<string>();
  const taskBusy = app.task?.status === 'running' || app.task?.status === 'queued';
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
      if (taskDraft !== undefined || review || pending || active || links || proposal) return;
      if (data?.type==='event') {
        if (typeof data.action!=='string' || typeof data.name!=='string' || typeof data.json!=='string' ||
          data.json.length>2048 || data.action.length>96 || data.name.length>48) return;
        proposeEvent({action:data.action,name:data.name,json:data.json,icon:typeof data.icon==='string'?data.icon:''});
        return;
      }
      if (!['task','propose'].includes(data?.type) || typeof data.text !== 'string' ||
          !data.text.trim() || data.text.length > 8000) return;
      if (data.type==='task') { if (!taskBusy) openTask(data.text); return; }
      select(cursor);
      edit(data.text);
      report('');
      show(true);
    }
    port.addEventListener('message',propose);
    port.start();
    return ()=>port.removeEventListener('message',propose);
  },[port,review,pending,active,links,proposal,taskDraft,taskBusy,chat.leaf,chat.contextId]);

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
          report(snapshot.status === 'done' ? 'Reply shared with '+app.title : 'Reply '+snapshot.status);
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

  if (links) return <LinkPanel app={app} apps={apps} proposal={proposal} inbox={inbox}
    close={()=>{showLinks(false);proposeEvent(undefined);}} launch={launch} sync={sync}
    ask={text=>{showLinks(false);select(cursor);edit(text);report('');show(true);}}/>;

  if (taskDraft !== undefined) return <TaskPanel app={app} port={port} initial={taskDraft}
    choices={choices} preferred={preferred} connections={connections} close={()=>openTask(undefined)} sync={sync}/>;

  return <div className="vaultChat">
    <div className="row appActions">
      {active ? <>
        <span role="status">{message || 'Connecting…'}</span><i/>
        <button onClick={()=>{follow(undefined);report('Sharing ended');}}>End sharing</button>
        <button onClick={()=>void stop()}>Stop</button>
      </> : <>
        <button disabled={pending} aria-expanded={review} onClick={()=>{
          select(cursor);show(!review);edit('');report('');
        }}><Icon name={review?'X':'MessageCircle'} size={14}/>{review?'Cancel':'App chat'}</button>
        {review && <span role="status">{message || chat.title}</span>}
        {!review && <button className={proposal?'primary':''} onClick={()=>showLinks(true)}>
          {proposal?'Review event':inbox.error?'Retry links':app.linkCount?'Links ('+app.linkCount+')':'Links'}
        </button>}
        {!review && <button onClick={()=>openTask('')}>{taskBusy ? (app.task?.status==='queued'?'Task queued':'Task running') : 'Model task'}</button>}
      </>}
    </div>
    {!active && !review && message && <div role="status">{message}</div>}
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
