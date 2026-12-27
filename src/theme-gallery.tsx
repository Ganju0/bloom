import { useState, type CSSProperties } from 'react';
import { themeLibrary } from '../server/theme-library.mjs';
import { validateThemeCSS, themeCSSGuide } from '../server/theme-css.mjs';
import { Icon } from './ui';

type Entry = (typeof themeLibrary)[number];
// Only bundled library designs feed the miniature. Sample the same window,
// taskbar and title paint as the live room without rendering a second app.
const previews = themeLibrary.map(entry=>{
  const part=(target:string,property:string,fallback:string)=>{
    let value=fallback;
    for(const rule of entry.css.matchAll(/([^{}]+)\{([^{}]+)\}/g)){
      if(!rule[1].split(',').some((s:string)=>s.trim()==='.'+target)) continue;
      for(const decl of rule[2].split(';')){
        const [key,paint]=decl.split(':');
        if(key.trim()===property && paint) value=paint.trim();
      }
    }
    return value;
  };
  const style={
    '--swatch':entry.surface,'--swatch-ink':entry.accent,'--swatch-base':entry.popup,
    '--swatch-top':part('titlebar','background',entry.accent+'40'),
    '--swatch-bar':part('taskbar','background',entry.popup),
    '--swatch-line':part('taskbar','color',entry.accent),
    '--preview-font':part('prose','font-family',entry.material==='paper'?'Georgia,serif':'system-ui'),
  } as CSSProperties;
  return {entry,style};
});
// Show different families together in the first row even on the smallest phone.
const families=['glass','paper','terminal','matte'].map(m=>previews.filter(p=>p.entry.material===m));
const collection=Array.from({length:Math.max(...families.map(f=>f.length))},(_,index)=>
  families.flatMap(f=>f.slice(index,index+1))).flat();

export function ThemeGallery({active,onChoose}:{active?:string;onChoose:(entry:Entry)=>void}) {
  const [query,setQuery]=useState('');
  const choices=collection.filter(({entry:t})=>(t.name+' '+t.material).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className="themeGallery" aria-label="Theme library">
      <div className="themeFind">
        <Icon name="Search" size={17}/>
        <input type="search" aria-label="Find a theme" placeholder={'Search '+collection.length+' designs'} value={query}
          onChange={e=>setQuery(e.target.value)}/>
        {query && <button type="button" className="quiet" aria-label="Clear theme search" onClick={()=>setQuery('')}>
          <Icon name="X" size={18}/>
        </button>}
      </div>
      {!choices.length && <p role="status">No matching designs. Try “Paper” or “Glass”.</p>}
      <div className="themeChoices">
        {choices.map(({entry:t,style})=>
          <button type="button" key={t.id} aria-pressed={active===t.name} onClick={()=>onChoose(t)}>
            <span className="themeMini" data-kind={t.material} aria-hidden="true" style={style}>
              <i/><b/><em/>
            </span>
            <span className="themeName">{t.name}{active===t.name && <Icon name="Check" size={16}/>}</span>
          </button>)}
      </div>
    </section>
  );
}

// Changes from another device must not silently replace work in this editor.
export function ThemeEditor({css,custom,save}:{css:string;custom:boolean;save:(css:string|null)=>void}) {
  const [edit,setEdit]=useState<{base:string;value:string}>();
  const [error,report]=useState('');
  const changed=!!edit && css!==edit.base && css!==edit.value;
  const apply=(value:string|null)=>{
    try {
      save(value===null ? null : validateThemeCSS(value));
      setEdit(undefined);report('');
    } catch(e) {report(e instanceof Error ? e.message : String(e))}
  };
  return (
    <details className="themeRescue">
      <summary>Theme CSS{edit?' · Draft':css?' · Applied':''}</summary>
      <textarea aria-label="Theme CSS" spellCheck={false} value={edit?.value??css}
        placeholder=".taskbar { background: #193641; }"
        onChange={e=>{report('');setEdit({base:edit?.base??css,value:e.target.value})}}/>
      {error && <p role="alert">Changes not applied. {error}</p>}
      {changed && <p role="alert">The style changed. Copy your edits before loading the new CSS.</p>}
      <div className="row">
        <button type="button" className="primary" disabled={!edit||changed||css===edit.value}
          onClick={()=>edit&&apply(edit.value)}>Apply CSS</button>
        {edit && <button type="button" onClick={()=>{setEdit(undefined);report('')}}>{changed?'Load current CSS':'Discard edits'}</button>}
        {css && !edit && <button type="button" onClick={()=>apply('')}>Clear CSS</button>}
        {!edit && custom && <button type="button" onClick={()=>apply(null)}>Use inherited CSS</button>}
      </div>
      <details><summary>Available parts and properties</summary><p>{themeCSSGuide}</p><p>Open Bloom with <code>?plain=1</code> to pause theme CSS in this tab. You can then clear or edit it here.</p></details>
    </details>
  );
}
