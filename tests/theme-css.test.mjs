import test from 'node:test';
import assert from 'node:assert/strict';
import { compileThemeCSS, validateThemeCSS } from '../server/theme-css.mjs';
import { themeLibrary } from '../server/theme-library.mjs';
import { desktopMaterials } from '../server/desktop-surfaces.mjs';

test('every design is editable with the same rules as an owner or character design', () => {
  assert.equal(new Set(themeLibrary.map(t=>t.id)).size,themeLibrary.length);
  assert.equal(new Set(themeLibrary.map(t=>t.css)).size,themeLibrary.length);
  for(const material of desktopMaterials) assert.ok(themeLibrary.filter(t=>t.material===material).length>=9);
  for(const t of themeLibrary){
    assert.equal(validateThemeCSS(t.css),t.css);
    assert.match(compileThemeCSS(t.css),/main\.bloomB nav/);
    assert.match(compileThemeCSS(t.css),/main\.bloomB \.window > header/);
    for(const c of [t.surface,t.popup,t.accent]) assert.match(c,/^#[\da-f]{6}$/i);
  }
});

test('scope and descendant aliases address real bars and skip recovery controls',()=>{
  const css=compileThemeCSS(`
    /* folded away */ .desktop .taskbar .pins .button:hover { color:var(--b-accent) }
    .phone .window .titlebar .title, .titlebar .title { border:1px solid rgb(1 2 3 / 50%);font-family:"Source Serif", serif }
    .header, .taskbar {color: #eaffe2; background:linear-gradient(90deg,#234030,#253032)}
  `);
  assert.match(css,/main\.bloomB\.desktop nav \.pins button:hover/);
  assert.match(css,/main\.bloomB\.phone \.window > header strong/);
  assert.doesNotMatch(css,/nav nav|\.window \.window|folded away/);
  assert.ok(css.split('{').slice(0,-1).every(line=>line.includes('.themeRescue') && line.includes('.stop')));
  assert.equal(compileThemeCSS(''), '');
});

test('bad selectors, oversized styles, layout rules and outside resources are not emitted',()=>{
  for(const bad of [
    'body {color:red}', '.window:has(input) {color:red}', '.window, * {color:red}',
    '@import "page.css"', '.button {color:red} </style>', '.taskbar {display:none}',
    '.taskbar {position:fixed}', '.taskbar {background:url(https://example.invalid/)}',
    '.field {background-image:image-set("x" 1x)}', '.field {background:var(--secret)}',
    '.icon {background:var(--b-text,url(x))}', '.icon {color: #fff!important}',
    '.button {border:1e99px solid red}', '.taskbar {border:5px solid red}',
    '.field {box-shadow:0 0 1000px red}', '.window {backdrop-filter:blur(80px)}',
    '.button {color:rgb(1 2 3}', '.menu {color: red /* }', '.menu {color: red} .chat {}',
    '.clock {color:red}'.repeat(129), '/*'+'é'.repeat(8191)+'*/'
  ]) assert.throws(()=>compileThemeCSS(bad),bad.slice(0,55));
});
