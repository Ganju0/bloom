import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { api, usePref } from './api';
import { Btn, Icon, useEscapeLayer } from './ui';
import { createDraft, OvisComposer } from './ovis-composer';
import { Transcript, type ConversationTurn } from './ovis-transcript';
import { labels, useAgentSessions, type Provider, type Session, type Detail, type Message, type Question } from './agent-sessions';
import { providers, useAgentLibrary, type SavedThread } from './agent-library';
import { AgentUsage, LibraryAccounts } from './agent-usage';
import './agents.css';

const call=<T,>(method:string,data:object)=>api<T>('agents/'+method,data);
type Draft=ReturnType<typeof createDraft>;
type Catalog={root:string;codex:boolean;agy:boolean};
type Select=(id:string,draft?:boolean)=>void;
function Start({host,select,draftKey}:{host:Catalog;select:Select;draftKey:string}) {
  const [provider,pick]=useState<Provider>(host.codex?'codex':'agy');
  const [folder,edit]=useState('');
  const [error,warn]=useState('');
  const [busy,wait]=useState(false);
  async function start(){
    if (busy) return;
    wait(true);warn('');
    try {
      select((await call<{id:string}>('create',{provider,draftKey,folder:folder.trim()||'.'})).id,true);
    } catch (e) { warn((e as Error).message); }
    finally { wait(false); }
  }
  return <div className="agentStart">
    <div className="agentLine">
      <Btn cls="agentBack" icon="ChevronLeft" label="Sessions" run={()=>select('')}/>
      <h3>New session</h3>
    </div>
    <div className="agentChoice">
      {providers.map(key=><button key={key} disabled={busy}
        aria-pressed={key===provider} onClick={()=>{pick(key);warn('');}}>{labels[key]}</button>)}
    </div>
    {host[provider]?<form className="agentProject" onSubmit={e=>{e.preventDefault();void start();}}>
      <label>Project folder on the Bloom server
        <span className="agentPath"><Icon name="Folder"/><span title={host.root}>{host.root}/</span>
          <input aria-label="Project subfolder" value={folder} disabled={busy} placeholder="Optional subfolder" autoComplete="off"
            onChange={e=>{edit(e.target.value);warn('');}}/></span>
      </label>
      <button type="submit" className="primary" disabled={busy}>
        {busy?'Opening…':'Start '+labels[provider]}
      </button>
    </form>:<p>Install {labels[provider]} on the host and sign in there to start a session.</p>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

type SessionNav={
  sessions:Session[];allHistory:boolean;selected:string;select:Select;offline:boolean;
  library:ReturnType<typeof useAgentLibrary>;
  root:string;openSaved:(item:SavedThread)=>void;
  installed:Provider[];usageRevision?:Record<Provider,number>;
  wide:boolean;pinned:boolean;pin:(value:boolean)=>void;
};
const liveStates=['Needs input','Working','Retrying','Connecting','Stopping'];
function when(timestamp:number) {
  if (!timestamp) return '';
  const date=new Date(timestamp);
  const today=new Date();
  return date.toDateString()===today.toDateString()
    ?date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})
    :date.toLocaleDateString([],{month:'short',day:'numeric',
      ...(date.getFullYear()!==today.getFullYear()?{year:'2-digit'}:{})});
}
type PreviewPage={turns:ConversationTurn[];cursor:string|null;busy:boolean};
function SavedConversation({item,nav}:{item:SavedThread;nav:SessionNav}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [refresh,reload]=useState(0);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  async function resume() {
    if (!item.ticket||busy) return;
    setBusy(true);setError('');
    try {
      const result=await call<{id:string}>('create',{provider:item.provider,ticket:item.ticket,folder:'.',continueHere:true});
      if (mounted.current) nav.select(result.id);
    } catch(e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }
  const [pages,setPages]=useState<PreviewPage[]>([]);
  const [index,setIndex]=useState(0);
  const [loading,wait]=useState(false);
  const [failure,warn]=useState('');
  const panel=useRef<HTMLDivElement>(null);
  const page=pages[index];
  useEffect(()=>{
    if (page||!item.ticket) return;
    let cancelled=false;
    wait(true);warn('');
    call<PreviewPage>('preview',{ticket:item.ticket,cursor:pages[index-1]?.cursor}).then(result=>{
      if (!cancelled) setPages(list=>[...list,result]);
    }).catch(e=>{if (!cancelled) warn(e.message);}).finally(()=>{if (!cancelled) wait(false);});
    return ()=>{cancelled=true;};
  },[item.ticket,index,page,refresh]);
  useLayoutEffect(()=>{if (page && panel.current) panel.current.scrollTop=panel.current.scrollHeight;},[page]);
  return <>
    <SessionHeading nav={nav} title={item.title} subtitle={labels[item.provider]+' · '+item.folder}>
      {item.ticket && <Btn icon="RefreshCw" label="Refresh history" disabled={loading||busy}
        run={()=>{setIndex(0);setPages([]);setError('');reload(n=>n+1);}}/>}
    </SessionHeading>
    <div className="agentStatus">
      <span>Read only</span>
      {nav.usageRevision && <AgentUsage provider={item.provider} revision={nav.usageRevision[item.provider]}/>}
    </div>
    {item.provider==='agy'?<small>To reopen this conversation, include its original folder in the Bloom project root.</small>:<>
      {page?.cursor && <button onClick={()=>setIndex(index+1)}>Earlier messages</button>}
      <div className="ovisChat agentPreview" ref={panel}>
        {loading && <small role="status">Loading history…</small>}
        {page && !page.turns.length && <small>No dialogue on this page.</small>}
        {page && <Transcript key={index} panelRef={panel} turns={page.turns} paneId={item.link} machineId="host"/>}
      </div>
      {index>0 && <button onClick={()=>setIndex(index-1)}>Newer messages</button>}
      {(failure||error) && <small role="alert">{failure||error}</small>}
      {page && <div className="agentContinue">
        {pages[0]?.busy?<small>Finish the turn in Codex, then refresh the sessions list.</small>:<>
          <small>Exit Codex in the terminal first. Continuing changes the working folder.</small>
          <button className="primary" disabled={busy} onClick={resume}>Continue in {nav.root}</button>
        </>}
      </div>}
    </>}
  </>;
}

function SessionList({sessions,allHistory,selected,select,library,root,openSaved,installed,usageRevision,offline,showStart=true}:SessionNav & {showStart?:boolean}) {
  const [filter,search]=useState('');
  const [scope,setScope]=useState('all');
  const [opening,setOpening]=useState('');
  const [error,warn]=useState('');
  const [limit,show]=useState(40);
  const [usageRefresh,refreshUsage]=useState(0);
  const {sources,refresh,load}=library;
  const loading=providers.some(p=>sources[p].loading);
  const unavailable=providers.some(p=>sources[p].error);
  const known=new Set(sessions.map(s=>s.link));
  const term=filter.trim().toLowerCase();
  function matches(s:SavedThread|Session){
    return [s.title,labels[s.provider],s.folder==='.'?root:s.folder].join(' ').toLowerCase().includes(term);
  }
  const local=(scope==='saved'?[]:sessions).filter(matches);
  const active=local.filter(s=>liveStates.includes(s.state));
  const recent=local.filter(s=>!liveStates.includes(s.state));
  const external=providers.flatMap(p=>sources[p].items).filter(s=>!known.has(s.link));
  const saved=scope==='bloom'?[]:external.filter(matches)
    .sort((a,b)=>b.updated-a.updated);
  const more=providers.filter(p=>sources[p].cursor);
  const includeSaved=library.supported && scope!=='bloom';
  const chooseScope=(scope!=='all'||(sessions.length>=3 && external.length+more.length>0));
  // Filter immediately. For a selective search, check older pages too, with
  // a bound on automatic CLI calls. The user can always continue paging.
  const pages=useRef(0);
  useEffect(()=>{pages.current=0;},[term,scope]);
  useEffect(()=>{
    if (!includeSaved || !term || saved.length>=10 || !more.length || pages.current>=5) return;
    const available=more.filter(p=>!sources[p].loading && !sources[p].error);
    if (!available.length) return;
    const timer=window.setTimeout(()=>{
      pages.current++;
      for (const p of available) void load(p,sources[p].cursor);
    },320);
    return ()=>window.clearTimeout(timer);
  },[term,sources,includeSaved,saved.length]);
  async function resume(s:SavedThread) {
    if (!s.ticket||opening) return;
    warn('');setOpening(s.link);
    try {
      const result=await call<{id:string}>('create',{provider:s.provider,ticket:s.ticket,folder:s.folder});
      select(result.id);
    } catch(e) {warn((e as Error).message);refresh();}
    finally {setOpening('');}
  }
  function row(s:Session|SavedThread) {
    const local='id' in s;
    const title=s.title||labels[s.provider]+' draft';
    const active=local && liveStates.includes(s.state);
    const time=when(s.updated);
    const detail=local ? (s.state==='Ready'?time:s.state) : s.external?(s.provider==='codex'?'Read only':'Other folder'):s.active?'Busy in '+labels[s.provider]:time;
    const folder=s.folder==='.'?root:s.folder;
    const current=selected===(local?s.id:s.link);
    return <div className="agentSession" key={local?s.id:s.link} data-current={current}>
      <button className="agentOpen" title={title} aria-current={current}
        disabled={!local && ((!s.ticket&&!s.external)||!!opening)} aria-label={title}
        onClick={()=>{
          if (local) select(s.id);
          else if (s.external) openSaved(s);
          else void resume(s);
        }}>
        <strong>{title}</strong>
        <span><small title={folder}>{labels[s.provider]} · {folder}</small>
          <small data-active={active}>{!local && opening===s.link?'Opening…':detail}</small></span>
        {(local||!s.active||s.external) && <Icon name="ChevronRight"/>}
      </button>
    </div>;
  }
  const total=recent.length+saved.length;
  const visibleSaved=saved.slice(0,Math.max(0,limit-recent.length));
  return <>
    <div className="agentActions" role="group" aria-label="Sessions">
      <input type="search" aria-label="Find a conversation" placeholder="Search sessions" value={filter}
        onChange={e=>{search(e.target.value);show(40);}}/>
      {library.supported && <Btn icon="RefreshCw" label={!selected && usageRevision?'Refresh conversations and usage':'Refresh conversations'}
        disabled={loading||offline} run={()=>{warn('');refresh();refreshUsage(n=>n+1);}}/>}
      {showStart && <Btn cls="primary" icon="Plus" label="New session" run={()=>select('new')}>New</Btn>}
    </div>
    {chooseScope && <select className="agentScope" aria-label="Show conversations" value={scope} onChange={e=>{setScope(e.target.value);show(40);}}>
      <option value="all">All conversations</option><option value="bloom">In Bloom</option><option value="saved">Saved</option>
    </select>}
    {!offline && <LibraryAccounts installed={installed} revision={selected?undefined:usageRevision} refresh={usageRefresh}
      failures={includeSaved?{codex:sources.codex.error,agy:sources.agy.error}:{}} retry={p=>void load(p)}/>}
    {error && <small role="alert">{error}</small>}
    <div className="agentList" key={scope+term}>
      {!!active.length && <><small className="agentGroup">Active</small>{active.map(row)}</>}
      {!!recent.length && <><small className="agentGroup">Recent</small>{recent.slice(0,limit).map(row)}</>}
      {!!visibleSaved.length && <><small className="agentGroup">Saved conversations</small>
        {visibleSaved.some(s=>!s.external && (s.ticket || s.active)) &&
          <small className="agentHint">{visibleSaved.some(s=>!s.external && s.active)
            ? 'To resume a busy session, close it in the original app or terminal, then refresh this list.'
            : 'Close the original session in its app or terminal before resuming here.'}</small>}
        {visibleSaved.map(row)}</>}
      {includeSaved && loading && <small className="agentHint" role="status">Loading saved conversations…</small>}
      {!offline && library.supported && !active.length && !total && (!includeSaved||(!loading && !unavailable && !more.length)) && <small className="agentHint">
        {term?'No matches in this list.':scope==='bloom'?'No sessions in Bloom.':
          allHistory?'No saved conversations yet.':'No saved conversations in '+root+' or its subfolders.'}
      </small>}
      {(total>limit||(includeSaved && more.length>0)) && <button className="agentMoreRows" disabled={!!(includeSaved && loading && total<=limit)}
        onClick={()=>{if (includeSaved && total<limit+40) for (const p of more) void load(p,sources[p].cursor);show(n=>n+40);}}>Show more conversations</button>}
      {includeSaved && !term && providers.map(p=>sources[p].outside && !sources[p].items.length &&
        <small key={p} className="agentHint">{labels[p]} conversations outside {root} are hidden by the host.</small>)}
    </div>
  </>;
}


function SessionMenu({trigger,close,...nav}:SessionNav & {
  trigger:RefObject<HTMLButtonElement|null>;close:()=>void;
}) {
  const panel=useRef<HTMLDivElement>(null);
  useEscapeLayer(()=>{close();trigger.current?.focus({preventScroll:true});});
  useLayoutEffect(()=>{
    function outside(e:Event){
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !trigger.current?.contains(e.target)) close();
    }
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
    };
  },[close,trigger]);
  return <div className="agentDropdown" role="group" aria-label="Bloom sessions" ref={panel}>
    <SessionList {...nav} select={id=>{close();nav.select(id);}} openSaved={item=>{close();nav.openSaved(item);}}/>
  </div>;
}

