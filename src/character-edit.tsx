import { useEffect, useRef, useState } from 'react';
import { api, art, type Room, type Action, type CharacterEdit, type MediaAsset } from './api';
import { Pop } from './ui';
import './character-edit.css';

const labels={portrait:'Portrait',mobile:'Phone wallpaper',desktop:'Desktop wallpaper'};
type Slot=keyof typeof labels;
export type Images=Partial<Record<Slot,string>>;
const slots=Object.keys(labels) as Slot[];
const mediaUrl=(id:string)=>id.startsWith('/api/')||id.startsWith('data:')?id:id.startsWith('picture:')?'/api/picture?id='+encodeURIComponent(id.slice(8)):'/api/media?id='+encodeURIComponent(id);

function Preview({room,slot,images={},alt,fallbackName}:{room?:Room;slot:Slot;images?:Images;alt?:string;fallbackName?:string}) {
  const id=images[slot];
  const portrait=images.portrait ? (images.portrait==='reset'?'':mediaUrl(images.portrait)) : room && art(room);
  const background=room?.backgrounds?.[slot];
  if (!id && background === null) return <span className="artEmpty">Live</span>;
  const live=slot!=='portrait' && room?.original?.live && !room.original[slot];
  const url=id && id!=='reset'?mediaUrl(id):slot==='portrait'?portrait:
    !id && background?'/api/background?id='+room?.id+'&view='+slot+'&v='+background:
    room?.original?.[slot]?'/api/art?id='+room.id+'&view='+slot:live?'':portrait;
  if (!alt && slot !== 'portrait' && url && url === portrait) return <span className="artEmpty">Uses portrait</span>;
  const nameText = fallbackName ?? room?.card.name ?? '';
  return url ? <img alt={alt || labels[slot]} src={url} /> :
    <span className="artEmpty">{slot==='portrait'?nameText.slice(0,1) || '+':live?'Live':'Default'}</span>;
}

export function CharacterAccess({room,act,refresh}:{room:Room;act?:Action;refresh?:()=>Promise<void>}) {
  const [busy,wait]=useState(false);
  const [error,report]=useState('');
  const permission=room.characterGrant;
  const mode=permission?.images?'images':permission?'card':'off';
  async function change(next:string) {
    wait(true);
    report('');
    const data={room:room.id,mode:next,expected:permission?.revision??null};
    try {
      if(act) await act('characterAccess',data);
      else {
        await api('characterAccess',data);
        await refresh?.();
      }
    } catch(e) {
      report((e as Error).message);
    } finally { wait(false); }
  }
  return <details className="characterAccess">
    <summary>AI character editing <small>{mode==='images'?'Card + images':mode==='card'?'Card only':'Off'}</small></summary>
    <small>Allow the model to read saved fields, including prompts and creator notes, in all chats with {room.card.name}. Review edits in chat.</small>
    <select aria-label="AI character editing" value={mode} disabled={busy} onChange={e=>change(e.target.value)}>
      <option value="off">Off</option>
      <option value="card">Card only</option>
      <option value="images">Card + images</option>
    </select>
    <small>Gallery sends IDs, dates and sources only. The model can choose this character’s images, shared images or the picture attached to your request.</small>
    <small>Changing access clears pending edits immediately. Studio has separate controls. AI wallpaper changes require review while editing is on.</small>
    {error && <small role="alert">{error}</small>}
  </details>;
}

