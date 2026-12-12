const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function documentHTML(sections) {
  const groups = [...new Set(sections.map((s) => s.group))];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bloom A · Project plan</title><style>
:root{color-scheme:light dark;--accent:#245874;--ink:#192634;--muted:#526375;--bg:#f6f7f5}
@media(prefers-color-scheme:dark){:root{--accent:#99cef2;--ink:#f1f3f8;--muted:#bcc5d7;--bg:#171a23}}
body{font:16px/1.55 system-ui,sans-serif;margin:auto;padding:4vw;max-width:70ch;background:var(--bg);color:var(--ink)}
small,footer{color:var(--muted);font-size:14px} a,b{color:var(--accent)} a{display:block;padding:5px 0;text-underline-offset:4px}
header,h2{margin-top:2.5em} h1,h2,h3{line-height:1.25} h3{font-size:1.25em;margin:6px 0 12px} section{padding:1.6em 0;border-bottom:1px solid #8886;break-inside:avoid} section:target h3{color:var(--accent)} footer{margin-top:1.25em}
@media print{body{font-size:11pt;--bg:white;--ink:black;--accent:#245874;--muted:#444}footer a{display:none}nav{break-after:page}}
</style></head><body><header id="top"><small>BLOOM A / PROJECT PLAN</small><h1>One workspace, many rooms</h1><p>Read the complete plan here. To leave a comment, open Apps → Project Plan in Bloom A.</p></header>
<nav aria-label="Contents">${groups
    .map(
      (g) =>
        '<h3>' +
        escape(g) +
        '</h3>' +
        sections
          .filter((s) => s.group === g)
          .map((s) => '<a href="#' + s.id + '">' + escape(s.title) + '</a>')
          .join(''),
    )
    .join('')}</nav><main>
${sections
  .map(
    (
      s,
      i,
    ) => `${s.group !== sections[i - 1]?.group ? '<h2>' + escape(s.group) + '</h2>' : ''}<section id="${s.id}"><small>${i + 1} / ${sections.length} · ${escape(s.status)}</small>
<h3>${escape(s.title)}</h3><p>${escape(s.goal)}</p><p><b>Today</b> · ${escape(s.today)}</p><p><b>Next</b> · ${escape(s.next)}</p><footer>${escape(s.source)}<a href="#top">Contents ↑</a></footer></section>`,
  )
  .join('\n')}
</main></body></html>`;
}
