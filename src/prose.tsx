import { Fragment, createElement, type ReactNode } from 'react';

function inlineProse(text: string, allowDialogue = true): ReactNode[] {
  const pattern = allowDialogue
    ? /(\*\*\*[^*\n]+(?:\*[^*\n]+)*?\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~\n]+~~|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|"(?:[^\s"\n][^"\n]*?[^\s"\n]|[^\s"\n])"|“(?:[^\s”\n][^”\n]*?[^\s”\n]|[^\s”\n])”)/g
    : /(\*\*\*[^*\n]+(?:\*[^*\n]+)*?\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~\n]+~~|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  return text.split(pattern).map((s, i) => {
    if (!s) return null;
    const link = s.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link)
      return (
        <a key={i} target="_blank" rel="noreferrer" href={link[2]}>
          {link[1]}
        </a>
      );
    if (s.startsWith('***') && s.endsWith('***') && s.length > 6)
      return (
        <strong key={i}>
          <em>{s.slice(3, -3)}</em>
        </strong>
      );
    if (s.startsWith('**') && s.endsWith('**') && s.length > 4)
      return <strong key={i}>{s.slice(2, -2)}</strong>;
    if (s.startsWith('~~') && s.endsWith('~~') && s.length > 4)
      return <del key={i}>{s.slice(2, -2)}</del>;
    if (s.startsWith('*') && s.endsWith('*') && s.length > 2)
      return <em key={i}>{s.slice(1, -1)}</em>;
    if (s.startsWith('`') && s.endsWith('`') && s.length > 2)
      return <code key={i}>{s.slice(1, -1)}</code>;
    if (
      allowDialogue &&
      ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('“') && s.endsWith('”')))
    )
      return (
        <span key={i} className="dialogue">
          {s[0]}
          {inlineProse(s.slice(1, -1), false)}
          {s[s.length - 1]}
        </span>
      );
    return <Fragment key={i}>{s}</Fragment>;
  });
}

function tableCells(line: string) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableStart(lines: string[], index: number) {
  const header = lines[index];
  const separator = lines[index + 1];
  if (!header?.includes('|') || !separator) return false;
  const cells = tableCells(separator);
  return (
    cells.length > 0 &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell)) &&
    tableCells(header).length === cells.length
  );
}

function proseBlocks(text: string, keyPrefix: string) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let plain: string[] = [];
  const flushPlain = () => {
    if (!plain.length) return;
    const joined = plain.join('\n');
    plain = [];
    if (joined)
      out.push(<Fragment key={keyPrefix + 'p' + out.length}>{inlineProse(joined)}</Fragment>);
  };
  while (i < lines.length) {
    const line = lines[i];
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flushPlain();
      const level = heading[1].length;
      const tag = ('h' + level) as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      out.push(
        createElement(
          tag,
          { key: keyPrefix + 'h' + out.length, className: 'proseHeading' },
          inlineProse(heading[2]),
        ),
      );
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flushPlain();
      out.push(<hr key={keyPrefix + 'r' + out.length} />);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      flushPlain();
      const quoted: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      out.push(
        <blockquote key={keyPrefix + 'q' + out.length}>{inlineProse(quoted.join('\n'))}</blockquote>,
      );
      continue;
    }
    if (isTableStart(lines, i)) {
      flushPlain();
      const header = tableCells(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(tableCells(lines[i]));
        i++;
      }
      out.push(
        <div key={keyPrefix + 't' + out.length} className="proseTableWrap">
          <table>
            <thead>
              <tr>
                {header.map((cell, j) => (
                  <th key={j}>{inlineProse(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {header.map((_, j) => (
                    <td key={j}>{inlineProse(row[j] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      flushPlain();
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
        i++;
      }
      out.push(
        <ul key={keyPrefix + 'u' + out.length} className="proseList">
          {items.map((item, j) => (
            <li key={j}>{inlineProse(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      flushPlain();
      const start = Number(line.match(/^\s*(\d+)/)?.[1] || 1);
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      out.push(
        <ol key={keyPrefix + 'o' + out.length} className="proseList" start={start}>
          {items.map((item, j) => (
            <li key={j}>{inlineProse(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    plain.push(line);
    i++;
  }
  flushPlain();
  return out;
}

export function prose(text: string, options: { allowHtmlCode?: boolean } = {}) {
  const blocks: ReactNode[] = [];
  const fence = options.allowHtmlCode
    ? /(?:^|\n)```([^\n`]*)\n([\s\S]*?)\n?```(?=\n|$)/gi
    : /(?:^|\n)```(?!html(?:\s|$))([^\n`]*)\n([\s\S]*?)\n?```(?=\n|$)/gi;
  let last = 0;
  for (const match of text.matchAll(fence)) {
    const idx = match.index ?? 0;
    const leading = match[0].startsWith('\n') ? 1 : 0;
    const start = idx + leading;
    if (start > last) {
      const before = text.slice(last, start).replace(/\n$/, '');
      if (before) blocks.push(...proseBlocks(before, 'b' + blocks.length + '-'));
    }
    blocks.push(
      <pre key={'c' + blocks.length} className="proseCode">
        <code>{match[2]}</code>
      </pre>,
    );
    last = idx + match[0].length;
    if (text[last] === '\n') last++;
  }
  if (last < text.length) {
    const tail = text.slice(last);
    if (tail) blocks.push(...proseBlocks(tail, 't' + blocks.length + '-'));
  }
  return blocks;
}
