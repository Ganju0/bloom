import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { pausedBuiltins } from '../server/app-tools.mjs';
import { art, type InstalledApp, type ModelChoice, type Room, type Thread, type Scene, type Action, type Turn, type ViewBlock } from './api';
import { Btn, Icon } from './ui';
import './live-view.css';

type Mode='auto'|'focus'|'inline'|'hidden';
type Placement={mode:Mode;height:number};

export function useViewLayout(chat:string,mobile:boolean) {
  const key='bloom-a.view.'+chat+(mobile?'.phone':'.desktop');
  const [local,update]=useState<{key:string;value:Placement}>();
  let layout:Placement={mode:'auto',height:43};
  if(local?.key===key) layout=local.value;
  else try {
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if(saved && ['auto','focus','inline','hidden'].includes(saved.mode) &&
       saved.height>=22 && saved.height<=78) layout=saved;
  } catch {}
  return {
    ...layout,
    set(mode:Mode,height=layout.height) {
      const value={mode,height};
      update({key,value});
      try {localStorage.setItem(key,JSON.stringify(value));} catch {}
    },
  };
}
type Layout=ReturnType<typeof useViewLayout>;

function ViewUpdate({thread,choices,act,close,back,running,paused}:{
  thread:Thread;choices:ModelChoice[];act:Action;close:()=>void;back:()=>void;running:boolean;paused?:boolean;
}) {
  const {chat,turns}=thread;
  const access=thread.liveView!;
  const scene=access.scene!;
  const blocks=scene.blocks.filter(b=>b.type!=='field' && b.type!=='image');
  const models=choices.filter(m=>!m.custom && (!m.supported || m.supported.includes('tools')));
  const [model,setModel]=useState('');
  const [block,setBlock]=useState('');
  const [instruction,write]=useState('');
  const [busy,wait]=useState(false);
  const selected=models.find(m=>m.id===model);
  const target=blocks.find(b=>b.id===block);
  const tip=turns.find(t=>t.id===chat.leaf);
  const reason=paused?'Live views is paused in Apps.':
    running?'Wait for the current job or use Stop.':
    tip?.role!=='assistant' || turns.some(t=>t.parent===chat.leaf)?'Choose the last reply or fork this branch first.':
    !blocks.length?'This view has no values to update. Fields and images stay private.':
    !models.length?'Connect a model with tool support in Models first.':'';
  async function update() {
    if(busy || reason || !selected || !target || !instruction.trim()) return;
    wait(true);
    const result=await act('updateView',{
      chat:chat.id,leaf:chat.leaf,contextId:chat.contextId,expected:access.revision,
      scene:scene.id,revision:scene.revision,block,instruction,
      connection:selected.connectionId,model:selected.baseModel,provider:selected.provider,
    });
    wait(false);
    if(result) close();
  }
  return <div className="stack viewPrefs viewUpdate">
    <strong>{scene.title} · v{scene.revision}</strong>
    {reason?<p>{reason}</p>:<>
      <small>Only the chosen control and your request go to the helper. Updates apply immediately. Your chat model stays selected.</small>
      <label>Helper model
        <select value={model} onChange={e=>setModel(e.target.value)}>
          <option value="">Choose for this update</option>
          {models.map(m=><option key={m.id} value={m.id}>{m.server} · {m.name}</option>)}
        </select>
      </label>
      {selected?.router==='llama-swap' && <small>Loading this model may unload the current one.</small>}
      <label>Control
        <select value={block} onChange={e=>setBlock(e.target.value)}>
          <option value="">Choose a value</option>
          {blocks.map(b=><option key={b.id} value={b.id}>{b.label || b.type} · {b.id}</option>)}
        </select>
      </label>
      {target && <small className="viewCurrent">{target.points?.map((p,i)=>i+1===target.value?'● '+p.name:p.name).join(' → ') ||
        target.items?.join(' · ') || target.text || (target.value+' / '+target.max)}</small>}
      <label>Requested change
        <textarea rows={2} maxLength={500} value={instruction} placeholder="Set lantern oil to 6" onChange={e=>write(e.target.value)}/>
      </label>
    </>}
    <div className="viewActions">
      <button onClick={back}>Back</button>
      {!reason && <button className="primary" disabled={busy || !selected || !target || !instruction.trim()} onClick={update}>Update once</button>}
    </div>
  </div>;
}

