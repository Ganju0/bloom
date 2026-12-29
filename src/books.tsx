import { useRef, useState, useEffect } from 'react';
import { api, type Chat, type Data, type BookInfo } from './api';
import { LoreEntries, type BookFields } from './editor';
import { Switch, Pages } from './menus';
import { Btn, Icon } from './ui';

type Draft = Pick<BookInfo, 'rooms'|'chats'|'global'> & {
  id?: string; revision?: string; book: BookFields;
};
const size = 24;
function scope(b: Draft | BookInfo, chat: Chat, character: string) {
  if (b.global) return 'All chats';
  const more = b.rooms.length + b.chats.length - 1;
  const suffix = more ? ' + ' + more + ' more' : '';
  if (b.rooms.includes(chat.room)) return 'All chats with ' + character + suffix;
  if (b.chats.includes(chat.id)) return 'This chat' + suffix;
  if (!b.rooms.length && !b.chats.length) return 'Off';
  return 'Active elsewhere';
}

function Assignments({draft, data, chat, edit}: {
  draft: Draft; data: Data; chat: Chat; edit: (d: Partial<Draft>) => void;
}) {
  const [query, search] = useState('');
  const rooms = new Map(data.rooms.map(r=>[r.id,r.card.name]));
  const options = [
    ...data.rooms.map(r=>({type:'rooms' as const,id:r.id,label:r.card.name,detail:'Character',here:r.id===chat.room})),
    ...data.chats.map(c=>({type:'chats' as const,id:c.id,label:c.title,detail:'Chat · '+rooms.get(c.room),here:c.id===chat.id})),
  ];
  const results = options.filter(o => query.trim()
    ? (o.label+' '+o.detail).toLowerCase().includes(query.trim().toLowerCase())
    : o.here || draft[o.type].includes(o.id));
  const [limit, more] = useState(size);
  return <div className="stack">
    <div className="group"><Switch label="Global" detail="All characters and chats" checked={draft.global}
      change={global=>edit({global})}/></div>
    {!draft.global && <>
      <input type="search" placeholder="Find a character or chat" aria-label="Find a character or chat"
        value={query} onChange={e=>{search(e.target.value);more(size);}}/>
      {!results.length && <small>No matches</small>}
      <div className="group">{results.slice(0,limit).map(o=>{
        const list = draft[o.type];
        const parent = o.type === 'chats' && data.chats.find(c=>c.id===o.id)?.room;
        if (parent && draft.rooms.includes(parent) && !list.includes(o.id))
          return <div key={o.type+o.id} className="settingRow">
            <span>{o.label}<small>Included via {rooms.get(parent)}</small></span><i/><Icon name="Check"/>
          </div>;
        return <Switch key={o.type+o.id} label={o.label} detail={o.here ?
          o.type==='rooms'?'This character · all chats':'This chat' : o.detail}
          checked={list.includes(o.id)}
          change={v=>edit({[o.type]: v ? [...list,o.id] : list.filter(id=>id!==o.id)})}/>;
      })}</div>
      {results.length>limit && <button onClick={()=>more(limit+size)}>Show more</button>}
      {!draft.rooms.length && !draft.chats.length && <small>This book is off until you choose a character or chat.</small>}
    </>}
  </div>;
}

