import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const escape = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function prReport(folder) {
  const read = (name) => readFileSync(join(folder, name), 'utf8');
  const pulls = JSON.parse(read('open.json'));
  const issues = existsSync(join(folder, 'issues.json')) ? JSON.parse(read('issues.json')) : null;
  const issueSummary = issues ? `<details open><summary>Open issues · ${issues.length}</summary>
    <ul>${issues.map(issue => '<li>#' + escape(issue.number) + ' · ' + escape(issue.title) + '</li>').join('')}</ul>
    </details>` : '<p>Issue list unavailable for this fetch.</p>';
  const paths = new Map();
  const sections = pulls.map((pr) => {
    const n = pr.number;
    if (!Number.isSafeInteger(n)) throw Error('Expected a pull request number.');
    for (const path of read(n + '.paths')
      .split('\0')
      .filter(Boolean)) {
      if (!paths.has(path)) paths.set(path, []);
      paths.get(path).push('#' + n);
    }
    const stat = read(n + '.stat').trim();
    return `<section>
    <small>#${n} · ${pr.draft ? 'Draft' : 'Open'} · ${escape(pr.author || 'Unknown author')}</small>
    <h2>${escape(pr.title)}</h2>
    <p>${escape(pr.head)} → ${escape(pr.base)} · <code>${escape(pr.head_sha.slice(0, 8))}</code></p>
    <strong>${escape(stat.split('\n').at(-1) || 'No file changes')}</strong>
    ${pr.body ? '<details><summary>Author’s description</summary><p class="body">' + escape(pr.body) + '</p></details>' : ''}
    <details><summary>Changed files</summary><pre>${escape(stat)}</pre></details>
    </section>`;
  });
  const shared = [...paths].filter(([, refs]) => refs.length > 1);
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Bloom · Pull requests</title><style>
  body{margin:auto;padding:20px;max-width:68ch;font:16px/1.5 system-ui;color:#f3f5fc;background:#1c2430;overflow-wrap:anywhere}
  h1,h2{font-size:1.5rem;line-height:1.2;margin:8px 0}h2{font-size:1.2rem}
  small,summary{color:#a6d9bf}section{border-top:1px solid #ffffff30;padding:20px 0}
  summary{cursor:pointer;padding:10px 0}pre,.body{white-space:pre-wrap}ul{padding-left:20px}
  </style><body><small>Automated summary · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC</small>
  <h1>${pulls.length} open pull request${pulls.length === 1 ? '' : 's'}</h1>
  ${issueSummary}
  <p>${shared.length ? 'Several requests touch the same files. Review those changes together before deciding merge order.' : 'No overlapping file paths in this snapshot.'} Merge conflicts and behavior still need review.</p>
  ${
    shared.length
      ? '<details open><summary>Shared paths · ' +
        shared.length +
        '</summary><ul>' +
        shared
          .map(
            ([path, refs]) =>
              '<li><code>' + escape(path) + '</code> · ' + refs.join(', ') + '</li>',
          )
          .join('') +
        '</ul></details>'
      : ''
  }
  ${sections.join('')}</body></html>`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const folder = process.argv[2];
  const html = prReport(folder);
  mkdirSync('data/plan-documents', { recursive: true, mode: 0o700 });
  const target = 'data/plan-documents/Pull requests.html';
  writeFileSync(join(folder, 'summary.html'), html, { mode: 0o600 });
  renameSync(join(folder, 'summary.html'), target);
  console.log('Project Plan → Pull requests.html');
}
