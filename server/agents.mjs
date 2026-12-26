// A session belongs to the host. Browsers observe it and submit explicit actions.
// Never replay a prompt or a provider approval after a disconnect.
import { DatabaseSync } from 'node:sqlite';
import { realpathSync, statSync, chmodSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { agentUsage } from './agent-usage.mjs';
import { createAgentClient, readAntigravityUsage } from './agent-providers.mjs';
import { agentExecutable } from './agent-rpc.mjs';

function conflict(message) {
  throw Object.assign(Error(message),{code:'AGENT_CONFLICT'});
}
function valid(value,message) {
  if (!value) throw Error(message);
}
const titleOf = text=>text.trim().replace(/\s+/g,' ').slice(0,90);
// A shared list key lets an already open browser remove duplicate provider
// results when another device imports a conversation.
const linkFor=(provider,id)=>id?createHash('sha256').update(provider+'/'+id).digest('base64url'):undefined;
const messageOf = e=>String(e?.message||'The agent disconnected.').slice(0,600);

export function createAgents(directory,options={}) {
  const root=realpathSync(options.root||process.env.BLOOM_AGENT_ROOT||process.cwd());
  const allHistory=options.history==='all';
  const available=options.available||agentExecutable;
  let providers,checked=0;
  function installed() {
    if (!providers || Date.now()-checked>15000) {
      providers={codex:!!available('codex'),agy:!!available('agy')};
      checked=Date.now();
    }
    return providers;
  }
  const libraryEpoch=randomUUID();
  const entries=new Map(), tickets=new Map(), clients=new Set(), observers=new Set();
  // Text checkpoints and usage updates do not change the session picker.
  let listRevision=randomUUID(), nextDraftSweep=0;
  let db, closed=false, version=randomUUID(), timer;
  function start() {
    valid(!closed,'Agents is shutting down.');
    if (db) return;
    const file=join(directory,'agents.sqlite');
    db=new DatabaseSync(file);
    chmodSync(file,0o600);
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY, session TEXT NOT NULL, role TEXT NOT NULL, parts TEXT NOT NULL,
        request TEXT UNIQUE, ts TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_by_session ON messages(session,seq);
    `);
    for (const row of db.prepare('SELECT data FROM sessions').all()) {
      const data=JSON.parse(String(row.data));
      // Old releases persisted empty drafts. Leave those rows untouched.
      if (data.blank && !db.prepare('SELECT 1 FROM messages WHERE session=? LIMIT 1').get(data.id)) continue;
      data.blank=false;
      delete data.trashedAt;
      delete data.usage;
      delete data.usageAt;
      // A host may widen its root to resume a session in the parent project.
      // Keep every existing conversation bound to its original absolute folder.
      const rel=relative(root,data.path);
      const outside=rel==='..' || rel.startsWith('..'+sep) || isAbsolute(rel);
      data.folder=outside?basename(data.path):rel||'.';
      entries.set(data.id,{data,outside});
      if (data.runId) {
        data.runId=null;
        data.state='Interrupted';
        data.error='Bloom restarted. Check the last action before continuing.';
        save(data);
      }
    }
  }
  function project(folder='.') {
    valid(typeof folder==='string' && !isAbsolute(folder),'Use a folder relative to the project root.');
    const path=realpathSync(resolve(root,folder));
    const rel=relative(root,path);
    valid(rel!=='..' && !rel.startsWith('..'+sep) && !isAbsolute(rel) && statSync(path).isDirectory(),
      'Choose a folder inside the project root.');
    return {path,folder:rel||'.'};
  }
  function save(data) {
    if (data.blank) return;
    db.prepare('INSERT OR REPLACE INTO sessions VALUES (?,?)').run(data.id,JSON.stringify(data));
    listRevision=randomUUID();
  }
  function append(id,role,parts,request=null) {
    return db.prepare('INSERT INTO messages(session,role,parts,request,ts) VALUES (?,?,?,?,?)')
      .run(id,role,JSON.stringify(parts),request,new Date().toISOString()).lastInsertRowid;
  }
  function flush(entry) {
    const job=entry.job;
    if (job?.dirty && !entry.data.blank) {
      // A reader one revision behind needs only the changed suffix. A
      // slower or newly connected reader still gets the complete saved row.
      // Freeze the published suffix. Output can arrive again before every
      // reader has fetched this cursor, even with a single provider session.
      job.patch=job.seq ? {
        cursor: entry.cursor, from: job.first, parts: job.parts.slice(job.first), prefix: job.prefix,
      } : null;
      entry.cursor=randomUUID();
      job.first=Infinity;
      if (!job.seq) job.seq=append(entry.data.id,'assistant',job.parts);
      else db.prepare('UPDATE messages SET parts=? WHERE seq=?').run(JSON.stringify(job.parts),job.seq);
      job.dirty=false;
    }
  }
  function publish() {
    clearTimeout(timer);
    timer=null;
    for (const entry of entries.values()) if (entry.job) flush(entry);
    version=randomUUID();
    for (const notify of observers) notify(true);
  }
  function changed() {
    if (!timer) timer=setTimeout(publish,100);
  }
  function release(entry) {
    clearTimeout(entry.idle);
    const client=entry.client;
    entry.client=null;
    if (client) {
      clients.delete(client);
      client.close();
    }
  }
  function updateState(entry) {
    const job=entry.job;
    entry.data.state=job.cancelled?'Stopping':job.asks.size?'Needs input':job.opening?'Connecting':job.retrying?'Retrying':'Working';
    save(entry.data);
    publish();
  }
  function finish(entry,job,result={}) {
    if (entry.job!==job) return;
    clearTimeout(job.watch);
    flush(entry);
    entry.job=null;
    const data=entry.data;
    const unconfirmed=job.cancelled && result.error && !result.stopped;
    data.state=unconfirmed?'Interrupted':result.stopped?'Stopped':result.error?'Failed':'Ready';
    data.error=unconfirmed?'The agent did not confirm Stop. Check the last action before continuing.':
      data.state==='Failed'?String(result.error).slice(0,600):'';
    data.runId=null;
    data.updated=Date.now();
    if (data.state!=='Ready') release(entry);
    else entry.idle=setTimeout(()=>release(entry),options.idleMs??5*60*1000).unref();
    save(data);
    publish();
  }
  const usage=agentUsage(async provider=>{
    if (typeof options.readUsage==='function') return options.readUsage(provider);
    if (options.readUsage===false) return null;
    if (provider==='agy') return options.transport ? null : readAntigravityUsage();
    for (const entry of entries.values()) {
      if (entry.data.provider===provider && entry.client && !entry.job?.opening) return entry.client.usage();
    }
    // A cold check uses the same executable and login as the session adapter,
    // without creating or resuming a provider thread.
    const reader=createAgentClient(provider,root,{disconnected(){},ask(_,_question,reply){reply(null);}},options.transport);
    clients.add(reader);
    try { return await reader.usage(); }
    finally {clients.delete(reader);reader.close();}
  },()=>{if (!closed) changed();});
  function makeClient(entry,path) {
    const {data}=entry;
    const current=()=>entry.client===client && !closed;
    const jobFor=()=>current() && entry.job;
    const client=createAgentClient(data.provider,path,{
      retrying() {
        const job=jobFor();
        if (job && !job.retrying && !job.cancelled) {
          job.retrying=true;
          updateState(entry);
        }
      },
      output(key,part,appendText) {
        const job=jobFor();
        if (!job || job.cancelled) return;
        if (job.retrying) {
          job.retrying=false;
          updateState(entry);
        }
        if (!job.keys.has(key)) job.keys.set(key,job.parts.length);
        const i=job.keys.get(key);
        const previous = job.parts[i];
        const append = appendText && previous?.kind === 'text' && part.kind === 'text';
        // Only the first changed part can reuse text from the previous
        // checkpoint. A replacement invalidates that prefix immediately.
        if (!job.dirty || i < job.first) job.prefix = append ? previous.text.length : 0;
        else if (i === job.first && !append) job.prefix = 0;
        job.parts[i] = append ? { ...previous, text: previous.text + part.text } : part;
        job.first=Math.min(job.first??Infinity,i);
        job.dirty=true;
        changed();
      },
      ask(rpcId,question,answer) {
        const job=jobFor();
        if (!job || job.cancelled) return answer(null);
        const id=randomUUID();
        job.asks.set(id,{rpcId,question:{...question,id},answer});
        updateState(entry);
      },
      resolved(rpcId) {
        const job=jobFor();
        if (!job) return;
        for (const [id,item] of job.asks) if (item.rpcId===rpcId) job.asks.delete(id);
        updateState(entry);
      },
      history(role,part) {
        const job=jobFor();
        if (!job?.importing) return;
        let row=job.history.at(-1);
        if (!row || row.role!==role) job.history.push(row={role,parts:[]});
        const last=row.parts.at(-1);
        if (data.provider==='agy' && part.kind==='text' && last?.kind==='text') last.text+=part.text;
        else row.parts.push(part);
      },
      usage(info) { if (current()) usage.update(data.provider,info); },
      tokens(used,size) {
        if (current() && size>0) { data.tokens={used,size}; changed(); }
      },
      disconnected(reason) {
        if (!current()) return;
        release(entry);
        if (entry.job) finish(entry,entry.job,{error:reason});
      },
    },options.transport);
    clients.add(client);
    entry.client=client;
    return client;
  }
  async function work(entry,job,text) {
    const data=entry.data;
    try {
      if (job.opening) {
        const {path}=project(data.folder);
        valid(path===data.path,'The original project folder changed.');
        const client=entry.client||makeClient(entry,path);
        // A draft may fetch model choices but must never start a native session.
        const info=data.blank?await client.prepare():await client.open(data.nativeId,job.importing,data.original);
        if (entry.job!==job) return;
        data.nativeId=info.id;
        delete data.original;
        data.models=info.models;
        data.efforts=info.efforts;
        data.model??=info.model;
        data.effort??=info.effort;
        if (job.importing) {
          db.exec('BEGIN');
          try {
            for (const row of job.history) append(data.id,row.role,row.parts);
            entry.cursor=randomUUID();
            data.importing=false;
            save(data);
            db.exec('COMMIT');
          } catch (e) { db.exec('ROLLBACK');throw e; }
          job.history=[];
        }
        job.opening=false;
        if (text) updateState(entry);
      }
      if (!text) return finish(entry,job);
      const result=await entry.client.send(text,job.model,job.effort);
      finish(entry,job,result);
    } catch (e) { finish(entry,job,{error:messageOf(e)}); }
  }
  function begin(entry,text,request) {
    const data=entry.data;
    clearTimeout(entry.idle);
    const job=entry.job={model:data.model,effort:data.effort,opening:!entry.client||!data.nativeId,
      importing:data.importing,history:[],asks:new Map(),parts:[],keys:new Map()};
    const previous={...data};
    data.runId=randomUUID();
    data.error='';
    data.updated=Date.now();
    if (text) {
      // Make the draft and first user turn durable together, including the
      // request ID and run state for recovery if Bloom exits during startup.
      db.exec('BEGIN');
      try {
        append(data.id,'user',[{kind:'text',text}],request);
        if (!data.title) data.title=titleOf(text);
        data.blank=false;
        data.state=job.opening?'Connecting':'Working';
        save(data);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        entry.data=previous;
        entry.job=null;
        throw e;
      }
      entry.cursor=randomUUID();
      publish();
    } else updateState(entry);
    void work(entry,job,text);
    return {id:data.id,runId:data.runId};
  }
  async function browse(provider,location,cursor,search='',scope) {
    valid(typeof search==='string' && search.length<=256,'Use a shorter search.');
    const projects=scope==='projects'||scope==='library';
    const across=scope==='library' && allHistory;
    const query=provider==='codex'?search.trim():'';
    const {path}=location;
    for (const [id,t] of tickets) if (t.expires<Date.now()) tickets.delete(id);
    if (cursor) {
      const t=tickets.get(cursor);
      valid(t?.cursor && t.provider===provider && t.path===path && t.query===query && t.scope===scope,
        'Refresh saved conversations.');
      cursor=t.cursor;
    }
    const client=createAgentClient(provider,path,{
      disconnected(){},ask(_,_question,reply){reply(null);},resolved(){},output(){},history(){},
    },options.transport);
    clients.add(client);
    function ticket(value) {
      const id=randomUUID();
      tickets.set(id,{provider,path,...value,expires:Date.now()+600000});
      return id;
    }
    try {
      const known=new Set();
      for (const {data} of entries.values()) {
        if (data.provider===provider && data.nativeId && projects) known.add(data.nativeId);
      }
      const items=[];
      let outside=false;
      // A saved working directory is metadata, never a launch grant.
      for (let pageNo=0;pageNo<8;pageNo++) {
        const page=await client.list(cursor,query,projects);
        for (const item of page.items) {
          if (!item.id || known.has(item.id) || !item.cwd || !isAbsolute(item.cwd)) continue;
          const folder=relative(root,item.cwd)||'.';
          if (folder==='..'||folder.startsWith('..'+sep)||isAbsolute(folder)) {
            outside=true;
            if (!across) continue;
            known.add(item.id);
            const title=titleOf(item.title);
            items.push({title,folder:basename(item.cwd)||item.cwd,link:linkFor(provider,item.id),
              active:!!item.active,updated:Number.isFinite(item.updated)?item.updated:0,external:true,
              ticket:provider==='codex'?ticket({nativeId:item.id,title,path:root,original:item.cwd,active:!!item.active}):null});
            continue;
          }
          let target;
          try { target=project(folder); } catch { continue; }
          if (target.path!==item.cwd || (!projects && target.path!==path)) continue;
          known.add(item.id);
          const title=titleOf(item.title);
          items.push({title,folder,link:linkFor(provider,item.id),active:!!item.active,
            updated:Number.isFinite(item.updated)?item.updated:0,
            ticket:item.active?null:ticket({nativeId:item.id,title,path:target.path}),
            ...(!projects && provider==='codex'?{reference:item.id.slice(-8)}:{}),
          });
        }
        if (cursor && page.cursor===cursor) throw Error('The provider repeated a history page.');
        cursor=page.cursor;
        if (!cursor || items.length || !projects) break;
      }
      return {items,outside:projects && !across && outside,cursor:cursor?ticket({cursor,query,scope}):null};
    } finally { clients.delete(client);client.close(); }
  }
  function configure(data,body) {
    const model=body.model??data.model;
    const effort=body.effort??data.effort;
    const choice=data.models.find(m=>m.id===model);
    valid(model===data.model || choice,'Choose an available model.');
    valid(!effort || (model===data.model && effort===data.effort) ||
      choice?.efforts?.includes(effort) || data.efforts?.some(e=>e.id===effort),'Choose an available effort.');
    data.model=model;
    data.effort=effort;
  }
  async function action(name,body) {
    start();
    const {provider,id}=body;
    if (name==='usage') {
      valid(provider==='codex'||provider==='agy','Choose an agent.');
      valid(available(provider),'Install the selected agent on the host first.');
      return usage.get(provider,body.refresh===true);
    }
    if (name==='preview') {
      const t=tickets.get(body.ticket);
      valid(allHistory && t?.original && t.provider==='codex' && t.expires>Date.now(),
        'Refresh saved conversations before reading this one.');
      const cursor=body.cursor?t.pages?.get(body.cursor):null;
      valid(!body.cursor||cursor,'Refresh saved conversations.');
      const client=createAgentClient('codex',root,{disconnected(){},ask(_,_question,reply){reply(null);}},options.transport);
      clients.add(client);
      try {
        const page=await client.preview(t.nativeId,cursor);
        let next=null;
        if (page.cursor && page.cursor!==cursor) {
          t.pages??=new Map();
          t.pages.set(next=randomUUID(),page.cursor);
        }
        return {turns:page.turns,busy:t.active||page.busy,cursor:next};
      } finally {clients.delete(client);client.close();}
    }
    if (name==='create'||name==='list') {
      valid(provider==='codex'||provider==='agy','Choose an agent.');
      valid(available(provider),'Install the selected agent on the host first.');
      const location=project(body.folder);
      if (name==='list') return browse(provider,location,body.cursor,body.search,body.scope);
      let nativeId,title='',original;
      if (body.ticket) {
        const t=tickets.get(body.ticket);
        valid(t?.nativeId && t.expires>Date.now() && t.provider===provider && t.path===location.path,
          'Refresh provider history before opening this session.');
        if (t.original) {
          valid(allHistory && !t.active && body.continueHere===true && t.provider==='codex',
            'Choose Continue to use the current project folder.');
          original=t.original;
        }
        nativeId=t.nativeId;
        title=titleOf(t.title);
        for (const {data} of entries.values()) {
          if (data.provider!==provider || data.nativeId!==nativeId) continue;
          return {id:data.id};
        }
      }
      const draftKey=typeof body.draftKey==='string'?body.draftKey.slice(0,64):'';
      if (!nativeId && draftKey) {
        for (const entry of entries.values()) {
          const {data}=entry;
          if (entry.draftKey===draftKey && data.blank && data.provider===provider && data.path===location.path)
            return {id:data.id};
        }
      }
      const data={id:randomUUID(),provider,...location,nativeId,original,blank:!nativeId,importing:!!nativeId,title,models:[]};
      const entry={data,draftKey};
      entries.set(data.id,entry);
      return begin(entry);
    }
    const entry=entries.get(id);
    valid(entry,'Unknown session.');
    const {data,job}=entry;
    if (name==='settings') {
      configure(data,body);
      save(data);
      publish();
      return {id};
    }
    if (name==='rename') {
      valid(typeof body.title==='string' && body.title.trim(),'Enter a session name.');
      data.title=titleOf(body.title);
      save(data);
      publish();
      return {id};
    }
    if (name==='send'||name==='connect') {
      if (name==='send') {
        valid(typeof body.text==='string' && body.text.trim() && body.text.length<=100000,'Enter up to 100,000 characters.');
        valid(typeof body.request==='string' && /^[a-z0-9-]{16,80}$/i.test(body.request),'Missing request identifier.');
        const duplicate=db.prepare('SELECT session,parts FROM messages WHERE request=?').get(body.request);
        if (duplicate) {
          if (duplicate.session!==id || JSON.parse(duplicate.parts)[0].text!==body.text) conflict('Request already used.');
          return {id,duplicate:true};
        }
      }
      valid(!entry.outside,'This folder is outside the current project root. Restore BLOOM_AGENT_ROOT on the host to continue.');
      if (job) conflict('This session is busy on another device.');
      if (name==='connect') {
        release(entry);
        return begin(entry);
      }
      valid(!data.importing && (data.nativeId || (data.blank && data.state==='Ready')),'Reconnect before sending a prompt.');
      if (body.model!=null || body.effort!=null) configure(data,body);
      return begin(entry,body.text,body.request);
    }
    if (!job || job.cancelled || data.runId!==body.runId) conflict('That turn has already ended.');
    if (name==='stop') {
      job.cancelled=true;
      job.asks.clear();
      if (job.opening) finish(entry,job,{stopped:true});
      else {
        updateState(entry);
        const unconfirmed=()=>finish(entry,job,{error:'Stop timed out.'});
        job.watch=setTimeout(unconfirmed,options.stopMs??6000);
        entry.client.stop().catch(unconfirmed);
      }
      return {id};
    }
    valid(name==='answer','Unknown agent action.');
    const ask=job.asks.get(body.question);
    if (!ask) conflict('This request has already been handled.');
    const answer=body.answer;
    if (ask.question.options) valid(ask.question.options.some(option=>option.id===answer),'Choose one of the listed actions.');
    else valid(ask.question.questions.every(q=>typeof answer?.[q.id]==='string' && answer[q.id].trim()),'Answer every question.');
    job.asks.delete(body.question);
    updateState(entry);
    ask.answer(answer);
    return {id};
  }
  const readRows=rows=>rows.reverse().map(({parts,...row})=>({...row,parts:JSON.parse(parts)}));
  function earlier(id,before=Number.MAX_SAFE_INTEGER) {
    valid(Number.isSafeInteger(before) && before>0,'Invalid history position.');
    const rows=db.prepare('SELECT seq,role,ts,parts FROM messages WHERE session=? AND seq<? ORDER BY seq DESC LIMIT 41')
      .all(id,before);
    return {turns:readRows(rows.slice(0,40)),older:rows.length>40};
  }
  /** @param {{id?: string, since?: string, after?: number|string, before?: number|string, cursor?: string, textDelta?: string, list?: string}} request */
  async function sync({id,since,after,before,cursor,textDelta,list}={},res=undefined) {
    start();
    if (before) return earlier(id,Number(before));
    if (since===version) {
      const updated=await new Promise(resolve=>{
        function notify(changed=false) {
          clearTimeout(timeout);
          observers.delete(notify);
          res?.off?.('close',notify);
          resolve(changed);
        }
        const timeout=setTimeout(notify,options.pollMs??(res?.once?18000:400));
        observers.add(notify);
        res?.once?.('close',notify);
      });
      if (!updated || closed) return {unchanged:true};
    }
    const entry=entries.get(id);
    const now=Date.now();
    if (entry?.data.blank) entry.seen=now;
    if (now>=nextDraftSweep) {
      nextDraftSweep=now+60_000;
      for (const [session,draft] of entries) {
        if (draft.data.blank && !draft.job && now-(draft.seen||draft.data.updated)>30*60_000) {
          release(draft);
          entries.delete(session);
        }
      }
    }
    let sessions;
    if (list!==listRevision) {
      sessions=[];
      for (const {data} of entries.values()) {
        if (data.blank) continue;
        const {id,provider,title,folder,state,updated,nativeId}=data;
        sessions.push({id,provider,title,folder,state,updated,link:linkFor(provider,nativeId)});
      }
      sessions.sort((a,b)=>b.updated-a.updated);
    }
    const base={version,libraryEpoch,listRevision,sessions,allHistory,usageRevision:{...usage.revision},root:basename(root)||root,...installed()};
    if (!entry) return base;
    const {nativeId,path,original,importing,blank,...detail}=entry.data;
    const questions=Array.from(entry.job?.asks.values()||[],ask=>ask.question);
    entry.cursor??=randomUUID();
    const selected={...base,detail:{...detail,draft:!!blank,connected:blank?detail.state==='Ready':!!nativeId&&!importing,questions,outside:!!entry.outside},cursor:entry.cursor};
    if (cursor===entry.cursor) return {...selected,sameTurns:true};
    const delta=Number(after);
    const job=entry.job;
    if (job?.patch && cursor===job.patch.cursor && delta===job.seq) {
      const { from, parts, prefix } = job.patch;
      if (textDelta === '1' && prefix && parts[0]?.kind === 'text') {
        const first = { ...parts[0], text: parts[0].text.slice(prefix) };
        return { ...selected, patch: { from, prefix, parts: [first, ...parts.slice(1)] } };
      }
      return { ...selected, patch: { from, parts } };
    }
    const rows=delta>0 && Number.isSafeInteger(delta) ?
      db.prepare('SELECT seq,role,ts,parts FROM messages WHERE session=? AND seq>=? ORDER BY seq DESC LIMIT 41').all(id,delta) : null;
    const history=rows && rows.length<=40 && rows.at(-1)?.seq===delta ?
      {turns:readRows(rows),delta} : earlier(id);
    return {...selected,...history};
  }
  function close() {
    closed=true;
    clearTimeout(timer);
    for (const notify of observers) notify(false);
    for (const entry of entries.values()) {
      flush(entry);
      clearTimeout(entry.job?.watch);
      entry.job=null;
      release(entry);
    }
    for (const client of clients) client.close();
    db?.close();
  }
  return {action,sync,close};
}