export function Lorebooks({ data, chat, refresh }: {data:Data; chat: Chat; refresh:()=>Promise<void>}) {
  const file = useRef<HTMLInputElement>(null);
  const navigate = useRef<(index:number)=>void>(null);
  const [draft, set] = useState<Draft>();
  const [dirty, mark] = useState(false);
  const [query, search] = useState('');
  const [limit, more] = useState(size);
  const [busy, wait] = useState('');
  const [issue, error] = useState('');
  const [format, choose] = useState('world');
  const books = data.lorebooks || [];
  useEffect(()=>{
    if (!dirty) return;
    const leave = (e:Event)=>{
      if (!confirm('Discard unsaved changes to this lorebook?')) e.preventDefault();
    };
    const unload = (e:BeforeUnloadEvent)=>e.preventDefault();
    window.addEventListener('bloom-leave-books',leave);
    window.addEventListener('beforeunload',unload);
    return ()=>{
      window.removeEventListener('bloom-leave-books',leave);
      window.removeEventListener('beforeunload',unload);
    };
  },[dirty]);
  const name = data.rooms.find(r=>r.id===chat.room)?.card.name || 'This character';
  const selected = books.find(b=>b.id===draft?.id);
  const stale = !!draft?.id && selected?.revision !== draft.revision;
  function open(d?: Draft) {
    error('');
    set(d);
    mark(!!d && !d.id);
  }
  function edit(change: Partial<Draft>) {
    set(prev=>prev && ({...prev,...change}));
    error('');
    mark(true);
  }
  async function run(label: string, work:()=>Promise<void>) {
    if (busy) return;
    wait(label);
    error('');
    try { await work(); }
    catch (e) { error(e instanceof Error ? e.message : 'Check the connection and try again.'); }
    finally { wait(''); }
  }
  function load(id:string) {
    void run('Opening…',async()=>open(await api<Draft>('readLorebook',{id})));
  }
  function upload(f:File) {
    void run('Reading…',async()=>{
      if (f.size>4194304) throw Error('Choose a file up to 4 MB.');
      let value;
      try { value = JSON.parse((await f.text()).replace(/^\uFEFF/,'')); }
      catch { throw Error('Choose a JSON lorebook or SillyTavern World Info file.'); }
      const {book} = await api<Draft>('importLorebook',{book:value,name:f.name.replace(/\.json$/i,'')});
      open({book,global:false,rooms:[],chats:[]});
    });
  }
  const notice = issue ? <p role="alert">{issue}</p> : busy ? <small role="status">{busy}</small> : null;
  if (!draft) {
    const results = books.filter(b=>b.name.toLowerCase().includes(query.trim().toLowerCase()));
    return <div className="library bookLibrary">
      <div className="row libraryBar" role="group" aria-label="Lorebook actions">
        <button className="primary" disabled={!!busy} onClick={()=>open({
          global:false,rooms:[chat.room],chats:[],book:{name:'',entries:[]},
        })}><Icon name="Plus"/>New book</button>
        <Btn icon="Upload" label="Import" disabled={!!busy} run={()=>file.current?.click()}>Import</Btn>
        <input hidden aria-label="Import lorebook file" ref={file} type="file" accept=".json,application/json"
          onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f) upload(f);}}/>
      </div>
      {notice}
      {!books.length ? <div className="libraryEmpty">
        <Icon name="BookMarked" size={28}/>
        <strong>No lorebooks yet</strong>
        <p>Add details that appear in the prompt when a keyword comes up. Import accepts SillyTavern World Info and character books.</p>
      </div> :
        <input type="search" placeholder="Search books" aria-label="Search books" value={query}
          onChange={e=>{search(e.target.value);more(size);}}/>}
      {!!books.length && !results.length && <div className="libraryEmpty"><Icon name="Search" size={28}/><strong>No matching books</strong></div>}
      {!!results.length && <div className="results">
        {results.slice(0,limit).map(b=><button className="settingRow" key={b.id} disabled={!!busy}
          data-active={b.global || b.rooms.includes(chat.room) || b.chats.includes(chat.id)}
          onClick={()=>load(b.id)}>
          <Icon name="BookMarked"/>
          <span className="grow"><strong>{b.name}</strong><small>{scope(b,chat,name)} · {b.size} {b.size===1?'entry':'entries'}</small></span>
          <Icon name="ChevronRight"/>
        </button>)}
        {results.length>limit && <button onClick={()=>more(limit+size)}>Show more</button>}
      </div>}
    </div>;
  }
  const {book,id,revision} = draft;
  const update = (changes:Partial<BookFields>)=>edit({book:{...book,...changes}});
  function save(copy=false) {
    void run('Saving…',async()=>{
      const next = await api<Draft>('saveLorebook',copy
        ? { book: { ...book,name:book.name?.slice(0,155)+' copy' } }
        : draft!);
      open(next);
      await refresh();
    });
  }
  function download() {
    void run('Exporting…',async()=>{
      const result = await api<Draft>('readLorebook',{id,format});
      if (result.revision !== revision) throw Error('Reopen this book to export the latest version.');
      const url = URL.createObjectURL(new Blob([JSON.stringify(result.book,null,2)],{type:'application/json'}));
      const a = document.createElement('a');
      a.href=url;
      a.download=(result.book.name || 'Lorebook')+'.json';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    });
  }
  function remove() {
    if (!confirm('Delete “'+book.name+'” from the library and all linked chats?')) return;
    void run('Deleting…',async()=>{
      await api('deleteLorebook',{id,revision});
      open();
      await refresh();
    });
  }
  return <div className="cardEditor bookEditor">
    <div className="row">
      <Btn label="Back to books" icon="ArrowLeft" disabled={!!busy}
        run={()=>{if(!dirty || confirm('Discard unsaved changes?')) open();}}/>
      <strong className="editorTitle">{book.name || 'New book'}</strong>
      <button disabled={!!busy || !dirty || stale} className={dirty?'primary':''} onClick={()=>save()}>
        {dirty?'Save':'Saved'}
      </button>
    </div>
    {stale && !busy ? <div className="row"><span className="grow">{selected?'Changed on another device':'Book deleted'}</span>
      {selected && <button onClick={()=>{if(!dirty || confirm('Discard your edits and load the latest version?'))load(id!);}}>Reload</button>}
      <button onClick={()=>save(true)}>Save copy</button>
    </div> : notice}
    <div className="bookBody" inert={!!busy}>
      <Pages navigate={navigate} labels={['Book','Entries','Use in']}>
        <div className="stack">
          <label>Book name<input maxLength={160} value={book.name || ''} onChange={e=>update({name:e.target.value})}/></label>
          <button className="settingRow" onClick={()=>navigate.current?.(2)}>
            <span>Use in<small>{scope(draft,chat,name)}</small></span><i/><Icon name="ChevronRight"/>
          </button>
          <label>Description<textarea rows={2} value={book.description || ''} onChange={e=>update({description:e.target.value})}/></label>
          <div className="row loreOrder">
            <label>Messages to scan<input type="number" min="0" placeholder="5" value={book.scan_depth ?? ''}
              onChange={e=>update({scan_depth:e.target.value===''?undefined:+e.target.value})}/></label>
            <label>Token budget<input type="number" min="0" placeholder="No cap" value={book.token_budget || ''}
              onChange={e=>update({token_budget:+e.target.value})}/></label>
          </div>
          <div className="group"><Switch label="Scan matched entries" detail="Follow linked keywords up to three more times"
            checked={!!book.recursive_scanning} change={recursive_scanning=>update({recursive_scanning})}/></div>
          {!book.entries.length && <button onClick={()=>navigate.current?.(1)}>Set up entries</button>}
          {book.entries.some(e=>(e.extensions as Record<string,unknown>)?.bloom_patterns) &&
            <small>Pattern keys are on for some entries. Check Matching rules before assigning this book.</small>}
          {id && <>
            <div className="row">
              <select aria-label="Export format" value={format} onChange={e=>choose(e.target.value)}>
                <option value="world">SillyTavern</option><option value="book">Character book</option>
              </select>
              <Btn icon="Download" label="Export" disabled={dirty} run={download}>Export</Btn>
            </div>
            <button onClick={remove}>Delete book</button>
          </>}
        </div>
        <LoreEntries book={book} update={update}/>
        <Assignments draft={draft} data={data} chat={chat} edit={edit}/>
      </Pages>
    </div>
  </div>;
}
