import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

export const fileSchema = `
CREATE TABLE IF NOT EXISTS file_versions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, bytes INTEGER NOT NULL,
  at INTEGER NOT NULL, trash INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS file_history ON file_versions(name,at DESC);
CREATE INDEX IF NOT EXISTS file_trash ON file_versions(trash,at DESC);`;

const limit = 1024 * 1024;
const valid = name => typeof name === 'string' && name === name.trim() &&
  /^[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*\.(?:md|txt)$/i.test(name) && Buffer.byteLength(name) <= 200;
const regular = stat => stat?.isFile() && stat.nlink === 1 && stat.size <= limit;
const changed = 'This file changed or was removed. Reopen it or save a copy.';
const check = (ok, message) => { if (!ok) throw Error(message); };

// Live documents are real named files. Commit the previous text to SQLite
// before replacing or removing a file, including when it was edited on disk.
export function fileStore(directory, { one, all, run }) {
  const root = directory && join(directory, 'files');
  function path(name) {
    check(valid(name), 'Use a short .md or .txt filename without folders or a leading dot.');
    return join(root, name);
  }
  function folder() {
    check(lstatSync(root).isDirectory(),'The Files folder must be a local directory.');
  }
  function read(name) {
    const target = path(name);
    check(regular(lstatSync(target,{throwIfNoEntry:false})), changed);
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      check(regular(stat), changed);
      const bytes = readFileSync(fd);
      check(bytes.length <= limit && isUtf8(bytes) && !bytes.includes(0), 'Choose UTF-8 text up to 1 MB.');
      const revision = createHash('sha256').update(JSON.stringify([name,stat.ino,stat.ctimeMs]))
        .update(bytes).digest('base64url');
      return {name,body:bytes.toString(),bytes:bytes.length,at:stat.mtimeMs,revision};
    } finally { closeSync(fd); }
  }

  async function list({query='',offset=0}) {
    check(typeof query === 'string' && query.length <= 256, 'Shorten the search.');
    const needle = query.trim().toLowerCase();
    const found = [];
    let scanned = 0;
    for (const name of readdirSync(root)) {
      if (!valid(name)) continue;
      if (++scanned % 16 === 0) {
        await setImmediate();
        folder();
      }
      const stat = lstatSync(path(name),{throwIfNoEntry:false});
      if (!regular(stat)) continue;
      if (needle && !name.toLowerCase().includes(needle)) {
        // Yield between large reads while chat replies are streaming.
        if (stat.size > 65536) {
          await setImmediate();
          folder();
        }
        try {
          if (!read(name).body.toLowerCase().includes(needle)) continue;
        } catch { continue; }
      }
      found.push({name,bytes:stat.size,at:stat.mtimeMs});
    }
    found.sort((a,b)=>b.at-a.at || a.name.localeCompare(b.name));
    return {items:found.slice(offset,offset+40),total:found.length};
  }

  function archive(file, trash) {
    const id = randomUUID();
    run('INSERT INTO file_versions VALUES(?,?,?,?,?,?)',id,file.name,file.body,file.bytes,Date.now(),Number(trash));
    return id;
  }
  function current(name, revision) {
    const file = read(name);
    check(file.revision === revision, changed);
    return file;
  }
  function save({name,body,revision}) {
    const target = path(name);
    check(typeof body === 'string' && !body.includes('\0') && body.isWellFormed() &&
      Buffer.byteLength(body) <= limit, 'Use UTF-8 text up to 1 MB.');
    const temp = join(root,'.'+randomUUID()+'.tmp');
    const bytes = Buffer.from(body);
    try {
      writeFileSync(temp,bytes,{flag:'wx',mode:0o600,flush:true});
      if (revision != null) {
        archive(current(name,revision),false);
        renameSync(temp,target);
      } else {
        // Publish without replacing an existing filename, including a broken link.
        linkSync(temp,target);
        unlinkSync(temp);
      }
      const result = read(name);
      check(result.name === name && result.bytes === bytes.length && result.body === body,
        'Could not verify the saved file. Reopen it before editing.');
      return result;
    } finally {
      if (lstatSync(temp,{throwIfNoEntry:false})) unlinkSync(temp);
    }
  }
  function version(id) {
    check(typeof id === 'string','Choose a version.');
    const row = one('SELECT * FROM file_versions WHERE id=?',id);
    check(row,'That version is unavailable.');
    return row;
  }
  const actions = {
    listFiles: list,
    readFile: p => read(p.name),
    saveFile: save,
    trashFile({name,revision}) {
      const id = archive(current(name,revision),true);
      try { unlinkSync(path(name)); }
      catch (e) {
        run('UPDATE file_versions SET trash=0 WHERE id=?',id);
        throw e;
      }
      return {id};
    },
    fileHistory({name,offset=0}) {
      const where = name == null ? 'trash=1' : 'name=?';
      const args = name == null ? [] : [name];
      return {
        items:all('SELECT id,name,bytes,at,trash FROM file_versions WHERE '+where+' ORDER BY at DESC,rowid DESC LIMIT 40 OFFSET ?',...args,offset),
        total:one('SELECT count(*) AS n FROM file_versions WHERE '+where,...args).n,
      };
    },
    fileVersion: p => version(p.id),
    restoreFile({id,name}) {
      const file = version(id);
      check(file.trash,'This file has already been restored.');
      const result = save({name,body:file.body});
      run('UPDATE file_versions SET trash=0 WHERE id=?',id);
      return result;
    },
  };
  return {
    handles: type => Object.hasOwn(actions,type),
    async action(type,p) {
      check(root,'The Files workspace is unavailable.');
      check(p.offset === undefined || (Number.isSafeInteger(p.offset) && p.offset >= 0),'Choose a page.');
      try {
        mkdirSync(root,{recursive:true,mode:0o700});
        folder();
        return await actions[type](p);
      } catch (e) {
        if (e.message === changed || e.code === 'ENOENT')
          throw Object.assign(Error(changed),{code:'FILE_CONFLICT'});
        if (!e.code) throw e;
        if (e.code === 'EEXIST') throw Error('This name is already in use. Choose another name.');
        throw Error('Could not access Files. Check storage space and permissions.');
      }
    },
  };
}