export function ViewSettings({thread,layout,act,close,supported,choices,running,installedApps,previewing}:{
  choices:ModelChoice[];running:boolean;installedApps?:InstalledApp[];previewing?:boolean;
  thread:Thread;layout:Layout;act:Action;close:()=>void;supported?:string[];
}) {
  const access=thread.liveView;
  const scene=access?.scene;
  const paused=pausedBuiltins(installedApps).view;
  const [editing,edit]=useState(false);
  if(editing && scene && !previewing) return <ViewUpdate
    key={[thread.chat.id,thread.chat.leaf,thread.chat.contextId,access.revision,scene.id,scene.revision].join(':')}
    thread={thread} act={act} choices={choices} running={running} paused={paused} close={close} back={()=>edit(false)}/>;
  return <div className="stack viewPrefs">
    <small>Live views are on by default. The model can build and update meters, stats, maps, lists, and choices above or beside chat. Choices and fields only add text to your draft.</small>
    {paused && <small role="alert">Live views is paused in Apps. Saved views stay visible, and updates resume when unpaused.</small>}
    {supported && !supported.includes('tools') && <small role="alert">Choose a model that supports tools to create or update views.</small>}
    {!scene && <p>Try asking “Build a live view for our journey with a route, supplies and three choices. Update it as we travel.”</p>}
    {scene && <>
      <strong>{scene.title} · v{scene.revision}</strong>
      {previewing ? <small>Choose a reply or return to your branch before updating the view with a helper.</small>
        : <button onClick={()=>edit(true)}>Update with a helper</button>}
      <div className="viewModes">
        {([['auto','Automatic'],['inline','Above composer'],['focus','Fill chat'],['hidden','Hide on this device']] as const).map(([mode,label])=>
          <button key={mode} aria-pressed={layout.mode===mode}
            onClick={()=>{layout.set(mode);close();}}>{label}</button>)}
      </div>
      <small>Automatic places the view beside chat when there’s space. Hiding it leaves updates on. Pause Live views in Settings → Apps to stop updates while keeping the saved view.</small>
    </>}
  </div>;
}

function RouteMap({block}:{block:ViewBlock}) {
  const points=block.points!;
  const current=block.value!-1;
  const [selection,select]=useState<{current:number;index:number}>();
  const index=selection?.current===current && points[selection.index]?selection.index:current;
  if(selection && selection.current!==current) select(undefined);
  const line=points.map(p=>p.x*2+','+p.y).join(' ');
  return <div className="routeMap">
    <div className="routePlot" aria-hidden="true">
      <svg viewBox="-12 -12 224 124" preserveAspectRatio="none">
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="3 3"/>
        <polyline points={line.split(' ').slice(0,current+1).join(' ')} fill="none" stroke="currentColor" strokeWidth="2"/>
      </svg>
      {points.map((point,i)=><span key={i} data-current={i===current} data-selected={i===index}
        style={{left:(point.x*2+12)*100/224+'%',top:(point.y+12)*100/124+'%'}}>{i+1}</span>)}
    </div>
    <div className="routeStops">
      {points.map((point,i)=><button key={i} type="button" aria-pressed={i===index}
        aria-current={i===current?'location':undefined} onClick={()=>select(i===index?undefined:{current,index:i})}>
        <b>{i+1}</b><span>{point.name}</span>{i===current && <small>Here</small>}
      </button>)}
    </div>
  </div>;
}