type Page={items:MediaAsset[];next:string|null};
function Picker({room,slot,choose,close}:{room?:Room;slot:Slot;choose:(id:string)=>void;close:()=>void}) {
  const file=useRef<HTMLInputElement>(null);
  const [cursors,page]=useState(['']);
  const [data,show]=useState<Page>();
  const [issue,warn]=useState('');
  const [busy,wait]=useState(false);
  useEffect(()=>{
    if(!room) return;
    let active=true;
    show(undefined);
    api<Page>('gallery?room='+encodeURIComponent(room.id)+'&kind=image&before='+encodeURIComponent(cursors.at(-1)!))
      .then(result=>{if(active) show(result);})
      .catch(()=>{if(active) warn('Could not load Gallery.');});
    return ()=>{active=false;};
  },[room?.id,cursors]);
  async function upload(image?:File) {
    if(!image) return;
    wait(true);
    warn('');
    try {
      if(image.size>8*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(image.type))
        throw Error('Choose a PNG, JPEG or WebP up to 8 MB.');
      const url=URL.createObjectURL(image);
      try {
        const test=new Image();
        test.src=url;
        await test.decode();
      } finally { URL.revokeObjectURL(url); }
      if(room) {
        const asset=await api<MediaAsset>('media-upload?room='+encodeURIComponent(room.id)+'&name='+encodeURIComponent(image.name),image);
        choose(asset.id);
      } else {
        const reader=new FileReader();
        reader.onload=()=>choose(String(reader.result));
        reader.onerror=()=>warn('Could not read image.');
        reader.readAsDataURL(image);
      }
    } catch(e) { warn((e as Error).message); }
    finally {wait(false);}
  }
  return <div className="artPicker">
    <strong>{labels[slot]}</strong>
    <div className="row">
      <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp"
        onChange={e=>{void upload(e.target.files?.[0]);e.target.value='';}}/>
      <button disabled={busy} onClick={()=>file.current?.click()}>{busy?'Uploading…':'Upload'}</button>
      <button disabled={busy} onClick={()=>choose('reset')}>{slot==='portrait'?'Remove':'Reset'}</button>
      <button disabled={busy} onClick={close}>Cancel</button>
    </div>
    {issue && <small role="alert">{issue}</small>}
    {room && <>
      <small>Choose from Gallery or upload to it. Save applies your selection.</small>
      {data && !!data.items.length && <div className="artChoices">
        {data.items.map((asset,i)=><button key={asset.id} disabled={busy || asset.sizeBytes>8*1024*1024 ||
          !['image/png','image/jpeg','image/webp'].includes(asset.mime)}
          aria-label={'Gallery image '+(i+1)+' · '+new Date(asset.createdAt).toLocaleString()}
          onClick={()=>choose(asset.id)}>
          <img loading="lazy" src={mediaUrl(asset.id) + "&thumb=1"} alt=""/>
        </button>)}
      </div>}
      {(cursors.length>1 || data?.next) && <div className="row">
        <button disabled={cursors.length===1} onClick={()=>page(cursors.slice(0,-1))}>Newer</button>
        <button disabled={!data?.next} onClick={()=>page([...cursors,data!.next!])}>Older</button>
      </div>}
    </>}
    <small>PNG, JPEG or WebP up to 8 MB. {slot==='portrait' && 'Use PNG for card PNG export.'}</small>
  </div>;
}

export function Artwork({room,images,update}:{room?:Room;images:Images;update:(images:Images)=>void}) {
  const [slot,open]=useState<Slot>();
  const pick=(key:Slot,id?:string)=>{
    const next={...images};
    if(id) next[key]=id;
    else delete next[key];
    update(next);
    open(undefined);
  };
  return <div className="characterArt">
    <div className="artSlots">
      {slots.map(key=><button key={key} aria-label={'Change '+labels[key]} aria-pressed={slot===key}
        onClick={()=>open(slot===key?undefined:key)}>
        <Preview room={room} slot={key} images={images}/>
        <span>{key==='portrait'?'Portrait':key==='mobile'?'Phone wallpaper':'Desktop wallpaper'}</span>
      </button>)}
    </div>
    {(slot==='portrait' || images.portrait) && <small>Displays without a wallpaper use the portrait.</small>}
    {slot && <Picker key={slot} slot={slot} room={room} choose={id=>pick(slot,id)} close={()=>open(undefined)}/>}
    {slots.filter(key=>images[key]).map(key=><div className="row" key={key}>
      <small>{labels[key]} · {images[key]==='reset'?(key==='portrait'?'Remove':'Reset'):'New'}</small>
      <i/><button onClick={()=>pick(key)}>Undo</button>
    </div>)}
  </div>;
}