function Permission({q,answer,busy}:{q:Question;answer:(value:unknown)=>void;busy:boolean}) {
  const [values,set]=useState<Record<string,string>>({});
  return <form className="agentAsk" onSubmit={event=>{event.preventDefault();if (!busy && q.questions) answer(values);}}>
    <strong>{q.title}</strong>
    {q.detail && <pre>{q.detail}</pre>}
    {q.questions?.map(question=><label key={question.id}>{question.label}
      <input required value={values[question.id]||''} list={q.id+question.id}
        onChange={e=>set({...values,[question.id]:e.target.value})}/>
      <datalist id={q.id+question.id}>{question.choices.map(choice=><option key={choice}>{choice}</option>)}</datalist>
    </label>)}
    <div className="agentLine">
      {q.options?.map(o=><button type="button" key={o.id} disabled={busy}
        onClick={()=>answer(o.id)}>{o.label}</button>)}
      {q.questions && <button className="primary" disabled={busy}>Reply</button>}
    </div>
  </form>;
}

function SessionHeading({nav,title,subtitle,children}:{
  nav:SessionNav;title:string;subtitle:string;children:ReactNode;
}) {
  const {wide,pinned,pin}=nav;
  const [menu,showMenu]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const sidebar=wide && pinned;
  useEffect(()=>{if (sidebar) showMenu(false);},[sidebar]);
  const identity=<span><strong title={title}>{title}</strong><small title={subtitle}>{subtitle}</small></span>;
  return <div className="agentHead">
      <button type="button" className="agentReturn" aria-label="Back to sessions" title="Back to sessions"
        onClick={()=>nav.select('')}><Icon name="ChevronLeft"/><span>Sessions</span></button>
      {wide && <Btn icon="PanelLeft" label={sidebar?'Hide sessions sidebar':'Show sessions sidebar'}
        active={pinned} run={()=>{showMenu(false);pin(!pinned);}}/>}
      {sidebar?<div className="agentIdentity">{identity}</div>:<button type="button" className="agentIdentity"
        ref={trigger} aria-expanded={menu} aria-label="Sessions" title="Switch session"
        onClick={()=>{if (!menu) nav.library.refreshIfStale();showMenu(!menu);}}>
        {identity}<Icon name="ChevronDown"/>
      </button>}
      {menu && !sidebar && <SessionMenu {...nav} trigger={trigger} close={()=>showMenu(false)}/>}
      {children}
    </div>;
}

