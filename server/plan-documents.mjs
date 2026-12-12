import { isUtf8 } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const localReports = fileURLToPath(new URL('../data/plan-documents/', import.meta.url));
const maxBytes = 2 * 1024 * 1024;
const valid = (name) =>
  typeof name === 'string' &&
  /^[^.\/\\\x00-\x1f][^\/\\\x00-\x1f]*\.html?$/i.test(name) &&
  Buffer.byteLength(name) <= 240;

// Host reports are read-only in Bloom. Uploads live with this installation's data.
export function planDocuments(directory, changed, reports = localReports) {
  const uploads = join(directory, 'plan-uploads');
  function listFiles(folder, source) {
    if (!existsSync(folder)) return [];
    return readdirSync(folder, { withFileTypes: true })
      .filter((file) => file.isFile() && valid(file.name))
      .map(({ name }) => ({
        id: source + '/' + name,
        name,
        modified: statSync(join(folder, name)).mtimeMs,
        upload: source === 'upload',
      }));
  }
  const list = () =>
    [...listFiles(reports, 'report'), ...listFiles(uploads, 'upload')].sort(
      (a, b) => b.modified - a.modified || a.name.localeCompare(b.name),
    );
  function read(id) {
    const file = list().find((item) => item.id === id);
    if (!file) throw Error('This document is no longer available.');
    const path = join(file.upload ? uploads : reports, file.name);
    if (statSync(path).size > maxBytes) throw Error('Choose an HTML file up to 2 MB.');
    return readFileSync(path, 'utf8');
  }
  function save(name, body) {
    if (!valid(name)) throw Error('Choose a file ending in .html or .htm.');
    if (body.length > maxBytes) throw Error('Choose an HTML file up to 2 MB.');
    if (!isUtf8(body) || !body.toString().trim() || body.includes(0))
      throw Error('Choose a nonempty UTF-8 HTML file.');
    mkdirSync(uploads, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(join(uploads, name), body, { flag: 'wx', mode: 0o600 });
    } catch (e) {
      if (e.code === 'EEXIST')
        throw Error('That filename is taken. Rename your file and upload again.');
      throw e;
    }
    changed('', 'plan');
    return { id: 'upload/' + name };
  }
  function remove(id, modified) {
    const file = list().find((item) => item.id === id && item.upload);
    if (!file || file.modified !== modified) throw Error('The document changed. Refresh the list.');
    unlinkSync(join(uploads, file.name));
    changed('', 'plan');
    return { id };
  }
  return { list, read, save, remove };
}
