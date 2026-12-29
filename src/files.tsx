import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { fileGrant } from '../server/app-tools.mjs';
import { api, type Note, type Room, type Chat } from './api';
import { fileAccessLabel } from './file-access';
import { Btn, Icon } from './ui';
import './files.css';

type Entry = { name: string; bytes: number; at: number; id?: string; editable?: boolean; mime?: string };
type Document = Entry & { body: string; revision?: string };
type Listing = { items: Entry[]; total: number; folder?: string };
const empty = {name:'',body:'',bytes:0,at:0};
const message = (e:unknown) => e instanceof Error ? e.message : 'Check the connection and retry.';
const stamp = (at:number) => new Date(at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const filename = (name:string) => /\.[^.]+$/.test(name.trim()) ? name.trim() : name.trim()+'.md';
const copyName = (name:string) => name.replace(/(\.(?:md|txt))$/i,' copy$1');
const isPreviewImage = (mime?: string) => !!mime && /^image\/(png|jpeg|webp|gif|avif)$/.test(mime);
const isAppFile = (name:string) => /\.(?:html?|bloom(?: \(\d+\))?\.json)$/i.test(name);
function saveShortcut(e: KeyboardEvent, canSave: boolean, save: () => void) {
  if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
  e.preventDefault();
  if (canSave && !e.repeat && !e.nativeEvent.isComposing) save();
}
function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' bytes';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function useExitGuard(app:string,dirty:boolean,busy:boolean) {
  useEffect(()=>{
    if (!dirty && !busy) return;
    function leave(e:Event) {
      if (busy || !confirm('Discard unsaved changes in '+app+'?')) e.preventDefault();
    }
    const unload=(e:BeforeUnloadEvent)=>e.preventDefault();
    const event='bloom-leave-'+app.toLowerCase();
    window.addEventListener(event,leave);
    window.addEventListener('beforeunload',unload);
    return ()=>{
      window.removeEventListener(event,leave);
      window.removeEventListener('beforeunload',unload);
    };
  },[dirty,busy,app]);
}

// Only text nodes and known elements. Neither HTML nor remote resources are active.
function inline(text:string) {
  return text.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60|\*[^*\n]+\*)/g).map((s,i)=>
    !(i%2) ? s : s.startsWith('**') ? <strong key={i}>{s.slice(2,-2)}</strong> :
    s.startsWith('*') ? <em key={i}>{s.slice(1,-1)}</em> : <code key={i}>{s.slice(1,-1)}</code>);
}
function Preview({body,markdown}:{body:string;markdown:boolean}) {
  if(!body) return <small>Nothing to preview yet.</small>;
  if(!markdown || body.length>100000) return <>
    {markdown && <small>Showing plain text for a large document.</small>}<pre>{body}</pre>
  </>;
  const nodes=[];
  let code:string[]|undefined;
  const lines=body.split(/\r?\n/);
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(line.startsWith('\x60\x60\x60')){
      if(code) nodes.push(<pre key={i}><code>{code.join('\n')}</code></pre>);
      code=code ? undefined : [];
    } else if(code) code.push(line);
    else if(/^#{1,6} /.test(line)){
      const level=line.indexOf(' ');
      nodes.push(<div key={i} role="heading" aria-level={level}>{inline(line.slice(level+1))}</div>);
    } else if(line.startsWith('> ')) nodes.push(<blockquote key={i}>{inline(line.slice(2))}</blockquote>);
    else if(/^[-*+] /.test(line)) nodes.push(<div key={i}>• {inline(line.slice(2))}</div>);
    else nodes.push(line ? <div key={i}>{inline(line)}</div> : <br key={i}/>);
    if(nodes.length>4000) return <pre>{body}</pre>;
  }
  if(code) nodes.push(<pre key="last">{code.join('\n')}</pre>);
  return <>{nodes}</>;
}