type BlockProps={value:string;edit:(value:string)=>void;block:ViewBlock;room:Room;wallpaper:string;append:(text:string)=>void;disabled:boolean;values?:Record<string,string|number>};
function Block({block:b,room,wallpaper,append,disabled,value,edit,values}:BlockProps) {
  const src=b.type==='image' && (b.source==='wallpaper' && wallpaper ? wallpaper : art(room));
  // A bound shared value replaces authored content as plain text. Authored text
  // and meter values stay as the fallback whenever the name is unbound.
  const bound=b.bind && values && Object.hasOwn(values,b.bind) ? values[b.bind] : undefined;
  const shown=bound!==undefined ? String(bound) : b.text;
  const meter=typeof bound==='number' ? Math.max(0,Math.min(b.max ?? 0,bound)) : b.value;
  return <div className={'viewBlock vb-'+b.type+(b.wide?' wide':'')} data-block={b.id}>
    {b.label && b.type!=='field' && b.type!=='choices' && <small>{b.label}</small>}
    {b.type==='stat' && <strong data-bind={b.bind}>{shown}</strong>}
    {b.type==='text' && <p data-bind={b.bind}>{shown}</p>}
    {b.type==='image' && (src?<img src={src} alt={b.label||room.card.name}/>:<strong>{room.card.name}</strong>)}
    {b.type==='meter' && <>
      <span data-bind={b.bind}>{meter} <small>/ {b.max}</small></span>
      <progress aria-label={b.label} value={meter} max={b.max}/>
    </>}
    {b.type==='map' && <RouteMap block={b}/>}
    {b.type==='list' && <ul>{b.items?.map((item,i)=><li key={i}>{item}</li>)}</ul>}
    {b.type==='choices' && <div className="viewChoices">
      <small>{b.label ? b.label+' · ' : ''}Tap to add to draft</small>
      {b.items?.map((item,i)=><button key={i} type="button" title="Add to message" disabled={disabled}
        onClick={()=>append(item)}><span>{item}</span><Icon name="Plus" size={15}/></button>)}
    </div>}
    {b.type==='field' && <label>
      <small>{b.label} · Optional</small>
      <span className="row">
        <input value={value} placeholder={b.text} autoComplete="off" maxLength={1000}
          aria-label={b.label} onChange={e=>edit(e.target.value)}/>
        <Btn label={'Add '+b.label+' to message'} icon="Plus" disabled={!value.trim() || disabled}
          run={()=>{append(b.label+' — '+value.trim());edit('');}}/>
      </span>
    </label>}
  </div>;
}

