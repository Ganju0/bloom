import { randomUUID } from 'node:crypto';
import { visibleReply } from './transcript.mjs';

// Only the host holds a ticket. A restart or a scope change ends the subscription,
// including a move away and back between two snapshot requests.
export function vaultChat({db, one, run, getChat, getRoom, getTurn, tree, checkBranchVersion, history, installedApps}) {
  db.exec(`
    CREATE TEMP TABLE vault_viewers(
      ticket TEXT PRIMARY KEY, app TEXT, version INTEGER, room TEXT, chat TEXT,
      leaf TEXT, contextId TEXT, job TEXT, expires INTEGER
    );
    CREATE TEMP TRIGGER vault_pause AFTER UPDATE OF paused ON main.installed_apps
    WHEN NEW.id='builtin-canvas' AND NEW.paused=1 BEGIN DELETE FROM vault_viewers; END;
    CREATE TEMP TRIGGER vault_change AFTER UPDATE OF version,deleted_at ON main.vault_apps
    BEGIN DELETE FROM vault_viewers WHERE app=NEW.id; END;
    CREATE TEMP TRIGGER vault_remove AFTER DELETE ON main.vault_apps
    BEGIN DELETE FROM vault_viewers WHERE app=OLD.id; END;
    CREATE TEMP TRIGGER vault_leave AFTER UPDATE OF leaf ON main.chats
    WHEN NEW.leaf IS NOT OLD.leaf BEGIN DELETE FROM vault_viewers WHERE chat=NEW.id; END;
    CREATE TEMP TRIGGER vault_chat_trash AFTER INSERT ON main.chat_trash
    BEGIN DELETE FROM vault_viewers WHERE chat=NEW.chat; END;
    CREATE TEMP TRIGGER vault_trash AFTER INSERT ON main.room_trash
    BEGIN DELETE FROM vault_viewers WHERE room=NEW.room; END;
  `);

  function checkApp({appId, room, version}) {
    if (!one("SELECT 1 FROM installed_apps WHERE id='builtin-canvas' AND paused=0"))
      throw Error('Canvas is paused. Resume it in Settings → Apps.');
    if (!one(`SELECT 1 FROM vault_apps a
      WHERE a.id=? AND a.version=? AND a.deleted_at IS NULL
      AND (a.room=? OR EXISTS (SELECT 1 FROM vault_app_availability av WHERE av.app_id=a.id AND av.room=? AND av.enabled=1))
      AND NOT EXISTS (SELECT 1 FROM room_trash WHERE room=?)`,appId,version,room,room,room))
      throw Error('App unavailable or changed. Reopen it in this room.');
  }

  function validate(chat, p) {
    if (chat.room !== p.room) throw Error('Choose an app from this room.');
    checkApp(p);
    checkBranchVersion(chat,p);
  }

  function grant(chat,p,job) {
    const ticket = randomUUID();
    run('DELETE FROM vault_viewers WHERE expires<=?', Date.now());
    run('INSERT INTO vault_viewers VALUES(?,?,?,?,?,?,?,?,?)',ticket,p.appId,p.version,p.room,
      chat.id,chat.leaf,chat.contextId,job,Date.now()+30*60*1000);
    installedApps.recordRun('builtin-canvas');
    history.record(chat.id,job,chat.leaf,'vault_follow','shared');
    return {ticket, leaf:chat.leaf, contextId:chat.contextId, job};
  }

  function follow(p) {
    const chat = getChat(p.chat);
    validate(chat,p);
    const job = one('SELECT id FROM jobs WHERE chat=? AND target=? ORDER BY rowid DESC LIMIT 1',chat.id,chat.leaf);
    if (!job || getTurn(chat.id,chat.leaf).role !== 'assistant') throw Error('Choose a generated reply first.');
    return grant(chat,p,job.id);
  }

  function revoke(ticket) {
    run('DELETE FROM vault_viewers WHERE ticket=?',ticket);
    return {};
  }

  function snapshot({ticket,appId,room,version,chat:chatId}) {
    const viewer = one(`SELECT * FROM vault_viewers WHERE ticket=? AND app=? AND version=?
      AND room=? AND chat=? AND expires>?`,ticket,appId,version,room,chatId,Date.now());
    if (!viewer) throw Error('Reply sharing ended. Review access again.');
    const chat = getChat(chatId);
    validate(chat,{...viewer,appId});
    const job = one('SELECT status FROM jobs WHERE id=? AND chat=? AND target=?',viewer.job,chatId,viewer.leaf);
    if (!job) throw Error('Reply unavailable.');
    const turn = tree.resolve(chat,getTurn(chatId,viewer.leaf));
    if (turn.role !== 'assistant') throw Error('Choose an assistant reply.');
    const content = job.status === 'running'
      ? turn.content.replace(/\[\]\(#[^\n)]*$/,'').replace(/(?:<t(?:h(?:i(?:n(?:k)?)?)?)?|\x60{3}(?:h(?:t(?:m)?)?)?)$/i,'')
      : turn.content;
    let character;
    const text = visibleReply(content)
      .replace(/{{char}}/gi,()=>character ??= getRoom(room).card.name)
      .replace(/{{user}}/gi,()=>chat.persona);
    // The last response can be lost on a phone handoff. Allow a short replay of
    // this same snapshot until host acknowledgement or the original deadline.
    if (job.status !== 'running')
      run('UPDATE vault_viewers SET expires=min(expires,?) WHERE ticket=?',Date.now()+30000,ticket);
    return {text,status:job.status};
  }

  return {validate,checkApp,grant,follow,snapshot,revoke};
}

// The document creates a private channel before running app code. The host
// replies on that port, never to a WindowProxy that could have navigated.
export function viewerBridge(version) {
  return `<script>(()=>{
    const {port1,port2}=new MessageChannel();
    let lastGestureAt=-1,lastUsedGestureAt=-1;
    const markGesture=e=>{if(e&&e.isTrusted)lastGestureAt=performance.now();};
    addEventListener('pointerdown',markGesture,true);
    addEventListener('keydown',markGesture,true);
    addEventListener('click',markGesture,true);
    window.bloom.reply=null;
    window.bloom.propose=(text,continuation)=>{
      if(typeof text==='string' && text.trim() && text.length<=8000){
        const now=performance.now();
        const activeGesture=typeof navigator.userActivation==='object' && navigator.userActivation
          ? Boolean(navigator.userActivation.isActive) : true;
        const userInitiated=activeGesture && lastGestureAt>lastUsedGestureAt && (now-lastGestureAt)<5000;
        if(userInitiated)lastUsedGestureAt=lastGestureAt;
        // App-owned display state for this direct click only. The host never
        // adds this data to chat, inference requests or the database.
        let resume;
        if(userInitiated && continuation && typeof continuation==='object'){
          try {
            const json=JSON.stringify(continuation);
            if(typeof json==='string' && new TextEncoder().encode(json).length<=2048)resume=json;
          } catch {}
        }
        // Finish synchronous save/expose calls from the same gesture before
        // asking Bloom to start a new conversation for this app.
        queueMicrotask(()=>port1.postMessage({type:'propose',text,userInitiated,...(resume && {resume})}));
      }
    };
    window.bloom.proposeTask=text=>{
      if(typeof text==='string' && text.trim() && text.length<=8000)
        port1.postMessage({type:'task',text});
    };
    window.bloom.links={};
    window.bloom.proposeEvent=(action,name,value,icon)=>{
      try {
        const json=JSON.stringify(value);
        if(typeof action!=='string'||action.length>96||typeof name!=='string'||name.length>48||
           !json||json.length>2048)return false;
        port1.postMessage({type:'event',action,name,json,icon:typeof icon==='string'?icon.slice(0,4):''});
        return true;
      } catch {return false;}
    };
    port1.onmessage=({data})=>{
      if(data.type==='links'){
        window.bloom.links=data.values;
        dispatchEvent(new CustomEvent('bloom:links',{detail:data.values}));
        return;
      }
      if(data.type==='task'){
        dispatchEvent(new CustomEvent('bloom:task',{detail:{text:data.text,status:data.status}}));
        return;
      }
      if(data.type==='status'){
        window.bloom.status=data.status;
        dispatchEvent(new CustomEvent('bloom:status',{detail:data.status}));
        return;
      }
      window.bloom.reply=data;
      dispatchEvent(new CustomEvent('bloom:reply',{detail:data}));
    };
    parent.postMessage({type:'bloom:viewer',version:${Number(version)}},'*',[port2]);
  })()</script>`;
}
