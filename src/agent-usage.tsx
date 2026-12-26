import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { labels, type Provider } from './agent-sessions';
import { Icon, pushEscapeLayer } from './ui';
import { formatReset, QuotaBar } from './usage-bar';

type WindowLimit={label:string;remainingPercent:number;resetsAt:number|null};
type Group={id:string;name:string;model?:string;windows:WindowLimit[]};
type Report={checkedAt:number;groups:Group[];blocked?:boolean};
type UsageProps={provider:Provider;revision:number;model?:string;context?:number;compact?:boolean;refresh?:number};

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
export const AgentUsage=memo(function AgentUsage({provider,revision,model,context,compact,refresh=0}:UsageProps) {
  const [report,setReport]=useState<Report>();
  const [busy,setBusy]=useState(false);
  const [open,toggle]=useState(false);
  const button=useRef<HTMLButtonElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const sequence=useRef(0);
  const lastRefresh=useRef(refresh);
  const label=labels[provider];
  const load=useCallback(async(refresh=false)=>{
    if (!refresh && (document.hidden||!button.current?.getClientRects().length)) return;
    const current=++sequence.current;
    setBusy(true);
    try {
      const next=await api<Report>('agents/usage',{provider,refresh});
      if (sequence.current===current) setReport(next);
    } catch {
      if (sequence.current===current) setReport({groups:[],checkedAt:Date.now()});
    } finally { if (sequence.current===current) setBusy(false); }
  },[provider]);
  useEffect(()=>{
    const visible=()=>{void load();};
    const observer=new IntersectionObserver(entries=>{if (entries[0]?.isIntersecting) visible();});
    observer.observe(button.current!);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('online',visible);
    return ()=>{
      sequence.current++;
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('online',visible);
      observer.disconnect();
    };
  },[load]);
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
  useEffect(()=>{
    if (!open) return;
    function outside(e:Event){
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !button.current?.contains(e.target)) toggle(false);
    }
    const release=pushEscapeLayer(()=>{toggle(false);button.current?.focus({preventScroll:true});});
    document.addEventListener('pointerdown',outside,true);
    return ()=>{release();document.removeEventListener('pointerdown',outside,true);};
  },[open]);

  const groups=report?.groups||[];
  const primary=primaryGroup(groups,provider,model);
  const remaining=primary?.windows.slice(0,2).map(w=>w.label+' '+w.remainingPercent+'%').join(' · ');
  const text=remaining?remaining+' left':!report||busy?'Checking limits…':'Limits unavailable';
  return <>
    <button type="button" ref={button} className="agentUsage" aria-label={label+' usage'} aria-expanded={open}
      aria-description={text} title={label+' · '+text} onClick={()=>toggle(!open)}>
      {!compact && <strong>{label}</strong>}
      <span>{text}</span><Icon name="ChevronDown" size={14}/>
    </button>
    {open && <div className="ovisQuotaPanel agentUsagePanel" ref={panel} role="region" aria-label={label+' limits'}>
      <div className="ovisQuotaPanelHead">
        <strong>{label} remaining</strong>
        <button disabled={busy} aria-label={'Refresh '+label+' usage'} onClick={()=>void load(true)}>
          <Icon name="RefreshCw" size={14}/>{busy?'Checking…':'Refresh'}
        </button>
      </div>
      {!groups.length && !busy && <small>{label} did not report limits. Check the host login or try again.</small>}
      {report?.blocked && <small>Codex reports that included usage is unavailable.</small>}
      {primary && [primary,...groups.filter(g=>g!==primary)].map((g,i)=>
        <div className="ovisQuotaGroup" key={g.id+i}>
          {(groups.length>1||g.name.toLowerCase()!==label.toLowerCase()) && <strong>{g.name}</strong>}
          {g.windows.map((w,j)=><QuotaBar key={j} label={w.label==='5h'?'5-hour limit':w.label==='Weekly'?'Weekly limit':w.label} percent={w.remainingPercent} detail={resetText(w.resetsAt)}/>)}
        </div>)}
      {context!=null && <small>Conversation context used · {context}%</small>}
      {report?.groups.length?<small>Checked {new Date(report.checkedAt).toLocaleTimeString()}</small>:null}
    </div>}
  </>;
});
