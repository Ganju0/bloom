// BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/darkroom-browser.mjs
// Use the actual frame bridges with a disposable parent and no server or provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { canvasBridge } from '../server/canvas.mjs';
import { viewerBridge } from '../server/vault-chat.mjs';

const files = new URL('../docs/examples/darkroom/', import.meta.url);
const read = name => readFileSync(new URL(name, files), 'utf8');
const html = read('index.html');
const engines = { chromium, firefox, webkit };
const shots = process.env.DARKROOM_SHOTS;
const sizes = [[320,568], [360,780], [390,844], [768,1024], [840,680], [1280,760], [1920,1080]];

for (const name of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(name + ' Darkroom edits, independent tasks, shared subjects and private collection', { timeout: 65000 }, async t => {
    const browser = await engines[name].launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(4500);
    let bridge = '';
    const base = 'https://darkroom.invalid/';
    await page.route('**/*', route => {
      const path = route.request().url().slice(base.length);
      if (!path) return route.fulfill({
        contentType: 'text/html', body: '<style>body{margin:0}iframe{width:100%;height:100%;border:0;position:absolute}</style><iframe sandbox="allow-scripts" title="Darkroom"></iframe>'
      });
      if (path === 'app.js' || path === 'styles.css') return route.fulfill({
        contentType: path === 'app.js' ? 'application/javascript' : 'text/css', body: read(path)
      });
      if (path === 'index.html') return route.fulfill({
        contentType: 'text/html',
        headers: {'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' https://darkroom.invalid/; style-src https://darkroom.invalid/"},
        body: bridge + html
      });
      errors.push('Unexpected request ' + path);
      return route.abort();
    });
    const open = async (state, preview = false) => {
      bridge = preview ? '' : canvasBridge(JSON.stringify(state), null, null) + viewerBridge(1);
      await page.goto(base);
      await page.evaluate(() => {
        window.tasks = [];
        addEventListener('message', event => {
          if (event.source !== document.querySelector('iframe').contentWindow) return;
          const data = event.data;
          if (data.type === 'bloom:save') window.saved = data.state;
          if (data.type === 'bloom:actions') window.actions = data.actions;
          if (data.type === 'bloom:viewer') {
            window.viewer = event.ports[0];
            viewer.onmessage = ({data}) => tasks.push(data);
          }
        });
        document.querySelector('iframe').src = 'index.html';
      });
      await page.frameLocator('iframe').locator('body[data-preset]').waitFor();
      if (!preview) await page.waitForFunction(() => window.viewer && window.actions?.length === 2);
    };
    const frame = page.frameLocator('iframe');
    const get = selector => frame.locator(selector);
    const tap = selector => get(selector).tap();
    const value = selector => get(selector).inputValue();
    const deliver = data => page.evaluate(data => viewer.postMessage(data), data);
    const action = (action, args) => page.evaluate(({action, args}) => new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = e => { port1.close(); resolve(e.data); };
      document.querySelector('iframe').contentWindow.postMessage({ type:'bloom:action', action, args }, '*', [port2]);
    }), {action, args});
    const checkLayout = async state => {
      if (shots) mkdirSync(shots, { recursive: true });
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const issues = await get('body').evaluate(body => {
          const faults = [];
          if (document.documentElement.scrollWidth > innerWidth) faults.push('Horizontal scroll');
          for (const el of body.querySelectorAll('button,textarea')) {
            if (!el.getClientRects().length) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width < 44 || rect.height < 44 || rect.left < -1 || rect.right > innerWidth + 1)
              faults.push([el.id || el.innerText, rect.width, rect.height, rect.left]);
          }
          return faults;
        });
        assert.deepEqual(issues, [], state + ' at ' + width + ' px ' + JSON.stringify(issues));
        if (shots) await page.screenshot({ path: join(shots, name + '-' + state + '-' + width + '.png') });
      }
      await page.setViewportSize({ width: 390, height: 844 });
    };

    await open();
    await checkLayout('compose');
    await page.setViewportSize({ width: 320, height: 270 });
    await get('#prompt').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.ok(await get('#save').evaluate(button => {
      const rect = button.getBoundingClientRect();
      return document.activeElement === button && rect.bottom <= innerHeight && rect.top >= 0;
    }), 'Tab reaches Save in a short phone window');
    await page.setViewportSize({ width:390, height:844 });
    await tap('#collection');
    await get('dialog[open]').waitFor();
    await checkLayout('empty');
    await page.keyboard.press('Escape');
    await get('dialog').waitFor({state:'hidden'});
    await get('#subject').fill('');
    assert.equal(await get('#save').isDisabled(), true);
    await get('#subject').fill('Private collection sample');
    await tap('button[data-preset=Nocturne]');
    await tap('[data-frame=Detail]');
    assert.match(await value('#prompt'), /^Private collection sample.*close-up.*teal/);
    await tap('#save');
    await tap('#save');
    assert.equal(await get('#count').innerText(), '1');
    await tap('#collection');
    await checkLayout('collection');
    await tap('.entry button:last-child');
    await tap('#restore');
    await tap('#close');

    for (const [verb, args] of [
      ['setSubject', {subject: ' '}],
      ['setSubject', {subject: 'a'.repeat(601)}],
      ['setSubject', {subject: 'Lost', other: 'value'}],
      ['setPreset', {preset: 'constructor'}],
      ['refine', {}]
    ]) assert.equal((await action(verb, args)).ok, false);
    const response = await action('setSubject', {subject:'Clockwork owl'});
    assert.deepEqual(response.selection, {subject:'Clockwork owl', preset:'Nocturne', framing:'Detail'});
    assert.deepEqual(response.value, response.selection);
    assert.equal((await action('setPreset', {preset:'Silver'})).value.preset, 'Silver');
    assert.match(await value('#prompt'), /^Clockwork owl.*silver gelatin/);
    const subject = 'Tideglass Blade — Silver and <i>glass</i>';
    await deliver({type:'links', values:{subject}});
    await get('#use-link').waitFor();
    assert.equal(await get('#incoming').innerText(), subject);
    assert.equal(await value('#subject'), 'Clockwork owl');
    await checkLayout('linked');
    await tap('#use-link');
    assert.equal(await value('#subject'), subject);
    await deliver({type:'links', values:{}});
    await get('#link').waitFor({state:'hidden'});
    assert.equal(await value('#subject'), subject);
    assert.deepEqual(await page.evaluate(()=>tasks), []);
    const original = await value('#prompt');
    await tap('#refine');
    await page.waitForFunction(()=>tasks.length === 1);
    const [task] = await page.evaluate(()=>tasks);
    assert.equal(task.type, 'task');
    assert.ok(task.text.endsWith(original));
    assert.doesNotMatch(task.text, /Private collection sample/);
    const manual = 'My hand-edited version';
    await get('#prompt').fill(manual);
    await action('setPreset', {preset:'Daybreak'});
    assert.equal(await value('#prompt'), manual);
    await deliver({type:'task', status:'running', text:'unfinished'});
    const answer = 'An iridescent <blade> rising above the tide.';
    await deliver({type:'task', status:'done', text:answer});
    await get('#result').waitFor();
    assert.equal(await value('#result'), answer);
    assert.equal(await value('#prompt'), manual);
    await page.waitForFunction(answer=>window.saved?.result === answer, answer);
    await get('#apply').scrollIntoViewIfNeeded();
    await checkLayout('suggestion');
    const saved = await page.evaluate(()=>window.saved);
    assert.equal(saved.collection.length, 1);
    await open(saved);
    assert.equal(await value('#prompt'), manual);
    assert.equal(await value('#result'), answer);
    await tap('#apply');
    assert.equal(await value('#prompt'), answer);
    await tap('#undo');
    assert.equal(await value('#prompt'), manual);
    await tap('#rebuild');
    assert.match(await value('#prompt'), /Tideglass Blade.*amber/);
    await tap('#collection');
    await tap('.entry button:first-child');
    assert.equal(await value('#subject'), 'Private collection sample');
    assert.match(await value('#prompt'), /close-up.*teal/);
    await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({type:'bloom:clear-selection'}, '*'));
    await get('#prompt').fill('Only the editor sees this');
    await get('#subject').focus();
    assert.equal(await get('body').evaluate(()=>window.bloom.exposed), null);
    await deliver({type:'links', values:{subject:'x'.repeat(600)}});
    await get('#use-link').waitFor();
    await get('#prompt').fill('A'.repeat(4000));
    await deliver({type:'task', status:'done', text:'X'.repeat(4001)});
    await get('#apply:disabled').waitFor();
    await checkLayout('long');
    await tap('#dismiss');
    assert.equal(await get('#result').isVisible(), false);
    for (let index=0; index<5; index++) {
      await get('#prompt').fill(String(index) + '漢'.repeat(3999));
      await tap('#save');
    }
    assert.match(await get('#status').innerText(), /Collection full/);
    const last = await page.evaluate(()=>window.saved);
    assert.ok(Buffer.byteLength(JSON.stringify(last)) < 100000);
    assert.equal(last.collection.at(-1).subject, 'Private collection sample');
    await open(null, true);
    await get('#preview').waitFor();
    assert.equal(await get('#refine').isVisible(), false);
    await tap('#save');
    assert.equal(await get('#count').innerText(), '1');
    assert.deepEqual(errors, []);
  });
}
