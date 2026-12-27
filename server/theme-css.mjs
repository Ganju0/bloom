// A stable set of parts for authors. User text is never a browser selector.
// The same reader validates stored themes, model patches and the live preview.
const parts = {
  taskbar:'nav', pins:'nav .pins', clock:'nav time', launcher:'.bLauncher',
  home:'.homegrid', shortcut:'.appgrid .shortcut', icon:':is(.badge,.glyph)', tray:'nav > button',
  window:'.window', titlebar:'.window > header', title:'.window > header strong',
  panel:'.window > .interior', menu:'.shade .pop', heading:':is(h1,h2,h3,h4)',
  chat:'.chat:not(.compact)', dialogue:'.chat.compact', speaker:'.bWho',
  header:'.bChatHead', tabs:'.tabs', tab:'.tab', studio:'.bStudio',
  message:'.chat .stream :is(article.card,article.bubble .body)',
  user:'.chat .stream :is(article.user.card,article.user.bubble .body)',
  assistant:'.chat .stream :is(article.card:not(.user),article.bubble:not(.user) .body)',
  prose:':is(.prose,.compactReplyBody)', composer:'.composer', send:'.bSend',
  button:'button', primary:'button.primary', field:':is(input:not([type=range], [type=checkbox]),textarea,select)',
  label:'label', link:'a', row:'.row', badge:'.badge', status:'.bInputMeta', divider:'hr',
  active:':is([aria-pressed=true],[aria-selected=true],[data-active=true])',
  running:'nav .running', app:'.window[data-surface=app]',
};
const paints = new Set(('background background-color background-image background-size background-position '+
  'background-repeat color border-radius box-shadow text-shadow font-family font-style font-weight '+
  'letter-spacing text-transform text-decoration text-decoration-color accent-color caret-color backdrop-filter').split(' '));
const border=/^border(?:-(?:top|right|bottom|left))?(?:-(?:width|style|color))?$/;
const functions = new Set(['linear-gradient','radial-gradient','conic-gradient','repeating-linear-gradient',
  'repeating-radial-gradient','repeating-conic-gradient','rgb','rgba','hsl','hsla','oklch','color-mix','var','blur']);
const invalid = message => { throw Error(message); };

export const themeCSSGuide = 'Write flat CSS in style.css (16 KiB). Replaces current rules, empty string clears. '+
  'Parts: '+Object.keys(parts).map(k=>'.'+k).join(' ')+'. Use .phone or .desktop prefix, comma lists, descendants, :hover or :focus-visible. '+
  'Paint, gradients, borders up to 4px, radius, shadows, backdrop-filter blur, font family/weight, letter spacing and text styles. '+
  'Use --b-accent, --b-text or --b-solid with var(). No links, content, layout, imports or scripts. '+
  'An individual surface override wins on that part. Use style.surfaces to reset that part to null to follow the design. '+
  'For title bars use .titlebar, .header together and set color on both for text and icons. '+
  'Example: .taskbar {background:#171624;color:#f9e7af} .titlebar {color:#f9e7af;background:linear-gradient(90deg,#322841,#121228);font-family:Georgia,serif} .taskbar button:hover {color:gold}';

function selector(raw) {
  const words=raw.trim().split(/\s+/);
  let root='main.bloomB';
  if(words[0]==='.phone'||words[0]==='.desktop') root+=words.shift();
  if(!words.length||words.length>4) invalid('Choose up to four desktop parts per selector.');
  let previous='',last='';
  for(const word of words){
    const m=/^\.?([a-z]+)(:(?:hover|focus-visible|active|disabled|focus-within))?$/.exec(word);
    if(!m || !Object.hasOwn(parts,m[1])) invalid('Unknown desktop part '+word.slice(0,60)+'. Use .taskbar, .titlebar, .window or another part in the theme guide.');
    last=m[1];
    let part=parts[last];
    // Expand descendants relative to their parent. .window .titlebar .title
    // and .title must reach the same text even with an intervening :hover.
    if (previous && part.startsWith(parts[previous]+' ')) part=part.slice(parts[previous].length+1);
    if (previous==='header' && (last==='heading'||last==='title')) part='.bWho strong';
    if (previous==='chat' && part.startsWith('.chat ')) part=part.slice(6);
    root+=' '+part+(m[2]||'');
    previous=last;
  }
  // Keep the style editor and emergency controls outside the stylesheet.
  // Match an explicit surface as a unit, so a light taskbar selected in a
  // terminal theme keeps dark controls and the values in Customize stay live.
  const guard=':not(.stop,.stop *,.themeRescue,.themeRescue *,.themesApp,.themesApp *,'+
    '[data-own-style],[data-own-style] *,[data-own-composer] .composer,[data-own-composer] .composer *,'+
    '[data-dialogue-custom] .chat.compact,[data-dialogue-custom] .chat.compact *,'+
    '[data-own-popup] .shade .pop,[data-own-popup] .shade .pop *)';
  const bar=['header','titlebar','taskbar','pins','tray','speaker'].includes(last);
  return {target:root+guard, text:bar ? root+' :is(button,strong,span,svg,time,small)'+guard : null};
}

