import { memo, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api } from './api';
import { labels, type Provider } from './agent-sessions';
import { Icon, pushEscapeLayer } from './ui';
import { formatReset, QuotaBar } from './usage-bar';

type WindowLimit={label:string;remainingPercent:number;resetsAt:number|null};
type Group={id:string;name:string;model?:string;windows:WindowLimit[]};
type Report={checkedAt:number;groups:Group[];blocked?:boolean};
type UsageProps={provider:Provider;revision:number;model?:string;context?:number};

function primaryGroup(groups:Group[],provider:Provider,model?:string) {
  const current=model && groups.find(g=>g.model===model||g.id===model);
  return current || groups.find(g=>provider==='codex'?g.id==='codex':/gemini/i.test(g.name)) || groups[0];
}
function resetText(ms:number|null) {
  if (!ms) return '';
  const time=new Date(ms).toLocaleString([],{weekday:'short',hour:'numeric',minute:'2-digit'});
  return (ms>Date.now()?formatReset(ms):'Reset due')+' · '+time;
}

// Poll only while this control is visible. The host combines concurrent
// requests and the sync revision lets a live update preempt the timer.
function useUsage(provider:Provider,revision:number|undefined,target:RefObject<HTMLElement|null>,refresh=0) {
  const [report,setReport]=useState<Report>();
  const [busy,setBusy]=useState(false);
  const sequence=useRef(0);
  const lastRefresh=useRef(refresh);
  const enabled=revision!==undefined;
  const load=useCallback(async(refresh=false)=>{
    if (!enabled || (!refresh && (document.hidden||!target.current?.getClientRects().length))) return;
    const current=++sequence.current;
    setBusy(true);
    try {
      const next=await api<Report>('agents/usage',{provider,refresh});
      if (sequence.current===current) setReport(next);
    } catch {
      if (sequence.current===current) setReport({groups:[],checkedAt:Date.now()});
    } finally { if (sequence.current===current) setBusy(false); }
  },[provider,enabled,target]);
  useEffect(()=>{
    if (!enabled) {setReport(undefined);setBusy(false);return;}
    const visible=()=>{void load();};
    const observer=new IntersectionObserver(entries=>{if (entries[0]?.isIntersecting) visible();});
    observer.observe(target.current!);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('online',visible);
    return ()=>{
      sequence.current++;
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('online',visible);
      observer.disconnect();
    };
  },[enabled,load,target]);
  useEffect(()=>{
    if (lastRefresh.current===refresh) return;
    lastRefresh.current=refresh;
    void load(true);
  },[refresh,load]);
  useEffect(()=>{if (revision) void load();},[revision,load]);
  useEffect(()=>{
    if (!report||busy) return;
    const reset=report.groups.flatMap(g=>g.windows.map(w=>w.resetsAt||0)).filter(t=>t>report.checkedAt);
    const ttl=report.groups.length?120000:30000;
    const delay=Math.min(ttl,report.checkedAt+ttl-Date.now(),...reset.map(t=>t-Date.now()));
    const timer=window.setTimeout(()=>void load(),delay<0?ttl:delay+500);
    return ()=>window.clearTimeout(timer);
  },[report,busy,load]);
  return {report,busy,load};
}

export const AgentUsage=memo(function AgentUsage({provider,revision,model,context}:UsageProps) {
  const button=useRef<HTMLButtonElement>(null);
  const usage=useUsage(provider,revision,button);
  return <UsageButton provider={provider} usage={usage} compactRef={button} model={model} context={context}/>;
});

