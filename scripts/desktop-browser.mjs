// Opt-in live check. Serve only the disposable workspace to two fresh pages.
// No control requests, provider credentials, external resources or retained
// screenshots. Run this only with a trusted local model.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { app } from '../server/index.mjs';
import { lanAddress, lanServer } from '../server/lan.mjs';

const allowed = new Set(['/', '/bloom.js', '/bloom.css', '/api/state', '/api/thread', '/api/events',
  '/api/decoration', '/api/wallpaper', '/api/background', '/api/system', '/api/art']);
const button = (page,name) => page.getByRole('button',{name,exact:true}).first();

export async function startDesktopProbe(settings, timeout) {
  const {chromium} = await import('playwright');
  const key = randomUUID();
  const ip = lanAddress(process.env.BLOOM_LAN_IP);
  const pages = [];
  let service, server, browser;
  const abort = () => { void browser?.close().catch(()=>{}); };
  async function close() {
    timeout.removeEventListener('abort',abort);
    await browser?.close().catch(()=>{});
    server?.close();
    server?.closeAllConnections();
    await service?.close();
  }
  try {
    service = app({...settings,readSystem:async()=>({cpu:'Test CPU',gpu:[],total:1,free:1})});
    ({server} = lanServer(settings.directory, (req,res) => {
      const path = req.url.split('?')[0];
      if (req.headers['x-test-device'] !== key || req.method !== 'GET' ||
          !(allowed.has(path) || /^\/fonts\/[\w-]+\.woff2$/.test(path))) return res.writeHead(404).end();
      return service.handle(req,res);
    },ip));
    server.listen(0,'0.0.0.0');
    await once(server,'listening');
    const origin = 'https://' + ip + ':' + server.address().port;
    browser = await chromium.launch({timeout:15000});
    timeout.throwIfAborted();
    timeout.addEventListener('abort',abort,{once:true});
    for (const [width,height] of [[390,844],[1366,860]]) {
      const context = await browser.newContext({
        viewport:{width,height}, hasTouch:width===390, ignoreHTTPSErrors:true,
        serviceWorkers:'block',acceptDownloads:false,
      });
      const page = await context.newPage();
      // Add the capability only on requests to this exact test listener.
      await context.route('**/*',route=>{
        const request=route.request();
        if (request.method()!=='GET' || new URL(request.url()).origin!==origin) return route.abort();
        return route.continue({headers:{...request.headers(),'x-test-device':key}});
      });
      await context.routeWebSocket(/.*/,socket=>socket.close());
      page.setDefaultTimeout(6000);
      pages.push(page);
    }
    async function show(page,restore=false) {
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.locator('.composer textarea').first().waitFor();
      if (restore) {
        await button(page,'Chat menu').click();
        await button(page,'Restore chat theme').click();
      }
      if (page.viewportSize().width===390) {
        // Compact mode itself is a device preference and survives the tab.
        const compact=button(page,'Compact chat');
        const expand=button(page,'Full chat');
        await compact.or(expand).first().waitFor();
        if (await compact.isVisible()) await compact.click();
        await expand.waitFor();
      }
    }
    async function reading(expected,binding) {
      const names=await Promise.all(pages.map(async page=>{
        const frame=page.frameLocator('iframe.decoration');
        const field=frame.locator('[data-bloom]').filter({
          hasText:expected==='1.2' ? /(^|[^0-9.])1\.2([^0-9]|$)/ : /(^|[^0-9.])1\.8([^0-9]|$)/,
        }).last();
        try {
          await field.waitFor({state:'visible'});
          const box=await field.boundingBox();
          const viewport=page.viewportSize();
          if (!box || box.x<0 || box.y<0 || box.x+box.width>viewport.width || box.y+box.height>viewport.height) return null;
          return await field.getAttribute('data-bloom');
        } catch { return null; }
      }));
      const selected=binding || names[0];
      return selected && names.every(n=>n===selected) ? selected : null;
    }
    return {
      core:service.core, close, reading,
      open:()=>Promise.all(pages.map(page=>show(page))),
      async restore(binding) {
        // A reload in the same tab would keep the active theme. A fresh
        // tab must start in the room look until the user restores it.
        await Promise.all(pages.map(async (previous, index)=>{
          const fresh = await previous.context().newPage();
          fresh.setDefaultTimeout(6000);
          pages[index] = fresh;
          await previous.close();
          await show(fresh,true);
        }));
        return reading('1.8',binding);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
