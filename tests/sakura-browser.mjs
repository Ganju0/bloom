// BLOOM_TEST_BROWSER=chromium,firefox,webkit SHOTS=/tmp/bloom node tests/sakura-browser.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { openMobileApp } from './mobile-launcher.mjs';

for (const name of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(name+' Sakura wallpaper, device preferences and reduced motion', {timeout:60000},async t=>{
    const directory=mkdtempSync(join(tmpdir(),'bloom-blossom-'));
    const key=randomUUID(),errors=[];
    const service=app({directory,readSystem:()=>({cpu:'Local',load:0,free:4e9,total:8e9,uptime:3600,gpu:[]})});
    const {server}=lanServer(directory,(req,res)=>req.headers['x-blossom']===key
      ? service.handle(req,res) : res.writeHead(403).end());
    let browser;
    t.after(async()=>{
      await browser?.close();
      server.close();
      server.closeAllConnections();
      await service.close();
      rmSync(directory,{recursive:true,force:true});
    });
    server.listen(0,'0.0.0.0');
    await once(server,'listening');
    const url='https://127.0.0.1:'+server.address().port;
    const shots=process.env.SHOTS && join(process.env.SHOTS,'sakura-'+name);
    if(shots) mkdirSync(shots,{recursive:true});
    browser=await ({chromium,firefox,webkit})[name].launch();
    const client=async(width,height)=>{
      const p=await browser.newPage({viewport:{width,height},hasTouch:true,ignoreHTTPSErrors:true,
        extraHTTPHeaders:{'x-blossom':key},reducedMotion:'no-preference'});
      p.on('pageerror',e=>errors.push(e.message));
      p.setDefaultTimeout(6000);
      await p.goto(url);
      await p.locator('.composer textarea').first().waitFor();
      return p;
    };
    const phone=await client(390,844);
    const btn=(label,scope=phone)=>scope.getByRole('button',{name:label,exact:true});
    const panel=phone.locator('.pop');
    const scene=async(p,tier)=>{
      const wall=await p.locator('iframe.wall').elementHandle();
      assert.equal(await wall.getAttribute('sandbox'),'allow-scripts');
      const frame=await wall.contentFrame();
      await frame.locator('html[data-quality="'+tier+'"]').waitFor({state:'attached'});
      await frame.waitForFunction(()=>document.querySelector('#sky')?.width>1);
      return frame;
    };
    const capture=async (p,id)=>{
      const {overflow,boxes}=await p.evaluate(()=>({
        overflow:document.documentElement.scrollWidth>innerWidth ||
          [...document.querySelectorAll('.pop,.pop .wallFit')].some(e=>e.scrollWidth>e.clientWidth+1),
        boxes:[...document.querySelectorAll('.pop button,.pop small,.pop strong,.bChatHead,.bMark,.wall,.prose,.composer,nav.mobile')]
          .filter(e=>e.offsetWidth>0 && !e.closest('[inert]')).map(e=>({
            name:e.getAttribute('aria-label')||e.textContent?.slice(0,50)||e.className,
            ...e.getBoundingClientRect().toJSON()
          }))
      }));
      assert.equal(overflow,false,id);
      if (shots) {
        writeFileSync(join(shots,id+'.json'),JSON.stringify(boxes,null,2));
        await p.screenshot({path:join(shots,id+'.png')});
      }
    };
    const frame=await scene(phone,'medium');
    const moving=await frame.evaluate(()=> {
      window.clears=0;
      const canvas=document.getElementById('drift').getContext('2d');
      const clear=canvas.clearRect.bind(canvas);
      canvas.clearRect=(...args)=>{window.clears++;clear(...args)};
      return canvas.canvas.width*canvas.canvas.height;
    });
    assert.ok(moving<=620000);
    await frame.waitForFunction(()=>window.clears>=3);
    const paused=await frame.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      return window.clears;
    });
    await phone.waitForTimeout(200);
    assert.equal(await frame.evaluate(()=>window.clears),paused);
    await frame.evaluate(()=>{
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await frame.waitForFunction(n=>window.clears>n,paused);
    const icon=phone.locator('.bChatHead img').first();
    await icon.evaluate(el=>el.decode());
    assert.ok(await icon.evaluate(el=>el.naturalWidth===el.naturalHeight && el.naturalWidth>=512));
    await capture(phone,'chat-390');
    await btn('Home',phone.locator('nav.mobile')).tap();
    await phone.waitForTimeout(380);
    await capture(phone,'home-390');
    await openMobileApp(phone,'System tools','Settings','tap');
    await btn('Theme').tap();
    await btn('Wallpaper').tap();
    const quality=panel.getByRole('group',{name:'CRT Blossom quality'});
    await quality.waitFor();
    for (const width of [320,360,390]) {
      await phone.setViewportSize({width,height:width===320?568:844});
      await quality.scrollIntoViewIfNeeded();
      await phone.waitForTimeout(160);
      const sizes=await quality.locator('button').evaluateAll(items=>items.map(el=>[el.offsetWidth,el.offsetHeight]));
      assert.equal(sizes.length,3);
      assert.ok(sizes.every(([w,h])=>w>=44 && h>=44));
      await capture(phone,'wallpaper-'+width);
    }
    assert.equal(await btn('Medium',quality).getAttribute('aria-pressed'),'true');
    await btn('High',quality).tap();
    await scene(phone,'high');
    await frame.waitForFunction(()=>window.clears>4);
    await btn('Low',quality).tap();
    const low=await scene(phone,'low');
    await low.waitForFunction(()=>document.getElementById('drift').width===1);
    const paints=await low.evaluate(()=>window.clears);
    assert.ok(paints>0);
    await phone.waitForTimeout(270);
    assert.equal(await low.evaluate(()=>window.clears),paints);
    await capture(phone,'still-390');
    await phone.reload();
    await scene(phone,'low');
    await openMobileApp(phone,'System tools','Settings','tap');
    await btn('Theme').tap();
    await btn('Wallpaper').tap();
    await btn('High',quality).press('Enter');
    await scene(phone,'high');
    await btn('Dismiss').tap();
    const motion=phone.getByRole('switch',{name:'Reduce motion',exact:true});
    await motion.tap();
    await scene(phone,'low');
    await btn('Wallpaper').tap();
    assert.ok(await btn('High',quality).isDisabled());
    await capture(phone,'reduced-390');
    await btn('Dismiss').tap();
    await motion.tap();
    await scene(phone,'high');
    await phone.emulateMedia({reducedMotion:'reduce'});
    await scene(phone,'low');
    await phone.emulateMedia({reducedMotion:'no-preference'});
    await scene(phone,'high');
    const desktop=await client(1280,800);
    const other=await scene(desktop,'medium');
    for (const width of [768,1280,1920]) {
      await desktop.setViewportSize({width,height:width===1920?1080:800});
      await desktop.waitForTimeout(240);
      assert.ok(await other.evaluate(()=>document.querySelector('#drift').width*document.querySelector('#drift').height<=620000));
      await capture(desktop,'chat-'+width);
    }
    await scene(phone,'high');
    const {core}=service;
    const room=core.state().rooms[0].id;
    const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await core.action('wallpaper',{room,view:'mobile',image});
    await phone.locator('iframe.wall').waitFor({state:'detached'});
    await btn('Wallpaper').tap();
    await panel.getByText('Phone · Custom image').waitFor();
    assert.equal(await quality.count(),0);
    await btn('Reset wallpaper',panel).tap();
    await scene(phone,'high');
    assert.deepEqual(errors,[]);
  });
}