function rule(input) {
  const split=input.indexOf(':');
  const key=input.slice(0,split).trim().toLowerCase();
  const value=input.slice(split+1).trim();
  if(split<1||!paints.has(key)&&!border.test(key))
    invalid('Use a paint, border or type property instead of '+key.slice(0,36)+'.');
  if(!value || value.length>1024 || /[^a-z0-9# (),.%+\-/'"]/i.test(value))
    invalid('Check '+key+'. Use plain CSS values without URLs, escapes or !important.');
  if(/['"]/.test(value) && (key!=='font-family'||!/^[a-z\d ,"'-]+$/i.test(value)))
    invalid('Use quotes only around font names.');
  if ((value.match(/['"]/g)?.length||0)%2 || /['"][^'"]*["'][a-z0-9]/i.test(value))
    invalid('Check font name quotes.');
  const opens=value.match(/\(/g)?.length || 0;
  const calls=[...value.matchAll(/([a-z-]+)\s*\(/gi)];
  if(calls.length!==opens || calls.some(m=>!functions.has(m[1].toLowerCase())))
    invalid('Unsupported function in '+key+'. Use colors or gradients.');
  if(calls.filter(m=>m[1].endsWith('gradient')).length>6) invalid('Use at most six gradient layers.');
  let depth=0, lengths='';
  for (const c of value) {
    if(!depth) lengths+=c;
    if(c==='(') depth++;
    if(c===')') depth--;
    if(depth<0||depth>6)invalid('Check parentheses in '+key+'.');
  }
  if(depth!==0)invalid('Check parentheses in '+key+'.');
  if(/\bvar\s*\(/i.test(value) && /\bvar\s*\(/i.test(value.replace(/var\(\s*--b-(?:accent|line|text|muted|deep|solid)\s*\)/g,'')))
    invalid('Use a room color variable such as var(--b-accent).');
  // Check lengths outside color functions, including exponent notation.
  if(border.test(key)||key.endsWith('shadow')){
    const limit=border.test(key)?4:48;
    if(/\bthick\b/i.test(lengths)) invalid('Use a border width between 0 and 4px.');
    for(const m of lengths.replace(/#[a-f\d]+/gi,'').matchAll(/([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)([a-z%]*)/gi)){
      const n=Number(m[1]);
      if(Math.abs(n)>limit || (n!==0 && m[2].toLowerCase()!=='px') || (border.test(key)&&n<0))
        invalid(border.test(key)?'Use a border width between 0 and 4px.':'Use shadow lengths up to 48px.');
    }
  }
  if(key==='letter-spacing' && !/^(normal|0|[0-3]px|0?\.\d{1,2}px)$/.test(value))
    invalid('Use letter spacing from 0 to 3px.');
  if(key==='backdrop-filter' && !/^(none|blur\((?:[0-9]|[1-3][0-9]|4[0-2])px\))$/.test(value))
    invalid('Choose none or blur from 0 to 42px.');
  return key+':'+value+'!important;';
}

export function compileThemeCSS(text) {
  if(typeof text!=='string'||text.length>16384||new TextEncoder().encode(text).length>16384)
    invalid('Keep theme CSS under 16 KiB.');
  // Strip comments before checking syntax. Never insert the input verbatim.
  const clean=text.replace(/\/\*[\s\S]*?\*\//g,'').trim();
  let css='',count=0,pos=0;
  const syntax=/([^{}]+)\{([^{}]+)\}\s*/y;
  while(pos<clean.length){
    syntax.lastIndex=pos;
    const block=syntax.exec(clean);
    if(!block)invalid('Use flat CSS rules. Check for a missing brace or nested selector.');
    pos=syntax.lastIndex;
    const selectors=block[1].split(',').map(selector);
    const declarations=block[2].split(';').filter(p=>p.trim()).map(rule);
    count+=selectors.length;
    if(count>128||declarations.length>48||!declarations.length)invalid('Use 1–48 properties per block and up to 128 selectors.');
    css+=selectors.map(s=>s.target).join(',')+'{'+declarations.join('')+'}\n';
    // Buttons and badges carry their own native colors. A bar recolor should
    // reach those labels without repainting button backgrounds or Stop.
    const text=selectors.map(s=>s.text).filter(Boolean);
    const ink=declarations.filter(d=>/^(color|font-family|font-weight|font-style|text-shadow):/.test(d));
    if (text.length && ink.length) css+=text.join(',')+'{'+ink.join('')+'}\n';
  }
  return css;
}

export function validateThemeCSS(text) {
  compileThemeCSS(text);
  return text.trim();
}
