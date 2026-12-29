// Shared by chat, prompt assembly and the sandbox routes. Never interpret
// arbitrary tags in prose as apps. Raw replies need a complete HTML root.
const documentStart =
  /\s*(?:<!--\s*bloom:(?:app|wallpaper|popup)\s*-->\s*)?(?:<!doctype\s+html\s*>\s*)?<html(?=[\s>])/iy;

function findFenceClose(text, fenceChar, fenceLen, from) {
  const re = new RegExp(`^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*(?=\\r?\\n|$)`, 'gm');
  re.lastIndex = from;
  return re.exec(text);
}

function findRawHtmlClose(text, from) {
  // Scan for </html> while skipping <script>...</script> and <style>...</style> bodies
  // so string literals like `const s = "</html>";` inside scripts never truncate the document.
  const token = /<(script|style)(?=[\s>])[^>]*>|<\/html\s*>/gi;
  token.lastIndex = from;
  let m;
  while ((m = token.exec(text))) {
    if (m[1]) {
      const endTag = new RegExp(`<\\/${m[1]}\\s*>`, 'gi');
      endTag.lastIndex = token.lastIndex;
      const closed = endTag.exec(text);
      if (!closed) return null;
      token.lastIndex = endTag.lastIndex;
    } else {
      return { index: m.index, end: token.lastIndex };
    }
  }
  return null;
}

function findCodeRanges(text) {
  // Identify non-HTML fenced code blocks and inline backtick code spans so HTML
  // examples inside ```text, ```markdown, or `<!doctype html>...` are never extracted.
  const ranges = [];
  let i = 0;
  const len = text.length;
  while (i < len) {
    const atLineStart = i === 0 || text[i - 1] === '\n';
    if (atLineStart) {
      let j = i;
      while (j < len && (text[j] === ' ' || text[j] === '\t')) j++;
      if ((text[j] === '`' || text[j] === '~') && text[j + 1] === text[j] && text[j + 2] === text[j]) {
        const ch = text[j];
        let k = j;
        while (k < len && text[k] === ch) k++;
        const fenceLen = k - j;
        const nl = text.indexOf('\n', k);
        const infoEnd = nl === -1 ? len : nl;
        const info = text.slice(k, infoEnd).trim().toLowerCase();
        const close = nl === -1 ? null : findFenceClose(text, ch, fenceLen, nl + 1);
        const blockEnd = close ? close.index + close[0].length : len;
        if (info && info !== 'html') {
          ranges.push([i, blockEnd]);
        }
        i = blockEnd;
        continue;
      }
    }
    if (text[i] === '`') {
      let k = i;
      while (k < len && text[k] === '`') k++;
      const tickLen = k - i;
      const delim = '`'.repeat(tickLen);
      let search = k;
      let found = -1;
      while (search < len) {
        const idx = text.indexOf(delim, search);
        if (idx === -1) break;
        if (text[idx - 1] !== '`' && text[idx + tickLen] !== '`') {
          found = idx + tickLen;
          break;
        }
        search = idx + 1;
      }
      if (found !== -1) {
        ranges.push([i, found]);
        i = found;
        continue;
      }
    }
    i++;
  }
  return ranges;
}

function insideRanges(pos, ranges) {
  for (const [a, b] of ranges) {
    if (pos >= a && pos < b) return b;
    if (a > pos) break;
  }
  return -1;
}

const opening =
  /^[ \t]*(`{3,}|~{3,})[ \t]*(html)?[ \t]*\r?\n|<!--\s*bloom:(?:app|wallpaper|popup)\s*-->|<!doctype\s+html\s*>|^[ \t]*<html(?=[\s>])/gim;

function* blocks(text) {
  // Most chat turns contain no potential HTML document or block fence.
  // Avoid a character-by-character Markdown scan for ordinary prose.
  if (!text.includes('<') && !text.includes('```') && !text.includes('~~~')) return;
  const skipRanges = findCodeRanges(text);
  const scan = new RegExp(opening);
  let match;
  while ((match = scan.exec(text))) {
    const start = match.index;
    const skipTo = insideRanges(start, skipRanges);
    if (skipTo !== -1) {
      scan.lastIndex = skipTo;
      continue;
    }
    const [, fence, language] = match;
    const body = fence ? scan.lastIndex : start;
    if (!language) {
      documentStart.lastIndex = body;
      if (!documentStart.test(text)) continue;
    }
    if (fence) {
      const end = findFenceClose(text, fence[0], fence.length, body);
      if (!end) {
        // Suppress source during generation without making a partial document runnable.
        yield { start, end: text.length, html: '' };
        return;
      }
      const blockEnd = end.index + end[0].length;
      const html = text.slice(body, end.index);
      yield { start, end: blockEnd, html };
      return;
    } else {
      const end = findRawHtmlClose(text, body);
      if (!end) {
        // Suppress partial raw HTML document during streaming without executing it.
        if (/^\s*<(?:!doctype|!--|html(?:\s|>))/i.test(text.slice(body)))
          yield { start, end: text.length, html: '' };
        return;
      }
      yield { start, end: end.end, html: text.slice(body, end.end) };
      return;
    }
  }
}

export function extractCanvasHtml(content) {
  if (typeof content !== 'string') return '';
  for (const block of blocks(content)) if (block.html) return block.html;
  return '';
}

export function replaceCanvasHtml(content, replacement = '[Interactive HTML canvas]') {
  let result = '',
    offset = 0;
  for (const block of blocks(content)) {
    result += content.slice(offset, block.start) + replacement;
    offset = block.end;
  }
  return result + content.slice(offset);
}

// Chat hides the first Canvas. Keep one paragraph break at that seam only.
// Leave indented text after the final newline intact, including Markdown lists.
export function canvasProse(content) {
  for (const { start, end } of blocks(content)) {
    const before = content.slice(0, start);
    const after = content.slice(end);
    const lines = after.match(/^(?:[ \t]*\r?\n)+/);
    const left = before.trimEnd();
    if (lines && before.slice(left.length).includes('\n')) {
      const newline = lines[0].endsWith('\r\n') ? '\r\n' : '\n';
      return left + newline + newline + after.slice(lines[0].length);
    }
    return before + after;
  }
  return content;
}

// Only a leading instruction is actionable. Never scan script, example or
// body text for a command to publish the containing document.
export function canvasIntent(html) {
  return html?.match(/^\s*<!--\s*bloom:(app|wallpaper|popup)\s*-->/i)?.[1].toLowerCase();
}