function UsageButton({provider,usage,model,context,compactRef}:{
  provider:Provider;usage:ReturnType<typeof useUsage>;model?:string;context?:number;
  compactRef?:RefObject<HTMLButtonElement|null>;
}) {
  const {report,busy,load}=usage;
  const label=labels[provider];
  const [open,toggle]=useState(false);
  const inline=useRef<HTMLButtonElement>(null);
  const button=compactRef||inline;
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!open) return;
    function outside(e:Event){
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !button.current?.contains(e.target)) toggle(false);
    }
    const release=pushEscapeLayer(()=>{toggle(false);button.current?.focus({preventScroll:true});});
    document.addEventListener('pointerdown',outside,true);
    return ()=>{release();document.removeEventListener('pointerdown',outside,true);};
  },[open,button]);

  const groups=report?.groups||[];
  const primary=primaryGroup(groups,provider,model);
  const remaining=primary?.windows.slice(0,2).map(w=>w.label+' '+w.remainingPercent+'%').join(' · ');
  const text=remaining?remaining+' left':!report||busy?'Checking limits…':'Limits unavailable';
  return <>
    <button type="button" ref={button} className="agentUsage" aria-label={label+' usage'} aria-expanded={open}
      aria-description={text} title={label+' · '+text} onClick={()=>toggle(!open)}>
      {!compactRef && <strong>{label}</strong>}
      <span>{text}</span><Icon name="ChevronDown" size={14}/>
    </button>
    {open && <div className="ovisQuotaPanel agentUsagePanel" ref={panel} role="region" aria-label={label+' limits'}>
      <div className="ovisQuotaPanelHead">
        <strong>{label} remaining</strong>
        <button disabled={busy} aria-label={'Refresh '+label+' usage'} onClick={()=>void load(true)}>
          <Icon name="RefreshCw" size={14}/>{busy?'Checking…':'Refresh'}
        </button>
      </div>
      {!groups.length && !busy && !report?.blocked && <small>Check the {label} login on the host.</small>}
      {report?.blocked && <small>{label} reports that included usage is unavailable.</small>}
      {primary && [primary,...groups.filter(g=>g!==primary)].map((g,i)=>
        <div className="ovisQuotaGroup" key={g.id+i}>
          {(groups.length>1||g.name.toLowerCase()!==label.toLowerCase()) && <strong>{g.name}</strong>}
          {g.windows.map((w,j)=><QuotaBar key={j} label={w.label==='5h'?'5-hour limit':w.label==='Weekly'?'Weekly limit':w.label} percent={w.remainingPercent} detail={resetText(w.resetsAt)}/>)}
        </div>)}
      {context!=null && <small>Conversation context used · {context}%</small>}
      {report?.groups.length?<small>Checked {new Date(report.checkedAt).toLocaleTimeString()}</small>:null}
    </div>}
  </>;
}

// A failed account read has no diagnostics. Only combine providers when the
// affected reads and the details returned by the host are the same.
export function LibraryAccounts({installed,revision,refresh,failures,retry}:{
  installed:Provider[];revision?:Record<Provider,number>;refresh:number;
  failures:Partial<Record<Provider,string>>;retry:(provider:Provider)=>void;
}) {
  const panel=useRef<HTMLDivElement>(null);
  const usage={
    codex:useUsage('codex',installed.includes('codex')?revision?.codex:undefined,panel,refresh),
    agy:useUsage('agy',installed.includes('agy')?revision?.agy:undefined,panel,refresh),
  };
  const problems:{providers:Provider[];history?:string;limits:boolean;blocked:boolean}[]=[];
  const readings=installed.filter(provider=>{
    const history=failures[provider];
    const {report}=usage[provider];
    const limits=!!revision && !!report && !report.groups.length;
    const blocked=limits && !!report.blocked;
    if (history||limits) {
      const same=problems.find(p=>p.history===history && p.limits===limits && p.blocked===blocked);
      if (same) same.providers.push(provider);
      else problems.push({providers:[provider],history,limits,blocked});
    }
    return revision && !limits;
  });
  return <div className="agentAccounts" ref={panel}>
    {readings.map(p=><UsageButton key={p} provider={p} usage={usage[p]}/>)}
    {problems.map(({providers,history,limits,blocked})=>{
      const name=providers.map(p=>labels[p]).join(' & ');
      const missing=history?(limits?'history and usage':'history'):'usage';
      const busy=limits && providers.some(p=>usage[p].busy);
      return <div className="agentSourceError" key={name} role="group" aria-label={name+' '+missing}>
        <details>
          <summary><span><strong>{name}</strong> <span>{missing} unavailable</span></span><Icon name="ChevronDown" size={14}/></summary>
          {history && <small>{history}</small>}
          {blocked && <small>Included usage is unavailable for {name}.</small>}
          {!history && !blocked && <small>Check the login on the host.</small>}
        </details>
        <button disabled={busy} onClick={()=>{
          for (const p of providers) {
            if (history) retry(p);
            if (limits) void usage[p].load(true);
          }
        }}>{busy?'Checking…':'Retry'}</button>
      </div>;
    })}
  </div>;
}
