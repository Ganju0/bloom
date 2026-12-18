import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, branch, type Action, type Thread, type Turn } from './api';
import type { PromptProfile } from './inspector';
import { Icon } from './ui';
import './canvas.css';

export const htmlOf = (text:string) => text.match(/\x60{3}html\s*\n([\s\S]*?)\x60{3}/i)?.[1];

type Props = {
  thread:Thread;
  act:Action;
  profile:PromptProfile;
  model:string;
  character:string;
  busy:boolean;
};
type Receipt={id:string;status:'pending'|'shared';value:string};

// Only this component can turn a widget event into a review. Sending is a
// separate native button action. The frame never chooses the target or model.
export function Game({turn,thread,act,profile,model,character,busy}:Props & {turn:Turn}) {
  const {chat}=thread;
  const frame=useRef<HTMLIFrameElement>(null);
  const [error,report]=useState('');
  const [saving,wait]=useState(false);
  const [receipt,show]=useState<Receipt>();
  const sequence=useRef(0);
  const path=useMemo(()=>new Set(branch(thread).map(t=>t.id)),[thread]);
  const active=path.has(turn.id);
  // Keep the live document when a reply is appended. Loading an earlier
  // branch or a sibling must restore its own result, even for a shared turn.
  const [view,setView]=useState({leaf:chat.leaf,epoch:0});
  if(view.leaf!==chat.leaf) setView({
    leaf:chat.leaf,epoch:view.epoch+(path.has(view.leaf)?0:1),
  });
  const scope=useMemo(()=>({
    turn:turn.id,revision:turn.revision,chat:chat.id,leaf:chat.leaf,contextId:chat.contextId,
  }),[turn.id,turn.revision,chat.id,chat.leaf,chat.contextId]);

  const notify=useCallback((status:'pending'|'shared'|'dismissed'|'error')=>{
    // Sandboxed frames have an opaque origin. Return only the state of
    // their own handoff, never a chat ID, model, transcript or host token.
    frame.current?.contentWindow?.postMessage({type:'bloom:status',status},'*');
  },[]);
  const refresh=useCallback(async()=>{
    const request=++sequence.current;
    try {
      const response=await api<{result?:Receipt}>('canvasReview',scope);
      if(request===sequence.current) {
        show(response.result);
        if(response.result) notify(response.result.status);
        else notify('dismissed');
      }
    } catch(e) {
      if(request===sequence.current) report((e as Error).message);
    }
  },[scope,notify]);
  useEffect(()=>{
    show(undefined);
    report('');
    return ()=>{sequence.current++;};
  },[scope]);
  useEffect(()=>{
    if(active && thread.canvasVersion) void refresh();
    else show(undefined);
  },[active,refresh,thread.canvasVersion]);

  useEffect(()=>{
    let stopped=false;
    let last=-Infinity;
    let outstanding=false;
    let savingStateNow=false;
    let queuedSave:string|undefined;
    const writeSave=async(encoded:string)=>{
      queuedSave=encoded;
      if(savingStateNow) return;
      savingStateNow=true;
      try {
        while(!stopped && queuedSave!==undefined) {
          const next:string=queuedSave;
          queuedSave=undefined;
          await api('game',{...scope,state:JSON.parse(next)});
        }
      } finally { savingStateNow=false; }
    };
    const receive=async(e:MessageEvent)=>{
      if(!frame.current || e.source!==frame.current.contentWindow || e.origin!=='null') return;
      const data=e.data;
      if(!data || !['bloom:save','bloom:result'].includes(data.type)) return;
      const savingState=data.type==='bloom:save';
      if(!active || (!savingState && (outstanding || performance.now()-last<400))) return;
      try {
        if(savingState) {
          const encoded=JSON.stringify(data.state);
          if(!encoded || encoded.length>=100000) throw Error('Game save too large.');
          await writeSave(encoded);
        } else {
          last=performance.now();
          outstanding=true;
          if(typeof data.id!=='string' || data.id.length>80 || JSON.stringify(data.value)?.length>2048)
            throw Error('Use a short event ID and up to 2 KB of result data.');
          await api('canvasResult',{...scope,event:data.id,value:data.value});
          if(!stopped) {report('');await refresh();}
        }
      } catch(e) {
        if(!stopped && !savingState) notify('error');
        if(!stopped) report(savingState?'Game save failed.':(e as Error).message);
      } finally {
        if(!savingState) outstanding=false;
      }
    };
    window.addEventListener('message',receive);
    return ()=>{stopped=true;window.removeEventListener('message',receive);};
  },[scope,active,refresh,notify]);

  const decide=async(send:boolean)=>{
    if(!receipt || saving) return;
    wait(true);
    report('');
    const result=await act(send?'shareCanvas':'canvasDismiss',{
      ...scope,result:receipt.id,...(send?{profile}:{}),
    });
    if(result) {
      notify(send?'shared':'dismissed');
      if(!send) show(undefined);
    }
    else await refresh();
    wait(false);
  };
  return <>
    <iframe title="Game canvas" sandbox="allow-scripts" ref={frame}
      key={turn.id+':'+(turn.revision||'')+':'+view.epoch} src={'/canvas?id='+turn.id}/>
    {error && <small role="alert">{error}</small>}
    {!active && <small>Open this reply’s branch to save or share results.</small>}
    {active && receipt && <section className="canvasResult" aria-label="Canvas result">
      {receipt.status==='shared' ? <small role="status">Result sent to chat</small> : <>
        <strong>Canvas result</strong>
        <pre tabIndex={0}>{JSON.stringify(JSON.parse(receipt.value),null,2)}</pre>
        <small>{model ? character+' will reply once using '+model+'.' : 'Choose a chat model to send this result.'}</small>
        <div className="row">
          <button disabled={saving} onClick={()=>decide(false)}>Dismiss</button>
          <i/>
          <button className="primary" disabled={saving || busy || !model} onClick={()=>decide(true)}>Send to chat</button>
        </div>
      </>}
    </section>}
  </>;
}

export function Canvas({selected,...props}:Props & {selected:string}) {
  const list=props.thread.turns.filter(t=>t.role==='assistant' && htmlOf(t.content));
  const [id,setId]=useState(selected);
  useEffect(()=>setId(selected),[selected]);
  const turn=list.find(t=>t.id===id) || list.at(-1);
  const content=turn ? htmlOf(turn.content) : '';
  const url=useMemo(()=>content?URL.createObjectURL(new Blob([content],{type:'text/html'})):'',[content]);
  useEffect(()=>()=>{if(url) URL.revokeObjectURL(url);},[url]);
  if(!turn) return <p>Ask for a game or widget in a fenced HTML block. Saved canvases from this conversation will appear here.</p>;
  return <div className="stack fill canvasApp">
    <div className="row">
      <select value={turn.id} aria-label="Canvas" onChange={e=>setId(e.target.value)}>
        {list.map((m,i)=><option key={m.id} value={m.id}>{m.content.match(/<title>(.*?)<\/title>/i)?.[1] || 'Canvas '+(i+1)}</option>)}
      </select>
      <a className="button" download="canvas.html" href={url}><Icon name="Download"/>HTML</a>
    </div>
    <Game key={turn.id} {...props} turn={turn}/>
  </div>;
}
