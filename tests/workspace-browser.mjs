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
const sample=readFileSync(new URL('../docs/examples/night-watch.html',import.meta.url),'utf8');
const engines={chromium,webkit,firefox};
for (const name of (process.env.BLOOM_TEST_BROWSER||'chromium').split(',')) {
  test(name+' one live app on the submitting device', {timeout:65000}, async t=>{
    const directory=mkdtempSync(join(tmpdir(),'bloom-device-'));
    const key=randomUUID(),requests=[],receipts=[],errors=[];
    const fetcher=async(url,options)=>{
      if(url.endsWith('/models'))return Response.json({data:[{id:'workspace-test'}]});
      const b=JSON.parse(options.body);
      requests.push(b);
      const text=b.messages.findLast(m=>m.role==='user').content;
      const data=results(b);
      const app=text.endsWith(' canvas')?'Harbor Preview':'Night Watch';
      let message=reply;
      if (text==='build') message={content:'\x60\x60\x60html\n<!-- bloom:app -->\n'+sample+'\n\x60\x60\x60'};
      else if (text==='preview') message={content:'\x60\x60\x60html\n'+sample.replaceAll('Night Watch','Harbor Preview')+'\n\x60\x60\x60'};
      else if (!data.length) message=tools(call('app_read',{app},'read'));
      else if (text!=='read' && data.length===1)
        message=tools(call('app_action',{app,action:'setBeacon',args:{on:text==='on'||text==='light canvas'}},'act'));
      else receipts.push(data);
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
    async function send(p,text){
      const n=requests.length;
      await p.locator('.composer textarea').first().fill(text);
      await click(p,'Send');
      for(let i=0;i<190;i++){
        const job=core.state().jobs.find(j=>j.chat===chat);
        if(job && requests.length>n&&job.status!=='running'){
          assert.equal(job.status,'done',job.error||job.status);await delay(250);return requests[n];
        }
        await delay(60);
      }
      assert.fail(JSON.stringify({errors,jobs:core.state().jobs.length,requests:requests.length,text:(await p.locator('body').innerText()).slice(-380)}));
    }
    const desktop=await open(1366,860);
    await send(desktop,'build');
    const appFrame=page=>page.frameLocator('iframe[title="Night Watch"]').first();
    const device=appFrame(desktop);
    const lamp=f=>f.getByRole('switch',{name:'Beacon'});
    const code=f=>f.locator('#code').textContent();
    await click(device,'Change code');
    const first=await code(device);
    assert.notEqual(first,'4826');
    await delay(350);
    assert.equal(requests.length,1);
    const proof=await send(desktop,'read');
    assert.ok(proof.tools?.some(t=>t.function.name==='app_read'), JSON.stringify([errors,proof.messages[0].content.slice(-550)]));
    assert.equal(receipts.at(-1)?.[0].selection?.code,first,JSON.stringify([receipts,errors]));
    assert.ok(!proof.messages[0].content.includes('"code":"'+first+'"'));
    await send(desktop,'on');
    assert.equal(receipts.at(-1)?.[1].status,'completed',JSON.stringify([receipts,errors]));
    assert.equal(await lamp(device).getAttribute('aria-checked'),'true');
    await click(desktop,'App menu');await desktop.getByRole('menuitem',{name:'Use as desktop'}).click();
    await click(desktop,'Chat layout');await click(desktop,'Dialogue');
    await device.locator('#code').waitFor();
    await delay(450);
    assert.ok(await desktop.locator('.composer textarea').first().isVisible(),'Dialogue input disappeared');
    const phone=await open(390,844);
    await openMobileApp(phone, 'Room apps', 'Night Watch');
    const pf=appFrame(phone);
    assert.equal(await code(pf),first);
    await click(phone,'App menu');await phone.getByRole('menuitem',{name:'Use as desktop'}).click();
    await click(phone,'Chat');await click(phone,'Chat layout');await click(phone,'Dialogue');
    await delay(500);
    const pproof=await send(phone,'off');
    assert.match(pproof.messages[0].content,/"device":"phone"/);
    assert.equal(receipts.at(-1)?.[1].status,'completed',JSON.stringify([receipts,errors]));
    assert.equal(await lamp(pf).getAttribute('aria-checked'),'false');
    assert.equal(await lamp(device).getAttribute('aria-checked'),'true','command should run on one device');
    await phone.reload();await delay(500);
    assert.equal(await lamp(pf).getAttribute('aria-checked'),'false');
    const {id:appId}=core.state().rooms.find(r=>r.id===room).vaultApps[0];
    await core.action('vaultBindChat',{room,appId,chat});await delay(500);
    await core.action('vaultSetBranchLinked',{room,appId,branchLinked:true,chat,leaf:core.thread(chat).chat.leaf});await delay(700);
    // A branch remount on a slower laptop can finish after the phone has acted.
    // An identical selection from the restored page is never a new write.
    let replayed = false;
    await desktop.route('**/api/vaultExpose',async route=>{
      const payload=route.request().postDataJSON();
      if(payload.branchLinked && JSON.stringify(payload.previous)===JSON.stringify(payload.value)){
        replayed=true;
        await delay(230);
      }
      await route.continue();
    });
    await send(phone,'on');
    assert.equal(receipts.at(-1)?.[1].status,'completed',JSON.stringify([receipts,errors]));
    assert.equal(await lamp(pf).getAttribute('aria-checked'),'true');
    await phone.reload();await delay(500);
    assert.equal(await lamp(pf).getAttribute('aria-checked'),'true');
    assert.equal(replayed,false,'reopening a branch should not re-publish its previous selection');
    const beforeReview=requests.length;
    await phone.getByRole('button',{name:'Chat menu',exact:true}).first().tap();
    await phone.getByRole('button',{name:'Activity',exact:true}).first().tap();
    const panel=phone.getByRole('region',{name:'Chat activity'});
    await panel.getByLabel('Filter by app').selectOption('app');
    const actions=panel.locator('li').filter({hasText:'Action · setBeacon'});
    await actions.first().waitFor();
    assert.equal(await actions.count(),3);
    assert.equal(await actions.getByText('App confirmed',{exact:true}).count(),3);
    assert.doesNotMatch(await panel.innerText(),/Night Watch|\bcode\b/);
    await phone.setViewportSize({width:320,height:568});
    assert.ok(await actions.first().evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
      el.getBoundingClientRect().right<=innerWidth+1));
    assert.equal(requests.length,beforeReview,'reviewing actions should not start a reply');
    await phone.close();
    await desktop.reload();await delay(600);
    if(await desktop.getByRole('button',{name:'Full chat'}).count()) await click(desktop,'Full chat');
    await send(desktop,'preview');
    const preview=desktop.frameLocator('.canvasApp iframe').first();
    await click(preview,'Change code');
    const second=await code(preview);
    await delay(450);
    await send(desktop,'light canvas');
    assert.equal(receipts.at(-1)?.[0].selection?.code,second,JSON.stringify([receipts,errors]));
    assert.equal(receipts.at(-1)?.[1].status,'completed',JSON.stringify([receipts,errors]));
    assert.equal(await lamp(preview).getAttribute('aria-checked'),'true');
    await delay(350);
    const previewTurn=core.thread(chat).turns.find(t=>t.content.includes('Harbor Preview'));
    assert.deepEqual(core.canvas(previewTurn.id).exposed,{beacon:'on',code:second});
    assert.deepEqual(errors,[]);
    // A slow, failed save can arrive after the app has changed its display.
    // The model must receive an error, not a success for the new display.
    await desktop.route('**/api/game',async route=>{
      await delay(250);
      await route.fulfill({status:409,json:{error:'Simulated write conflict'}});
    });
    await send(desktop,'extinguish canvas');
    assert.equal(await lamp(preview).getAttribute('aria-checked'),'false');
    assert.equal(errors.length,1,JSON.stringify(errors));
    assert.match(errors[0][1],/api\/game$/);
    assert.match(receipts.at(-1)?.[1]?.error||'',/could not complete/);
    await click(desktop,'Chat menu');await click(desktop,'Activity');
    const last=desktop.getByRole('region',{name:'Chat activity'}).locator('li').first();
    await last.getByText('Unconfirmed',{exact:true}).waitFor();
    assert.match(await last.innerText(),/Action · setBeacon/);
  });
}
