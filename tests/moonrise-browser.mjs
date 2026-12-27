// BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/moonrise-browser.mjs
// Use the real sandbox with an in-memory host. Only the guest can order.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import { canvasBridge } from '../server/canvas.mjs';
import { exampleBundle } from '../server/web-app-examples.mjs';

const app = exampleBundle('moonrise');
for (const name of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(name + ' guest orders, character serves and the café reopens quietly', async t => {
    const browser = await ({ chromium, firefox, webkit })[name].launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:390,height:800},hasTouch:true});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let bridge = canvasBridge(null,null,null);
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (!path) return route.fulfill({contentType:'text/html',body:
        '<style>iframe{position:fixed;inset:0;width:100%;height:100%;border:none}</style><iframe sandbox="allow-scripts"></iframe>'});
      if (path === 'cafe') return route.fulfill({contentType:'text/html',body:bridge + app.html,headers:{
        'Content-Security-Policy':"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' https://cafe.test; style-src https://cafe.test"}});
      const file = app.files.find(f=>f.path===path);
      if (!file) return route.abort();
      return route.fulfill({contentType:path==='app.js'?'application/javascript':'text/css',body:file.content});
    });
    const cafe = page.frameLocator('iframe');
    const button = drink => cafe.getByRole('button',{name:'Order a ' + drink});
    const open = async () => {
      await page.goto('https://cafe.test/');
      await page.evaluate(() => {
        window.requests = [];
        addEventListener('message',e=>{
          if (e.data?.type === 'bloom:gesture') e.ports[0].onmessage = msg => requests.push(msg.data);
        });
        document.querySelector('iframe').src = '/cafe';
      });
      await cafe.locator('body[data-status]').waitFor();
    };
    const serve = drink => page.evaluate(drink=>new Promise(resolve=>{
      const {port1,port2}=new MessageChannel();
      port1.onmessage = e=>{port1.close();resolve(e.data)};
      document.querySelector('iframe').contentWindow.postMessage(
        {type:'bloom:action',action:'serveDrink',args:{drink}},'*',[port2]);
    }),drink);
    const current = () => cafe.locator('body').evaluate(()=>bloom.state);
    const requests = () => page.evaluate(()=>window.requests);
    await open();
    for (const [width,height] of [[320,568],[360,740],[420,300],[768,500],[1280,800],[1920,1080],[390,800]]) {
      await page.setViewportSize({width,height});
      assert.ok(await cafe.locator('body').evaluate(el=>
        document.documentElement.scrollWidth <= innerWidth &&
        [...el.querySelectorAll('button')].every(b=>b.offsetHeight>=44 && b.offsetWidth>=44)));
    }
    assert.deepEqual(await requests(), []);
    await button('cappuccino').tap();
    await page.waitForFunction(()=>requests.length===1);
    assert.deepEqual(await requests(),['Ordered a cappuccino']);
    assert.deepEqual(await current(),{drink:'cappuccino',status:'ordered'});
    assert.equal((await serve('honey chai')).ok,false);
    assert.equal(await cafe.locator('#served').isVisible(),false);
    const served = {drink:'cappuccino',status:'served'};
    assert.deepEqual(await serve('cappuccino'),{ok:true,value:served,selection:served});
    assert.ok(await cafe.locator('#served').isVisible());
    assert.equal((await serve('cappuccino')).ok,false);
    assert.deepEqual(await requests(),['Ordered a cappuccino']);
    bridge = canvasBridge(JSON.stringify(await current()),null,served);
    await open();
    assert.ok(await cafe.locator('#served').isVisible());
    if (process.env.MOONRISE_SHOT) await page.screenshot({path:process.env.MOONRISE_SHOT,quality:92});
    await button('matcha latte').press('Enter');
    await page.waitForFunction(()=>requests.length===1);
    await cafe.getByRole('button',{name:'Clear order for a matcha latte'}).tap();
    assert.deepEqual(await current(),{});
    assert.equal((await serve('matcha latte')).ok,false);
    await button('honey chai').tap();
    await page.waitForFunction(()=>requests.length===2);
    assert.equal((await serve('honey chai')).ok,true);
    assert.deepEqual(await requests(),['Ordered a matcha latte','Ordered a honey chai']);
    assert.deepEqual(errors,[]);
  });
}
