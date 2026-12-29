// Exercise standard launcher windows in an isolated installation with sample data.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, firefox, webkit } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { agentFixture } from './agent-fixture.mjs';
import { llamaSwapFetch } from './llamaswap.mjs';
import { openMobileApp } from './mobile-launcher.mjs';

const directory = mkdtempSync(join(tmpdir(), 'bloom-native-'));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const starters = JSON.parse(readFileSync(new URL('../server/starters.json', import.meta.url)))
  .map(s => ({ ...s, live: null, style: { configured: false } }));
const service = app({
  directory, starters, fetcher: llamaSwapFetch, reports: join(directory, 'reports'),
  agentOptions: { ...agentFixture(directory).options, history: 'all' },
});
const { server } = lanServer(directory, service.handle, '192.168.1.12');
const { core } = service;
const errors = [];
const workspace = ['Notes', 'Files', 'Lorebooks', 'Canvas', 'Media Studio', 'Chats', 'Themes', 'Characters'];
const tools = ['System', 'llama-swap', 'Project Plan', 'Agents', 'Pi Agent', 'Models', 'Settings'];
const widths = (process.env.WIDTHS || '360,320,390,768,1280,1920').split(',').map(Number);
let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = 'https://127.0.0.1:' + server.address().port;
  const room = core.state().rooms.find(r => r.card.name === 'Sakura').id;
  const chat = core.state().chats.find(c => c.room === room).id;
  if (process.env.MATERIAL) await core.action('desktopAppearance', {
    room, scope: 'room', theme: { material: process.env.MATERIAL }, expectedRevision: 'initial',
  });
  await core.action('connect', { name: 'Local', url: 'https://llamaswap-browser.invalid/v1' });
  for (const name of ['Night crossing.md', 'Island log.md', 'Signal station.txt'])
    await core.action('saveFile', { name, body: 'The last ferry leaves at ten.' });
  await core.action('fileAccess', { room, chat, expected: [], scope: 'chat', mode: 'read', files: ['Island log.md'] });
  for (const [name, scope] of [['Ferry routes', { chats: [chat] }], ['Beacon signals', { rooms: [room] }], ['Port registry', {}]])
    await core.action('saveLorebook', { book: { name, entries: [{ keys: ['beacon'], content: 'The light is on.' }] }, ...scope });
  for (const title of ['Engine repairs', 'Ferry times'])
    await core.action('note', { room, title, body: 'Last ferry at 10.\nBring the red lantern and two coffees.' });
  browser = await ({ chromium, firefox, webkit })[process.env.BLOOM_TEST_BROWSER || 'chromium'].launch({
    executablePath: process.env.BLOOM_TEST_EXECUTABLE || undefined,
  });
  for (const name of [...workspace, ...tools]) {
    if (process.env.APPS && !process.env.APPS.split(',').includes(name)) continue;
    const p = await browser.newPage({ viewport: { width: 360, height: 780 }, hasTouch: true,
      ignoreHTTPSErrors: true, reducedMotion: 'reduce' });
    p.setDefaultTimeout(5500);
    p.on('pageerror', e => errors.push(name + ' ' + e.message));
    if (process.env.UI_SCALE) await p.addInitScript(uiScale =>
      localStorage.setItem('bloom-a.ui', JSON.stringify({ uiScale })), Number(process.env.UI_SCALE));
    await p.route('**/api/system', r => r.fulfill({ json: {
      cpu: 'AMD Ryzen 9 7950X 16-Core Processor', gpu: [['NVIDIA GeForce RTX 4090', '16896', '24576', '62', '57']],
      total: 32 * 2 ** 30, free: 12 * 2 ** 30, load: 2, uptime: 1000,
    } }));
    await p.goto(address);
    await p.locator('.composer textarea').first().waitFor({ state: 'attached' });
    const win = p.locator('.window:visible').and(p.getByRole('region', { name, exact: true }));
    try {
      await openMobileApp(p, workspace.includes(name) ? 'Workspace' : 'System tools', name, 'tap');
      await win.waitFor();
      if (name === 'Agents') await win.locator('.agentApp').waitFor();
      const capture = async id => {
        for (const width of widths) {
          await p.setViewportSize({ width, height: width === 320 ? 640 : width === 360 ? 780 : 844 });
          await p.waitForTimeout(300);
          const { boxes, overflow } = await win.evaluate(el => {
            const nodes = [...el.querySelectorAll('button,input,select,textarea,summary,h3,strong,small,[role=status]')]
              .filter(n => n.offsetWidth && !n.closest('[inert]'));
            const boxes = nodes.map(n => {
              const b = n.getBoundingClientRect();
              return [n.getAttribute('aria-label') || n.innerText || n.title, ...[b.x,b.y,b.width,b.height].map(Math.round)];
            });
            const overflow = [el, el.querySelector('.interior'), el.querySelector('.interior > :first-child')]
              .filter(n => n && n.clientWidth && n.scrollWidth > n.clientWidth + 1)
              .map(n => [n.className, n.scrollWidth - n.clientWidth]);
            if (innerWidth <= 390) {
              for (const n of nodes) {
                if (!n.matches('button,summary,select,input:not([type=range],[type=checkbox])')) continue;
                const box = n.getBoundingClientRect();
                if (box.bottom > el.getBoundingClientRect().bottom || box.top < 0 ||
                    box.left < 0 || box.right > innerWidth || n.closest('details:not([open])') && n.tagName !== 'SUMMARY') continue;
                if (box.height < 43.9 || box.width < 43.9) overflow.push([
                  n.getAttribute('aria-label') || n.innerText, 'small target', box.width, box.height,
                ]);
              }
            }
            return { boxes, overflow };
          });
          if (overflow.length) errors.push([id, width, overflow]);
          if (shots) {
            const path = join(shots, id + '-' + width);
            await p.screenshot({ path: path + '.png', animations: 'disabled' });
            writeFileSync(path + '.json', JSON.stringify(boxes));
          }
        }
      };
      await capture(name.toLowerCase().replaceAll(' ', '-'));
      await p.setViewportSize({ width: 360, height: 780 });
      await p.waitForTimeout(300);
      const check = (ok, message) => { if (!ok) errors.push(name + ': ' + message); };
      if (name === 'Canvas') {
        const go = win.getByRole('button', { name: 'Open chat', exact: true });
        await go.tap();
        await p.locator('.composer textarea:visible').first().waitFor();
      }
      if (name === 'Media Studio') {
        const provider = win.getByRole('combobox', { name: 'Image generation backend' });
        check(await provider.isVisible(), 'provider in the header');
        await p.setViewportSize({ width: 1280, height: 844 });
        await win.getByRole('button', { name: 'Maximize Media Studio' }).waitFor();
        const accepted = await provider.evaluate(el => el.dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerType: 'mouse',
        })));
        check(accepted, 'window drag leaves the provider picker alone');
      }
      if (name === 'System') {
        check(await win.getByText('Qwen4-35B-EXL3', { exact: true }).isVisible(), 'loaded model');
        const link = win.getByRole('button', { name: /Open llama-swap/ });
        check(await link.isVisible(), 'link to runtime');
        if (await link.isVisible()) {
          await link.tap();
          await p.locator('.swapLoadedTitle').first().waitFor();
        }
      }
      if (name === 'llama-swap') {
        check(await win.getByText(/16.5 .*24 GB/).count() === 1, 'one host GPU reading');
      }
      if (name === 'Project Plan') {
        await win.getByRole('button', { name: 'Contents', exact: true }).tap();
        await win.getByPlaceholder('Search plan & comments').waitFor();
      }
      if (name === 'Lorebooks') {
        check(await win.locator('.results [data-active=true]').count() === 2, 'two books active here');
      }
      if (name === 'Files') {
        const shared = win.locator('.results button').filter({ hasText: 'Island log' });
        check(/Read only/.test(await shared.innerText()), 'selected file has access detail');
        check(/Not shared with Sakura/.test(await win.locator('.results button').filter({ hasText: 'Night crossing' }).innerText()), 'other files stay private');
        await shared.tap();
        await win.getByText(/Read only · This chat/).waitFor();
        await win.getByRole('button', { name: 'Back', exact: true }).tap();
      }
      if (name === 'Notes') {
        await win.getByLabel('Note text').fill('Unpublished edit');
        check(await win.getByText(/Unsaved/).isVisible(), 'unsaved state');
        await win.getByRole('button', { name: 'Keep draft', exact: true }).tap();
        check(await win.getByText(/Kept in this tab/).isVisible(), 'local draft');
        if (shots) await capture('kept-note');
      }
      console.log(name);
    } catch (e) { errors.push(name + ' ' + e.message); }
    await p.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
  await service.close();
  rmSync(directory, { recursive: true, force: true });
}
