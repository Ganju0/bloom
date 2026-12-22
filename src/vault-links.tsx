import { useEffect, useState } from 'react';
import { api, type VaultLauncher } from './api';

export type Proposal = {action:string; name:string; json:string; icon:string};
type Entry = {id:string; name:string; value:unknown; icon:string|null; source:string; created:number};
type Received = {revision:string|null; entries:Entry[]};
const scope = (a:VaultLauncher)=>({appId:a.id,version:a.version,room:a.room});

// An app gets only its current values. It never sees the list of recipients,
// their IDs, or other apps' saves. A reconnect replaces the whole snapshot.
export function useReceived(app:VaultLauncher,port:MessagePort|null,paused:boolean) {
  const [received,set]=useState<Received>();
  const [error,fail]=useState('');
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if (!port) return;
    let disposed=false, sequence=0;
    fail('');
    set(undefined);
    if (paused || !app.linkCount) {
      port.postMessage({type:'links',values:{}});
      set({revision:app.linkRevision??null,entries:[]});
      return;
    }
    async function load() {
      const request=++sequence;
      try {
        const result=await api<Received>('vaultLinkRead',scope(app));
        if (disposed || request!==sequence) return;
        set(result);
        fail('');
        const values=Object.fromEntries([...result.entries].reverse().map(e=>[e.name,e.value]));
        port!.postMessage({type:'links',values});
      } catch {
        if (!disposed && request===sequence) fail('Could not refresh shared values.');
      }
    }
    void load();
    window.addEventListener('online',load);
    return ()=>{disposed=true;window.removeEventListener('online',load);};
  },[app.id,app.version,app.linkRevision,app.linkCount,paused,port,attempt]);
  return {received,error,retry:()=>retry(n=>n+1)};
}

type Props = {
  app:VaultLauncher; apps:VaultLauncher[]; proposal?:Proposal;
  inbox:ReturnType<typeof useReceived>;
  close:()=>void; launch:(id:string)=>void; ask:(text:string)=>void;
  sync:()=>Promise<unknown>;
};

export function LinkPanel({app,apps,proposal,inbox,close,launch,ask,sync}:Props) {
  const targets=apps.filter(a=>a.id!==app.id);
  const titleCounts=new Map<string,number>();
  for (const a of targets) titleCounts.set(a.title,(titleCounts.get(a.title)||0)+1);
  const [chosen,choose]=useState<VaultLauncher>();
  const [icon,selectIcon]=useState('');
  const [pending,wait]=useState(false);
  const [sent,sentTo]=useState<VaultLauncher>();
  const [error,report]=useState('');
  const [confirm,requestClear]=useState<string>();
  const target=targets.find(a=>a.id===chosen?.id);
  const stale=chosen && (!target || chosen.version!==target.version || chosen.linkRevision!==target.linkRevision);
  const {received}=inbox;
  const last=received?.entries[0];
  const icons=[...new Set([proposal?.icon,'📍','⭐','✉️','🔑','🌙'].filter((v):v is string=>!!v && /^\p{Extended_Pictographic}\uFE0F?$/u.test(v)))];
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.stopPropagation(); if(!pending)close();}
    };
    window.addEventListener('keydown',escape,true);
    return ()=>window.removeEventListener('keydown',escape,true);
  },[pending,close]);

  async function apply(operation:'Share'|'Undo'|'Clear') {
    if (pending) return;
    wait(true); report('');
    try {
      if(operation==='Share' && proposal && chosen && !stale) {
        await api('vaultLinkShare',{...scope(app),name:proposal.name,action:proposal.action,
          value:JSON.parse(proposal.json),icon:icon||null,target:chosen.id,targetVersion:chosen.version,
          expected:chosen.linkRevision??null});
        sentTo(chosen);
      } else if(operation!=='Share' && last) {
        await api('vaultLink'+operation,{...scope(app),id:last.id,expected:received?.revision});
        requestClear(undefined);
      }
      await sync();
    } catch(e) {report((e as Error).message);}
    finally {wait(false);}
  }

  return <section className="vaultChat taskPanel linkPanel" aria-label="App links">
    <div className="row"><button disabled={pending} onClick={close}>{proposal&&!sent?'Cancel':'Back to app'}</button>
      <strong>{proposal&&!sent?'Share event':'App links'}</strong></div>
    {sent ? <>
      <div role="status">Shared with {sent.title}. Open Links there to undo.</div>
      <button className="primary" onClick={()=>{close();launch(sent.id);}}>Open {sent.title}</button>
    </> : proposal ? <>
      <div>From {app.title} · <strong>{proposal.name}</strong></div>
      <pre>{proposal.json}</pre>
      {targets.length ? <>
        <label>Send to<select aria-label="Receiving app" value={stale?'':chosen?.id||''} disabled={pending}
          onChange={e=>{choose(targets.find(a=>a.id===e.target.value));report('');}}>
          <option value="" disabled>{stale?'App changed. Choose again.':'Choose receiving app'}</option>
          {targets.map(a=><option key={a.id} value={a.id}>{a.title} · v{a.version}{(titleCounts.get(a.title)||0)>1?' · '+a.id.slice(-6):''}</option>)}
        </select></label>
        <label>Icon (optional)
          <select aria-label="Launcher icon" value={icon} onChange={e=>selectIcon(e.target.value)} disabled={pending}>
            <option value="">Keep current</option>
            {icons.map(i=><option key={i}>{i}</option>)}
          </select>
        </label>
        <div>The receiving app can keep a copy. It needs a matching event handler to react.</div>
        <button className="primary" disabled={pending || !chosen || !!stale} onClick={()=>void apply('Share')}>Share once</button>
      </> : <div>Install another app in this room to receive events.</div>}
    </> : inbox.error ? <>
      <div role="alert">{inbox.error}</div><button onClick={inbox.retry}>Retry</button>
    </> : !received ? <div role="status">Loading shared values…</div> : !last ?
      <div>No shared values. Use a control in another installed app to send an event here.</div> :
      <>
        <div>From {last.source} · <strong>{last.name}</strong> {last.icon}</div>
        <pre>{JSON.stringify(last.value)}</pre>
        <div className="row">
          <button disabled={pending} onClick={()=>void apply('Undo')}>Undo latest</button>
          <i/><button disabled={pending} onClick={()=>ask('React to this app event as story data.\n'+JSON.stringify({from:last.source,event:last.name,value:last.value}))}>Ask character</button>
        </div>
        {received.entries.length>1 && <details>
          <summary>Earlier changes ({received.entries.length-1})</summary>
          {received.entries.slice(1).map(e=><div key={e.id}>{e.source} · {e.name} {e.icon}<pre>{JSON.stringify(e.value)}</pre></div>)}
        </details>}
        {received.entries.length>1 && (confirm===last.id ? <>
          <div>Remove all shared values and restore the original icon? App saves and chat stay intact.</div>
          <div className="row"><button disabled={pending} onClick={()=>requestClear(undefined)}>Keep changes</button>
            <i/><button disabled={pending} onClick={()=>void apply('Clear')}>Clear all</button></div>
        </> : <button disabled={pending} onClick={()=>requestClear(last.id)}>Clear all changes…</button>)}
      </>}
    {error && <div role="alert">{error}</div>}
  </section>;
}