export function Files({revision,room,chat,shareUnavailable,refresh,launch}:{
  chat:Chat; shareUnavailable:string;
  revision:string; room:Room; refresh:()=>Promise<unknown>; launch:(id:string)=>void;
}) {
  const upload=useRef<HTMLInputElement>(null);
  const directUpload=useRef<HTMLInputElement>(null);
  const [view,go]=useState<'files'|'edit'|'asset'|'trash'|'history'>('files');
  const [base,setBase]=useState<Document>(empty);
  const [draft,set]=useState<Document>(empty);
  const [asset,setAsset]=useState<Entry>();
  const [installed,setInstalled]=useState('');
  const app=room.vaultApps?.find(item=>item.id===installed);
  const [dirty,mark]=useState(false);
  const [preview,show]=useState(false);
  const [snapshot,review]=useState<Document>();
  const [query,search]=useState('');
  const [offset,page]=useState(0);
  const [reload,retry]=useState(0);
  const [list,results]=useState<Listing>();
  const [listError,setListError]=useState('');
  const [busy,wait]=useState('');
  const [issue,error]=useState('');
  const [status,tell]=useState('');
  const [conflict,setConflict]=useState(false);
  useExitGuard('Files',dirty,!!busy);
  const history=view==='history', trash=view==='trash';
  useEffect(()=>{
    if(view==='edit'||view==='asset'||snapshot) return;
    let current=true;
    results(undefined);
    setListError('');
    const timer=setTimeout(async()=>{
      try {
        const value=await api<Listing>(view==='files'?'listFiles':'fileHistory',
          {query,offset,name:view==='history'?base.name:undefined});
        if(!current) return;
        if(offset && !value.items.length) page(0);
        else results(value);
      } catch(e) { if(current) setListError(message(e)); }
    },query && view==='files'?200:0);
    return ()=>{current=false;clearTimeout(timer);};
  },[view,base.name,snapshot,query,offset,reload,revision]);
  async function run(task:string,work:()=>Promise<void>){
    if(busy) return;
    wait(task);error('');tell('');
    try { await work(); }
    catch(e){
      if(view==='edit' && base.revision && e instanceof Error && 'status' in e && e.status===409)
        setConflict(true);
      error(message(e));
    } finally{wait('');}
  }
  function navigate(next:typeof view){
    error('');tell('');setConflict(false);review(undefined);page(0);results(undefined);go(next);
  }
  function open(doc:Document,changed=false){
    setBase(doc);set(doc);mark(changed);show(false);navigate('edit');
  }
  function update(fields:Partial<Document>){
    set({...draft,...fields});mark(true);tell('');error('');
  }
  function duplicate(){
    open({...empty,name:copyName(base.name),body:draft.body},true);
    tell('Choose a name and save to keep both files.');
  }
  function save(){
    if(conflict) return duplicate();
    void run('Saving…',async()=>{
      const saved=await api<Document>('saveFile',{name:filename(draft.name),body:draft.body,revision:base.revision});
      open(saved);
      tell('Saved · '+saved.bytes+' bytes verified on the server');
    });
  }
  function importText(file:File){
    void run('Reading…',async()=>{
      if(!/\.(md|txt)$/i.test(file.name)||file.size>1048576) throw Error('Choose a .md or .txt file up to 1 MB.');
      let body;
      try { body=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer()); }
      catch { throw Error('Choose a UTF-8 text file.'); }
      if(body.includes('\0')) throw Error('This file contains binary data.');
      open({...empty,name:file.name,body},true);
    });
  }
  function uploadDirect(files:FileList){
    const batch=Array.from(files);
    if(!batch.length) return;
    void run(batch.length>1?'Uploading '+batch.length+' files…':'Uploading…',async()=>{
      const saved: Entry[] = [];
      try {
        for(const f of batch){
          if(f.size > 50 * 1024 * 1024) throw Error('Each file must be 50 MB or smaller.');
          const res=await fetch('/api/file-upload?name='+encodeURIComponent(f.name),{
            method:'POST',
            headers:{'x-bloom':'1','Content-Type':'application/octet-stream'},
            body:f,
          });
          const data=await res.json().catch(()=>({}));
          if(!res.ok) throw Error(data.error || 'Upload failed.');
          saved.push(data as Entry);
        }
      } catch (e) {
        const progress = saved.length ? 'Uploaded '+saved.length+' of '+batch.length+'. ' : '';
        throw Error(progress+'Could not upload '+batch[saved.length].name+'. '+message(e));
      } finally {
        if (saved.length) retry(n=>n+1);
      }
      tell(saved.length===1
        ? 'Uploaded '+saved[0].name+' ('+formatSize(saved[0].bytes)+') to files/'
        : 'Uploaded '+saved.length+' files to files/');
    });
  }
  function downloadRaw(name:string){
    const link=document.createElement('a');
    link.href='/api/file-raw?name='+encodeURIComponent(name)+'&download=1';
    link.download=name;
    link.click();
  }
  function download(){
    const url=URL.createObjectURL(new Blob([draft.body],{type:'text/plain;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;link.download=filename(draft.name);link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  const grants = room.fileGrants || [];
  const current = fileGrant(grants,chat.id);
  const pending = current?.htmlRevision ? current.files[0] : '';
  // Only mark documents covered by the effective grant for this conversation.
  // A temporary HTML share takes precedence and already has its own Cancel row.
  const textGrant = current?.htmlRevision ? undefined : current;
  function accessFor(item: Entry) {
    if (!textGrant || item.editable === false) return null;
    const selected = textGrant.files.includes('*') || textGrant.files.includes(item.name);
    return <small className="filePermission" data-shared={selected && !shareUnavailable}>
      {selected ? <><bdi>{room.card.name}</bdi> · {shareUnavailable ? 'Access unavailable' : fileAccessLabel(textGrant)}</> :
        <>Not shared with <bdi>{room.card.name}</bdi></>}
    </small>;
  }
  function shareHtml(file?: Entry) {
    void run(file ? 'Sharing…' : 'Cancelling…', async () => {
      const target = file ? {scope:'once', mode:'read', files:[file.name],
        file:{name:file.name,bytes:file.bytes,at:file.at}} : {scope:'off', files:[pending]};
      try {
        await api('fileAccess', {room:room.id,chat:chat.id,expected:grants.map(g=>g.revision), ...target});
      } finally {
        await refresh();
      }
    });
  }
  const selection = pending && <div className="row fileSelection">
    <span role="status"><strong>{pending}</strong>
      <small>{current?.enabled ? 'Send a message in ' : 'Reading in '}<bdi>{chat.title}</bdi> · Read only for one reply</small></span>
    <button disabled={!!busy} onClick={()=>shareHtml()}>Cancel sharing</button>
  </div>;
  const notice=issue ? <small role="alert">{issue}</small> :
    (busy || status) ? <small role="status">{busy || status}</small> : null;
  const back=(run:()=>void)=><Btn label="Back" icon="ArrowLeft" disabled={!!busy} run={run}/>;
  const canSave=!busy && (dirty||conflict) && !!draft.name.trim();
  const wrap=(children:React.ReactNode)=><div className="library fileApp" data-open-file={view==='edit'&&base.revision?base.name:undefined}
    onKeyDown={view==='edit' ? e=>saveShortcut(e,canSave && !conflict,save) : undefined}>{children}</div>;
  if(view==='edit') return wrap(<>
    <div className="row">
      {back(()=>{if(!dirty||confirm('Discard unsaved file changes?')){mark(false);navigate('files');}})}
      {base.revision ? <strong title={base.name}>{base.name}</strong> :
        <input aria-label="Filename" autoComplete="off" placeholder="Name.md" value={draft.name} disabled={!!busy}
          onChange={e=>update({name:e.target.value})}/>}
      <button className="primary" disabled={!canSave} aria-keyshortcuts={conflict?undefined:'Control+s Meta+s'}
        title={conflict?undefined:'Save (Ctrl / ⌘ S)'} onClick={save}>{conflict?'Save a copy':'Save'}</button>
    </div>
    {conflict ? <small role="alert">The saved file changed or was removed. Reopening discards this draft.</small> :
      notice || <small>{dirty?'Unsaved changes':base.revision?formatSize(base.bytes)+' · '+stamp(base.at):'Shared across rooms · .md or .txt · 1 MB max'}</small>}
    {base.revision && textGrant && (shareUnavailable ? <small>{shareUnavailable}</small> : accessFor(base))}
    {preview ? <article className="fileText" tabIndex={0}><Preview body={draft.body}
      markdown={/\.md$/i.test(filename(draft.name))}/></article> :
      <textarea className="fileText" aria-label="File contents" placeholder="Start writing…" value={draft.body}
        disabled={!!busy} onChange={e=>update({body:e.target.value})}/>}
    <div className="row fileTools">
      <button onClick={()=>show(!preview)}>{preview?'Edit':'Preview'}</button>
      <i/>
      {/* Import is only available in a blank editor. */}
      {!base.revision && !dirty && <>
        <Btn label="Import text" hint="Open a .md or .txt as a draft" icon="FileText" disabled={!!busy} run={()=>upload.current?.click()}>Import text</Btn>
        <input ref={upload} type="file" hidden aria-label="Import text file" accept=".md,.txt"
          onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)importText(f);}}/>
      </>}
      {conflict && <button disabled={!!busy} onClick={()=>{
        if(!dirty || confirm('Discard this draft and load the saved file?'))
          void run('Opening…',async()=>open(await api<Document>('readFile',{name:base.name})));
      }}>Reopen</button>}
      {base.revision && !conflict && <button aria-label="Version history" disabled={dirty||!!busy}
        onClick={()=>navigate('history')}>History</button>}
      {base.revision && !conflict && <Btn label="Save a copy" icon="Copy" disabled={!!busy} run={duplicate}/>}
      <Btn label="Download file" icon="Download" disabled={!draft.name.trim()||!!busy} run={download}/>
      {base.revision && !conflict && <Btn label="Move to trash" icon="Trash2" disabled={dirty||!!busy}
        run={()=>{if(confirm('Move '+base.name+' to Trash?')) void run('Moving…',async()=>{
          await api('trashFile',{name:base.name,revision:base.revision});
          navigate('files');tell('Moved to Trash');
        });}}/>}
    </div>
  </>);
  if(view==='asset' && asset) return wrap(<>
    <div className="row">
      {back(()=>{setAsset(undefined);navigate('files');})}
      <strong title={asset.name}>{asset.name}</strong>
      <button className={isAppFile(asset.name)?'':'primary'} disabled={!!busy} onClick={()=>downloadRaw(asset.name)}>Download</button>
    </div>
    <div className="row fileTools">
      <small>{formatSize(asset.bytes)} · {stamp(asset.at)}</small>
      <i/>
      <Btn label="Delete file" icon="Trash2" disabled={!!busy} run={()=>{
        if(confirm('Delete '+asset.name+' from the server?')) void run('Deleting…',async()=>{
          await api('deleteFile',{name:asset.name});
          setAsset(undefined);
          navigate('files');
          tell('Deleted '+asset.name);
        });
      }}/>
    </div>
    {notice}
    {list?.folder && <small className="filePathHint">Server path: {list.folder}/{asset.name}</small>}
    {selection}
    {/\.html?$/i.test(asset.name) && pending!==asset.name && <section className="fileShare">
      {asset.bytes>1024*1024 ? <small>Only HTML source up to 1 MB can be shared.</small> :
        shareUnavailable ? <small>{shareUnavailable}</small> :
        <>
          <strong>Share with {room.card.name}</strong>
          <p>Let the model read this HTML source in <bdi>{chat.title}</bdi> for one reply.</p>
          <button className="primary" disabled={!!busy || (!!pending && !current?.enabled)}
            onClick={()=>shareHtml(asset)}>{pending ? 'Share this file instead' : 'Share for next reply'}</button>
        </>}
    </section>}
    {isAppFile(asset.name) ? <section className="fileInstall">
      {app ? <>
        <p>Installed in {room.card.name}. Find it under Room apps.</p>
        <button className="primary" disabled={!!busy} onClick={()=>launch(app.id)}>Open {app.title}</button>
      </> : <>
        <strong>Install in {room.card.name}</strong>
        <p>Run a separate copy in Room apps with a new save. Only open apps you trust.</p>
        <button disabled={!!busy} onClick={()=>void run('Installing…',async()=>{
          const {name,bytes,at}=asset;
          const result=await api<{app:{id:string}}>('vaultBundleImport',{room:room.id,file:{name,bytes,at}});
          setInstalled(result.app.id);
          await refresh();
        })}>Install app</button>
      </>}
    </section> : isPreviewImage(asset.mime) ? (
      <div className="filePreviewBox">
        <img
          className="filePreviewImg"
          src={'/api/file-raw?name='+encodeURIComponent(asset.name)}
          alt={asset.name}
        />
      </div>
    ) : (
      <p>Stored on the server in the <code>files/</code> folder. Tap Download to save a copy to this device.</p>
    )}
  </>);
  if(snapshot) return wrap(<>
    <div className="row">
      {back(()=>{review(undefined);error('');})}
      {trash ? <input aria-label="Restore filename" value={snapshot.name} disabled={!!busy}
        onChange={e=>{error('');review({...snapshot,name:e.target.value});}}/> : <strong>{snapshot.name}</strong>}
      <button className="primary" disabled={!!busy || !snapshot.name.trim()} onClick={()=>{
        if(trash) void run('Restoring…',async()=>{
          const doc=await api<Document>('restoreFile',{id:snapshot.id,name:filename(snapshot.name)});
          open(doc);tell('Restored · '+doc.bytes+' bytes verified');
        });
        else {
          navigate('edit');update({body:snapshot.body});show(false);tell('Earlier text loaded. Save to replace the current version.');
        }
      }}>{trash?'Restore':'Use version'}</button>
    </div>
    {notice || <small>{stamp(snapshot.at)} · {snapshot.bytes} bytes</small>}
    {trash && <small>Restore keeps existing files intact. You can change the name above.</small>}
    <article className="fileText" tabIndex={0}><Preview body={snapshot.body} markdown={/\.md$/i.test(snapshot.name)}/></article>
  </>);

  return wrap(<>
    {history||trash ? <div className="row">
      {back(()=>navigate(history?'edit':'files'))}
      <strong>{trash?'Trash':'History · '+base.name}</strong>
    </div> : <>
      <div className="row libraryBar fileTopRow" role="group" aria-label="File actions">
        <button className="primary" disabled={!!busy} onClick={()=>open(empty)}><Icon name="Plus"/>New file</button>
        <Btn label="Upload" hint="Upload files up to 50 MB each" icon="Upload" disabled={!!busy} run={()=>directUpload.current?.click()}>Upload</Btn>
        <input ref={directUpload} type="file" multiple hidden aria-label="Upload files"
          onChange={e=>{if(e.target.files?.length)uploadDirect(e.target.files);e.target.value='';}}/>
        <i/><Btn label="Trash" icon="Trash2" disabled={!!busy} run={()=>navigate('trash')}>Trash</Btn>
      </div>
      <input type="search" aria-label="Search files" placeholder="Search names and text" maxLength={256}
        value={query} onChange={e=>{search(e.target.value);page(0);error('');tell('');}}/>
    </>}
    {!history && !trash && selection}
    {!history && !trash && textGrant && shareUnavailable && <small>{shareUnavailable}</small>}
    {listError ? <div className="row"><small role="alert">{listError}</small>
      <button onClick={()=>retry(n=>n+1)}>Retry</button></div> :
      notice || (!list && <small role="status">Loading…</small>)}
    {list && !list.total && <div className="libraryEmpty">
      <Icon name={query?'Search':trash?'Trash2':history?'RotateCcw':'Folder'} size={28}/>
      <strong>{history?'No earlier versions':trash?'Trash is empty':query?'No matching files':'No files yet'}</strong>
      {!history && !trash && !query && <p>Your library is shared across all rooms. Upload saves files up to 50 MB each. To edit text before saving, use New file → Import text.</p>}
    </div>}
    {!!list?.total && <>
      {trash || history ? <small>{trash?'Open a deleted file to restore it.':'Select a version to review before saving.'}</small> :
        <details className="fileLocation">
          <summary>{list.total} {list.total===1?'file':'files'} · {query ? 'Search results' : 'All rooms'}{!current && !room.group && <> · No files shared with <bdi>{room.card.name}</bdi></>}</summary>
          <p>Manage access to text files in Settings → AI Access → Shared Files. Open an HTML file to share it for one reply.</p>
          {list.folder && <code>{list.folder}</code>}
        </details>}
      <div className="results" key={offset}>
        {list.items.map(item=><button className="settingRow" key={item.id||item.name} disabled={!!busy}
          onClick={()=>void run('Opening…',async()=>{
            if(item.id) review(await api<Document>('fileVersion',{id:item.id}));
            else if(item.editable !== false) open(await api<Document>('readFile',{name:item.name}));
            else { setInstalled(''); setAsset(item); go('asset'); }
          })}>
          <Icon name={history?'RotateCcw':item.editable===false?(isPreviewImage(item.mime)?'Image':isAppFile(item.name)?'CodeXml':'Folder'):'FileText'}/>
          <span><strong>{history?stamp(item.at):item.name}</strong>
            <small>{!history && stamp(item.at)+' · '}{formatSize(item.bytes)}</small>
            {!history && !trash && accessFor(item)}</span>
          <Icon name="ChevronRight"/>
        </button>)}
      </div>
      {list.total>40 && <div className="row paginator">
        <Btn label="Previous page" icon="ChevronLeft" disabled={!offset} run={()=>page(offset-40)}/>
        <small>{offset+1}–{offset+list.items.length} of {list.total}</small>
        <Btn label="Next page" icon="ChevronRight" disabled={offset+40>=list.total} run={()=>page(offset+40)}/>
      </div>}
    </>}
  </>);
}

