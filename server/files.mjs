import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, extname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

export const fileSchema = `
CREATE TABLE IF NOT EXISTS file_versions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, bytes INTEGER NOT NULL,
  at INTEGER NOT NULL, trash INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS file_history ON file_versions(name,at DESC);
CREATE INDEX IF NOT EXISTS file_trash ON file_versions(trash,at DESC);`;

const limit = 1024 * 1024;
const uploadLimit = 50 * 1024 * 1024;
const valid = name => typeof name === 'string' && name === name.trim() &&
  /^[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*\.(?:md|txt)$/i.test(name) && Buffer.byteLength(name) <= 200;
export { valid as isTextDocumentName };
const validAny = name => typeof name === 'string' && name === name.trim() &&
  /^[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*$/.test(name) && Buffer.byteLength(name) <= 200;
export const isHtmlUpload = name => validAny(name) && /\.html?$/i.test(name);
const regular = stat => stat?.isFile() && stat.nlink === 1 && stat.size <= limit;
const regularAny = stat => stat?.isFile() && stat.nlink === 1 && stat.size <= uploadLimit;
const changed = 'This file changed or was removed. Reopen it or save a copy.';
const check = (ok, message) => { if (!ok) throw Error(message); };

const mimeTypes = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
const mimeFor = name => mimeTypes[extname(name).toLowerCase()] || 'application/octet-stream';

function sanitizeUploadName(raw) {
  const leaf = basename(String(raw || '').replace(/\\/g, '/'))
    .replace(/[\x00-\x1f:]/g, '')
    .replace(/^\.+/, '')
    .trim();
  if (!leaf) return 'upload.bin';
  if (Buffer.byteLength(leaf) <= 180) return leaf;
  const ext = extname(leaf);
  const keepExt = Buffer.byteLength(ext) <= 24 ? ext : '';
  let stem = leaf.slice(0, leaf.length - keepExt.length);
  while (stem.length > 1 && Buffer.byteLength(stem + keepExt) > 180) stem = stem.slice(0, -1);
  return (stem || 'upload') + keepExt;
}

// Live documents are real named files. Commit the previous text to SQLite
// before replacing or removing a file, including when it was edited on disk.
export function fileStore(directory, { one, all, run }) {
  const root = directory && join(directory, 'files');
  function path(name) {
    check(valid(name), 'Use a short .md or .txt filename without folders or a leading dot.');
    return join(root, name);
  }
  function anyPath(name) {
    check(validAny(name), 'Use a short filename without folders or a leading dot.');
    return join(root, name);
  }
  function folder() {
    check(lstatSync(root).isDirectory(),'The Files folder must be a local directory.');
  }
  function read(name, target = path(name)) {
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

  // Internal read for a single owner-selected upload. Keep HTML outside the
  // editable document path, version history, search and raw download MIME map.
  function readHtmlSource(name) {
    check(root && isHtmlUpload(name), 'Select an .html or .htm upload in Files.');
    try {
      folder();
      const target = anyPath(name);
      const stat = lstatSync(target, { throwIfNoEntry: false });
      check(regularAny(stat), changed);
      check(stat.size <= limit, 'Choose UTF-8 text up to 1 MB.');
      return read(name, target);
    } catch (e) {
      if (e.code) throw Error(changed);
      throw e;
    }
  }

  async function list({query='',offset=0,editableOnly=false}) {
    check(typeof query === 'string' && query.length <= 256, 'Shorten the search.');
    const needle = query.trim().toLowerCase();
    const found = [];
    let scanned = 0;
    for (const name of readdirSync(root)) {
      if (!validAny(name)) continue;
      if (++scanned % 16 === 0) {
        await setImmediate();
        folder();
      }
      const stat = lstatSync(anyPath(name),{throwIfNoEntry:false});
      if (!regularAny(stat)) continue;
      const editable = valid(name) && stat.size <= limit;
      if (editableOnly && !editable) continue;
      if (needle && !name.toLowerCase().includes(needle)) {
        if (!editable) continue;
        // Yield between large reads while chat replies are streaming.
        if (stat.size > 65536) {
          await setImmediate();
          folder();
        }
        try {
          if (!read(name).body.toLowerCase().includes(needle)) continue;
        } catch { continue; }
      }
      found.push({name,bytes:stat.size,at:stat.mtimeMs,editable,mime:mimeFor(name)});
    }
    found.sort((a,b)=>b.at-a.at || a.name.localeCompare(b.name));
    return {items:found.slice(offset,offset+40),total:found.length,folder:root};
  }

  function upload(rawName, bytes) {
    check(root, 'The Files workspace is unavailable.');
    check(Buffer.isBuffer(bytes), 'Choose a file to upload.');
    check(bytes.length <= uploadLimit, 'Maximum upload size is 50 MB.');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    folder();
    const baseName = sanitizeUploadName(rawName);
    const ext = extname(baseName);
    const stem = ext ? baseName.slice(0, -ext.length) : baseName;
    const temp = join(root, '.' + randomUUID() + '.tmp');
    try {
      writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true });
      let chosen = '';
      for (let attempt = 0; attempt < 999; attempt++) {
        const candidate = attempt === 0 ? baseName : `${stem} (${attempt + 1})${ext}`;
        if (!validAny(candidate)) continue;
        try {
          linkSync(temp, join(root, candidate));
          chosen = candidate;
          break;
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
        }
      }
      check(chosen, 'Too many files share that name.');
      unlinkSync(temp);
      const stat = lstatSync(join(root, chosen));
      return {
        name: chosen,
        bytes: stat.size,
        at: stat.mtimeMs,
        editable: valid(chosen) && stat.size <= limit,
        mime: mimeFor(chosen),
        folder: root,
      };
    } finally {
      if (lstatSync(temp, { throwIfNoEntry: false })) unlinkSync(temp);
    }
  }

  function readRaw(name) {
    check(root, 'The Files workspace is unavailable.');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    folder();
    const target = anyPath(name);
    check(regularAny(lstatSync(target, { throwIfNoEntry: false })), changed);
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      check(regularAny(stat), changed);
      const bytes = readFileSync(fd);
      return {
        name,
        bytes,
        mime: mimeFor(name),
        at: stat.mtimeMs,
        editable: valid(name) && bytes.length <= limit,
      };
    } finally {
      closeSync(fd);
    }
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
  function save({name,body,revision = undefined}) {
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
    deleteFile({name}) {
      const target = anyPath(name);
      const stat = lstatSync(target, { throwIfNoEntry: false });
      check(regularAny(stat), changed);
      if (valid(name) && stat.size <= limit) {
        let doc = null;
        try { doc = read(name); } catch {}
        if (doc) {
          const id = archive(doc, true);
          try { unlinkSync(target); }
          catch (e) {
            run('UPDATE file_versions SET trash=0 WHERE id=?', id);
            throw e;
          }
          return { deleted: name, trashed: true, id };
        }
      }
      unlinkSync(target);
      return { deleted: name };
    },
  };
  return {
    handles: type => Object.hasOwn(actions,type),
    upload,
    readRaw,
    readHtmlSource,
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
