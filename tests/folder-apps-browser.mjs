// npm run build && BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/folder-apps-browser.mjs
// Set CHECK_FREEDOOM=1 on the original host for the optional local WebAssembly port.
import { openMobileApp } from './mobile-launcher.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, firefox, webkit } from 'playwright';
import { build } from 'esbuild';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';

const engines={chromium,firefox,webkit};
const button=(page,name)=>page.getByRole('button',{name,exact:true}).first();
const shot=async(p,file)=>{if(process.env.SHOTS)await p.screenshot({path:join(process.env.SHOTS,file+'.png')});};

async function fixture(t,name) {
  const directory=mkdtempSync(join(tmpdir(),'bloom-web-trial-'));
  const prompts=[],errors=[];
  const service=app({directory,starters:[{source:'trial',card:{name:'Sakura',first_mes:'Hello'}}],fetcher:async(url,init)=>{
    if(url.endsWith('/models'))return Response.json({data:[{id:'local'}]});
    assert.ok(url.endsWith('/chat/completions'));
    prompts.push(JSON.parse(init.body).messages);
    return Response.json({choices:[{message:{content:'A copper moon'},finish_reason:'stop'}]});
  }});
  // Asset fetches must use normal browser headers for the opaque sandbox.
  const {server}=lanServer(directory,(req,res)=>req.socket.remoteAddress==='127.0.0.1'
    ? service.handle(req,res) : res.writeHead(403).end());
  let browser;
  t.after(async()=>{
    await browser?.close();
    server.close();
    server.closeAllConnections();
    await service.close();
    rmSync(directory,{recursive:true,force:true});
  });
  server.listen(0,'0.0.0.0');await once(server,'listening');
  const {core}=service;
  await core.action('connect',{name:'Local',url:'https://local.invalid/v1'});
  const {room}=core.state().chats[0];
  const read=()=>core.vaultApp(core.state().rooms.find(r=>r.id===room).vaultApps[0]?.id,room);
  browser=await engines[name].launch();
  async function open(width) {
    const p=await browser.newPage({viewport:{width,height:820},hasTouch:width<640,ignoreHTTPSErrors:true});
    p.setDefaultTimeout(10000);
    p.on('pageerror',err=>errors.push(err.message));
    p.on('response',r=>{if(r.status()>=400)errors.push([r.status(),r.url()])});
    await p.goto('https://127.0.0.1:'+server.address().port);
    await p.locator('.composer textarea').first().waitFor();
    return p;
  }
  return {directory,open,read,errors,prompts};
}

