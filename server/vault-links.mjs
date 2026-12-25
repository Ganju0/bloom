import { randomUUID } from 'node:crypto';

function check(test,message) {
  if (!test) throw Error(message);
}

// An approved event is a reversible change to one destination's shared values.
// Never merge it into a private save or execute a rule based on an app-supplied name.
export function vaultLinks({db,one,all,run,transaction,viewer,changed,recordCanvasRun}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_links(
      id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL, action TEXT NOT NULL,
      target TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      target_version INTEGER NOT NULL, name TEXT NOT NULL, value TEXT, icon TEXT,
      created INTEGER NOT NULL, UNIQUE(source,room,version,action)
    );
    CREATE TABLE IF NOT EXISTS vault_link_revisions(
      app TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      revision TEXT NOT NULL,
      PRIMARY KEY (app, room)
    );
  `);
  const vlCols = all('PRAGMA table_info(vault_links)').map(c => c.name);
  const vrCols = all('PRAGMA table_info(vault_link_revisions)').map(c => c.name);
  if (!vlCols.includes('room') || !vrCols.includes('room')) {
    transaction(() => {
      db.exec(`
        DROP TRIGGER IF EXISTS vault_links_changed;
        DROP TRIGGER IF EXISTS vault_links_removed;
        DROP TRIGGER IF EXISTS vault_links_revision;
      `);
      if (!vlCols.includes('room')) {
        db.exec(`
          DROP TABLE IF EXISTS vault_links_new;
          CREATE TABLE vault_links_new(
            id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
            room TEXT NOT NULL DEFAULT '',
            version INTEGER NOT NULL, action TEXT NOT NULL,
            target TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
            target_version INTEGER NOT NULL, name TEXT NOT NULL, value TEXT, icon TEXT,
            created INTEGER NOT NULL, UNIQUE(source,room,version,action)
          );
          INSERT INTO vault_links_new(id,source,room,version,action,target,target_version,name,value,icon,created)
            SELECT l.id, l.source, COALESCE((SELECT room FROM vault_apps WHERE id = l.target), ''),
                   l.version, l.action, l.target, l.target_version, l.name, l.value, l.icon, l.created
            FROM vault_links l;
          DROP TABLE vault_links;
          ALTER TABLE vault_links_new RENAME TO vault_links;
        `);
      }
      if (!vrCols.includes('room')) {
        db.exec(`
          DROP TABLE IF EXISTS vault_link_revisions_new;
          CREATE TABLE vault_link_revisions_new(
            app TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
            room TEXT NOT NULL DEFAULT '',
            revision TEXT NOT NULL,
            PRIMARY KEY (app, room)
          );
          INSERT OR IGNORE INTO vault_link_revisions_new(app,room,revision)
            SELECT r.app, COALESCE(a.room, ''), r.revision FROM vault_link_revisions r LEFT JOIN vault_apps a ON a.id = r.app;
          DROP TABLE vault_link_revisions;
          ALTER TABLE vault_link_revisions_new RENAME TO vault_link_revisions;
        `);
      }
    });
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS vault_links_active ON vault_links(target) WHERE value IS NOT NULL;
    CREATE INDEX IF NOT EXISTS vault_links_target_room ON vault_links(target,room) WHERE value IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS vault_links_changed AFTER UPDATE OF version,deleted_at ON vault_apps
    BEGIN
      UPDATE vault_links SET value=NULL WHERE (source=NEW.id OR target=NEW.id) AND value IS NOT NULL;
    END;
    CREATE TRIGGER IF NOT EXISTS vault_links_removed BEFORE DELETE ON vault_apps
    BEGIN
      UPDATE vault_links SET value=NULL WHERE source=OLD.id AND value IS NOT NULL;
    END;
    DROP TRIGGER IF EXISTS vault_links_revision;
    CREATE TRIGGER IF NOT EXISTS vault_links_revision AFTER UPDATE OF value ON vault_links
    BEGIN
      INSERT OR REPLACE INTO vault_link_revisions(app,room,revision) VALUES(NEW.target,NEW.room,hex(randomblob(16)));
    END;
  `);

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