type Props={
  path:Turn[];scene:Scene;room:Room;wallpaper:string;layout:Layout;mobile:boolean;split:boolean;
  frame:import('./desktop').ChatFrame;append:(text:string)=>void;
  disabled:boolean;reply:string;open:()=>void;values?:Record<string,string|number>;
  valuesRevision?:number;
  onVisualCheck?:(snapshot:NonNullable<ReturnType<typeof collectLiveViewVisualSnapshot>>)=>void;
};
export function LiveView({path,scene,room,wallpaper,layout,mobile,split,frame,reply,append,disabled,open,values,valuesRevision,onVisualCheck}:Props) {
  const left=Number(frame.style.left);
  const right=left+Number(frame.style.width);
  const freeRight=innerWidth-right;
  const space=Math.max(left,freeRight);
  const side=!mobile && !split && layout.mode==='auto' && space>=322;
  const focus=layout.mode==='focus';
  const [size,resize]=useState<number>();
  const scroll=useRef<HTMLDivElement>(null);
  const [notice,tell]=useState(false);
  useEffect(()=>{
    if(!notice) return;
    const timeout=setTimeout(()=>tell(false),3500);
    return ()=>clearTimeout(timeout);
  },[notice]);
  const lastVisualSig = useRef('');
  const bindingKey = scene.blocks.map((b) => b.bind || '').filter(Boolean).join(',');
  useEffect(() => {
    if (!onVisualCheck || layout.mode === 'hidden') return;
    const raf = requestAnimationFrame(() => {
      const names = [...new Set(scene.blocks.map((b) => b.bind).filter((n): n is string => Boolean(n)))];
      const snap = collectLiveViewVisualSnapshot(scroll.current, names, scene.revision ?? 0, valuesRevision);
      if (!snap) return;
      const sig = JSON.stringify(snap);
      if (sig === lastVisualSig.current) return;
      lastVisualSig.current = sig;
      onVisualCheck(snap);
    });
    return () => cancelAnimationFrame(raf);
  }, [onVisualCheck, layout.mode, layout.height, mobile, split, scene.id, scene.revision, bindingKey, valuesRevision, values]);
  function jumpToChoices() {
    const el=scroll.current;
    const choices=el?.querySelector('.vb-choices');
    if(!choices || !el) return;
    el.scrollTop+=choices.getBoundingClientRect().top-el.getBoundingClientRect().top-8;
    choices.querySelector('button')?.focus({preventScroll:true});
  }
  // A local value belongs to this field on this path only. It is never in a scene.
  const leaf=path.at(-1)?.id;
  const [local,setLocal]=useState({leaf,scene,values:{} as Record<string,string>});
  if(local.leaf!==leaf || local.scene!==scene) {
    const values:Record<string,string>={};
    if(path.some(turn=>turn.id===local.leaf)) {
      for(const block of scene.blocks) {
        if(block.type==='field' && Object.hasOwn(local.values,block.id) &&
          local.scene.blocks.find(old=>old.id===block.id)?.label===block.label)
          values[block.id]=local.values[block.id];
      }
    }
    setLocal({leaf,scene,values});
  }
  const drag=useRef<{pointer:number;y:number;height:number;available:number}|null>(null);
  function pull(e:PointerEvent<HTMLButtonElement>) {
    if(e.button!==0 || drag.current) return;
    const panel=e.currentTarget.closest('aside')!;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={pointer:e.pointerId,y:e.clientY,height:panel.getBoundingClientRect().height,
      available:panel.parentElement!.clientHeight};
  }
  function adjust(e:PointerEvent<HTMLButtonElement>) {
    const start=drag.current;
    if(!start || e.pointerId!==start.pointer) return;
    const delta=start.y-e.clientY;
    const height=Math.max(22,Math.min(78,Math.round(100*(start.height+delta)/start.available)));
    if(e.type==='pointermove') resize(height);
    else {
      if(e.type==='pointerup' && Math.abs(delta)>3) layout.set('inline',height);
      drag.current=null;
      resize(undefined);
    }
  }
  const width=Math.min(560,space-14);
  const style:CSSProperties=side ? {
    top:frame.style.top,left:freeRight>left?right+7:left-width-7,width,height:frame.style.height,zIndex:frame.style.zIndex,
  }:{flexBasis:focus?'0%':(size??layout.height)+'%'};
  if(layout.mode==='hidden') return notice?<div className="viewNotice row" role="status">
    <small>View hidden · updates on</small>
    <i/><button onClick={()=>{tell(false);layout.set('auto');}}>Show</button>
  </div>:null;
  const view=<aside className={'liveView '+(side?'glass beside':focus?'focused':'embedded')}
    data-theme={scene.theme} aria-label="Live view" style={style}>
    {!side && !focus && <button className="viewGrip" aria-label="Resize live view"
      onPointerDown={pull} onPointerMove={adjust} onPointerUp={adjust}
      onPointerCancel={adjust} onLostPointerCapture={adjust} onKeyDown={e=>{
        if(e.key==='ArrowUp' || e.key==='ArrowDown') {
          e.preventDefault();
          layout.set('inline',Math.max(22,Math.min(78,layout.height+(e.key==='ArrowUp'?5:-5))));
        }
      }}/>}
    <div className="row viewTitle">
      <button className="viewName" onClick={open} aria-label="Live view settings">
        <Icon name="PanelsTopLeft"/><strong>{scene.title}</strong><Icon name="ChevronDown" size={13}/>
      </button>
      {!side && !focus && scene.blocks.some(b=>b.type==='choices') &&
        <button type="button" className="jumpChoices" onClick={jumpToChoices}>Choices ↓</button>}
      <Btn icon={focus?'Minimize2':'Maximize2'} label={focus?'Show conversation':'Fill chat with view'}
        run={()=>layout.set(focus?'auto':'focus')}/>
      <Btn icon="X" label="Hide live view" run={()=>{tell(true);layout.set('hidden');}}/>
    </div>
    <div className="viewScroll" ref={scroll}>
      {focus && reply && <div className="viewReply"><small>{room.card.name}</small><p>{reply}</p></div>}
      <div className={'viewGrid '+scene.layout}>
        {scene.blocks.map(block=><Block key={block.id} block={block} room={room}
          wallpaper={wallpaper} append={append} disabled={disabled} values={values}
          value={Object.hasOwn(local.values,block.id)?local.values[block.id]:''}
          edit={value=>setLocal(prev=>({...prev,values:{...prev.values,[block.id]:value}}))}/>)}
      </div>
    </div>
  </aside>;
  return side?createPortal(view,document.querySelector('main')!):view;
}