for (const name of (process.env.BLOOM_TEST_BROWSER||'chromium').split(',')) {
  test(name+' standalone TypeScript build, module import, user-approved task, laptop save, update and rollback',async t=>{
    const {directory,open,read,errors,prompts}=await fixture(t,name);
    const p=await open(360);
    const folder=join(directory,'apps','orbit');
    mkdirSync(join(folder,'assets'),{recursive:true});
    const release=async version=>{
      await build({stdin:{contents:`
        const name: string = (await import('./names.mjs')).target;
        const host = window.bloom;
        const count = document.querySelector('output');
        count.textContent = host.state?.number ?? '0';
        document.querySelector('#observe').onclick = () => {
          const number = Number(count.textContent)+1;
          count.textContent = number;
          host.save({number, private:'red lantern'});
          host.expose({name,number});
        };
        document.querySelector('#name').onclick = () => host.proposeTask('Describe '+name);
        document.querySelector('#visit').onclick = () => host.interact('Visited '+name);
        addEventListener('bloom:task',({detail})=>{if(detail.status==='done')document.querySelector('p').textContent=detail.text});
        document.querySelector('h1').textContent=name+' '+${JSON.stringify(version)};
      `,loader:'ts'},format:'esm',outfile:join(folder,'assets/main.mjs')});
      writeFileSync(join(folder,'assets/names.mjs'),'export const target="Mars"');
      writeFileSync(join(folder,'index.html'),'<!doctype html><html><head><script type="module" src="./assets/main.mjs"></script></head><body><h1></h1><output></output><button id="observe">Observe</button><button id="name">Describe</button><button id="visit">Visit</button><p></p></body></html>');
      writeFileSync(join(folder,'manifest.json'),JSON.stringify({id:'orbit',name:'Orbit',version}));
    };
    await release('one');
    await openMobileApp(p, 'Room apps', 'Install Orbit', 'tap');
    const ui=page=>page.frameLocator('iframe[title="Orbit"]').first();
    const orbit=ui(p);
    await orbit.getByText('Mars one').waitFor();
    assert.equal(await orbit.locator('body').evaluate(()=>self.origin),'null');
    await button(orbit,'Observe').tap();
    for(let i=0;i<100&&read()?.exposed?.number!==1;i++)await delay(40);
    assert.equal(read().exposed.number,1);
    await button(orbit,'Describe').tap();
    assert.equal(prompts.length,0);
    await button(p,'Run once').tap();
    await p.locator('.taskAnswer').waitFor();
    await button(p.locator('.taskPanel'),'Back to app').tap();
    await orbit.getByText('A copper moon').waitFor();
    assert.equal(prompts.length,1);
    assert.equal(prompts[0].length,1);
    assert.equal(prompts[0][0].content,'Describe Mars');
    const laptop=await open(1366);
    await button(laptop,'Apps').click();
    await button(laptop.locator('.bLauncher'),'Orbit').click();
    await ui(laptop).getByText('1',{exact:true}).waitFor();
    await release('two');
    await button(p,'App menu').tap();
    await p.getByRole('menuitem',{name:/Update from folder/}).tap();
    await orbit.getByText('Mars two').waitFor();
    await ui(laptop).getByText('Mars two').waitFor();
    await button(orbit,'Observe').tap();
    for(let i=0;i<100&&read().exposed?.number!==2;i++)await delay(40);
    assert.equal(read().exposed.number,2);
    await button(p,'App menu').tap();
    await p.getByRole('menuitem',{name:/Versions/}).tap();
    await button(p,'Rollback').tap();
    await orbit.getByText('Mars one').waitFor();
    await ui(laptop).getByText('2',{exact:true}).waitFor();
    assert.equal(read().version,3);
    await button(ui(laptop),'Visit').click();
    for(let i=0;i<100&&prompts.length<2;i++)await delay(40);
    assert.equal(prompts.length,2);
    assert.equal(prompts[1].at(-1).content,'[Orbit · Visited Mars]');
    assert.ok(!JSON.stringify(prompts[1]).includes('red lantern'));
    assert.deepEqual(errors,[]);
  });

  if(process.env.CHECK_FREEDOOM) test(name+' local Freedoom asset load, launch, input and rotation',async t=>{
    const {directory,open,read,errors}=await fixture(t,name);
    execFileSync(process.execPath,['scripts/prepare-freedoom.mjs',join(directory,'apps','freedoom')]);
    const p=await open(390);
    await openMobileApp(p, 'Room apps', 'Install Freedoom', 'tap');
    const frame=p.frameLocator('iframe[title="Freedoom"]').first();
    await frame.locator('#play:enabled').waitFor({timeout:20000});
    await frame.locator('#level').selectOption('2');
    await shot(p,name+'-start');
    const game=p.frames().find(f=>f.url().includes('/web-app/'));
    assert.ok(await game.evaluate(()=>doom.FS.stat('/freedoom2.wad').size)>20_000_000);
    if(await frame.locator('#touch').getAttribute('aria-pressed')!=='true')await frame.locator('#touch').tap();
    await frame.locator('#play').tap();
    await frame.locator('#pad').waitFor();
    await delay(1200);
    assert.equal(read().exposed.status,'playing');
    assert.equal(JSON.parse(read().state).level,2);
    const angle=()=>game.evaluate(()=>doom._Web_GetViewAngle());
    const before=await angle();
    const {x,y,width,height}=await frame.locator('[data-key=ArrowRight]').boundingBox();
    if(name==='chromium'){
      const session=await p.context().newCDPSession(p);
      await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width/2,y:y+height/2}]});
      await delay(450);
      await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } else if(name==='firefox'){
      // In a Firefox touch context use an actual tap, rather than a mouse drag.
      await frame.locator('[data-key=ArrowRight]').tap();
    } else {
      await p.mouse.move(x+width/2,y+height/2);await p.mouse.down();await delay(450);await p.mouse.up();
    }
    await delay(200);
    assert.notEqual(await angle(),before);
    await shot(p,name+'-game');
    await p.setViewportSize({width:700,height:360});
    await delay(600);
    await shot(p,name+'-landscape');
    assert.equal(read().exposed.status,'playing');
    const clipped=await game.evaluate(()=>[...document.querySelectorAll('#pad button,#touch')].filter(b=>{
      if (b.hidden || !b.getClientRects().length) return false;
      const r=b.getBoundingClientRect();
      return r.left<0 || r.top<0 || r.right>innerWidth+1 || r.bottom>innerHeight+1 ||
        document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)!==b;
    }).map(b=>b.textContent));
    assert.deepEqual(clipped,[]);
    console.log(name,'audio',await game.evaluate(()=>doom.SDL2?.audioContext?.state));
    assert.deepEqual(errors,[]);
  });
}
