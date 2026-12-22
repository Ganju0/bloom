// Shared by chat, prompt assembly and the sandbox routes. Never interpret
// arbitrary tags in prose as apps. Raw replies need a complete HTML root.
const documentStart = /\s*(?:<!--\s*bloom:(?:app|wallpaper)\s*-->\s*)?(?:<!doctype\s+html\s*>\s*)?<html(?=[\s>])/iy;
const opening = /(`{3}|~~~)[ \t]*(html)?[ \t]*\r?\n|<!--\s*bloom:(?:app|wallpaper)\s*-->|<!doctype\s+html\s*>|^[ \t]*<html(?=[\s>])/gim;

function* blocks(text) {
  const scan = new RegExp(opening);
  let match;
  while ((match = scan.exec(text))) {
    const [, fence, language] = match;
    const start = match.index;
    const body = fence ? scan.lastIndex : start;
    if (!language) {
      documentStart.lastIndex = body;
      if (!documentStart.test(text)) continue;
    }
    const close = fence ? new RegExp(fence, 'g') : /<\/html\s*>/gi;
    close.lastIndex = body;
    const end = close.exec(text);
    if (!end) {
      // Suppress source during generation without making a partial document runnable.
      if (fence || /^\s*<(?:!doctype|!--|html\b[^>]*>\s*<)/i.test(text.slice(body)))
        yield {start, end:text.length, html:''};
      break;
    }
    scan.lastIndex = close.lastIndex;
    yield {start, end:scan.lastIndex, html:text.slice(body, fence ? end.index : scan.lastIndex)};
  }
}

export function extractCanvasHtml(content) {
  if (typeof content !== 'string') return '';
  for (const block of blocks(content)) if (block.html) return block.html;
  return '';
}

export function replaceCanvasHtml(content, replacement = '[Interactive HTML canvas]') {
  let result = '', offset = 0;
  for (const block of blocks(content)) {
    result += content.slice(offset,block.start) + replacement;
    offset = block.end;
  }
  return result + content.slice(offset);
}