type NoteDraft = { base: Note; draft: Note };
type NotePosition = Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd' | 'selectionDirection' | 'scrollTop'>;
type RoomDrafts = {
  positions: WeakMap<Note, NotePosition>;
  items?: ReadonlyMap<string, NoteDraft>;
  store(id: string, value?: NoteDraft): void;
};

// The shell outlives Notes and room switches. Keep edits in memory only, with
// the original saved value for conflict detection when the editor reopens.
export function useNoteDrafts() {
  const [rooms, setRooms] = useState(new Map<string, Map<string, NoteDraft>>());
  // A kept draft holds its exact Note object. Later edits get a new object, so
  // they cannot move the saved cursor. Discarded drafts release their positions.
  const positions = useRef(new WeakMap<Note, NotePosition>()).current;
  useEffect(() => {
    if (!rooms.size) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload',warn);
    return () => window.removeEventListener('beforeunload',warn);
  }, [rooms.size]);
  function forRoom(room: string): RoomDrafts {
    const items = rooms.get(room);
    function store(id: string, value?: NoteDraft) {
      setRooms(previous => {
        const next = new Map(previous);
        const drafts = new Map(next.get(room));
        drafts.delete(id);
        if (value) drafts.set(id,value);
        if (drafts.size) next.set(room,drafts);
        else next.delete(room);
        return next;
      });
    }
    return { items, store, positions };
  }
  return { forRoom };
}

