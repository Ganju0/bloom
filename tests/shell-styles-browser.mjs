// Run with SHOTS=/tmp/screens and BLOOM_TEST_BROWSER=chromium,firefox,webkit.
import { themeLibrary } from '../server/theme-library.mjs';
import { compileThemeCSS } from '../server/theme-css.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, webkit, firefox } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { installExamples } from '../server/web-app-examples.mjs';

for (const name of (process.env.BLOOM_TEST_BROWSER||'chromium').split(',')) {
  test(name+' launcher, taskbar and room styles', {timeout:180000}, async t=>{
    const directory=mkdtempSync(join(tmpdir(),'bloom-style-'));
    const key=randomUUID(),errors=[];
    const first=JSON.parse(readFileSync(new URL('../server/starters.json',import.meta.url)))[0];
    const service=app({directory,readSystem:()=>({cpu:'Fixture',load:0,free:4e9,total:8e9,uptime:3600,gpu:[]}),starters:[{...first,live:null,style:{configured:false},
      card:{name:'Sakura',description:'A host at a café by the sea.',first_mes:'“The ferry leaves at sunset.” Do we have time for one more coffee?'}}],
      fetcher:async()=>Response.json({data:[{id:'Qwen4'}]})});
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
    const {id:chat,room}=core.state().chats[0];
    await core.action('connect',{name:'Local',url:'https://test.invalid/v1'});
    await core.action('renameChat',{chat,title:'Last ferry'});
    await installExamples(core,room);
    const shots=process.env.SHOTS && join(process.env.SHOTS,name);
    if(shots)mkdirSync(shots,{recursive:true});
    browser=await ({chromium,webkit,firefox})[name].launch();
    const open=async(width,height)=>{
      const p=await browser.newPage({viewport:{width,height},hasTouch:width<640,deviceScaleFactor:process.env.STYLE_GALLERY?(width<640 ? .65 : .56):1,
        extraHTTPHeaders:{'X-Workspace':key},ignoreHTTPSErrors:true});
      p.setDefaultTimeout(5000);
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(address);
      await p.locator('.composer textarea').first().waitFor();
      return p;
    };
    const shot=async(p,id)=>{
      await p.waitForTimeout(420);
      const boxes=await p.evaluate(()=>[...document.querySelectorAll('button, summary, input, textarea, select, [role=heading]')]
        .filter(e=>e.offsetWidth>0 && !e.closest('[inert]')).map(e=>{
          const b=e.getBoundingClientRect();
          return [e.getAttribute('aria-label')||e.innerText||e.title,...[b.x,b.y,b.width,b.height].map(Math.round)];
        }));
      if(process.env.STYLE_GALLERY && ['theme','customize','saved','app-wide'].includes(id)){
        mkdirSync(process.env.STYLE_GALLERY,{recursive:true});
        await p.screenshot({path:join(process.env.STYLE_GALLERY,'app-'+id+'.jpg'),type:'jpeg',quality:80,animations:'disabled'});
      }
      if(shots){
        await p.screenshot({path:join(shots,id+'.png')});
        writeFileSync(join(shots,id+'.json'),JSON.stringify(boxes));
      }
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        [...document.querySelectorAll('main>nav,.homegrid,.bLauncher .interior,.themesApp .page')].every(
          el=>el.scrollWidth<=el.clientWidth+1)));
    };
    const click=(p,label)=>p.getByRole('button',{name:label,exact:true}).first().click();
    const phone=await open(390,844);
    await click(phone,'Home');
    await shot(phone,'home');
    assert.equal(await phone.locator('.homegrid').count(),0);
    await click(phone,'Recents');
    await shot(phone,'recents');
    for(const [category,id] of [['Room apps','room-apps'],['System tools','system-tools'],['Workspace','workspace']]){
      await phone.locator('.bLauncher .pageNames').getByText(category).tap();
      await phone.locator('.bLauncher .page[aria-label="'+category+'"]:not([inert])').waitFor();
      await shot(phone,id);
    }
    await phone.setViewportSize({width:320,height:568});
    await shot(phone,'small');
    await phone.setViewportSize({width:390,height:844});
    await click(phone,'Themes');
    await phone.locator('.scopeBar').first().waitFor();
    const pane=phone.locator('.window[data-surface=themes]');
    const tab=async label=>{
      await pane.locator('.pageNames').getByRole('button',{name:label,exact:true}).tap();
      await pane.locator('.page[aria-label="'+label+'"]:not([inert])').waitFor();
    };
    await shot(phone,'theme');
    for(const width of [320,360,768,1280,1920,390]){
      await phone.setViewportSize({width,height:width<390?660:844});
      await shot(phone,'themes-'+width);
    }
    const desk=await open(1280,800);
    await click(desk,'Notes');
    await desk.getByLabel('Note text').fill('Meet Sakura at the café.');
    await shot(desk,'desk');
    await click(desk,'Apps');
    await shot(desk,'apps');
    assert.equal(await desk.locator('.bBuild').count(),0,'give running apps room on the bar');
    assert.equal(await phone.getByRole('group',{name:'Desktop style'}).count(),1);
    await desk.keyboard.press('Escape');
    await desk.locator('.bLauncher').waitFor({state:'hidden'});
    const gallery=phone.locator('.themeGallery');
    const guide=phone.locator('.themeRescue');
    const title=desk.locator('.window > header').first();
    const note=desk.getByLabel('Note text');
    const waiting=(p,css)=>p.waitForFunction(expected=>
      (document.querySelector('[data-room-css]')?.textContent||'')===expected,compileThemeCSS(css));
    const viaPhone=async locator=>{
      // A vertical gesture in the active settings page should keep the current tab.
      await locator.evaluate(target=>{
        const pane=target.closest('.page');
        const rect=pane.getBoundingClientRect(),box=target.getBoundingClientRect();
        if (box.top<rect.top || box.bottom>rect.bottom) pane.scrollTop+=box.top-rect.top-rect.height/2;
      });
      await locator.tap();
    };
    const record=process.env.STYLE_GALLERY;
    const other=record ? await open(390,844) : null;
    if (record) mkdirSync(record,{recursive:true});
    const picture=async id=>{
      if(!record) return;
      await desk.waitForTimeout(280);
      for(const [p,size] of [[desk,'wide'],[other,'phone']]){
        await p.screenshot({path:join(record,id+'-'+size+'.jpg'),type:'jpeg',quality:61,animations:'disabled'});
      }
    };
    if(record){
      for (const label of ['Glass','Matte','Paper','Terminal']){
        const id=label.toLowerCase();
        await viaPhone(phone.getByRole('group',{name:'Desktop style'}).getByRole('button',{name:label,exact:true}));
        for(const p of [desk,other]) await p.locator('main[data-material='+id+']').waitFor();
        await picture(id);
      }
    }
    await gallery.locator('.themeChoices button').first().waitFor();
    assert.equal(await gallery.locator('.themeChoices button').count(),themeLibrary.length);
    const find=gallery.getByLabel('Find a theme');
    await find.fill('zzmissing');
    await gallery.getByRole('status').waitFor();
    await shot(phone,'no-matches');
    await find.fill('Spellbook');
    assert.equal(await gallery.locator('.themeChoices button').count(),1);
    await find.fill('');
    await shot(phone,'library');
    for(const entry of themeLibrary.filter(t=>record||['Sea Glass','Blueprint','Amber CRT','Spellbook'].includes(t.name))){
      const target=gallery.getByRole('button',{name:entry.name,exact:true});
      await viaPhone(target);
      for (const p of [phone,desk,...(other?[other]:[])]) {
        await waiting(p,entry.css);
        assert.equal(await p.locator('main').getAttribute('data-material'),entry.material);
        assert.ok(await p.locator('main>nav').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.ok(await p.evaluate(()=>[...document.querySelector('style[data-room-css]').sheet.cssRules].every(rule=>rule.style.length>0)));
      }
      assert.equal(await target.getAttribute('aria-pressed'),'true');
      assert.equal(await note.inputValue(),'Meet Sakura at the café.');
      await picture(entry.id);
      if(record) console.log(entry.name);
      if (entry.name==='Spellbook'||entry.name==='Amber CRT') await shot(desk,entry.id);
      if(entry.material==='paper'){
        assert.ok(await desk.locator('.prose .dialogue').first().evaluate(el=>
          getComputedStyle(el).color===getComputedStyle(el.parentElement).color && getComputedStyle(el).color!=='rgb(255, 255, 255)'));
      }
    }
    await tab('Customize');
    await shot(phone,'customize');
    const controls=phone.locator('.themesApp .surfaceControls');
    const material=controls.getByLabel('Surface style',{exact:true});
    await material.selectOption('matte');
    await controls.getByLabel('Color',{exact:true}).fill('#13283c');
    await desk.waitForFunction(()=>getComputedStyle(document.querySelector('main>nav')).backgroundColor==='rgb(19, 40, 60)');
    await viaPhone(controls.getByRole('button',{name:'Reset this style'}));
    await desk.waitForFunction(()=>!document.querySelector('main>nav').hasAttribute('data-own-style'));
    await waiting(desk,await guide.getByLabel('Theme CSS').inputValue());
    await viaPhone(guide.locator('summary').first());
    const editor=guide.getByLabel('Theme CSS');
    const base=await editor.inputValue();
    assert.ok(base.length>0);
    const apply=guide.getByRole('button',{name:'Apply CSS'});
    await editor.fill('.taskbar { display: none }');
    await viaPhone(apply);
    await guide.getByRole('alert').waitFor();
    await shot(phone,'failed-edit');
    await waiting(desk,base);
    const paint=base+'\n.taskbar { background:#092735; color:#d7f9fb } .titlebar, .header {background:linear-gradient(90deg,#154233,#1e5c53); color:white} .phone .titlebar .title {color:#e8f4ef}';
    await editor.fill(paint);
    await viaPhone(apply);
    await waiting(desk,paint);
    await desk.waitForFunction(()=>getComputedStyle([...document.querySelectorAll('.window > header button')].at(-1)).color==='rgb(255, 255, 255)');
    const ink=el=>getComputedStyle(el).color;
    assert.equal(await desk.locator('main>nav').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(9, 39, 53)');
    assert.equal(await desk.locator('main>nav .pins button svg').first().evaluate(ink),'rgb(215, 249, 251)');
    assert.match(await title.evaluate(el=>getComputedStyle(el).backgroundImage),/gradient/);
    assert.equal(await title.locator('strong').evaluate(ink),'rgb(255, 255, 255)');
    assert.equal(await phone.locator('.window > header strong').first().evaluate(ink),'rgb(232, 244, 239)');
    assert.equal(await title.locator('button').last().evaluate(ink),'rgb(255, 255, 255)');
    await shot(desk,'custom');
    const saved=phone.locator('.savedDesktops');
    await tab('Saved');
    await shot(phone,'empty');
    await saved.getByLabel('Desktop configuration name').fill('Café');
    await viaPhone(saved.getByRole('button',{name:'Save',exact:true}));
    const restore=saved.getByRole('button',{name:'Use style from Café'});
    await restore.waitFor();
    await shot(phone,'saved');
    assert.equal(core.state().desktopConfigs[room][0].windows.some(w=>w.id==='themes'),false);
    await tab('Customize');
    await viaPhone(guide.getByRole('button',{name:'Clear CSS'}));
    await waiting(desk,'');
    await tab('Saved');
    await viaPhone(restore);
    await waiting(desk,paint);
    assert.equal(await note.inputValue(),'Meet Sakura at the café.');
    assert.equal(await phone.locator('.themesApp .page[aria-label=Saved]:not([inert])').count(),1);
    await phone.goto(address+'/?plain=1');
    await phone.locator('main>nav').waitFor();
    assert.equal(await phone.locator('[data-room-css]').count(),0);
    await waiting(desk,paint);
    await phone.goto(address);
    await waiting(phone,paint);
    await click(desk,'Apps');
    await desk.locator('.bLauncher .shortcut[title=Themes]').click();
    const editorWindow=desk.locator('.window[data-surface=themes]');
    await editorWindow.waitFor();
    await shot(desk,'app-wide');
    // Native vertical motion must propagate from a shortcut through the
    // horizontal snap track to the whole Recents dialog.
    if (name === 'chromium') {
      for(let i=1;i<=48;i++) {
        const id='signal-'+i,folder=join(directory,'apps',id);
        mkdirSync(folder);
        writeFileSync(join(folder,'manifest.json'),JSON.stringify({id,name:'Signal post '+i,version:'one'}));
        writeFileSync(join(folder,'index.html'),'<title>Signal</title>');
      }
      const session=await phone.context().newCDPSession(phone);
      async function swipe(x,y,dx,dy) {
        const touch=(type,t)=>session.send('Input.dispatchTouchEvent',{
          type,touchPoints:type==='touchEnd'?[]:[{x:x+dx*t,y:y+dy*t,id:1}],
        });
        await touch('touchStart',0);
        for(let i=1;i<=12;i++) {
          await touch('touchMove',i/12);
          await phone.waitForTimeout(16);
        }
        await touch('touchEnd',1);
        await phone.waitForTimeout(540);
      }
      await click(phone,'Home');
      await click(phone,'Recents');
      const launcher=phone.locator('.bLauncher');
      const last=launcher.locator('button').filter({hasText:'Signal post 48'});
      await last.waitFor({state:'attached'});
      const track=launcher.locator('.pageTrack');
      const active=()=>launcher.locator('.page:not([inert])').getAttribute('aria-label');
      await swipe(340,(await track.boundingBox()).y+45,-260,0);
      assert.equal(await active(),'Room apps');
      await swipe(175,625,0,-340);
      assert.ok(await launcher.locator('.interior').evaluate(el=>el.scrollTop>100));
      assert.equal(await active(),'Room apps');
      await shot(phone,'many');
      await swipe(48,400,280,0);
      assert.equal(await active(),'Workspace');
      await launcher.locator('.pageNames').getByText('Room apps').tap();
      await launcher.locator('.page[aria-label="Room apps"]:not([inert])').waitFor();
      await last.scrollIntoViewIfNeeded();
      await shot(phone,'last');
      const box=await last.boundingBox();
      assert.ok(box.y>0 && box.y+box.height<(await phone.locator('nav.mobile').boundingBox()).y);
    }
    assert.deepEqual(errors,[]);
  });
}
