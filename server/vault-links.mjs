import { randomUUID } from 'node:crypto';

function check(test,message) {
  if (!test) throw Error(message);
}

// An approved event is a reversible change to one destination's shared values.
// Never merge it into a private save or execute a rule based on an app-supplied name.
export function vaultLinks({db,one,all,run,transaction,viewer,changed,recordCanvasRun}) {
  function decorate(apps) {
    const byKey=new Map(apps.map(a=>[`${a.id}:${a.room}`,a]));
    for (const {app,room,revision} of all('SELECT app,room,revision FROM vault_link_revisions')) {
      const target=byKey.get(`${app}:${room}`);
      if (target) target.linkRevision=revision;
    }
    if (one("SELECT paused FROM installed_apps WHERE id='builtin-canvas'")?.paused!==0) return apps;
    for (const {target,room,icon} of all('SELECT target,room,icon FROM vault_links WHERE value IS NOT NULL ORDER BY rowid')) {
      const app=byKey.get(`${target}:${room}`);
      if (!app) continue;
      app.linkCount=(app.linkCount || 0)+1;
      if (icon) app.linkIcon=icon;
    }
    return apps;
  }

  function revision(id, room) {
    return one('SELECT revision FROM vault_link_revisions WHERE app=? AND room=?',id,room)?.revision || null;
  }

  function read(p) {
    viewer.checkApp(p);
    const entries=all(`SELECT l.id,l.name,l.value,l.icon,l.created,a.title AS source
      FROM vault_links l JOIN vault_apps a ON a.id=l.source
      WHERE l.target=? AND l.room=? AND l.target_version=? AND l.value IS NOT NULL ORDER BY l.rowid DESC`,
      p.appId,p.room,p.version);
    return {revision:revision(p.appId,p.room), entries:entries.map(e=>({...e,value:JSON.parse(e.value)}))};
  }

  function share(p) {
    viewer.checkApp(p);
    check(typeof p.target==='string' && p.target!==p.appId,'Choose another installed app.');
    viewer.checkApp({room:p.room,appId:p.target,version:p.targetVersion});
    check(typeof p.action==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(p.action),'Choose a short action ID.');
    check(typeof p.name==='string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,47}$/.test(p.name) &&
      !['constructor','prototype'].includes(p.name),'Choose a short event name.');
    const value=JSON.stringify(p.value);
    check(value && value.length<=2048,'Share at most 2,048 characters of JSON.');
    const icon=p.icon ?? null;
    check(icon===null || (typeof icon==='string' && /^\p{Extended_Pictographic}\uFE0F?$/u.test(icon)),
      'Choose a single emoji or keep the icon.');
    const old=one('SELECT * FROM vault_links WHERE source=? AND room=? AND version=? AND action=?',p.appId,p.room,p.version,p.action);
    if (old) {
      check(old.target===p.target && old.target_version===p.targetVersion && old.name===p.name &&
        old.value===value && old.icon===icon,'That action was already used. Start a new action in the app.');
      return {id:old.id,duplicate:true};
    }
    check(revision(p.target,p.room)===p.expected,'Receiving app changed. Choose it again.');
    check(one('SELECT count(*) AS n FROM vault_links WHERE target=? AND room=? AND value IS NOT NULL',p.target,p.room).n<32,
      'This app has 32 changes. Undo or clear changes in its Links panel first.');
    const id=randomUUID(), at=Date.now();
    run('INSERT INTO vault_links(id,source,room,version,action,target,target_version,name,value,icon,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,p.appId,p.room,p.version,p.action,p.target,p.targetVersion,p.name,value,icon,at);
    recordCanvasRun(at);
    run('INSERT OR REPLACE INTO vault_link_revisions(app,room,revision) VALUES(?,?,?)',p.target,p.room,id);
    return {id,duplicate:false};
  }

  function remove(p,clear) {
    viewer.checkApp(p);
    check(p.expected && p.expected===revision(p.appId,p.room),'Links changed. Review them again.');
    const latest=one('SELECT id FROM vault_links WHERE target=? AND room=? AND value IS NOT NULL ORDER BY rowid DESC LIMIT 1',p.appId,p.room);
    check(latest && latest.id===p.id,'Review the latest change first.');
    // Keep consumed action IDs so a replay after Undo cannot bring a change back.
    if (clear) run('UPDATE vault_links SET value=NULL WHERE target=? AND room=? AND value IS NOT NULL',p.appId,p.room);
    else run('UPDATE vault_links SET value=NULL WHERE id=? AND room=?',p.id,p.room);
    return read(p);
  }

  function update(fn) {
    const result=transaction(fn);
    if (!result.duplicate) changed();
    return result;
  }
  return {decorate, read, share:p=>update(()=>share(p)), undo:p=>update(()=>remove(p,false)),
    clear:p=>update(()=>remove(p,true))};
}
