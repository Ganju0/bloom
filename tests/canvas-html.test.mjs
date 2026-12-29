import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCanvasHtml } from '../server/canvas.mjs';
import { chatReply, visibleReply } from '../server/transcript.mjs';
import { fixture } from './app-fixture.mjs';

const document = '<!-- bloom:app -->\n<!doctype html>\n<html lang="en"><head><title>Story</title></head>\n<body><script>const privateSource=1;</script></body></html>';
const reply = 'Here it is.\n\n'+document+'\n\nTap to start.';

test('an unfenced app between paragraphs preserves the surrounding chat only',()=>{
  assert.equal(extractCanvasHtml(reply), document);
  assert.equal(visibleReply(reply), 'Here it is.\n\n\n\nTap to start.');
  const partial = reply.slice(0,reply.indexOf('</body>'));
  assert.equal(extractCanvasHtml(partial), '');
  assert.equal(visibleReply(partial),'Here it is.');
  assert.equal(extractCanvasHtml('The <html> tag starts a page.'),'');
  assert.equal(visibleReply('The <html> tag starts a page.'),'The <html> tag starts a page.');
  assert.equal(extractCanvasHtml('<p>ordinary markup</p>'),'');
  assert.equal(extractCanvasHtml('A\n<HTML><body>text</body></HTML>\nB'),'<HTML><body>text</body></HTML>');
  assert.equal(extractCanvasHtml('```HTML\r\n<p>inline</p>\r\n```'),'<p>inline</p>\r\n');
  assert.equal(visibleReply('A\n```\n'+document+'\n```\nB'),'A\n\nB');
});

test('Chat joins only the paragraphs around an extracted Canvas', () => {
  const menu = '```html\n<h1>Menu</h1>\n```';
  const before = 'One.\n\n\n\nTwo.';
  const after = 'Three.\n\n\nFour.';
  assert.equal(chatReply(before + '\n\n' + menu + '\n\n' + after), before + '\n\n' + after);
  assert.equal(chatReply(reply), 'Here it is.\n\nTap to start.');
  assert.equal(chatReply('A\n' + menu + '\nB'), 'A\n\nB');
  assert.equal(chatReply('A\r\n \r\n  ' + document + ' \r\n\r\n  - B'), 'A\r\n\r\n  - B');
  assert.equal(chatReply('A\n\n' + menu.slice(0, -3)), 'A');
  assert.equal(chatReply(menu + '\n\nStart.'), 'Start.');
  assert.equal(chatReply('End.\n\n' + menu), 'End.');
  assert.equal(chatReply(before + '\n\n' + after), before + '\n\n' + after);
  const example = '```text\n' + document + '\n```';
  assert.equal(chatReply(example), example);
});

test('an existing raw reply works across preview, saves, library, installation and prompt history',async t=>{
  const f=await fixture(t);
  f.script(()=>({content:reply}));
  await f.send();
  await f.done();
  assert.ok(f.requests[0].messages.some(m=>m.content?.includes('```html\n<!-- bloom:app -->') &&
    m.content.includes('bloom.save({key: value})') && m.content.includes('window.bloom.propose(text)') && m.content.includes('bloom:reply') &&
    m.content.includes('bloom.proposeTask') && m.content.includes('bloom:task') &&
    m.content.includes('bloom.proposeEvent') && m.content.includes('bloom:links')));
  const turn=f.thread().chat.leaf;
  const source={room:f.room,chat:f.chat,turn};
  assert.equal(f.core().canvas(turn).content,reply);
  assert.equal(f.core().canvasDownload(turn).html,document);
  assert.equal(f.core().canvasLibrary(f.room,f.chat).chatCanvases[0].title,'Story');
  await f.act('game',{...source,state:{scene:1}});
  const [app]=f.profileRoom().vaultApps;
  assert.equal(app.sourceTurn,turn);
  assert.equal(app.title,'Story');
  await assert.rejects(f.act('vaultSaveApp',{...source,title:'Story',install:true,reviewedHtml:document}),/Already installed/);
  assert.equal(f.core().vaultApp(app.id, f.room).html,document);
  await f.act('htmlWallpaper',{...source,view:'mobile',reviewedHtml:document});
  assert.equal(Buffer.from(f.core().wallpaper(f.room,'mobile')).toString(),document);
  await f.send({text:'Continue'});
  await f.done();
  const history=f.requests.at(-1).messages.at(-2).content;
  assert.match(history,/Here it is\.[\s\S]*\[Interactive HTML canvas\][\s\S]*Tap to start\./);
  assert.doesNotMatch(history,/privateSource/);
  assert.equal(f.core().canvas(turn).content,reply);
});
