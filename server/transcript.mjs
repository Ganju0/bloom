import { canvasProse, replaceCanvasHtml } from './canvas-html.mjs';
// Shared with the browser. Keep the file and all excluded fields on the device.
export const transcriptLimit = 8 * 1024 * 1024;
function activePath({ chat, turns }) {
  const index = new Map();
  for (const turn of turns) {
    if (typeof turn?.id !== 'string' || !turn.id || index.has(turn.id))
      throw Error('Check for missing or duplicate message IDs.');
    index.set(turn.id, turn);
  }
  const path = [];
  let id = chat.leaf;
  while (id != null) {
    const turn = index.get(id);
    if (!turn || !index.delete(id)) throw Error('The active branch is incomplete or circular.');
    path.push(turn);
    id = turn.parent;
  }
  if (!path.length) throw Error('No active branch in this export.');
  return path.reverse();
}

export function previewTranscript(raw) {
  let source;
  try {
    source = JSON.parse(raw);
  } catch {
    throw Error('Choose a valid JSON file.');
  }
  const exported = source?.chat && Array.isArray(source.turns);
  const list = exported ? activePath(source) : source?.messages;
  if (!Array.isArray(list) || !list.length || list.length > 10000)
    throw Error('Choose a Bloom export or a list of 1 to 10,000 messages.');
  const messages = list.map((entry, index) => {
    if (!['user', 'assistant'].includes(entry?.role) || typeof entry.content !== 'string' ||
      !entry.content.trim() || entry.content.length > 200000)
      throw Error('Check the role and text of message ' + (index + 1) + '.');
    return {
      role: entry.role,
      content: entry.content.trim(),
      ...(Number.isSafeInteger(entry.at) && entry.at > 0 && entry.at <= 8640000000000000 && { at: entry.at }),
    };
  });
  const title = exported ? source.chat.title : source.title;
  return {
    title: (typeof title === 'string' && title.trim().slice(0, 200)) || 'Imported chat',
    messages,
    skipped: exported ? source.turns.length - list.length : 0,
  };
}

export function visibleReply(content) {
  return cleanReply(replaceCanvasHtml(content, ''));
}

export function chatReply(content) {
  return cleanReply(canvasProse(content));
}

function cleanReply(text) {
  return text
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    .replace(/\[\]\(#[^\n]*\)/g, '')
    .trim();
}

// Only accept the already selected branch. Leave placeholders literal so a
// character or persona name is never inserted from the surrounding profile.
export function textTranscript(path) {
  return path.map(({ role, content }) => {
    const user = role === 'user';
    const text = user ? content : visibleReply(content);
    return (user ? 'User' : 'Assistant') + '\n' + (text || '[No visible text]');
  }).join('\n\n') + '\n';
}