function Conversation({session:s,mobile,root,draft,nav,turns,older,earlier,offline}:{
  session:Detail;mobile:boolean;root:string;draft:Draft;nav:SessionNav;
  turns:Message[];older?:boolean;earlier:()=>Promise<void>;offline:boolean;
}) {
  const [expanded,expand]=useState(false);
  const [settings,configure]=useState(false);
  const [name,rename]=useState(s.title);

  const [error,warn]=useState('');
  const [busy,wait]=useState(false);
  const sending=useRef(false);
  const lastAttempt=useRef<{text:string;request:string}|null>(null);
  const panel=useRef<HTMLDivElement>(null);
  const follow=useRef(true);
  useLayoutEffect(()=>{
    const el=panel.current;
    if (!el) return;
    const observer=new ResizeObserver(()=>{
      if (el.clientHeight && follow.current) el.scrollTop=el.scrollHeight;
    });
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const anchor=useRef<{height:number;top:number}|null>(null);
  const [model,pickModel]=useState(s.model||'');
  const [effort,pickEffort]=useState(s.effort);
  useLayoutEffect(()=>{
    if (!settings) { pickModel(s.model||'');pickEffort(s.effort); }
  },[settings,s.model,s.effort]);
  const efforts=(id:string)=>s.models.find(m=>m.id===id)?.efforts?.map(v=>({id:v,label:v}))||s.efforts||[];

  const active=!!s.runId;
  const q=s.questions[0];
  useLayoutEffect(()=>{
    const el=panel.current;
    if (!el) return;
    if (anchor.current) {
      el.scrollTop=el.scrollHeight-anchor.current.height+anchor.current.top;
      anchor.current=null;
    } else if (follow.current) el.scrollTop=el.scrollHeight;
  },[turns,q?.id,settings,s.error]);
  async function act(method:string,params:object={}) {
    if (sending.current || offline) return false;
    sending.current=true;wait(true);warn('');
    try {
      await call(method,{id:s.id,runId:s.runId,...params});
      return true;
    } catch(e) { warn((e as Error).message);return false; }
    finally { sending.current=false;wait(false); }
  }
  async function send() {
    const text=draft.get();
    if (!text.trim() || s.outside || active || settings || busy || !s.connected) return;
    const attempt=lastAttempt.current?.text===text?lastAttempt.current:{text,request:crypto.randomUUID()};
    lastAttempt.current=attempt;
    follow.current=true;
    if (panel.current) panel.current.scrollTop=panel.current.scrollHeight;
    if (await act('send',{...attempt})) {
      lastAttempt.current=null;
      if (draft.get()===text) draft.set('');
      expand(false);configure(false);
    }
  }
  const label=labels[s.provider];
  const project=s.outside?s.folder:s.folder==='.'?root:root+'/'+s.folder;
  useLayoutEffect(()=>{if(q) {expand(false);configure(false);}},[q?.id]);
  return <>
    <SessionHeading nav={nav} title={s.title||label+' draft'}
      subtitle={[label,s.model,s.effort].filter(Boolean).join(' · ')}>
      {active && <button className="agentStop" disabled={busy||offline||s.state==='Stopping'} onClick={()=>act('stop')}>
        <Icon name="Square" size={12}/> Stop</button>}
      <Btn icon="SlidersHorizontal" label="Session settings" disabled={!!q} active={settings}
        run={()=>{rename(s.title);configure(!settings);}}/>
    </SessionHeading>
    <div className="agentStatus">
      <span role="status" className="ovisAgentState" data-waiting={!!q}>
        {active && <i/>}{s.state}
      </span>
      {nav.usageRevision && <AgentUsage provider={s.provider} revision={nav.usageRevision[s.provider]}
        model={s.model} context={s.tokens?.size?Math.round(s.tokens.used*100/s.tokens.size):undefined}/>}
    </div>
    {settings && <div className="agentSettings">
      <small>Bloom server · {project}</small>
      <form className="agentLine" onSubmit={async e=>{
        e.preventDefault();if (await act('rename',{title:name})) configure(false);
      }}>
        <input aria-label="Session name" placeholder="Session name" value={name} maxLength={90} onChange={e=>rename(e.target.value)}/>
        <button disabled={busy||!name.trim()}>Rename</button>
      </form>
      {s.provider==='agy' && s.draft && !s.models.length &&
        <small>Antigravity reports model options after the first send.</small>}
      {s.models.length>0 && <label>Model for the next prompt
        <select value={model} onChange={e=>{
          const id=e.target.value;
          pickModel(id);
          pickEffort(efforts(id).find(v=>v.id===effort)?.id||efforts(id)[0]?.id);
        }}>
          {!s.models.some(m=>m.id===model) && <option value={model}>{model||'Provider default'}</option>}
          {s.models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>}
      {!!efforts(model).length && <label>Reasoning effort
        <select value={effort||''} onChange={e=>pickEffort(e.target.value)}>
          {!effort && <option value="">Provider default</option>}
          {efforts(model).map(e=><option key={e.id} value={e.id}>{e.label}</option>)}
        </select></label>}
      <button className="primary" disabled={busy||offline} onClick={async()=>{
        if ((model===(s.model||'') && effort===s.effort) || await act('settings',{model:model||undefined,effort:effort||''}))
          configure(false);
      }}>Done</button>
    </div>}
    <div ref={panel} className="ovisChat" onScroll={e=>{
      const el=e.currentTarget;
      if (el.clientHeight) follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<56;
    }}>
      {older && <button className="ovisEarlier agentMore" onClick={async()=>{
        const el=panel.current!;
        anchor.current={height:el.scrollHeight,top:el.scrollTop};
        try { await earlier(); } catch(e) { anchor.current=null;warn((e as Error).message); }
      }}>Load earlier history</button>}
      {!turns.length && !active && !s.error && s.connected &&
        <div className="agentEmpty"><Icon name="Folder" size={24}/>{project}{s.draft && <small>Saved when you send your first message</small>}</div>}
      <Transcript panelRef={panel} turns={turns} paneId={s.id} machineId="host"/>
    </div>
    {q && <Permission key={q.id} q={q} answer={answer=>act('answer',{question:q.id,answer})} busy={busy||offline}/>}
    {(error||s.error) && <div role="alert">{error||s.error}</div>}
    {s.outside && <div role="alert">This project is outside the current server folder. Restore BLOOM_AGENT_ROOT on the host to continue.</div>}
    {!s.outside && !active && (!s.connected||s.error) && <button disabled={busy||offline} onClick={()=>act('connect')}>Reconnect {label}</button>}
    <OvisComposer store={draft} mobile={mobile} busy={busy||offline||active||settings||!!s.outside||!s.connected}
      title={'Message '+label} placeholder={'Message '+label} expandedDraft={expanded}
      setExpandedDraft={expand} notice={error} send={send} submitOnEnter/>
  </>;
}

const sessionKey='bloom-a.agent-session';
export const Agents=memo(function Agents({mobile}:{mobile:boolean}) {
  const [route,set]=useState<string|SavedThread>(()=>sessionStorage.getItem(sessionKey)||'');
  const saved=typeof route==='string'?undefined:route;
  const selected=typeof route==='string'?route:'';
  const drafts=useRef(new Map<string,Draft>());
  const {snapshot,offline,refresh,earlier}=useAgentSessions(selected);
  const library=useAgentLibrary(!!snapshot?.codex,!!snapshot?.agy,snapshot?.libraryEpoch);
  // Recover failed lookups without resetting the other provider's pages.
  const disconnected=useRef(false);
  useEffect(()=>{
    if (disconnected.current && !offline) {
      for (const p of providers) if (library.sources[p].error) void library.load(p);
    }
    disconnected.current=!!offline;
  },[offline]);
  const layout=useRef<HTMLDivElement>(null);
  const [wide,resize]=useState(false);
  const [pinned,pin]=usePref('agentsSidebar',false);
  const loaded=!!snapshot;
  useLayoutEffect(()=>{
    if (!layout.current) return;
    resize(layout.current.clientWidth>680);
    const observer=new ResizeObserver(([entry])=>resize(entry.contentRect.width>680));
    observer.observe(layout.current);
    return ()=>observer.disconnect();
  },[loaded]);
  const [draftKey]=useState(()=>crypto.randomUUID());
  const chosen=!!route && route!=='new';
  function openSaved(item:SavedThread) { sessionStorage.removeItem(sessionKey);set(item); }
  function select(id:string,draft=false) {
    sessionStorage.setItem(sessionKey,id==='new'||draft?'':id);
    set(id);
  }
  useEffect(()=>{
    if (!selected || !chosen || snapshot?.requested!==selected) return;
    if (!snapshot.detail) select('');
    else if (!snapshot.detail.draft) sessionStorage.setItem(sessionKey,selected);
  },[chosen,selected,snapshot?.requested,snapshot?.detail?.id,snapshot?.detail?.draft]);
  if (!snapshot) return <div className="libraryEmpty">
    <Icon name="Terminal" size={28}/>
    <strong role="status">{offline || 'Loading sessions…'}</strong>
    {offline && <button className="primary" onClick={refresh}>Retry</button>}
  </div>;
  const {sessions,allHistory=false,detail,turns,older,root}=snapshot;
  const nav={sessions,allHistory,selected:saved?.link||selected,select,openSaved,library,root,wide,pinned,pin,offline:!!offline,
    installed:providers.filter(p=>snapshot[p]),usageRevision:snapshot.usageRevision};
  if (chosen && selected && !drafts.current.has(selected)) drafts.current.set(selected,createDraft());
  return <div className="agentApp" ref={layout}>
    {!snapshot.usageRevision && <small role="status">Restart the Bloom server when agents are idle to update saved conversations and usage.</small>}
    {offline && <div role="alert">{offline} <button onClick={refresh}>Retry</button></div>}
    <div className="agentLayout" data-list={!route}>
      {(!route || wide && (!chosen || pinned)) && <aside className="agentRail">
        <SessionList {...nav} showStart={!wide||chosen}/>
      </aside>}
      <section className="agentMain">
        {saved ? <SavedConversation key={saved.link} item={saved} nav={nav}/> :
          !chosen ? <Start host={snapshot} select={select} draftKey={draftKey}/> :
          detail?.id===selected ? <Conversation key={selected} session={detail} root={snapshot.root} mobile={mobile} offline={!!offline}
            draft={drafts.current.get(selected)!} turns={turns!} older={older} earlier={earlier} nav={nav}/> :
          <div className="agentLine"><button onClick={()=>select('')}>Sessions</button>
            {sessions.some(s=>s.id===selected)?'Loading…':'Opening session…'}</div>}
      </section>
    </div>
  </div>;
});
