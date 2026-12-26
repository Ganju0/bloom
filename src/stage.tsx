import { useEffect, useRef, useState } from 'react';
import { api, type StageReaction, type MediaAsset, type Thread } from './api';
import { Pop } from './ui';
import { visibleReply } from '../server/transcript.mjs';

type Version=StageReaction & {prompt:string};
type Trigger=StageReaction['trigger'];
type Model={connection:string;model:string;provider:string;url:string};
type Cue=Pick<StageReaction,'trigger'|'phrase'>;
const url=(id:string)=>'/api/media?id='+encodeURIComponent(id);
const cueName=({trigger,phrase}:Cue)=>trigger==='reply'?'Reply contains “'+phrase+'”':trigger==='writing'?'While replying':'Idle';

function useMotion(reduced:boolean) {
  const [system,set]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(()=>{
    const query=matchMedia('(prefers-reduced-motion: reduce)');
    const update=()=>set(query.matches);
    query.addEventListener('change',update);
    return ()=>query.removeEventListener('change',update);
  },[]);
  return !reduced && !system;
}

export function RoomStage({clips,thread,writing,reduced}:{
  clips:StageReaction[];thread:Thread;writing:boolean;reduced:boolean;
}) {
  const animate=useMotion(reduced);
  const [failed,fail]=useState('');
  if (!animate || !clips.length) return null;
  const enabled=clips.filter(r=>r.enabled);
  const idle=enabled.find(r=>r.trigger==='idle');
  let clip;
  if (writing) clip=enabled.find(r=>r.trigger==='writing');
  else {
    const leaf=thread.turns.find(t=>t.id===thread.chat.leaf);
    const line=leaf?.role==='assistant'?visibleReply(leaf.content||'').toLowerCase():'';
    // A specific phrase wins over a substring. Ties go to the latest save.
    clip=enabled.filter(r=>r.trigger==='reply' && line.includes(r.phrase.toLowerCase()))
      .sort((a,b)=>b.phrase.length-a.phrase.length)[0];
  }
  const current=clip||idle;
  if (!current || current.id===failed) return null;
  return <div className="roomStage" aria-hidden="true">
    <video key={current.id} src={url(current.asset)} muted playsInline loop autoPlay
      onError={()=>fail(current.id)}/>
  </div>;
}

