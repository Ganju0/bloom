// Independent browser sessions connected to the same temporary workspace.
// Run after building with BLOOM_TEST_BROWSER=chromium,firefox,webkit.
import test from 'node:test';
import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, webkit, firefox } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
const html=`<!doctype html><title>Tank</title>
  <button>Feed</button><output></output>
  <script>
    let n=bloom.state?.meals||0;
    const draw=()=>document.querySelector('output').textContent='Meals '+n;
    draw();
    document.querySelector('button').onclick=()=>{
      n++;draw();
      bloom.save({meals:n});
      bloom.expose({meals:n});
    };
  </script>`;
const engines={chromium,webkit,firefox};
for (const name of (process.env.BLOOM_TEST_BROWSER||'chromium').split(',')) {
  test(name+' branch saves, stale frames and reloads', {timeout:65000}, async t=>{
    const directory=mkdtempSync(join(tmpdir(),'bloom-device-'));
    const key=randomUUID(),errors=[];
    let answers=0;
    const fetcher=async url=>url.endsWith('/models') ? Response.json({data:[{id:'test'}]}) :
      Response.json({choices:[{message:{role:'assistant',content:'Reply '+(++answers)},finish_reason:'stop'}]});
    const starters=[JSON.parse(readFileSync(new URL('../server/starters.json',import.meta.url)))[0]];
    const service=app({directory,fetcher,starters});
    const {core}=service;
    const {server}=lanServer(directory,(req,res)=>req.headers['x-workspace']===key?service.handle(req,res):res.writeHead(403).end());
    let browser;
    t.after(async()=>{
      await browser?.close();
      server.close();
      server.closeAllConnections();
      await service.close();
      rmSync(directory,{recursive:true,force:true});
    });
    server.listen(0,'0.0.0.0');await once(server,'listening');
    const address='https://127.0.0.1:'+server.address().port;
    await core.action('connect',{name:'Test',url:'https://test.invalid/v1'});
    const {id:chat,room}=core.state().chats[0];
    const {app:tank}=await core.action('vaultSaveApp',{room,title:'Tank',html});
    browser=await engines[name].launch();
    const open=async(width,height)=>{
      const p=await browser.newPage({viewport:{width,height},hasTouch:width<640,
        extraHTTPHeaders:{'X-Workspace':key},ignoreHTTPSErrors:true});
      p.setDefaultTimeout(5500);
      p.on('pageerror',e=>errors.push(e.message));
      p.on('response',async r=>{
        if(r.status()>=400) errors.push([r.status(),r.url().split('?')[0],(await r.text().catch(()=>'' )).slice(0,160)]);
      });
      await p.goto(address);
      await p.locator('.composer textarea').first().waitFor().catch(async e=>{console.error(errors,(await p.locator('body').innerText()).slice(0,210));throw e});
      return p;
    };
    const click=(page,name)=>page.getByRole('button',{name,exact:true}).first().click();
    const state=()=>core.thread(chat).chat;
    const openApp=(leaf=state().leaf)=>core.vaultApp(tank.id,room,chat,leaf);
    const launch=async(width,height)=>{
      const p=await open(width,height);
      if (width < 640) await openMobileApp(p, 'Room apps', 'Tank');
      else {
        await click(p,'Apps');
        await click(p,'Tank');
      }
      return p;
    };
    const frame=p=>p.frameLocator('iframe[title="Tank"]').first();
    const count=async(p,n)=>frame(p).getByText('Meals '+n,{exact:true}).waitFor();
    const saved=async(n)=>{
      for(let i=0;i<100;i++){
        if(openApp().exposed?.meals===n && JSON.parse(openApp().state)?.meals===n)return;
        await delay(40);
      }
      assert.fail(JSON.stringify({state:openApp().state,published:openApp().exposed,errors}));
    };
    const phone=await launch(390,844);
    const laptop=await launch(1366,860);
    await count(phone,0);await count(laptop,0);
    await click(frame(phone),'Feed');
    await saved(1);
    await click(frame(laptop),'Feed');
    await laptop.getByText(/App save changed elsewhere/).first().waitFor();
    await click(laptop,'Reload latest');
    await laptop.locator('iframe[title="Tank"][src*="&r=1&"]').first().waitFor();
    await count(laptop,1);
    await saved(1);
    // The phone changes something private. If the app publishes its choice
    // before saving in the same click, a failed save must still block the choice.
    const inApp=p=>frame(p).locator('body');
    await inApp(phone).evaluate(()=>window.bloom.save({meals:1,secret:true}));
    for(let i=0;i<100 && !JSON.parse(openApp().state).secret;i++) await delay(40);
    assert.equal(JSON.parse(openApp().state).secret,true);
    await inApp(laptop).evaluate(()=>{
      window.bloom.expose({meals:9});window.bloom.save({meals:9});
    });
    await laptop.getByText(/App save changed elsewhere/).first().waitFor();
    await click(laptop,'Reload latest');
    await laptop.locator('iframe[title="Tank"][src*="&r=2&"]').first().waitFor();
    await count(laptop,1);
    assert.equal(openApp().exposed.meals,1);
    await laptop.close();
    await click(phone,'App menu');
    await phone.getByRole('menuitem',{name:/Save progress.*Per room/}).click();
    await phone.getByText('Save progress · Per room',{exact:true}).waitFor();
    await phone.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Save per branch'&&!b.disabled));
    if(process.env.SHOTS) await phone.screenshot({path:join(process.env.SHOTS,name+'-room-panel.png')});
    await click(phone,'Save per branch');
    const visible=async leaf=>{
      await phone.locator('iframe[title="Tank"][src*="'+leaf+'"]').first().waitFor();
    };
    const first=state();
    await visible(first.leaf);
    await count(phone,1);
    assert.equal(openApp().exposed,null,'moving a save should not publish it');
    await click(frame(phone),'Feed');
    await saved(2);
    await core.action('branch',{chat,turn:first.leaf,leaf:first.leaf,contextId:first.contextId});
    const fork=state();
    await visible(fork.leaf);
    await count(phone,2);
    await click(frame(phone),'Feed');
    await saved(3);
    await core.action('select',{chat,turn:first.leaf});
    await visible(first.leaf);await count(phone,2);
    await core.action('select',{chat,turn:fork.leaf});
    await visible(fork.leaf);await count(phone,3);
    assert.equal(openApp(first.leaf).exposed.meals,2);
    assert.equal(openApp(fork.leaf).exposed.meals,3);
    await click(phone,'App menu');
    await phone.getByRole('menuitem',{name:/Save progress.*Per branch/}).click();
    await click(phone,'Use one room save');
    await phone.locator('iframe[title="Tank"]:not([src*="leaf="])').first().waitFor();
    await count(phone,3);
    await click(phone,'App menu');
    const forkButton=phone.getByRole('menuitem',{name:'Fork independent copy'});
    await forkButton.click();
    await click(phone,'Fork with current save');
    await phone.getByRole('button',{name:'Fork empty'}).waitFor({state:'detached'});
    const copy=core.state().rooms.find(r=>r.id===room).vaultApps.find(a=>a.id!==tank.id);
    assert.deepEqual(JSON.parse(core.vaultApp(copy.id,room).state),{meals:3});
    await phone.close();
    // Browsing regenerated replies locally must leave installed apps on
    // the selected path. Only committing a reply can move the actual save.
    await core.action('vaultSetBranchLinked',{room,appId:tank.id,chat,leaf:state().leaf,branchLinked:true});
    const desk=await launch(1366,860);
    await count(desk,3);
    await desk.locator('.composer textarea').first().fill('Where are the fish?');
    await click(desk,'Send');
    await desk.getByText('Reply 1',{exact:true}).waitFor();
    const chosen=state().leaf;
    const currentFrame=desk.locator('iframe[title="Tank"][src*="'+chosen+'"]').first();
    await currentFrame.waitFor();
    await count(desk,3);
    await click(frame(desk),'Feed');await saved(4);
    const appDocument=await currentFrame.elementHandle();
    await click(desk,'Regenerate');
    await desk.getByText('Reply 2',{exact:true}).waitFor();
    await desk.getByRole('button',{name:'Return to branch'}).waitFor();
    assert.equal(state().leaf,chosen);
    assert.equal(await appDocument.evaluate(el=>el.isConnected),true,'a local preview reloaded the installed app');
    await count(desk,4);
    await click(frame(desk),'Feed');await saved(5);
    await click(desk,'Return to branch');
    await count(desk,5);
    assert.ok(errors.some(e=>Array.isArray(e)&&/App save changed elsewhere/.test(e[2])),JSON.stringify(errors));
    assert.deepEqual(errors.filter(e=>!Array.isArray(e)||!/App save changed elsewhere/.test(e[2])),[]);
  });
}
