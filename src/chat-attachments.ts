import { maxMessageChars } from '../server/validation.mjs';
import { withChatFiles } from '../server/chat-files.mjs';
import type { Attachments, ChatFile } from './drafts';

const images = ['image/jpeg','image/png','image/webp'];
const extensions = '.txt,.md,.markdown,.html,.htm,.css,.js,.jsx,.ts,.tsx,.mjs,.json,.jsonl,.xml,.csv,.tsv,.log,.yaml,.yml,.toml,.ini,.py,.sh,.sql,.rs,.c,.cpp,.h,.java,.go,.rb,.srt,.vtt'.split(',');
export const chatAccept = [...images,'text/*','application/json','application/xml',...extensions].join(',');

// Read only files explicitly picked or pasted. Keep a failed selection atomic.
export async function readAttachments(selection: File[], previous: ChatFile[] = []): Promise<Attachments> {
  const result: Attachments = {};
  let remaining = maxMessageChars - withChatFiles('',previous).length;
  for (const file of selection) {
    if (images.includes(file.type)) {
      if (result.image) throw Error('Choose one image at a time. You can also include text files.');
      if (file.size > 8 * 1024 * 1024) throw Error('Choose a PNG, JPEG or WebP image up to 8 MB.');
      result.image = file;
      continue;
    }
    const name = file.name;
    if (!file.type.startsWith('text/') && !['application/json','application/xml'].includes(file.type)
      && !extensions.some(ext => name.toLowerCase().endsWith(ext))) {
      throw Error('Choose a text file, HTML, PNG, JPEG or WebP.');
    }
    if (file.size > remaining * 3) throw Error('Attachments exceed the 200,000 character message limit.');
    let content: string;
    try {
      content = new TextDecoder('utf-8', { fatal:true }).decode(await file.arrayBuffer());
      if (content.includes('\0')) throw Error();
    } catch {
      throw Error('Could not read ' + name + ' as UTF-8 text.');
    }
    const doc = {name,content};
    const files = result.files ??= [...previous];
    remaining -= withChatFiles('',[doc]).length + (files.length ? 2 : 0);
    if (remaining < 0) throw Error('Attachments exceed the 200,000 character message limit.');
    files.push(doc);
  }
  return result;
}
