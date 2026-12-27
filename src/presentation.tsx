import {useState} from 'react';
import type {ModelChoice} from './api';
import {Icon} from './ui';

export type PresentationMode = 'chat' | 'studio' | 'dialogue';
export type Placement = 'left' | 'float' | 'right';
export const modeLabels = {chat:'Chat', studio:'Studio', dialogue:'Dialogue'} as const;
export const modeIcons = {chat:'MessageCircle', studio:'SlidersHorizontal', dialogue:'BookOpen'} as const;
const details = {
  chat: 'Read the conversation and browse replies.',
  studio: 'Compare models, adjust samplers and inspect prompts.',
  dialogue: 'Put the latest reply over the room.',
};
export function PresentationPicker({value, change, placement, move, split, toggleSplit, mobile, hide, secondary}: {
  value: PresentationMode; change: (v:PresentationMode)=>void;
  placement: Placement; move:(v:Placement)=>void;
  split:boolean; toggleSplit:()=>void; mobile:boolean; hide?:()=>void; secondary?:boolean
}){
  return <div className="bPresentation">
    {(['chat','studio','dialogue'] as const).map(key => (secondary || (split&&!mobile)) && key==='dialogue' ? null :
      <button key={key} type="button" aria-label={modeLabels[key]} aria-pressed={key===value} onClick={()=>change(key)}>
        <Icon name={modeIcons[key]} size={21}/><span><strong>{modeLabels[key]}</strong><small>{details[key]}</small></span>
        {value===key&&<Icon name="Check"/>}
      </button>)}
    {!mobile && !split && value!=='dialogue' && <div className="bPlacement" role="group" aria-label="Chat position">
      {(['left','float','right'] as const).map((side,i)=>
        <button key={side} aria-pressed={placement===side} onClick={()=>move(side)}><Icon name={side==='float'?'AppWindow':'PanelLeft'}/>{['Dock left','Window','Dock right'][i]}</button>)}
    </div>}
    {!mobile&&<button type="button" onClick={toggleSplit}><Icon name="Columns2"/>{split?'Close split':'Side by side'}</button>}
    {hide&&<button type="button" onClick={hide}><Icon name="Minus"/>Hide chat</button>}
  </div>
}

export function ModelLineup({choices, selected, done, manage}:{
  choices:ModelChoice[]; selected:string[]; done:(ids:string[])=>void; manage:()=>void;
}){
  const [ids,set]=useState(()=>selected.filter(id=>choices.some(c=>c.id===id)));
  const [query,search]=useState('');
  const results=choices.filter(c=>(c.name+' '+c.server+' '+c.baseModel).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="bLineup">
    <input placeholder="Search models and presets" type="search" aria-label="Search models and presets" value={query} onChange={e=>search(e.target.value)}/>
    <div className="bChoices">
      {results.map(c=><label key={c.id}>
        <input type="checkbox" checked={ids.includes(c.id)} onChange={e=>set(e.target.checked?[...ids,c.id]:ids.filter(k=>k!==c.id))}/>
        <span>{c.name}<small>{c.server}{c.custom?' · '+c.baseModel:''}</small></span>
      </label>)}
      {!results.length&&<p>{choices.length?'No matching models.':'Connect a model or create a preset to start.'}</p>}
    </div>
    {ids.length>1 && <small>Studio sends to all checked models. Chat and Dialogue keep your usual model.</small>}
    <div className="row"><button onClick={manage}>Manage models</button><i/>
    <button className="primary" disabled={!ids.length} onClick={()=>done(ids)}>{ids.length>1?'Use '+ids.length+' models':'Use one model'}</button></div>
  </div>
}

export function BloomMark(){
  return <svg className="bMark" width="26" height="26" viewBox="0 0 36 36" aria-hidden="true">
    {Array.from({length:8},(_,n)=><ellipse key={n} transform={'rotate('+n*45+' 18 18)'} fill="currentColor" cx="18" cy="9" rx="5.4" ry="9"/>)}
    <circle fill="var(--b-solid)" cx="18" cy="18" r="4"/>
  </svg>
}
