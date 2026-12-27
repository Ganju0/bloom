// BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/web-app-lab-browser.mjs
// All app code, browser events and save storage are real. Only inference is scripted.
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
  test(name+' install, share, follow a story, repair and transfer an app', {timeout:90000}, async t=>{
    const directory=mkdtempSync(join(tmpdir(),'bloom-device-'));
    const key=randomUUID(), requests=[], errors=[];
    let failedRepair=true;
    const fetcher=async(url,options)=>{
      if(url.endsWith('/models'))return Response.json({data:[{id:'workspace-test'}]});
      const b=JSON.parse(options.body);
      requests.push(b);
      const text=b.messages.findLast(m=>m.role==='user').content;
      const data=results(b);
      let message=reply;
      if(b.tools?.some(t=>t.function.name==='webapp_patch_file')){
        if(!data.length){
          const fix=failedRepair?'alsoBroken()':'render()';
          message=tools(call('webapp_patch_file',{path:'app.js',edits:[{find:'broken()',replace:fix}],summary:'Render the count.'},'patch'));
        }
      } else if(text.startsWith('Starfall ·')) message={content:'Do you hear the bell too?'};
      else if(text.startsWith('Rewrite this image prompt')) message={content:'A moon pearl suspended in the salt air.'};
      else if(!data.length) message=tools(call('app_action',{app:'Wayfarer',action:'addItem',args:{name:'Moon Pearl',quantity:2}},'pack'));
      return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
    };
    const starters=[JSON.parse(readFileSync(new URL('../server/starters.json',import.meta.url)))[0]];
    const service=app({directory,fetcher,starters});
    const {core}=service;
    const shot=async(p,stage)=>{
      if(process.env.SHOTS) await p.screenshot({path:join(process.env.SHOTS,name+'-'+stage+'.png')});
    };
    // Browser download managers can omit Playwright's extra request headers.
    const {server}=lanServer(directory,(req,res)=>{
      const download=req.url.startsWith('/api/vault-download?') && req.headers.cookie==='workspace='+key;
      if(req.headers['x-workspace']===key || download)return service.handle(req,res);
      res.writeHead(403).end();
    });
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
      p.on('pageerror',e=>{if(!/broken|script error/i.test(e.message))errors.push(e.message)});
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
    const p=await open(390,844);
    const lab=async page=>{
      await openMobileApp(page, 'System tools', 'Project Plan');
      await page.getByLabel('Plan document',{exact:true}).selectOption('lab');
      await page.locator('.planLab img').first().waitFor();
      await page.locator('.planLab img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
      assert.ok(await page.locator('.planLab').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    };
    const frame=title=>p.frameLocator('iframe[title="'+title+'"]').first();
    const data=title=>core.state().rooms.find(r=>r.id===room).vaultApps.find(a=>a.title===title);
    const save=title=>JSON.parse(core.vaultApp(data(title).id,room).state||'{}');
    async function until(fn) {
      for(let i=0;i<100;i++){if(fn())return;await delay(65)}
      assert.fail(JSON.stringify({errors,text:(await p.locator('body').innerText()).slice(-350)}));
    }
    await lab(p);
    await shot(p,'lab');
    for(const title of ['Wayfarer','Darkroom','Starfall','Moonrise Café']){
      await click(p,'Install '+title);
      await p.getByRole('button',{name:'Open '+title,exact:true}).waitFor({state:'attached'});
    }
    assert.equal(requests.length,0);
    await click(p,'Open Wayfarer');
    const w=frame('Wayfarer'), d=frame('Darkroom'), s=frame('Starfall');
    await w.locator('#itemName').waitFor();
    await click(p,'Chat');await click(p,'Chat layout');await click(p,'Dialogue');
    await delay(300);
    await send(p,'Add two Moon Pearls');
    await until(()=>save('Wayfarer').selected==='Moon Pearl');
    assert.equal(save('Wayfarer').items.find(item=>item.name==='Moon Pearl').quantity,2);
    await openMobileApp(p, 'Room apps', 'Wayfarer');
    await click(w,'Share with Darkroom');
    await p.getByLabel('Receiving app').selectOption(data('Darkroom').id);
    await click(p,'Share once');await click(p,'Open Darkroom');
    await d.locator('#use-link').click();
    assert.equal(await d.locator('#subject').inputValue(),'Moon Pearl');
    const length=core.thread(chat).turns.length;
    await d.locator('#refine').click();
    await click(p,'Run once');
    await p.locator('.taskAnswer').waitFor();
    assert.equal(requests.at(-1).messages.length,1);
    await click(p.locator('.taskPanel'),'Back to app');
    await d.locator('#apply').click();await d.locator('#save').click();
    await until(()=>save('Darkroom').collection?.length===1);
    // A direct click publishes its mood and asks the character to reply.
    // The initial publication must finish before binding a dedicated chat.
    const delayed=[];
    await p.route('**/api/vaultExpose',async route=>{
      const {value,boundChat}=route.request().postDataJSON();
      if(!boundChat && value?.character==='Liora' && value.mood==='worried' && value.turn===0) {
        await delay(220);
        delayed.push(Boolean(data('Starfall').chatId));
      }
      await route.continue();
    });
    await openMobileApp(p, 'Room apps', 'Starfall');
    await s.locator('#first').click();
    await until(()=>save('Starfall').turn===1);
    assert.deepEqual(delayed,[false]);
    await p.unroute('**/api/vaultExpose');
    assert.equal(save('Starfall').history[0].line,'I hear my own voice.');
    assert.equal(save('Starfall').mood,'worried');
    assert.notEqual(data('Starfall').chatId,chat);
    assert.equal(core.thread(chat).turns.length,length);
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/continuation|"worried"|Moon Pearl/);
    await shot(p,'story');
    const laptop=await open(1366,860);
    await click(laptop,'Apps');
    await laptop.locator('.launcher').getByRole('button',{name:'Project Plan',exact:true}).first().click();
    await laptop.getByLabel('Plan document',{exact:true}).selectOption('lab');
    await laptop.locator('.planLab img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
    await shot(laptop,'wide');
    await click(laptop,'Open Starfall');
    const story=laptop.frameLocator('iframe[title="Starfall"]').first();
    await story.getByText('Do you hear the bell too?',{exact:true}).first().waitFor();
    await laptop.close();

    const {app:bell}=await core.action('vaultBundleImport',{room,bundle:{
      format:'bloom-vault-bundle',version:1,entry:'index.html',title:'Bell',
      html:'<!doctype html><button>Ring</button><output></output><script src="app.js"></script>',
      files:[{path:'app.js',content:`let n=bloom.state?.count??3;
        const render=()=>document.querySelector('output').textContent=n;
        document.querySelector('button').onclick=()=>{bloom.save({count:++n});render()};
        broken();`,encoding:'utf8'}],
    }});
    await core.action('vaultSaveState',{room,appId:bell.id,version:1,state:{count:8,secret:'red lantern'}});
    await p.reload();await openMobileApp(p, 'Room apps', 'Bell');
    await click(p,'Repair app');await shot(p,'editor');
    await click(p,'Test repair');
    await p.getByText(/preview failed/i).first().waitFor();
    const apply=p.getByRole('button',{name:'Apply v2'});
    assert.equal(await apply.isDisabled(),true);
    failedRepair=false;
    await click(p,'Revise');await click(p,'Test repair');
    await p.getByText(/No startup error/).first().waitFor();
    const preview=p.frameLocator('.vaultEditPreview');
    await click(preview,'Ring');
    assert.equal(await preview.locator('output').textContent(),'4');
    await shot(p,'preview');
    assert.equal(save('Bell').count,8);
    assert.doesNotMatch(JSON.stringify(requests),/red lantern/);
    await apply.click();
    await frame('Bell').getByText('8',{exact:true}).waitFor();
    await click(frame('Bell'),'Ring');
    await until(()=>save('Bell').count===9);
    assert.equal(data('Bell').version,2);
    await p.setViewportSize({width:360,height:720});
    await click(p,'Chat');await click(p,'Chat layout');await click(p,'Dialogue');
    const menu=p.getByRole('region',{name:'Bell',exact:true});
    await p.context().addCookies([{url:address+'/api/',name:'workspace',value:key,secure:true,httpOnly:true}]);
    await click(menu,'App menu');
    const [download]=await Promise.all([
      p.waitForEvent('download'),
      p.getByRole('menuitem',{name:/Download app/}).click(),
    ]);
    const buffer=readFileSync(await download.path());
    assert.equal(download.suggestedFilename(),'Bell.bloom.json');
    const pack=JSON.parse(buffer.toString());
    assert.equal(pack.files[0].path,'app.js');
    assert.doesNotMatch(buffer.toString(),/red lantern/);
    await openMobileApp(p, 'Workspace', 'Files');
    const upload=p.getByLabel('Upload files',{exact:true});
    await upload.setInputFiles({name:download.suggestedFilename(),mimeType:'application/json',buffer});
    await p.locator('.fileApp .settingRow').filter({hasText:'Bell.bloom.json'}).tap();
    assert.equal(data('Bell (2)'),undefined);
    await p.setViewportSize({width:320,height:568});
    const install=p.locator('.fileInstall');
    await install.getByText('Install app',{exact:true}).waitFor();
    assert.ok(await install.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot(p,'install-file');
    await install.getByRole('button',{name:'Install app'}).tap();
    await install.getByText('Open Bell (2)',{exact:true}).waitFor();
    assert.equal(await p.locator('iframe[title="Bell (2)"]').count(),0);
    await click(install,'Open Bell (2)');
    await frame('Bell (2)').getByText('3',{exact:true}).waitFor();
    await click(frame('Bell (2)'),'Ring');
    await until(()=>save('Bell (2)').count===4);
    assert.equal(save('Bell').count,9);
    const second=await open(1366,860);
    await click(second,'Apps');
    await second.locator('.launcher').getByRole('button',{name:'Bell (2)',exact:true}).first().click();
    await second.frameLocator('iframe[title="Bell (2)"]').first().getByText('4',{exact:true}).waitFor();
    await second.close();
    assert.deepEqual(errors,[]);
  });
}
