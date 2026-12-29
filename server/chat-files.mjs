// @ts-check
// Text attachments travel with their user turn. Branches, history, export and
// models without file tools get the same plain source. Lengths let the body
// contain arbitrary markup, nested examples and the end marker itself.
/** @typedef {{name:string, content:string}} ChatFile */
const start = '[Attached file: ';
const end = '\n[End attachment]';

/** @param {string} text @param {ChatFile[]} [files] */
export function withChatFiles(text, files) {
  if (!files?.length) return text;
  const parts = files.map(({name,content}) =>
    start + JSON.stringify(name) + ', ' + content.length + ' chars]\n' + content + end);
  if (text.trim()) parts.unshift(text.trim());
  return parts.join('\n\n');
}

/** @param {string} text */
export function readChatFiles(text) {
  if (typeof text !== 'string' || !text.endsWith(end)) return;
  const header = /(?:^|\n\n)\[Attached file: "[^\n]*", \d+ chars\]\n/.exec(text);
  if (!header) return;
  const first = header.index + (header[0].startsWith('\n') ? 2 : 0);
  const files = [];
  let pos = first;
  while (pos < text.length) {
    const line = text.indexOf('\n', pos);
    if (line < 0 || line - pos > 1024 || !text.startsWith(start,pos)) return;
    const match = /^("[^\n]*"), (\d+) chars\]$/.exec(text.slice(pos+start.length,line));
    if (!match) return;
    let name;
    try { name = JSON.parse(match[1]); } catch { return; }
    if (typeof name !== 'string' || !name) return;
    const limit = line + 1 + Number(match[2]);
    if (!text.startsWith(end, limit)) return;
    files.push({ name, content:text.slice(line+1,limit) });
    pos = limit + end.length;
    if (pos === text.length) break;
    if (!text.startsWith('\n\n',pos)) return;
    pos += 2;
  }
  return { text: text.slice(0,header.index), files };
}

/** @param {string} text */
export function chatTitle(text) {
  const parts = readChatFiles(text);
  return (parts ? parts.text || parts.files[0].name : text).slice(0,46);
}
