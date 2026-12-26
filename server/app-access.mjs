import { createHash, randomUUID } from 'node:crypto';
import { noteTools, notesGrant } from './app-tools.mjs';

export const accessSchema = `
CREATE TABLE IF NOT EXISTS app_grants (
  revision TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  app TEXT NOT NULL, chat TEXT REFERENCES chats ON DELETE CASCADE,
  scope TEXT NOT NULL, selection TEXT NOT NULL, claimed TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS app_scope ON app_grants(room,app,coalesce(chat,''));
CREATE TABLE IF NOT EXISTS app_activity (
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, job TEXT NOT NULL,
  turn TEXT NOT NULL, tool TEXT NOT NULL, status TEXT NOT NULL,
  summary TEXT NOT NULL, at INTEGER NOT NULL, sources TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS access_history ON app_activity(chat,at DESC);
CREATE INDEX IF NOT EXISTS notes_history ON app_activity(chat,at DESC)
  WHERE tool IN ('notes','notes_read','notes_list','notes_write');
CREATE INDEX IF NOT EXISTS activity_job ON app_activity(job);`;

const unavailable = 'Note unavailable. List permitted notes again.';
const fingerprint = note => createHash('sha256').update(JSON.stringify([note.id,note.title,note.body])).digest('base64url');
function requireValue(ok, error) {
  if (!ok) throw Error(error);
}
function validate(schema,args) {
  const {properties,required} = schema.function.parameters;
  return args && typeof args === 'object' && !Array.isArray(args) &&
    required.every(k=>Object.hasOwn(args,k)) &&
    Object.entries(args).every(([key,value])=>{
      if (!Object.hasOwn(properties,key)) return false;
      const field=properties[key];
      return field.type === 'integer' ? Number.isSafeInteger(value) && value>=field.minimum :
        typeof value === 'string' && value.length <= (field.maxLength || 80);
    });
}

