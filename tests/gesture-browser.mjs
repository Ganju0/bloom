// BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/gesture-browser.mjs
// Exercise native event dispatch and the private port with opaque origins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';
import { canvasBridge } from '../server/canvas.mjs';

const host = transformSync(readFileSync(new URL('../src/gesture.ts', import.meta.url), 'utf8'),
  {loader:'ts', format:'iife', globalName:'gesture'}).code;
const body = canvasBridge(null, null, null) + `
<button id="play">Move</button><button id="multi">All listeners</button>
<button id="empty">No move</button><button id="delay">Timer</button>
<script>
const play = document.querySelector('#play'), multi = document.querySelector('#multi');
const attempts = [];
function request(value) { attempts.push([value, bloom.interact(value)]) }
play.onclick = () => {
  request('  e4  ');
  request('duplicate');
  bloom.save({move:'e4'});
  bloom.expose({move:'e4'});
};
for(const type of ['keydown','keyup','pointerup','click']) multi.addEventListener(type, () => request(type));
document.querySelector('#empty').onclick = () => {
  request('  ');request(' '.repeat(240)+'x');request({});request('x'.repeat(240));
};
document.querySelector('#delay').onclick = () => setTimeout(() => request('timer'), 0);
bloom.action('move', 'Reply', () => bloom.interact('echo'));
request('script');
window.onload = () => request('load');
multi.click();
multi.dispatchEvent(new PointerEvent('pointerup'));
multi.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
parent.postMessage({type:'bloom:interact',text:'forged'}, '*');
const {port1, port2} = new MessageChannel();
parent.postMessage({type:'bloom:gesture'}, '*', [port2]);
port1.postMessage('second port');
</script>`;

for (const name of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(name+' one app interaction per player move', {timeout:30000}, async t => {
    const browser = await ({chromium,firefox,webkit})[name].launch();
    t.after(() => browser.close());
    const page = await browser.newPage({hasTouch:true,viewport:{width:360,height:780}});
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => route.fulfill({contentType:'text/html',
      body: route.request().url().endsWith('/app') ? body : '<!doctype html><body></body>'}));
    await page.goto('https://gesture.test/');
    await page.addScriptTag({content:host});
    const mount = () => page.evaluate(() => {
      document.querySelector('iframe')?.remove();
      window.events = [];
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox','allow-scripts');
      document.body.appendChild(frame);
      window.unbind = gesture.bindGesture(frame, value => events.push(value));
      frame.src = '/app';
    });
    await page.evaluate(() => addEventListener('message', ({data}) => {
      if (data.type === 'bloom:save' || data.type === 'bloom:expose') events.push(data.type);
    }));
    const button = id => page.frameLocator('iframe').locator('#'+id);
    const read = () => page.evaluate(() => events);
    const wait = count => page.waitForFunction(n => events.length >= n, count);
    await mount();
    await button('play').waitFor();
    await button('delay').tap();
    await page.waitForTimeout(100);
    const initial = await button('play').evaluate(() => attempts);
    assert.ok(initial.some(([name]) => name === 'timer'));
    assert.ok(initial.every(([,accepted]) => accepted === false), JSON.stringify(initial));
    assert.deepEqual(await read(), []);
    await button('play').tap();
    await wait(3);
    assert.deepEqual(await read(), ['bloom:save','bloom:expose','e4']);
    const result = await page.evaluate(() => new Promise(resolve => {
      const {port1,port2} = new MessageChannel();
      port1.onmessage = e => resolve(e.data);
      document.querySelector('iframe').contentWindow.postMessage(
        {type:'bloom:action',action:'move',args:{}}, '*', [port2]);
    }));
    assert.equal(result.value,false);
    await button('multi').tap();
    await button('multi').press('Enter');
    await button('multi').press('Space');
    await button('multi').press('a');
    await button('empty').click();
    await wait(7);
    assert.deepEqual((await read()).slice(3), ['pointerup','keydown','keydown','x'.repeat(240)]);

    // Mutating a public DOM getter must never extend an unused gesture.
    await button('delay').evaluate(() => Object.defineProperty(Event.prototype, 'eventPhase', {get:()=>2}));
    await button('delay').tap();
    await page.waitForTimeout(100);
    assert.equal((await read()).length,7);
    await page.evaluate(() => unbind());
    await button('multi').tap();
    await page.waitForTimeout(100);
    assert.equal((await read()).length,7);
    await mount();
    await button('play').press('Enter');
    await wait(3);
    assert.deepEqual(await read(), ['bloom:save','bloom:expose','e4']);
    assert.deepEqual(errors,[]);
  });
}
