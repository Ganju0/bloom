// BLOOM_TEST_BROWSER=chromium,firefox,webkit SHOTS=/tmp/bloom node tests/readability-browser.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { installExamples } from '../server/web-app-examples.mjs';
import { openMobileApp } from './mobile-launcher.mjs';

for (const engine of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(engine + ' core app navigation, labels and narrow layouts', { timeout: 120000 }, async t => {
    const directory = mkdtempSync(join(tmpdir(), 'bloom-readability-'));
    const shots = process.env.SHOTS && join(process.env.SHOTS, 'workspace-' + engine);
    if (shots) mkdirSync(shots, {recursive:true});
    const key = randomUUID();
    const first = JSON.parse(readFileSync(new URL('../server/starters.json', import.meta.url)))[0];
    const model = 'Qwen4-32B-Instruct-Q4_K_M';
    const service = app({
      directory, reports: join(directory, 'empty'),
      starters: [{ ...first, live:null, style:{ configured:false },
        card: { name:'Sakura', first_mes:'The ferry leaves at sunset. Do we have time for one more coffee?' } }],
      readSystem: () => ({ cpu:'AMD Ryzen 9 7950X', free:2**34, total:2**35, uptime:120, load:0.2,
        gpu:[['NVIDIA GeForce RTX 4090','16932','24576','57','42'], ['Second GPU','N/A','0','N/A','N/A']] }),
      fetcher: async () => Response.json({data:[{id:model},{id:'Sakura 14B'}]}),
    });
    const {core} = service;
    const {server} = lanServer(directory, (req,res) =>
      req.headers['x-workspace'] === key ? service.handle(req,res) : res.writeHead(403).end());
    let browser;
    t.after(async () => {
      await browser?.close();
      server.close();
      server.closeAllConnections();
      await service.close();
      rmSync(directory, {recursive:true,force:true});
    });
    server.listen(0,'0.0.0.0');
    await once(server,'listening');
    const {id:chat, room} = core.state().chats[0];
    await core.action('connect',{name:'Test',url:'https://test.invalid/v1'});
    await core.action('renameChat',{chat,title:'Sunset at Meridian Bay'});
    await installExamples(core,room);
    browser = await ({chromium, firefox, webkit})[engine].launch();
    const p = await browser.newPage({viewport:{width:390,height:844},ignoreHTTPSErrors:true,
      hasTouch:true, extraHTTPHeaders:{'X-Workspace':key}});
    const errors = [];
    p.on('pageerror', error => errors.push(error.message));
    p.setDefaultTimeout(6000);
    const button = (name, scope=p) => scope.getByRole('button',{name,exact:true});
    const home = () => button('Home',p.locator('nav.mobile')).tap();
    const open = async (name, category='Workspace') => {
      await home();
      await openMobileApp(p, category, name, 'tap');
      await button('Close '+name).waitFor();
    };
    const at = async (width) => {
      await p.setViewportSize({width,height:width===320?568:844});
      await p.waitForTimeout(260);
    };
    async function check(label) {
      const {overflow,boxes} = await p.evaluate(() => {
        const visible = e => e.offsetWidth > 0 && !e.closest('[inert]');
        const boxes = [...document.querySelectorAll('button,select,input,textarea,summary,[role=heading]')]
          .filter(visible).map(e=>{
            const b=e.getBoundingClientRect();
            return [e.getAttribute('aria-label')||e.title||e.innerText,...[b.x,b.y,b.width,b.height].map(Math.round)];
          });
        const overflow = [...document.querySelectorAll('html,main>nav,.window .page,.canvasStart,.systemReadings,.mediaProvider,.modelEntry,.chat .composer')]
          .filter(el=>visible(el) && el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth]);
        return {overflow,boxes};
      });
      if (shots) {
        writeFileSync(join(shots,label+'.json'),JSON.stringify(boxes));
        await p.screenshot({path:join(shots,label+'.png'),animations:'disabled'});
      }
      assert.deepEqual(overflow, [], label+' overflows '+JSON.stringify(overflow));
    }
    try {
      await p.goto('https://127.0.0.1:'+server.address().port);
      await p.locator('.composer textarea').waitFor();
      await p.waitForFunction(()=>document.querySelector('img.bMark')?.naturalWidth>0);
      await check('chat-390');
      assert.equal((await button('Inspect prompt').innerText()).trim(),'Inspect prompt');
      await open('Characters');
      for (const width of [320,360,390,768,1280,1920,390]) {
        await at(width);
        const cover = await button('Open Sakura').boundingBox();
        const star = await button('Favorite Sakura').boundingBox();
        const edit = await button('Edit Sakura').boundingBox();
        assert.ok(star.y>=cover.y+cover.height-1 && Math.abs(star.y-edit.y)<1, JSON.stringify({width,star,edit,cover}));
        if(width<=390) assert.ok(Math.min(star.width,star.height,edit.width,edit.height)>=44);
        await check('characters-'+width);
      }
      await button('Edit Sakura').tap();
      const identity = p.locator('.cardEditor [name=name]');
      await identity.waitFor();
      assert.ok((await identity.boundingBox()).y < (await p.locator('.characterArt').boundingBox()).y);
      await check('profile-390');
      await open('Media Studio');
      for (const width of [320,390]) {
        await at(width);
        const row = await p.locator('.mediaProvider').boundingBox();
        const select = await p.getByLabel('Image generation backend').boundingBox();
        assert.ok(row.height<=select.height+2);
        assert.ok(Math.abs((await button('Connect').boundingBox()).y-(await p.getByRole('region',{name:'Create'}).getByLabel('ComfyUI URL').boundingBox()).y)<2);
        await check('media-'+width);
      }
      await open('System','System tools');
      const meter = p.getByRole('progressbar',{name:'NVIDIA GeForce RTX 4090 VRAM'});
      await meter.waitFor();
      assert.equal(await meter.getAttribute('aria-valuetext'),'16.5 / 24 GB');
      assert.equal(await p.getByRole('progressbar').count(),2);
      assert.doesNotMatch(await p.locator('.systemReadings').innerText(),/NaN|MiB|N\/A%/);
      await check('system-390');
      await open('Models','System tools');
      await at(320);
      await check('models-320');
      await button('Use Test · '+model).tap();
      await p.locator('.modelEntry .modelPick[aria-pressed=true]').waitFor();
      assert.equal(await p.locator('.modelDetail').count(),0);
      await home();
      await button('Chat',p.locator('nav.mobile')).tap();
      const current = button('Switch model · '+model);
      await current.waitFor();
      assert.equal(await current.getAttribute('title'),model);
      assert.equal((await current.innerText()).trim(),'Qwen4-32B');
      await at(320);
      await check('model-in-chat-320');
      await open('Chats');
      const tab = p.locator('.window .pageNames');
      await button('Manage & stats',tab).tap();
      const selected = label => p.locator('.window .page[aria-label="'+label+'"]:not([inert])').waitFor();
      await selected('Manage & stats');
      await p.waitForFunction(()=>Math.abs(document.querySelector('.window .page[aria-label="Manage & stats"]').getBoundingClientRect().x)<4);
      await check('manage-320');
      await at(1280);
      await selected('Manage & stats');
      await button('Manage & stats',tab).press('Home');
      await selected('Chats');
      await p.getByLabel('Search chats').fill('Sunset');
      await p.locator('.chatLibrary').hover();
      await p.mouse.wheel(930,10);
      await p.waitForTimeout(400);
      assert.equal(await p.locator('.window[data-surface=chats] .pageTrack').evaluate(e=>e.scrollLeft),0);
      await button('Chats',tab).press('ArrowRight');
      await selected('Branches');
      await button('Branches',tab).press('End');
      await selected('Manage & stats');
      await check('manage-1280');
      await at(390);
      await selected('Manage & stats');
      await button('Chats',tab).tap();
      await selected('Chats');
      assert.equal(await p.getByLabel('Search chats').inputValue(),'Sunset');
      await open('Notes');
      await p.getByLabel('Note title').fill('Last crossing');
      await p.locator('textarea.fileText').fill('The ferry leaves at sunset.\nMeet at the lighthouse.');
      assert.equal(await p.locator('textarea.fileText').evaluate(e=>getComputedStyle(e).backgroundImage),'none');
      await check('notes-390');
      await open('Canvas');
      await button('Wayfarer').waitFor();
      await check('canvas-390');
      await at(320);
      await button('Moonrise Café').tap();
      await button('Close Moonrise Café').waitFor();
      await open('Canvas');
      await button('Open Pi Agent').tap();
      await button('Close Pi Agent').waitFor();
      const draft=p.getByLabel('Message Pi Agent',{exact:true});
      await draft.fill('Keep this draft');
      await open('Canvas');
      await button('Open Pi Agent').tap();
      await draft.waitFor();
      assert.equal(await draft.inputValue(),'Keep this draft');
      assert.deepEqual(errors,[]);
    } catch (error) {
      if(shots) await p.screenshot({path:join(shots,'failed.png')});
      throw error;
    }
  });
}