export function Notes({room,roomName,notes,refresh,drafts,trash=[]}:{
  roomName?:string;
  trash?:{token:string;title:string;at:number}[];
  room:string;notes:Note[];refresh:()=>Promise<void>;drafts:RoomDrafts;
}) {
  const [restoring,chooseTrash]=useState('');
  const blank={room,id:'',title:'',body:''};
  const latest = () => drafts.items && Array.from(drafts.items.values()).at(-1);
  const [base,select]=useState(()=>latest()?.base || notes[0] || blank);
  const [draft,set]=useState(()=>drafts.items?.get(base.id)?.draft || base);
  const [preview,show]=useState(false);
  const [target,copy]=useState<string>();
  const [busy,wait]=useState('');
  const [issue,error]=useState('');
  const [status,tell]=useState('');
  const dirty=base.title!==draft.title || base.body!==draft.body;
  const kept = drafts.items?.get(base.id);
  const matches = kept && kept.draft.title===draft.title && kept.draft.body===draft.body;
  const unsaved = kept ? !matches : dirty;
  useExitGuard('Notes',unsaved,!!busy);
  const current=notes.find(n=>n.id===base.id);
  const stale=current && (current.title!==base.title||current.body!==base.body);
  const editor = useRef<HTMLTextAreaElement>(null);
  function rememberPosition() {
    const el = editor.current;
    if (!el || el.value !== draft.body) return;
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = el;
    drafts.positions.set(draft, { selectionStart, selectionEnd, selectionDirection, scrollTop });
  }
  useLayoutEffect(() => {
    const el = editor.current;
    const saved = drafts.positions.get(draft);
    if (!el || !saved) return;
    el.setSelectionRange(saved.selectionStart, saved.selectionEnd, saved.selectionDirection);
    el.scrollTop = saved.scrollTop;
    // Firefox can scroll back to the caret asynchronously after selection.
    const frame = requestAnimationFrame(() => { el.scrollTop = saved.scrollTop; });
    return () => cancelAnimationFrame(frame);
  }, [draft, preview, drafts.positions]);

  const missing=Boolean(base.id && !current);
  function open(note:Note,discard=false){
    if (discard && kept) {
      if (!confirm('Discard the kept draft and any later changes?')) return;
    } else if (unsaved && !confirm('Discard unsaved note changes?')) return;
    if (!discard) rememberPosition();
    if(discard) drafts.store(base.id);
    const saved=discard ? undefined : drafts.items?.get(note.id);
    select(saved?.base || note);set(saved?.draft || note);
    show(false);copy(undefined);tell('');error('');
  }
  function update(fields:Partial<Note>){
    set({...draft,...fields});tell('');error('');
  }
  async function save(asCopy=false){
    wait('Saving…');tell('');error('');
    try {
      if(target!==undefined){
        const doc=await api<Document>('saveFile',{name:filename(target),body:draft.body});
        tell('Copied to Files · '+doc.name+' · '+doc.bytes+' bytes verified');
        copy(undefined);
      } else {
        const note=await api<Note>('note',{...draft,base,id:asCopy?'':draft.id});
        drafts.store(base.id);
        select(note);set(note);tell('Saved in this room');
      }
      await refresh().catch(()=>error('Saved. Reconnect to refresh the list.'));
    } catch(e){error(message(e));}
    finally {wait('');}
  }
  async function remove(){
    if(!base.id || busy || stale || missing) return;
    const label=base.title || 'this note';
    const prompt=dirty || kept
      ? 'Move "'+label+'" to Trash and discard its unsaved draft?'
      : 'Move "'+label+'" to this room’s Trash?';
    if(!confirm(prompt)) return;
    wait('Deleting…');tell('');error('');
    try {
      await api('deleteNote',{id:base.id,room,base});
      drafts.store(base.id);
      const remaining=notes.filter(n=>n.id!==base.id);
      const next=remaining[0] || blank;
      const saved=drafts.items?.get(next.id);
      select(saved?.base || next);
      set(saved?.draft || next);
      show(false);copy(undefined);
      tell('Moved to Trash');
      await refresh().catch(()=>error('Moved to Trash. Reconnect to refresh the list.'));
    } catch(e){
      error(message(e));
      void refresh().catch(()=>{});
    } finally {wait('');}
  }
  async function restore(){
    if (!restoring || busy) return;
    wait('Restoring…');tell('');error('');
    try {
      const saved=await api<Note>('restoreNote',{room,token:restoring});
      chooseTrash('');
      if (!dirty && !kept) {select(saved);set(saved);show(false);}
      tell('Restored '+saved.title);
      await refresh().catch(()=>error('Restored. Reconnect to refresh the list.'));
    } catch(e) {
      error(message(e));
      void refresh().catch(()=>{});
    } finally {wait('');}
  }
  const canSave=!busy && dirty && !!draft.title.trim() && target===undefined && !stale && !missing;
  return <div className="library fileApp notebook" data-open-note={!missing&&!restoring?base.id:undefined} onKeyDown={e=>saveShortcut(e,canSave,save)}>
    <div className="row notebookHead">
      <div className="notePicker">
        <Icon name="BookOpen"/>
        <span aria-hidden="true">{roomName && <><bdi>{roomName}</bdi> · </>}{notes.length===1?'1 note':notes.length+' notes'}</span>
        <Icon name="ChevronDown" size={14}/>
        <select aria-label="Notes" title={roomName ? 'Notes in ' + roomName : 'Room notes'} value={missing?'':base.id} disabled={!!busy}
        onChange={e=>e.target.value==='trash'?chooseTrash(trash[0].token):open(notes.find(n=>n.id===e.target.value)||blank)}>
        <option value="">New note{drafts.items?.has('')?' · Draft':''}</option>
        {trash.length>0 && <option value="trash">Trash ({trash.length})</option>}
        {notes.map(n=><option key={n.id} value={n.id}>{n.title}{drafts.items?.has(n.id)?' · Draft':''}</option>)}
        </select>
      </div>
      <Btn label="New note" icon="Plus" disabled={!!busy} run={()=>open(blank)}/>
      <button className="primary" disabled={!canSave} title="Save to room (Ctrl / ⌘ S)" aria-keyshortcuts="Control+s Meta+s"
        onClick={()=>void save()}>Save</button>
    </div>
    {restoring && <div className="row">
      {trash.length?<select aria-label="Notes in Trash" disabled={!!busy} value={restoring}
        onChange={e=>chooseTrash(e.target.value)}>
        {!trash.some(n=>n.token===restoring) && <option disabled value={restoring}>Already restored</option>}
        {trash.map(n=><option key={n.token} value={n.token}>{n.title} · {stamp(n.at)}</option>)}
      </select>:<small>Trash is empty</small>}
      <button disabled={!!busy||!trash.some(n=>n.token===restoring)} onClick={()=>void restore()}>Restore</button>
      <Btn label="Close Trash" icon="X" disabled={!!busy} run={()=>chooseTrash('')}/>
    </div>}
    <input className="noteTitle" aria-label="Note title" value={draft.title} placeholder="Title" maxLength={160}
      disabled={!!busy} onChange={e=>update({title:e.target.value})}/>
    {preview ? <article className="fileText" tabIndex={0}><Preview body={draft.body} markdown/></article> :
      <textarea ref={editor} onBlur={rememberPosition} onScroll={rememberPosition}
        className="fileText" aria-label="Note text" placeholder="Write a note…" disabled={!!busy}
        value={draft.body} onChange={e=>update({body:e.target.value})}/>}
    {issue ? <small role="alert">{issue}</small> : (busy || (target===undefined && status && !stale && !missing)) &&
      <small role="status">{busy || status}</small>}
    {stale && current && <div className="row noteConflict">
      <small>Changed elsewhere</small>
      <button disabled={!!busy} onClick={()=>open(current,true)}>Reopen</button>
      {dirty && <button disabled={!!busy||target!==undefined} onClick={()=>void save(true)}>Save a copy</button>}
    </div>}
    {missing && <div className="row noteConflict">
      <small>Deleted elsewhere</small>
      <button disabled={!!busy} onClick={()=>open(notes[0] || blank,true)}>Close</button>
      {(dirty || base.body) && <button disabled={!!busy||target!==undefined} onClick={()=>void save(true)}>Save a copy</button>}
    </div>}
    {target===undefined && (dirty || kept) && <div className="row noteDraft">
      {unsaved && dirty && <button disabled={!!busy} onClick={()=>{
        rememberPosition();
        drafts.store(base.id,{base,draft});tell('');error('');
      }}>{kept?'Update draft':'Keep draft'}</button>}
      <small role="status">{matches?'Kept in this tab':kept?'Earlier draft kept':'Unsaved'} · Lost on reload{dirty && !draft.title.trim() && ' · Add a title to save'}</small>
      {kept && <button disabled={!!busy} onClick={()=>open(current || blank,true)}>Discard</button>}
    </div>}
    {target===undefined ? <div className="row fileTools">
      <button onClick={()=>{rememberPosition();show(!preview);}}>{preview?'Edit':'Preview'}</button>
      <i/><Btn label="Copy to Files" icon="Folder" disabled={!!busy||!draft.body} run={()=>{
        error('');tell('');copy(filename(draft.title.replace(/[\\/:]/g,'-').replace(/^\.+/,'') || 'Note'));
      }}>Copy to Files</Btn>
      {base.id && <Btn label="Delete note" icon="Trash2" disabled={!!busy||!!stale||missing}
        run={()=>void remove()}/>}
    </div> : <>
      <small>Copy the current text to a file shared across all rooms.</small>
      <div className="row">
        <input aria-label="Copy filename" value={target} disabled={!!busy} onChange={e=>copy(e.target.value)}/>
        <button disabled={!!busy||!target.trim()} onClick={()=>void save()}>Copy</button>
        <Btn label="Cancel copy" icon="X" disabled={!!busy} run={()=>{copy(undefined);error('');}}/>
      </div>
    </>}
  </div>;
}
