// Browser review of Models, Characters and AI Access in a disposable workspace.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, firefox, webkit } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { BUILTIN_APP_IDS } from '../server/app-tools.mjs';
import { llamaSwapFetch } from './llamaswap.mjs';
import { openMobileApp } from './mobile-launcher.mjs';

const directory=mkdtempSync(join(tmpdir(),'bloom-review-'));
const shots=process.env.SHOTS;
if(shots)mkdirSync(shots,{recursive:true});
const starters=JSON.parse(readFileSync(new URL('../server/starters.json',import.meta.url))).map(s=>({
  ...s,live:null,style:{configured:false},card:{...s.card,description:'A ship’s archivist who remembers the name of every boat in the harbor. She never boards the last ferry.'},
}));
const base='Qwen4-35B-A3B-Instruct-2507';
const ids=[base+'-Q4_K_M.gguf',base+'-Q8_0.gguf','research-lab/Qwen4-35B-EXL3','open-weights/Harbor-12B-v1.1-Instruct-BF16'];
const service=app({directory,starters,fetcher:async (url,opts)=>{
  if(url.startsWith('https://studio.invalid')) return Response.json({data:ids.map(id=>({id}))});
  return llamaSwapFetch(url,opts);
}});
const {server}=lanServer(directory,service.handle,'192.168.1.12');
const {core}=service;
const errors=[];
let browser;
try{
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const address='https://127.0.0.1:'+server.address().port;
  const room=core.state().rooms.find(r=>r.card.name==='Sakura').id;
  const chat=core.state().chats.find(c=>c.room===room).id;
  await core.action('connect',{name:'Local',url:'https://llamaswap-browser.invalid/v1'});
  await core.action('connect',{name:'Studio',url:'https://studio.invalid/v1'});
  await core.action('saveFile',{name:'ferry.md',body:'The last ferry leaves at ten.'});
  await core.action('fileAccess',{room,chat,expected:[],scope:'chat',mode:'read',files:['ferry.md']});
  await core.action('notesAccess',{room,chat,scope:'room',allNotes:true});
  await core.action('appPause',{id:BUILTIN_APP_IDS.notes,paused:true});
  const access=()=>core.state().rooms.find(r=>r.id===room);
  const expect=(condition,description)=>{if(!condition)errors.push(description);};
  browser=await ({chromium,firefox,webkit})[process.env.BLOOM_TEST_BROWSER||'chromium'].launch();
  const widths=[360,320,390,768,1280,1920];
  for(const [name,selector] of [['Models','.modelCatalogue'],['Characters','.characterLibrary'],['Settings','.accessPanel']]){
    const p=await browser.newPage({viewport:{width:360,height:780},hasTouch:true,ignoreHTTPSErrors:true,reducedMotion:'reduce'});
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(8000);
    if(process.env.UI_SCALE)await p.addInitScript(uiScale=>
      localStorage.setItem('bloom-a.ui',JSON.stringify({uiScale})),Number(process.env.UI_SCALE));
    await p.goto(address);
    await p.locator('.composer textarea').first().waitFor({state:'attached'});
    await openMobileApp(p,name==='Characters'?'Workspace':'System tools',name,'tap');
    const pane=p.locator('.window:visible').filter({has:p.locator(selector)}).last();
    await pane.waitFor();
    const win=p.locator('.window:visible').last();
    const capture=async id=>{
      for(const width of widths){
        await p.setViewportSize({width,height:width===320?640:width===360?780:844});
        await p.waitForTimeout(290);
        const boxes=await win.evaluate(el=>[...el.querySelectorAll('input,textarea,button,strong,select,summary,h3,small')].filter(n=>
          n.offsetWidth&&!n.closest('[inert]')).map(n=>{
            const b=n.getBoundingClientRect();
            return [n.getAttribute('aria-label')||n.innerText||n.title,...[b.x,b.y,b.width,b.height].map(Math.round)];
          }));
        const issues=await win.evaluate((el,id)=>{
          const scope=el.querySelector({editor:'.cardEditor',settings:'.accessPanel',models:'.modelCatalogue',characters:'.characterLibrary'}[id]);
          const bad=[];
          const w=el.getBoundingClientRect();
          if(w.right > innerWidth+1 || w.left < -1 || scope.scrollWidth>scope.clientWidth+1) bad.push('window width');
          const targets=[...scope.querySelectorAll('button,input,textarea,select')].filter(b=>b.offsetWidth&&!b.closest('[inert]'));
          for(const button of targets){
            const box=button.getBoundingClientRect();
            if(box.left<w.left-1||box.right>w.right+1||box.top<w.top||box.bottom>w.bottom)continue;
            const label=button.getAttribute('aria-label')||button.innerText||button.name;
            if(button.tagName==='BUTTON' && !button.innerText.trim() && ![...button.querySelectorAll('svg,b,img')].some(c=>c.getBoundingClientRect().width>0))
              bad.push('no visible label or icon '+label);
            if(innerWidth<=390 && (box.width<43.9||box.height<43.9))bad.push('small '+label);
            const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
            if(hit && !button.contains(hit) && hit.closest('button') && !hit.closest('button').contains(button))bad.push('covered '+label);
          }
          return bad;
        },id);
        errors.push(...issues.map(i=>id+' '+width+' '+i));
        if(shots){
          const path=join(shots,id+'-'+width);
          await p.screenshot({path:path+'.png',animations:'disabled'});
          writeFileSync(path+'.json',JSON.stringify(boxes));
        }
        console.log(id,width);
      }
      await p.setViewportSize({width:360,height:780});
      await p.waitForTimeout(300);
    };
    await capture(name.toLowerCase());
    if(name==='Models'){
      const menu=pane.locator('.modelCatalogue');
      assert.equal(await pane.locator('.pageTrack > .page').count(),3,'Each Models pane has a labeled tab');
      const search=menu.getByRole('searchbox');
      expect((await search.boundingBox()).y<(await menu.locator('.modelFilterChips').boundingBox()).y,'Search before model filters');
      expect(await menu.getByRole('button',{name:'Add API'}).count()===0,'API creation belongs on APIs');
      const current=menu.locator('.modelPick[aria-pressed=true]');
      expect(/Loaded/.test(await current.innerText()),'Loaded is separate from selection');
      for(const q of ['Q4_K_M','Q8_0']){
        await search.fill(q);
        expect((await menu.locator('.modelPick').innerText()).includes(q),'Precision visible for '+q);
      }
      await menu.locator('.modelPick').tap();
      const title=win.locator('.modelDetailTitle strong');
      assert.equal((await title.innerText()).trim(),ids[1],'Detail retains exact filename');
      assert.ok(await title.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Long identifier wraps');
      if(shots)await p.screenshot({path:join(shots,'identifier-360.png')});
      await win.getByRole('button',{name:'Back to models'}).tap();
      assert.equal(await search.inputValue(),'Q8_0');
    }
    if(name==='Settings'){
      const files=pane.getByRole('switch',{name:'Shared Files',exact:true});
      const notes=pane.getByRole('switch',{name:'Room notes',exact:true});
      const fileText=await files.innerText();
      expect(/read only/i.test(fileText)&&fileText.includes('ferry.md')&&/this chat/i.test(fileText),'Real file, permission and duration');
      expect(/paused in apps & jobs/i.test(await notes.innerText())&&await notes.isDisabled()&&await notes.isChecked(),'Paused saved setting stays visible');
      const revisions=()=>access().fileGrants.map(g=>g.revision);
      const other=(await core.action('new',{room})).chat;
      await core.action('fileAccess',{room,chat:other,scope:'chat',mode:'propose',files:['ferry.md'],expected:revisions()});
      const untouched=access().fileGrants.find(g=>g.chat===other);
      await p.reload();
      await p.locator('.composer textarea').first().waitFor({state:'attached'});
      if (!await pane.isVisible()) await openMobileApp(p,'System tools','Settings','tap');
      await pane.waitFor();
      const checked=async flag=>pane.locator('[aria-label="Shared Files"][aria-checked='+flag+']').waitFor();
      await files.tap();
      await checked(false);
      assert.deepEqual(access().fileGrants,[untouched],'Other chat grant preserved on revoke');
      await files.tap();
      await checked(true);
      assert.deepEqual(access().fileGrants.find(g=>g.chat===other),untouched,'Other chat grant preserved on enable');
      expect(access().fileGrants.find(g=>g.chat===chat)?.scope==='chat','Stay in this chat with other custom grants');
      await core.action('fileAccess',{room,chat,scope:'room',mode:'direct',allFiles:true,expected:revisions()});
      const standing=access().fileGrants;
      const item='lighthouse.html';
      core.uploadFile(item,Buffer.from('<h1>Harbor</h1>'));
      const file=(await core.action('listFiles',{query:item})).items.find(f=>f.name===item);
      await core.action('fileAccess',{room,chat,scope:'once',mode:'read',file,files:[item],expected:revisions()});
      await p.reload();
      await p.locator('.composer textarea').first().waitFor({state:'attached'});
      if (!await pane.isVisible()) await openMobileApp(p,'System tools','Settings','tap');
      const share=pane.locator('.fileShare');
      await share.getByText(/lighthouse.html/).waitFor();
      expect(/Next reply.*After sharing ends.*Read, edit and create/s.test(await share.innerText()),'Next reply above room grant');
      if(shots)await p.screenshot({path:join(shots,'html-360.png')});
      await share.getByRole('button',{name:'End share'}).tap();
      await checked(true);
      assert.deepEqual(access().fileGrants,standing,'End share preserves room text access');
    }
    if(name==='Characters'){
      const search=pane.getByRole('searchbox',{name:'Search characters or tags'});
      await search.fill('Saku');
      expect((await win.getByRole('button',{name:'Edit Sakura',exact:true}).innerText()).includes('Edit'),'Visible Edit action');
      await win.getByRole('button',{name:'Edit Sakura',exact:true}).tap();
      await win.locator('.cardEditor textarea[name=description]').waitFor();
      await capture('editor');
      const editor=win.locator('.cardEditor');
      const description=editor.locator('textarea[name=description]');
      const save=editor.getByRole('button',{name:'Save',exact:true});
      expect((await description.boundingBox()).y<(await editor.locator('.artSlots').boundingBox()).y,'Description before artwork');
      expect(await save.isDisabled(),'Unchanged card cannot be saved');
      const original=await description.inputValue();
      await description.fill('A different description.');
      expect(await save.isEnabled(),'Edited card can be saved');
      await description.fill(original);
      expect(await save.isDisabled(),'Reverted field clears dirty state');
      await editor.getByRole('button',{name:'Back',exact:true}).tap();
      expect(await search.inputValue()==='Saku','Query retained after Back');
    }
    await p.close();
  }
  assert.deepEqual(errors,[]);
}finally{
  await browser?.close();
  server.close();
  server.closeAllConnections();
  await service.close();
  rmSync(directory,{recursive:true,force:true});
}
