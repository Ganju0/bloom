// STYLE_GALLERY=/tmp/looks node tests/shell-styles-browser.mjs
// node scripts/style-gallery.mjs /tmp/looks
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { themeLibrary } from '../server/theme-library.mjs';
import { desktopMaterials } from '../server/desktop-surfaces.mjs';

const root = process.argv[2];
if (!root) throw Error('Pass the screenshot directory from STYLE_GALLERY.');
const escape = str => str.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const title = name => name[0].toUpperCase()+name.slice(1);
const sections = {
  glass:'Frosted panels let the landscape show through. Glass takes its starting colors from your artwork.',
  matte:'Solid surfaces keep text steady against a busy scene. Compare Graphite and Race Day for two different takes on contrast.',
  paper:'Light sheets with dark type. Try Spellbook for warm double rules, Mint Ledger for graph paper or Pop Art for bold color.',
  terminal:'A dark workspace with monospaced type and square corners. The basic version starts green. Amber CRT adds scan lines to the bars.'
};
const sources = desktopMaterials.map(id=>({id,name:title(id),material:id}));
const jpg = name => 'data:image/jpeg;base64,'+readFileSync(join(root,name+'.jpg')).toString('base64');
const card = t => `<article id="${t.id}">
<h3>${escape(t.name)}${t.css?'<span class="dot" style="background:'+t.accent+'"></span>':'<small>Base</small>'}</h3>
<div class="pair"><img alt="${escape(t.name)} on a laptop with Chat and Notes" width="717" height="448" src="${jpg(t.id+'-wide')}">
<img alt="${escape(t.name)} with the phone chat sheet" width="253" height="549" src="${jpg(t.id+'-phone')}"></div>
${t.css?`<details><summary>Colors and editable CSS</summary>
<p>Accent <code>${t.accent}</code> · Window <code>${t.surface}</code> · Menu <code>${t.popup}</code></p>
<pre>${escape(t.css)}</pre></details>`:''}
</article>`;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Desktop styles · Bloom B</title>
<style>
*{box-sizing:border-box}html{background:#111816;color:#f6f6ee;font:16px/1.55 system-ui,sans-serif;color-scheme:dark}
body{max-width:1480px;padding:clamp(14px,3vw,38px);margin:auto}
h1,h2{font:normal clamp(36px,6vw,68px)/1.06 Georgia,serif;letter-spacing:-.03em;margin:0}
h2{font-size:clamp(30px,4vw,48px);margin-top:44px}
h3{font-size:17px;margin:0 0 10px;display:flex;align-items:center;justify-content:space-between;gap:12px;font-weight:580}
p{max-width:66ch;color:#cbdad1;margin:.65em 0 1.1em}strong{font-weight:620;color:#fff}
small,.kicker{color:#aeddbc;font-size:12px;font-weight:620;letter-spacing:.1em;text-transform:uppercase}
nav{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:18px 0}
nav a,label{border-radius:24px;border:1px solid #465c51;text-decoration:none;padding:9px 14px;color:#e0f8e8;cursor:pointer}
a{color:#b3e8c8}a:hover,summary:hover,label:hover{color:#fff;background:#33473c}
section{scroll-margin-top:12px}section>a{display:inline-block;margin-top:18px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:30px 22px;align-items:start;margin-top:24px}
article{min-width:0;border-top:1px solid #354a41;padding-top:14px}
.dot{width:14px;height:14px;border:1px solid #fff4;border-radius:50%}
.pair{display:grid;grid-template-columns:minmax(0,3.45fr) minmax(0,1fr);gap:8px;align-items:center}
img{width:100%;height:auto;display:block;border-radius:6px}
details{border-bottom:1px solid #354a41;background:#19231f;padding:0 12px;border-radius:8px;margin:12px 0 0}
summary{cursor:pointer;font-size:14px;color:#c4dfcc;padding:11px 0}
details p,pre{font-size:14px;overflow-wrap:anywhere}pre{white-space:pre-wrap;line-height:1.55}
fieldset{border:none;padding:0;margin:20px 0 0;display:flex;gap:8px;flex-wrap:wrap;min-width:0}
label{display:flex;gap:6px;align-items:center;font-size:14px}input{accent-color:#99d8ae;margin:0}label:has(:checked){background:#2a4336}
.tour{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(204px,100%),1fr));gap:16px;max-width:840px}.tour figure{margin:0}.tour img{max-width:296px}.tour figcaption{margin-top:6px}
body:has(#laptop:checked) .pair img:last-child,body:has(#phone:checked) .pair img:first-child{display:none}
body:has(#laptop:checked) .pair,body:has(#phone:checked) .pair{display:block}
body:has(#phone:checked) .grid{grid-template-columns:repeat(auto-fit,minmax(min(196px,100%),1fr))}
body:has(#phone:checked) img{max-width:305px;margin:auto}
@media(max-width:1060px){.grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:560px){nav a,label{padding:9px 7px;font-size:14px}fieldset{gap:4px}.pair{gap:4px}body:has(#phone:checked) .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 10px}h3{font-size:15px;overflow-wrap:anywhere}.dot{display:none}details{padding:0 8px}summary{font-size:13px}}
@media(max-width:380px){body:has(#phone:checked) .grid{grid-template-columns:minmax(0,1fr)}}
</style></head>
<body id="top">
<p class="kicker">Bloom B · Style library</p>
<h1>One room, ${sources.length+themeLibrary.length} looks</h1>
<p>Open <strong>Themes</strong> from Recents or Apps. Search the library by name or choose a base style.</p>
<nav aria-label="Styles">${sources.map(t=>'<a href="#family-'+t.id+'">'+t.name+'</a>').join('')}</nav>
<details><summary>Inside the Themes app</summary>
<p>Use <strong>This chat</strong> to try a design in one conversation, or <strong>Room default</strong> for the room. Library applies the look as soon as you select it. Customize starts with the taskbar. Saved holds your reusable desktops and history.</p>
<div class="tour">${['theme','customize','saved'].map((name,i)=>'<figure><img alt="'+['Library','Customize','Saved'][i]+' in Themes" src="'+jpg('app-'+name)+'"><figcaption>'+['Library','Customize','Saved'][i]+'</figcaption></figure>').join('')}</div>
<p>On a laptop, keep Themes open alongside Chat while you make changes.</p>
<img alt="Themes beside Chat" style="max-width:840px" src="${jpg('app-app-wide')}">
</details>
<details><summary>Have Sakura change one part</summary>
<p>In a room with a live model and Desktop styling enabled, try this in two messages.</p>
<p>“Use Spellbook in this chat. Keep the wallpaper and windows.”</p>
<p>“Read the current theme CSS. Keep it and give the taskbar a deep green background with ivory text and icons. Save the result as Night Library.”</p>
<p>Use <strong>Themes → Saved → Style only</strong> to bring back the look. Use <strong>Desktop history → Undo</strong> for a recent change. Changing CSS leaves the contents of installed apps and HTML scenes under their own design.</p>
</details>
<fieldset aria-label="Compare screenshots"><label><input name="view" id="both" type="radio" checked>Both</label><label><input name="view" id="laptop" type="radio">Laptop</label><label><input name="view" id="phone" type="radio">Phone</label></fieldset>
${sources.map(t=>`<section id="family-${t.id}"><h2>${t.name}</h2><p>${sections[t.id]}</p>
<div class="grid">${[t,...themeLibrary.filter(item=>item.material===t.id)].map(card).join('\n')}</div>
<a href="#top">Back to styles ↑</a></section>`).join('\n')}
<p>Each design shows the same conversation and wallpaper. Captured in Chromium with a sample conversation at 390 × 844 and 1280 × 800. Images are scaled for this guide. Real devices can render fonts and blur differently.</p>
</body></html>`;
if(Buffer.byteLength(html)>2*1024*1024)throw Error('Gallery exceeds the Project Plan document limit.');
writeFileSync('public/desktop-styles.html',html);