export function appAccess({one,all,run,isPaused=()=>false}) {
  function formatGrant({selection, claimed, ...row}) {
    const notes = JSON.parse(selection);
    const allRoom = Array.isArray(notes) && notes.includes('*');
    return {...row, enabled:!claimed, notes, all:allRoom, write:allRoom};
  }
  function grants(room) {
    return all("SELECT revision,chat,scope,selection,claimed FROM app_grants WHERE room=? AND app='notes' ORDER BY revision",room).map(formatGrant);
  }
  function grantsByRoom() {
    const byRoom = new Map();
    for (const {room, ...row} of all("SELECT room,revision,chat,scope,selection,claimed FROM app_grants WHERE app='notes' ORDER BY revision")) {
      if (!byRoom.has(room)) byRoom.set(room, []);
      byRoom.get(room).push(formatGrant(row));
    }
    return byRoom;
  }
  function update(chat,{scope,notes,allNotes,expected}) {
    const existing=grants(chat.room);
    if(expected!==undefined) {
      requireValue(JSON.stringify(expected)===JSON.stringify(existing.map(g=>g.revision)),
        'Notes access changed. Reopen Access to review the new settings.');
    }
    requireValue(['off','once','chat','room'].includes(scope),'Choose an access duration.');
    const wildcard=allNotes===true || (Array.isArray(notes) && notes.length===1 && notes[0]==='*');
    const old=notesGrant(existing,chat.id);
    if (scope==='room' || (scope==='off' && expected===undefined))
      run("DELETE FROM app_grants WHERE room=? AND app='notes'",chat.room);
    else if(old) run('DELETE FROM app_grants WHERE revision=?',old.revision);
    if(scope!=='off') {
      if(wildcard) {
        run("INSERT INTO app_grants VALUES(?,?,'notes',?,?,?,NULL)",randomUUID(),chat.room,
          scope==='room'?null:chat.id,scope,JSON.stringify(['*']));
      } else {
        requireValue(Array.isArray(notes) && notes.length>0 && new Set(notes).size===notes.length &&
          notes.every(id=>typeof id==='string' && one('SELECT 1 FROM notes WHERE room=? AND id=?',chat.room,id)),
          'Select saved notes from this room.');
        run("INSERT INTO app_grants VALUES(?,?,'notes',?,?,?,NULL)",randomUUID(),chat.room,
          scope==='room'?null:chat.id,scope,JSON.stringify(notes));
      }
    }
    return grants(chat.room);
  }
  function grant(chat) {
    const value=notesGrant(grants(chat.room),chat.id);
    return value?.enabled ? value : null;
  }
  function claim(value,job) {
    if(value?.scope==='once') requireValue(
      run('UPDATE app_grants SET claimed=? WHERE revision=? AND claimed IS NULL',job,value.revision).changes===1,
      'Notes access has expired.');
  }
  function release(job) {
    run('UPDATE app_grants SET claimed=NULL WHERE claimed=?',job);
  }
  function finish(job) {
    run('DELETE FROM app_grants WHERE claimed=?',job);
  }
  function activity(chat) {
    return all(`SELECT rowid AS receipt,job,turn,tool,status,summary,at FROM app_activity
      WHERE chat=? AND tool IN ('notes','notes_read','notes_list','notes_write') ORDER BY at DESC,rowid DESC LIMIT 30`,chat);
  }

  // Reconstruct an owner's receipt without archiving private text. Never
  // substitute an edited note for a passage returned by an earlier call.
  function receipt(chat,id) {
    const record=one("SELECT sources FROM app_activity WHERE chat=? AND rowid=? AND tool IN ('notes_read','notes_list','notes_write')",chat.id,id);
    requireValue(record,'This activity is unavailable.');
    return JSON.parse(record.sources).map(({id,revision,offset,length})=>{
      const note=one('SELECT * FROM notes WHERE room=? AND id=?',chat.room,id);
      if(!note || fingerprint(note)!==revision) return {changed:true};
      return {title:note.title,...(length!==undefined && {content:note.body.slice(offset,offset+length)})};
    });
  }

  // Registry entries can only use the scope bound to this generation.
  // No client-supplied room, chat, file path or arbitrary action dispatch.
  /** @typedef {{id?: string, query?: string, offset?: number, title?: string, revision?: string, body?: string}} NoteArguments */
  /** @type {Map<string, (scope: {room:string,allowed:string[]}, args:NoteArguments) => {payload:object, sources?:object[], status?:string, summary:string, mutated?:boolean}>} */
  const registry = new Map();
  registry.set('notes_list', ({room,allowed},{query='',offset=0})=>{
    const allRoom=allowed.includes('*');
    const rows=allRoom
      ? all(`SELECT id,title,body FROM notes
          WHERE room=? AND (instr(lower(title),lower(?)) OR instr(lower(body),lower(?)))
          ORDER BY title COLLATE NOCASE,id LIMIT 9 OFFSET ?`,room,query,query,offset)
      : all(`SELECT id,title,body FROM notes
          WHERE room=? AND id IN (SELECT value FROM json_each(?))
          AND (instr(lower(title),lower(?)) OR instr(lower(body),lower(?)))
          ORDER BY title COLLATE NOCASE,id LIMIT 9 OFFSET ?`,room,JSON.stringify(allowed),query,query,offset);
    const notes=rows.slice(0,8).map(note=>({id:note.id,title:note.title,revision:fingerprint(note)}));
    return {payload:{notes,...(rows.length>8 && {nextOffset:offset+8})},
      sources:notes.map(({id,revision})=>({id,revision})),
      summary:'Listed '+notes.length+(notes.length===1?' title':' titles')};
  });
  registry.set('notes_read', ({room,allowed},{id,revision,offset=0})=>{
    const permitted=allowed.includes('*') || allowed.includes(id);
    const note=permitted && one('SELECT * FROM notes WHERE room=? AND id=?',room,id);
    if(!note || fingerprint(note)!==revision || offset>note.body.length)
      return {payload:{error:unavailable},status:'stale',summary:'Note unavailable or changed'};
    let end=Math.min(offset+2000,note.body.length);
    if(end<note.body.length && /[\uD800-\uDBFF]/.test(note.body[end-1])) end--;
    const content=note.body.slice(offset,end);
    return {payload:{id,revision,content,...(end<note.body.length && {nextOffset:end})},
      sources:[{id,revision,offset,length:content.length}],
      summary:'Read '+Array.from(content).length+' characters'};
  });
  registry.set('notes_write', ({room,allowed},{id,title,body})=>{
    if(!allowed.includes('*'))
      return {payload:{error:'Note editing is not enabled.'},status:'blocked',summary:'Note edit not permitted'};
    const cleanTitle=String(title||'').trim();
    if(!cleanTitle || cleanTitle.length>160)
      return {payload:{error:'Provide a note title up to 160 characters.'},status:'invalid',summary:'Invalid note title'};
    const cleanBody=String(body ?? '');
    const existing=id
      ? one('SELECT * FROM notes WHERE room=? AND id=?',room,id)
      : one('SELECT * FROM notes WHERE room=? AND lower(title)=lower(?)',room,cleanTitle);
    let saved;
    if(existing) {
      run('UPDATE notes SET title=?,body=? WHERE id=? AND room=?',cleanTitle,cleanBody,existing.id,room);
      saved=one('SELECT * FROM notes WHERE id=?',existing.id);
    } else {
      const nextId=randomUUID();
      run('INSERT INTO notes VALUES(?,?,?,?)',nextId,room,cleanTitle,cleanBody);
      saved=one('SELECT * FROM notes WHERE id=?',nextId);
    }
    const rev=fingerprint(saved);
    return {
      status:'saved',
      mutated:true,
      payload:{ok:true,status:existing?'updated':'created',id:saved.id,title:saved.title,revision:rev},
      sources:[{id:saved.id,revision:rev}],
      summary:(existing?'Updated note ':'Created note ')+saved.title,
    };
  });
  function session(chat,job,turn,permission,signal) {
    const seen=new Map();
    const log=[];
    const schemas=noteTools(!!permission?.write);
    const valid=()=>!!permission && !isPaused() && !!one(`SELECT 1 FROM app_grants WHERE app='notes' AND revision=? AND room=?
      AND (chat IS NULL OR chat=?) AND (scope!='once' OR claimed=?)`,permission.revision,chat.room,chat.id,job);
    function execute(call,args,available) {
      signal.throwIfAborted();
      const fn=call.function.name;
      const schema=schemas.find(t=>t.function.name===fn);
      const id=call.id;
      const signature=JSON.stringify([fn,args]);
      const cached=seen.get(id);
      let result;
      if(isPaused())
        result={status:'blocked',summary:'Notes lookup is paused',payload:{error:'Notes lookup is paused.'}};
      else if(!schema || !available || !valid())
        result={status:'blocked',summary:'Access unavailable',payload:{error:'Notes access unavailable.'}};
      else if(!id || !validate(schema,args) || (cached && cached.signature!==signature))
        result={status:'invalid',summary:'Invalid request',payload:{error:'Invalid Notes request.'}};
      else if(cached) return cached.payload;
      else {
        result=registry.get(fn)({room:chat.room,allowed:permission.notes},args);
        if (fn !== 'notes_write') seen.set(id,{signature,payload:result.payload});
      }
      const entry={tool:schema?fn:'notes',status:result.status||'ok',summary:result.summary,mutated:!!result.mutated,at:Date.now()};
      log.push(entry);
      run('INSERT INTO app_activity VALUES(?,?,?,?,?,?,?,?)',chat.id,job,turn,entry.tool,entry.status,
        entry.summary,entry.at,JSON.stringify(result.sources||[]));
      return result.payload;
    }
    return {log,valid,execute};
  }
  return {grants,grantsByRoom,update,grant,claim,release,finish,session,activity,receipt};
}
