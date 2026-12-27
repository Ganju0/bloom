// A real EventSource is required to prove which browser executed an action.
// Run after building with BLOOM_TEST_BROWSER=chromium,firefox,webkit.
import { openMobileApp } from './mobile-launcher.mjs';
import test from 'node:test';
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
import { tools, call, results, reply } from './app-fixture.mjs';

const engines={chromium,webkit,firefox};
for (const name of (process.env.BLOOM_TEST_BROWSER||'chromium').split(',')) {
  test(name+' current chat interaction and background cancellation', {timeout:65000}, async t=>{
    const directory=mkdtempSync(join(tmpdir(),'bloom-device-'));
    const key=randomUUID(),requests=[],errors=[];
    const fetcher=async(url,options)=>{
      if(url.endsWith('/models'))return Response.json({data:[{id:'workspace-test'}]});
      const b=JSON.parse(options.body);
      requests.push(b);
      const text=b.messages.findLast(m=>m.role==='user').content;
      const data=results(b);
      let message=reply;
      if(text.startsWith('[Moonrise Café')) {
        if(!data.length) message=tools(call('app_read',{},'order'));
        else if(data.length===1 && data[0].selection?.status==='ordered')
          message=tools(call('app_action',{action:'serveDrink',args:{drink:data[0].selection.drink}},'serve'));
        else if(data.at(-1).result?.status==='served') message={content:'Here is your drink.'};
      }
      if(text==='[Desktop · Scheduled check-in · Opened Moonrise Café]') await delay(1800);
      if(!data.length && ['later','next','hold'].includes(text))
        message=tools(call('check_back',text==='next'?{when:'next_app'}:{seconds:5},'back'));
      if(data.length && text==='hold')
        await delay(12000,undefined,{signal:options.signal});
      if(text.includes('Scheduled check-in')) message={content:'Checking in.'};
      if(text==='moves') message={content:'\`\`\`html\n<title>Opening</title><button onclick="bloom.interact(\'Played e4\')">Play e4</button>\n\`\`\`'};
      return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
    };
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
    await core.action('vaultBundleImport',{room,example:'moonrise'});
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
    const phone=await open(390,844);
    const laptop=await open(1366,840);
    const input=p=>p.locator('.composer textarea').first();
    const button=(p,label)=>p.getByRole('button',{name:label,exact:true}).first();
    const pending=button(phone,'Cancel check-in');
    const offers=b=>(b.tools||[]).map(tool=>tool.function.name);
    const menu=async(p,level)=>{
      await click(p,'Chat menu');
      const select=p.getByLabel('Initiative',{exact:true});
      await select.waitFor();
      if(level) await select.selectOption(level);
      const value=await select.inputValue();
      assert.ok(await select.evaluate(e=>e.getBoundingClientRect().right<=innerWidth &&
        e.getBoundingClientRect().height>=(innerWidth<=480?44:24)&&e.closest('.menuRows').scrollWidth<=innerWidth));
      await p.keyboard.press('Escape');
      return value;
    };
    const expectReply=async text=>{
      for(let i=0;i<200;i++){
        const turns=core.thread(chat).turns;
        if(turns.at(-2)?.content===text && turns.at(-1)?.content && !core.state().jobs.some(j=>j.status==='running')){
          await delay(200);
          return;
        }
        await delay(50);
      }
      assert.fail(JSON.stringify({text,last:core.thread(chat).turns.slice(-2).map(t=>t.content),errors}));
    };
    const send=async(p,text)=>{
      await input(p).fill(text);await click(p,'Send');
      if(text!=='hold') await expectReply(text);
    };
    assert.equal(await menu(phone),'interactive');
    await input(phone).fill('I was typing');
    await openMobileApp(phone, 'Room apps', 'Moonrise Café');
    const cafe=phone.frameLocator('iframe[title="Moonrise Café"]').first();
    const drink=button(cafe,'Order a cappuccino');
    await drink.waitFor();
    await drink.evaluate(el=>el.click());
    await delay(1400);
    assert.equal(requests.length,0,'no turn for launch or a synthetic click');
    await drink.tap();
    await expectReply('[Moonrise Café · Ordered a cappuccino]');
    assert.equal(await cafe.locator('body').getAttribute('data-status'),'served');
    assert.equal(core.state().chats.length,1);
    assert.equal(requests.length,3,'one reply with two tool rounds');
    const original=await drink.evaluateHandle(()=>window);
    await phone.locator('button.toast').filter({hasText:'Here is your drink'}).tap();
    await input(phone).waitFor();
    assert.equal(await original.evaluate(w=>w.document.body.dataset.status),'served','opening the reply preserves the app');
    assert.equal(await input(phone).inputValue(),'I was typing');
    assert.equal(await input(laptop).inputValue(),'');
    await input(phone).fill('');
    await menu(phone,'reactive');
    await openMobileApp(phone, 'Workspace', 'Notes');
    await expectReply('[Desktop · Opened Notes]');
    await openMobileApp(phone, 'Workspace', 'Files');
    await delay(1600);
    assert.equal(requests.length,4,'do not respond twice to rapid navigation');
    await click(phone,'Chat');
    assert.equal(await menu(laptop),'interactive');
    await phone.setViewportSize({width:320,height:620});
    await menu(phone,'proactive');
    await send(phone,'next');
    await pending.waitFor();
    assert.ok(offers(requests.at(-1)).includes('check_back'));
    assert.equal(await button(laptop,'Cancel check-in').count(),0,'only the sending browser can start a check-in');
    await openMobileApp(phone, 'Room apps', 'Moonrise Café');
    await button(phone,'Hard Stop').waitFor();
    await delay(220);
    await button(cafe,'Order a honey chai').tap();
    await expectReply('[Moonrise Café · Ordered a honey chai]');
    assert.equal(await cafe.locator('body').getAttribute('data-status'),'served');
    assert.ok(!offers(requests.at(-4)).includes('check_back'));
    assert.equal(requests.at(-4).messages.at(-1).content,'[Desktop · Scheduled check-in · Opened Moonrise Café]');
    await click(phone,'Chat');
    await send(phone,'later');
    await pending.waitFor();
    await expectReply('[Desktop · Scheduled check-in]');
    assert.ok(!offers(requests.at(-1)).includes('check_back'));
    await send(phone,'later');
    await pending.click();
    await send(phone,'later');
    await pending.waitFor();
    await core.action('stop',{});
    await pending.waitFor({state:'hidden'});
    await send(phone,'later');
    await pending.waitFor();
    await menu(phone,'interactive');
    await pending.waitFor({state:'hidden'});
    await menu(phone,'proactive');
    await send(phone,'later');
    await pending.waitFor();
    await phone.reload();
    await input(phone).waitFor();
    assert.equal(await menu(phone),'proactive');
    assert.equal(await pending.count(),0);
    await send(phone,'hold');
    await button(laptop,'Hard Stop').click();
    await button(phone,'Hard Stop').waitFor({state:'hidden'});
    assert.equal(core.state().jobs.find(j=>j.chat===chat).status,'stopped');
    const count=requests.length;
    await delay(5700);
    assert.equal(requests.length,count,'canceled, hidden or stopped timers must never replay');
    await send(laptop,'moves');
    await button(laptop.frameLocator('.canvasApp iframe').first(),'Play e4').click();
    await expectReply('[Opening · Played e4]');
    assert.deepEqual(errors,[]);
  });
}