type Detail={attachment?:string;changes:{field:string;before:unknown;after:unknown}[];images:Images};
const display=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value,null,2);
const titles:Record<string,string>={version:'Card format',first_mes:'Opening message',mes_example:'Example dialogue',
  post_history_instructions:'Post-history instructions',character_book:'Lore',creator_notes_multilingual:'Translated notes'};
function name(field:string) {
  return titles[field] || field[0].toUpperCase()+field.slice(1).replaceAll('_',' ');
}
export function CharacterReview({edit,chat,room,owner,act}:{edit:CharacterEdit;chat:string;room:Room;owner:string;act:Action}) {
  const [detail,show]=useState<Detail>();
  const [error,warn]=useState('');
  const [busy,wait]=useState(false);
  const data={chat,id:edit.id};
  const review=async()=>{
    wait(true);
    warn('');
    try {
      const result=await api<Detail>('reviewCharacterEdit',data);
      for(const slot of slots) if(result.images[slot]==='attachment') result.images[slot]='picture:'+result.attachment;
      show(result);
    }
    catch(e){warn((e as Error).message);}
    finally {wait(false);}
  };
  async function decide(action:string) {
    wait(true);
    if(await act(action+'CharacterEdit',data)) show(undefined);
    wait(false);
  }
  const count=detail ? Object.keys(detail.images).length+detail.changes.length : 0;
  if(edit.status!=='pending') return <div className="editReceipt">
    <small>{edit.status==='applied'?'Character updated':'Character edit undone'}</small>
    {edit.status==='applied' && !edit.stale && <button disabled={busy} onClick={()=>decide('undo')}>Undo character edit</button>}
  </div>;
  if(edit.stale || error) return <div className="editReceipt">
    <small>{error || 'Proposal expired or character changed.'}</small>
    {!edit.stale && <button disabled={busy} onClick={review}>Try again</button>}
    <button disabled={busy} onClick={()=>decide('reject')}>Dismiss proposal</button>
  </div>;
  return <div className="editReceipt">
    <button disabled={busy} onClick={review}>Review character edit</button>
    {detail && <Pop owner={owner} title="Review character edit" position="characterReview" close={()=>show(undefined)} focusOnOpen>
      <div className="editReview">
        <small>Applies to all chats with {room.card.name}. Close to review later. Expires after 24 hours.</small>
        <small>{[...slots.filter(s=>detail.images[s]).map(s=>labels[s]),...detail.changes.map(c=>name(c.field))].join(' · ')}</small>
        {detail.images.portrait && <small>Displays without a wallpaper use the portrait.</small>}
        {slots.filter(slot=>detail.images[slot]).map(slot=><section key={slot}>
          <strong>{labels[slot]}</strong>
          <div className="artPair">
            <div><small>Current</small><Preview room={room} slot={slot} alt={'Current ' + labels[slot]}/></div>
            <div><small>{detail.images[slot]==='reset'?(slot==='portrait'?'Remove':'Reset'):'Proposed'}</small>
              <Preview room={room} slot={slot} images={detail.images} alt={(detail.images[slot]==='reset'?(slot==='portrait'?'Remove ':'Reset '):'Proposed ') + labels[slot]}/></div>
          </div>
        </section>)}
        {detail.changes.map(({field,before,after})=><section key={field}>
          <strong>{name(field)}</strong>
          <small>Current</small><div>{display(before) || 'Empty'}</div>
          <small>Proposed</small><div>{display(after) || 'Empty'}</div>
        </section>)}
      </div>
      <div className="row reviewActions">
          <button disabled={busy} onClick={()=>decide('reject')}>Reject</button>
          <i/>
          <button disabled={busy} className="primary" onClick={()=>decide('approve')}>Apply {count} {count===1?'change':'changes'}</button>
      </div>
    </Pop>}
  </div>;
}

type Comparison = {
  revision: string;
  fields: {key: string; envelope: boolean; before?: unknown; after?: unknown}[];
  artwork: {slot: Slot; effect: string; preview: 'image' | 'live' | 'none'}[];
};