export function collectLiveViewVisualSnapshot(
  container: HTMLElement | null,
  bindingNames: string[],
  revision: number,
  valuesRevision?: number,
) {
  if (!container) return null;
  const rect = container.getBoundingClientRect();
  const overflowX = container.scrollWidth > container.clientWidth + 1;
  const overflowY = container.scrollHeight > container.clientHeight + 1;
  const visibleBindings: string[] = [];
  const hiddenBindings: string[] = [];
  let clippedCount = 0;
  for (const name of bindingNames) {
    const escaped = CSS.escape(name);
    const el = container.querySelector(`[data-bind="${escaped}"], [data-bloom-binding="${escaped}"]`) as HTMLElement | null;
    if (!el) {
      hiddenBindings.push(name);
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      hiddenBindings.push(name);
    } else {
      visibleBindings.push(name);
      if (r.right > rect.right + 1 || r.bottom > rect.bottom + 1) clippedCount += 1;
    }
  }
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    surface: 'live-view' as const,
    viewport: { width: Math.round(rect.width), height: Math.round(rect.height) },
    overflowX,
    overflowY,
    clippedCount,
    hiddenBindings,
    visibleBindings,
    reducedMotion,
    revision,
    ...(typeof valuesRevision === 'number' ? { valuesRevision } : {}),
  };
}

type CompactProps = {
  scene: Scene;
  room: Room;
  wallpaper: string;
  layout: Layout;
  append: (text: string) => void;
  disabled: boolean;
  values?: Record<string, string | number>;
  open: () => void;
};
export function CompactLiveView({
  scene,
  room,
  wallpaper,
  layout,
  append,
  disabled,
  values,
  open,
}: CompactProps) {
  if (layout.mode === 'hidden') return null;
  const blocks = scene.blocks.filter((b) => b.type === 'meter' || b.type === 'choices');
  if (!blocks.length) return null;
  return (
    <section className="compactView" data-theme={scene.theme} aria-label="Compact live view">
      <div className="row compactViewHead">
        <button type="button" className="viewName" onClick={open} aria-label="Live view settings">
          <Icon name="PanelsTopLeft" size={13} />
          <strong>{scene.title}</strong>
        </button>
      </div>
      <div className="compactViewScroll">
        {blocks.map((block) => (
          <Block
            key={block.id}
            block={block}
            room={room}
            wallpaper={wallpaper}
            append={append}
            disabled={disabled}
            values={values}
            value=""
            edit={() => {}}
          />
        ))}
      </div>
    </section>
  );
}
