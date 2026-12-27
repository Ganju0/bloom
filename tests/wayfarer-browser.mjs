// BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/wayfarer-browser.mjs
// Run the example with Bloom's frame bridges and a local in-memory parent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { canvasBridge } from '../server/canvas.mjs';
import { viewerBridge } from '../server/vault-chat.mjs';

const read = path => readFileSync(new URL('../docs/examples/wayfarer/' + path, import.meta.url), 'utf8');
const sizes = [[320,568],[360,780],[390,844],[500,340],[720,400],[768,900],[940,690],[1280,800],[1920,1080]];
const out = process.env.WAYFARER_SHOTS;
const engines = { chromium, firefox, webkit };

for (const engine of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(engine + ' Wayfarer inventory in a sandbox', {timeout:70000}, async t => {
    const browser = await engines[engine].launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const base = 'https://wayfarer.invalid/';
    let bridge = '';
    await page.route('**/*', route => {
      const path = route.request().url().slice(base.length);
      if (!path) return route.fulfill({contentType:'text/html',body:
        '<style>iframe{position:fixed;inset:0;width:100%;height:100%;border:none}</style><iframe sandbox="allow-scripts"></iframe>'});
      if (path === 'index.html') return route.fulfill({contentType:'text/html',body:bridge + read(path),
        headers:{'Content-Security-Policy':"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' " + base + "; style-src " + base}});
      if (['app.js','styles.css'].includes(path)) return route.fulfill({
        contentType:path === 'app.js' ? 'application/javascript' : 'text/css', body:read(path)});
      errors.push('Unrecognized request ' + path);
      return route.abort();
    });

    const frame = page.frameLocator('iframe');
    const get = selector => frame.locator(selector);
    const tap = selector => get(selector).tap();
    const published = () => get('body').evaluate(() => window.bloom.exposed);
    const state = () => get('body').evaluate(() => window.bloom.state);
    const action = (action,args) => page.evaluate(({action,args}) => new Promise(resolve => {
      const {port1,port2} = new MessageChannel();
      port1.onmessage = e => { port1.close(); resolve(e.data); };
      document.querySelector('iframe').contentWindow.postMessage({type:'bloom:action',action,args},'*',[port2]);
    }),{action,args});
    async function open(saved,standalone = false) {
      bridge = standalone ? '' : canvasBridge(JSON.stringify(saved),null,null) + viewerBridge(1);
      await page.goto(base);
      await page.evaluate(() => {
        window.proposals = [];
        window.saves = [];
        const frame = document.querySelector('iframe');
        addEventListener('message',event => {
          if (event.source !== frame.contentWindow) return;
          if (event.data.type === 'bloom:save') window.saves.push(event.data.state);
          if (event.data.type === 'bloom:viewer') {
            window.viewer = event.ports[0];
            window.viewer.onmessage = e => window.proposals.push(e.data);
          }
        });
        frame.src = 'index.html';
      });
      await get('#itemName:not(:empty),#empty:not(:empty),#problem:not(:empty)').first().waitFor({state:'attached'});
      if (!standalone) await page.waitForFunction(() => Boolean(window.viewer));
    }

    async function inspect(label, all = Boolean(out)) {
      if (out) mkdirSync(out,{recursive:true});
      for (const [width,height] of all ? sizes : [sizes[0]]) {
        await page.setViewportSize({width,height});
        const issues = await get('body').evaluate(body => {
          const problems = [];
          if (document.documentElement.scrollWidth > innerWidth) problems.push('Horizontal overflow');
          for (const el of body.querySelectorAll('input,textarea,button,select')) {
            if (!el.getClientRects().length) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 44 || r.height < 44 || r.left < -1 || r.right > innerWidth + 1)
              problems.push([el.id || el.textContent,r.x,r.width,r.height]);
          }
          return problems;
        });
        assert.deepEqual(issues,[],label + ' at ' + width + 'px ' + JSON.stringify(issues));
        if (out) await page.screenshot({path:join(out,engine + '-' + label + '-' + width + '.png')});
      }
      await page.setViewportSize({width:390,height:844});
    }

    await open();
    assert.equal((await published()).selected,'Tideglass Blade');
    assert.equal(await state(),null);
    assert.equal(await get('#grid button').count(),12);
    await inspect('satchel',true);

    // The host consumes vertical space in compact windows. Exercise the final
    // control with touch and keyboard even when it starts outside the viewport.
    for (const [width,height] of [[320,300],[720,260]]) {
      await page.setViewportSize({width,height});
      await tap('#share');
      await get('#equip').focus();
      await page.keyboard.press('Tab');
      assert.ok(await get('#share').evaluate(el => el === document.activeElement));
    }
    await page.waitForFunction(() => window.proposals.length === 2);
    const [first,second] = await page.evaluate(() => window.proposals);
    assert.equal(first.type,'event');
    assert.equal(first.name,'subject');
    assert.match(JSON.parse(first.json),/^Tideglass Blade — A silver blade/);
    assert.notEqual(first.action,second.action);
    assert.equal(await state(),null);
    await page.setViewportSize({width:390,height:844});
    await tap('#equip');
    assert.ok((await published()).equipped.includes('Tideglass Blade'));
    await tap('[data-name="Fog Lantern"]');
    assert.equal(await get('#swap').innerText(),'Replaces Tideglass Blade');
    await tap('#equip');
    assert.deepEqual((await published()).equipped,['Ember Cloak','Evening Star','Fog Lantern']);
    await frame.getByRole('button',{name:'Equipped',exact:true}).tap();
    assert.equal(await get('#grid button').count(),3);
    await tap('#equip');
    assert.deepEqual((await published()).equipped,['Ember Cloak','Evening Star']);
    await tap('#minus');
    assert.equal(await get('[data-name="Fog Lantern"]').count(),0);
    await tap('#undo');
    assert.equal((await published()).selected,'Fog Lantern');
    await tap('#plus');
    assert.equal((await published()).quantity,2);
    await frame.getByRole('button',{name:'Supplies',exact:true}).tap();
    await tap('#minus');
    assert.equal((await published()).quantity,2);
    await open(await state());
    assert.equal(await get('nav [aria-pressed=true]').innerText(),'Supplies');
    assert.equal(await get('#itemName').innerText(),'Rose Tonic');
    assert.equal(await get('#equip').isVisible(),false);
    await inspect('supplies');

    await tap('#open');
    await get('#name').fill('Wind Charm');
    await get('#type').selectOption('Charm');
    await get('#notes').fill('My private note');
    await inspect('new');
    await get('form .primary').tap();
    assert.equal((await published()).selected,'Wind Charm');
    assert.ok(!JSON.stringify(await published()).includes('private'));
    const restored = await state();
    assert.equal(restored.schema,1);
    restored.extra = 'private';
    restored.items[0].extra = 'do not remove';
    await open(restored);
    assert.equal(await get('#description').textContent(),'My private note');
    assert.deepEqual(await state(),restored);
    const receipt = await action('addItem',{name:'Moon Pearl',quantity:2});
    assert.equal(receipt.ok,true);
    assert.equal(receipt.value.selected,'Moon Pearl');
    assert.equal(receipt.value.quantity,2);
    assert.deepEqual(receipt.selection,await published());
    assert.deepEqual(receipt.value,receipt.selection);
    assert.equal((await state()).extra,'private');
    assert.equal((await state()).items[1].extra,'do not remove');
    assert.equal((await action('addItem',{name:'moon pearl',quantity:3})).value.quantity,5);
    assert.equal((await action('selectItem',{name:'Wind Charm'})).value.quantity,1);
    assert.ok((await action('equipItem',{name:'Wind Charm'})).value.equipped.includes('Wind Charm'));
    assert.equal((await action('setQuantity',{name:'Moon Pearl',quantity:999})).value.quantity,999);
    const before = await state();
    await tap('#open');
    await get('#name').fill('Moon Pearl');
    await get('form .primary').tap();
    assert.match(await get('#formError').innerText(),/999/);
    assert.equal(await get('#name').inputValue(),'Moon Pearl');
    await inspect('full-stack');
    await tap('#cancel');
    for (const [name,args] of [['addItem',{name:'Moon Pearl'}],['addItem',{name:' '}],
      ['equipItem',{name:'Moon Pearl'}],['setQuantity',{name:'Moon Pearl',quantity:-1}]]) {
      assert.equal((await action(name,args)).ok,false);
      assert.deepEqual(await state(),before);
    }

    const caption = '<img src=x> An evening on the cape';
    await page.evaluate(caption => window.viewer.postMessage({type:'links',values:{caption}}),caption);
    await get('#link').waitFor();
    assert.equal(await get('#link').textContent(),caption);
    await page.evaluate(() => window.viewer.postMessage({type:'links',values:{}}));
    await get('#link').waitFor({state:'hidden'});
    assert.deepEqual(await state(),before);

    const long = '海'.repeat(48);
    const items = Array.from({length:50},(_,i) => ({
      name:String(i) + long.slice(3), quantity:999, art:'gem', type:'Relics', description:long.repeat(5)
    }));
    await open({items, selected:items.at(-1).name});
    assert.ok((await published()).moreItems > 0);
    assert.ok(Buffer.byteLength(JSON.stringify(await published())) <= 4096);
    assert.equal((await published()).selected,items.at(-1).name);
    await inspect('long',true);
    await tap('#share');
    await page.waitForFunction(() => window.proposals.length === 1);
    await open({schema:1,items:[]});
    await inspect('empty');
    await tap('#open');
    await get('#name').fill('Moon Pearl');
    await get('#name').press('Enter');
    await get('#itemName').waitFor();
    assert.equal((await published()).quantity,1);
    await open({schema:2,items:[]});
    await get('#problem').waitFor();
    assert.equal(await published(),null);
    assert.deepEqual(await page.evaluate(() => window.saves),[]);
    await inspect('incompatible');
    await open(null,true);
    await tap('#equip');
    assert.equal(await get('#equip').innerText(),'Unequip');
    assert.equal(await get('#share').isVisible(),false);
    assert.deepEqual(errors,[]);
  });
}