function fieldValue(value: unknown) {
  if (value === undefined) return <em>Not present</em>;
  if (value === '') return <em>Empty text</em>;
  return display(value);
}

export function CardComparison({room, version, act, hasDraft, done}: {
  room: Room; version: number; act: Action; hasDraft: boolean; done: () => void;
}) {
  const [diff, show] = useState<Comparison>();
  const [busy, wait] = useState(false);
  const [error, warn] = useState('');
  const stale = diff && diff.revision !== room.editRevision;
  const target = {room: room.id, version};
  async function compare() {
    wait(true);
    warn('');
    try { show(await api<Comparison>('compareCard', target)); }
    catch { warn('Could not compare this version. Try again.'); }
    finally { wait(false); }
  }
  async function restore() {
    if (!diff || stale || busy) return;
    const warning = hasDraft ? 'Discard unsaved editor changes and restore this card?' : 'Restore this card?';
    if (!confirm(warning + ' Your current saved version will stay in history.')) return;
    wait(true);
    try {
      if (await act('restoreCard', {...target, expectedRevision: diff.revision})) done();
      else warn('Restore failed. Compare again before retrying.');
    } finally { wait(false); }
  }
  return <div className="editReview">
    {hasDraft && <small>Comparing saved versions. Back keeps your unsaved edits.</small>}
    {error && <small role="alert">{error}</small>}
    {stale && <small role="alert">The current card changed. Compare again before restoring.</small>}
    {!diff || stale || error
      ? <button disabled={busy} onClick={compare}>{diff ? 'Compare again' : 'Compare'}</button>
      : <>
        <small>Compared with the current saved card</small>
        {diff.artwork.map(({slot,effect,preview})=>{
          const portraitEntry = diff.artwork.find(a => a.slot === 'portrait');
          const restoredPortraitUrl = portraitEntry?.preview === 'image'
            ? `/api/version-art?room=${encodeURIComponent(room.id)}&version=${version}&slot=portrait`
            : undefined;
          const resetImages: Images = {
            [slot]: 'reset',
            ...(portraitEntry?.preview === 'none'
              ? {portrait: 'reset'}
              : restoredPortraitUrl
                ? {portrait: restoredPortraitUrl}
                : {}),
          };
          const nameField = diff.fields.find(f => !f.envelope && f.key === 'name');
          const restoredName = typeof nameField?.after === 'string' ? nameField.after : undefined;
          return <section key={slot}>
            <div className="artCompareHead">
              <strong>{labels[slot]}</strong>
              <small>{effect}</small>
            </div>
            <div className="artPair">
              <div><small>Current</small><Preview room={room} slot={slot} alt={'Current ' + labels[slot]}/></div>
              <div>
                <small>After restore</small>
                {preview === 'image'
                  ? <img alt={labels[slot] + ' after restore'} src={`/api/version-art?room=${encodeURIComponent(room.id)}&version=${version}&slot=${encodeURIComponent(slot)}`}/>
                  : preview === 'live'
                    ? <span className="artEmpty">Live</span>
                    : <Preview room={room} slot={slot} images={resetImages} alt={labels[slot] + ' after restore'} fallbackName={restoredName}/>}
              </div>
            </div>
          </section>;
        })}
        {!diff.fields.length && <p>No card fields changed.</p>}
        {diff.fields.map(({key,envelope,before,after})=>
          <section key={String(envelope)+key}>
            <strong>{envelope && 'Card metadata · '}{Object.hasOwn(titles,key) ? titles[key] : key.replaceAll('_',' ') || '(unnamed)'}</strong>
            <small>Current</small><div>{fieldValue(before)}</div>
            <small>After restore</small><div>{fieldValue(after)}</div>
          </section>)}
        <div className="row">
          <button disabled={busy} onClick={()=>show(undefined)}>Hide</button>
          <button disabled={busy} onClick={restore}>Restore card</button>
        </div>
      </>}
  </div>;
}