type StudioProps={
  room:string;clips:StageReaction[];video?:MediaAsset;model?:Model;reduced:boolean;
  close:()=>void;pick:()=>void;refresh:()=>Promise<void>;create?:(prompt:string)=>void;
};
export function Reactions({room,clips,video,model,reduced,close,pick,refresh,create}:StudioProps) {
  const [edit,choose]=useState(!!video);
  const [initial,setInitial]=useState(clips);
  const [trigger,when]=useState<Trigger>('idle');
  const [phrase,match]=useState('');
  const [asset,select]=useState(video?.id||'');
  const [prompt,write]=useState(video?.prompt||'');
  const [versions,history]=useState<Version[]>([]);
  const [source,chooseVersion]=useState('');
  const [problem,warn]=useState('');
  const [notice,tell]=useState('');
  const [busy,work]=useState(false);
  const [job,running]=useState('');
  const activeJob=useRef('');
  const [preview,loaded]=useState('');
  const [failed,fail]=useState('');
  const animate=useMotion(reduced);
  const normalized=trigger==='reply'?phrase.trim():'';
  const existing=initial.find(r=>r.trigger===trigger && r.phrase.toLowerCase()===normalized.toLowerCase());
  const valid=trigger!=='reply'||!!normalized;
  const ready=!!asset && asset===preview && failed!==asset;
  const cancel=(id:string)=>api('stop',{job:id}).catch(()=>{});
  useEffect(()=>()=>{if (activeJob.current) void cancel(activeJob.current);},[]);
  function changeVersion(row:Version) {
    select(row.asset);write(row.prompt);chooseVersion(row.id);warn('');
  }
  function begin() {
    warn('');tell('');history([]);chooseVersion('');setInitial(clips);
    select('');write('');match('');when('idle');choose(true);
  }
  async function open(row:StageReaction) {
    work(true);warn('');tell('');
    try {
      const list=await api<Version[]>('stageHistory',{room,trigger:row.trigger,phrase:row.phrase});
      if (list[0]?.id!==row.id) {await refresh();throw Error('Reaction changed. Choose it again.');}
      setInitial(clips);history(list);changeVersion(list[0]);when(row.trigger);match(row.phrase);choose(true);
    } catch(e) {warn((e as Error).message);}
    finally {work(false);}
  }
  async function save(enabled:boolean) {
    work(true);warn('');
    try {
      const clip=enabled?{asset,prompt}:versions[0];
      await api('stageSave',{room,trigger,phrase:normalized,asset:clip.asset,prompt:clip.prompt,expected:existing?.id??null,enabled});
      tell(enabled?'Saved to stage':'Hidden from stage');
      choose(false);
      await refresh();
    } catch(e) {warn((e as Error).message);}
    finally {work(false);}
  }
  async function draft() {
    const brief='Write one short seamless video loop prompt. Describe subtle motion with a steady camera and matching first and last frames. Return only the prompt. Cue: '+cueName({trigger,phrase:normalized})+'. ';
    if (!model) {
      write([prompt.trim()||cueName({trigger,phrase:normalized}), 'Subtle continuous motion, steady framing, return to the opening pose for a seamless loop.'].join(' '));
      return;
    }
    const id='ask-'+crypto.randomUUID();
    activeJob.current=id;running(id);warn('');
    try {
      const res=await api<{answer:string}>('assistantAsk',{...model,mode:'model',job:id,activeApp:'media',question:brief+prompt.trim()});
      if (!res.answer || res.answer.length>16000) throw Error('Ask did not return a usable prompt.');
      write(res.answer);
    } catch(e) {warn((e as Error).message);}
    finally {activeJob.current='';running('');}
  }
  return <Pop title={edit?'Stage reaction':'Reactions'} close={close} focusOnOpen className="mediaInspector">
    <div className="stack stageEditor">
      {!edit?<>
        <div className="row mediaActions">
          <button className="primary" onClick={pick}>Choose video</button>
          <button disabled={busy} onClick={begin}>New prompt</button>
        </div>
        {notice && <small role="status">{notice}</small>}
        {!clips.length && <p>Choose a Gallery video to loop behind this room’s windows.</p>}
        {clips.map(r=><button key={r.id} className="stageCue" disabled={busy} onClick={()=>open(r)}>
          <span>{cueName(r)}</span><small>{r.enabled?'On stage':'Hidden'}</small>
        </button>)}
      </>:<>
        {asset && <video key={asset+animate} className="mediaFull" src={url(asset)} controls muted playsInline loop
          autoPlay={animate} preload="metadata" onLoadedData={()=>{loaded(asset);fail('');}} onError={()=>fail(asset)}/>}
        {asset && asset===failed && <small role="alert">This video could not play. Check the original in Gallery.</small>}
        {versions.length>1 && <label>Saved versions
          <select disabled={!!job||busy} value={source} onChange={e=>changeVersion(versions.find(v=>v.id===e.target.value)!)}>
            {versions.map((r,i)=><option value={r.id} key={r.id}>v{versions.length-i} · {new Date(r.at).toLocaleString()} · {r.enabled?'On stage':'Hidden'}</option>)}
          </select></label>}
        {versions.length?<strong>{cueName(versions[0])}</strong>:<>
          <label>Play when<select value={trigger} disabled={!!job||busy} onChange={e=>when(e.target.value as Trigger)}>
            <option value="idle">Idle</option><option value="writing">While replying</option><option value="reply">Reply contains</option>
          </select></label>
          {trigger==='reply' && <input aria-label="Reply contains" disabled={!!job||busy} placeholder="Word or phrase" maxLength={80}
            value={phrase} onChange={e=>match(e.target.value)}/>}
          {!!existing && asset && <small>Saves a new version of {cueName(existing)}.</small>}
        </>}
        <label>Loop prompt<textarea rows={3} value={prompt} disabled={!!job||busy} maxLength={16000}
          onChange={e=>write(e.target.value)} placeholder="Describe the motion…"/></label>
        <div className="row mediaActions">
          {job?<button onClick={()=>void cancel(job)}>Stop Ask</button>:
            <button disabled={busy||!valid||prompt.length>3500} onClick={draft}>
              {model?'Draft with Ask · '+model.model:'Build prompt'}
            </button>}
          {create && <button disabled={busy||!!job||!prompt.trim()} onClick={()=>create(prompt)}>Use in Create</button>}
          {!create && <button disabled={busy||!!job||!prompt.trim()} onClick={async()=>{
            try {await navigator.clipboard.writeText(prompt);tell('Prompt copied');}
            catch {warn('Select the prompt to copy it.');}
          }}>Copy prompt</button>}
        </div>
        {notice && <small role="status">{notice}</small>}
        {model && <small>{prompt.length>3500?'Shorten the prompt to use Ask.':'Ask sends the cue and prompt as text. The clip stays in Bloom.'}</small>}
        {asset && <small>Save keeps this clip and prompt. To change the video, generate a new clip in Create.</small>}
        {asset && <div className="row mediaActions stageSave">
          {versions[0]?.enabled && <button disabled={busy||!!job} onClick={()=>void save(false)}>Hide</button>}
          <button className="primary" disabled={!ready||busy||!!job||!valid} onClick={()=>void save(true)}>Save to stage</button>
        </div>}
      </>}
      {!animate && <small>Reduced motion is on. Only manual previews will play.</small>}
      {problem && <small role="alert">{problem}</small>}
    </div>
  </Pop>;
}
