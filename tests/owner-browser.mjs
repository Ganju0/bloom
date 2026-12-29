// Run after npm run build. Each run gets an isolated workspace and browser profiles.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, firefox, webkit } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { openMobileApp } from './mobile-launcher.mjs';

const dir = mkdtempSync(join(tmpdir(), 'bloom-owner-browser-'));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots,{recursive:true});
const service = app({directory:dir, requireOwner:true, agentOptions:{history:'project'}});
const { server } = lanServer(dir, service.handle, '192.168.1.12');
const engine = process.env.BLOOM_TEST_BROWSER || 'chromium';
let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  const baseURL = 'https://127.0.0.1:' + server.address().port;
  browser = await ({chromium,firefox,webkit})[engine].launch();
  const options = {baseURL, ignoreHTTPSErrors:true, reducedMotion:'no-preference'};
  const mobile = await browser.newContext({...options,hasTouch:true,viewport:{width:360,height:780}});
  const laptop = await browser.newContext({...options,viewport:{width:1280,height:800}});
  const phone = await mobile.newPage();
  const second = await laptop.newPage();
  const errors = [];
  for (const page of [phone,second]) {
    page.setDefaultTimeout(10000);
    page.on('pageerror', err => errors.push(err.message));
  }
  async function checkBlossom(page,quality = 'medium') {
    const frame = await page.locator('iframe.ownerWallpaper').elementHandle();
    assert.equal(await frame.getAttribute('sandbox'),'allow-scripts');
    const scene = await frame.contentFrame();
    await scene.waitForFunction(({quality,width,height}) => {
      const canvas = document.querySelector('#sky');
      return document.documentElement.dataset.quality === quality && canvas?.width === width &&
        canvas.height === height && (document.querySelector('#drift').width === 1) === (quality === 'low');
    },{quality,...page.viewportSize()});
    assert.equal(await page.locator('.ownerBrand img').evaluate(async img => {
      await img.decode();
      return img.naturalWidth === img.naturalHeight && img.naturalWidth >= 512;
    }),true);
  }
  const screen = async (page,name) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (await page.locator('.ownerPanel').count()) {
      await checkBlossom(page);
      const boxes = await page.locator('.ownerPanel :is(h1,p,input,button,small,[role=alert])').evaluateAll(nodes =>
        nodes.map(el => ({tag:el.tagName,text:el.textContent,box:el.getBoundingClientRect().toJSON()})));
      if (shots) writeFileSync(join(shots,name+'.json'),JSON.stringify(boxes));
      for (const entry of boxes) {
        assert.ok(entry.box.x >= 0 && entry.box.right <= page.viewportSize().width);
        if (entry.tag==='INPUT' || entry.tag==='BUTTON') assert.ok(entry.box.height>=44);
      }
    }
    if (shots) await page.screenshot({path:join(shots,name+'.png')});
  };
  const credential = {username:'river',password:'tulip-42'};
  const fill = async (page, password=credential.password) => {
    await page.getByLabel('Username').fill(credential.username);
    await page.locator('#ownerPassword').fill(password);
  };
  for (const page of [phone,second]) {
    await page.goto('/');
    await page.getByRole('heading',{name:'Create your account'}).waitFor();
    await checkBlossom(page);
  }
  await phone.emulateMedia({reducedMotion:'reduce'});
  await checkBlossom(phone,'low');
  await phone.emulateMedia({reducedMotion:'no-preference'});
  await checkBlossom(phone);
  for (const width of [320,360,768,1280,1920]) {
    await second.setViewportSize({width,height:800});
    await screen(second,'setup-'+width);
  }
  await second.setViewportSize({width:1280,height:800});
  assert.equal(await phone.locator('#ownerHint').innerText(),'At least 8 characters');
  await fill(phone,'tulip-4');
  await phone.getByRole('button',{name:'Show password'}).tap();
  assert.equal(await phone.locator('#ownerPassword').getAttribute('type'),'text');
  await phone.getByRole('button',{name:'Hide password'}).tap();
  await phone.locator('button[type=submit]').tap();
  await phone.getByRole('alert').waitFor();
  assert.match(await phone.getByRole('alert').innerText(),/at least 8 characters/);
  await screen(phone,'short');
  await phone.setViewportSize({width:320,height:350});
  await fill(phone);
  await phone.locator('button[type=submit]').tap();
  await phone.setViewportSize({width:360,height:780});
  await phone.locator('nav.mobile').waitFor();
  console.log('phone setup');
  await openMobileApp(phone,'Workspace','Characters','tap');
  await phone.getByRole('button',{name:'Personas',exact:true}).tap();
  await phone.getByText('Chatting as river',{exact:true}).waitFor();
  await screen(phone,'persona');
  await phone.getByRole('button',{name:'New persona',exact:true}).tap();
  await phone.getByLabel('Persona name').fill('Robin');
  await phone.getByRole('button',{name:'Save persona',exact:true}).tap();
  await phone.getByLabel('Default for new chats').waitFor();
  assert.equal(await phone.locator('.personaChoice option:checked').innerText(),'river');
  await phone.locator('.personaList button.settingRow').filter({hasText:'Robin'}).tap();
  await phone.getByText('Chatting as Robin',{exact:true}).waitFor();
  await screen(phone,'reset-persona');
  await phone.getByRole('button',{name:'Reset this branch to river'}).tap();
  await phone.getByText('Chatting as river',{exact:true}).waitFor();
  await screen(phone,'restored-persona');
  await phone.reload();
  await phone.locator('nav.mobile').waitFor();
  await fill(second);
  await second.locator('button[type=submit]').click();
  await second.getByRole('heading',{name:'Sign in'}).waitFor();
  await screen(second,'already-claimed');
  await second.reload();
  await second.getByRole('heading',{name:'Sign in'}).waitFor();
  await screen(second,'login');
  await fill(second,'a different password');
  await second.locator('button[type=submit]').click();
  await second.getByRole('alert').waitFor();
  await screen(second,'wrong-password');
  await fill(second);
  await second.locator('#ownerPassword').press('Enter');
  await second.locator('nav.taskbar').waitFor();
  console.log('laptop sign-in');
  // A sandboxed module and its relative fetch must work without exposing the login cookie.
  const folder = join(dir,'apps','garden');
  mkdirSync(folder,{recursive:true});
  writeFileSync(join(folder,'manifest.json'),JSON.stringify({id:'garden',name:'Garden',version:'1.0',description:'Flowers'}));
  writeFileSync(join(folder,'index.html'),'<script type="module" src="garden.js"></script><p id="plant"></p>');
  writeFileSync(join(folder,'garden.js'),"fetch('./plant.json').then(r=>r.json()).then(x=>document.querySelector('#plant').textContent=x.name)");
  writeFileSync(join(folder,'plant.json'),JSON.stringify({name:'Peony'}));
  const {room}=service.core.state().chats[0];
  const {app:installed}=await service.core.action('webAppInstall',{room,id:'garden'});
  const entry='/web-app/'+installed.id+'/1/index.html?id='+installed.id+'&room='+room+'&v=1';
  await second.evaluate(src => {
    const frame=document.createElement('iframe');
    frame.id='test-garden';
    frame.sandbox='allow-scripts';
    frame.src=src;
    document.body.appendChild(frame);
  },entry);
  await second.frameLocator('#test-garden').getByText('Peony').waitFor();
  const asset = await second.frameLocator('#test-garden').locator('base').evaluate(el=>el.href+'plant.json');
  console.log('authenticated Web App loaded its module and data');
  await second.locator('#test-garden').evaluate(el=>el.remove());
  await openMobileApp(phone,'System tools','Settings','tap');
  await phone.getByRole('button',{name:'Security',exact:true}).tap();
  await phone.locator('.ownerSecurity').waitFor();
  await screen(phone,'security');
  await phone.getByText('Recent sign-ins').tap();
  await phone.getByText(/Failed ·/).waitFor();
  await phone.getByText('Recent sign-ins').tap();
  await phone.getByRole('button',{name:'Edit IPs'}).tap();
  await phone.getByLabel('Only allow selected IPs').check();
  await phone.getByLabel('LAN or VPN addresses').fill('100.64.0.16');
  await screen(phone,'allowed');
  await phone.getByLabel('Current password').fill(credential.password);
  await phone.getByRole('button',{name:'Save IP settings'}).tap();
  await phone.getByRole('button',{name:'Edit IPs'}).waitFor();
  await phone.locator('.ownerSecurity').getByRole('button',{name:'Sign out',exact:true}).last().tap();
  await phone.getByLabel('Current password').fill(credential.password);
  await phone.getByRole('button',{name:'Sign out session'}).tap();
  await second.getByRole('heading',{name:'Sign in'}).waitFor();
  assert.equal((await laptop.request.get(asset)).status(),401);
  console.log('revoked the other browser and closed its event stream');
  await phone.locator('.ownerSecurity').getByRole('button',{name:'Sign out',exact:true}).tap();
  await phone.getByRole('heading',{name:'Sign in'}).waitFor();
  await screen(phone,'signed-out');
  await phone.evaluate(() => localStorage.setItem('bloom-a.blossomQuality','"low"'));
  await phone.reload();
  await checkBlossom(phone,'low');
  await phone.evaluate(() => localStorage.setItem('bloom-a.blossomQuality','"high"'));
  await phone.reload();
  await checkBlossom(phone,'high');
  await phone.evaluate(() => localStorage.setItem('bloom-a.ui',JSON.stringify({reduced:true})));
  await phone.reload();
  await checkBlossom(phone,'low');
  console.log('login follows device quality and reduced motion');
  for (const context of [mobile,laptop]) assert.equal((await context.request.get('/api/state')).status(),401);
  assert.deepEqual(errors,[]);
  console.log(engine,'passed');
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
  await service.close();
  rmSync(dir,{recursive:true,force:true});
}
