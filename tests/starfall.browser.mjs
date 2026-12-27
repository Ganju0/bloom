// Run with node tests/starfall.browser.mjs. Optional BROWSER=webkit or firefox,
// SHOTS=/tmp/starfall. No listener, installation, provider or database.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import * as playwright from 'playwright';
import { bundleUrls, canvasBridge } from '../server/canvas.mjs';
import { viewerBridge } from '../server/vault-chat.mjs';

const { BROWSER = 'chromium', SHOTS } = process.env;
const files = {};
for (const name of ['index.html', 'styles.css', 'app.js'])
  files[name] = await readFile(new URL('../docs/examples/starfall/' + name, import.meta.url), 'utf8');
const origin = 'https://starfall.test';
const prefix = '/vault-app-asset/example/';
const html = bundleUrls(files['index.html'], ['app.js', 'styles.css'], prefix);
const assets = origin + prefix;
const csp = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' " + assets +
  "; style-src 'unsafe-inline' " + assets + "; img-src " + assets + " data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const host = `<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style>
<script>
window.posts=[];
window.addEventListener('message', e => {
  if(e.data.type==='bloom:viewer'){
    window.viewer=e.ports[0];
    viewer.onmessage=event=>posts.push(event.data);
  }
});
</script><iframe sandbox="allow-scripts" src="/app"></iframe>`;
const widths = [[320,568],[360,400],[360,480],[360,740],[390,844],[560,550],[768,1024],[844,390],[1280,800],[1920,1080]];
const problems = [];
let state = null;
if (SHOTS) await mkdir(SHOTS, { recursive: true });
const browser = await playwright[BROWSER].launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => problems.push(error.message));
  await page.route('**/*', route => {
    const { origin: domain, pathname } = new URL(route.request().url());
    if (domain !== origin) {
      problems.push('External request to ' + domain);
      return route.abort();
    }
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: host });
    if (pathname === '/app') return route.fulfill({
      headers: { 'Content-Security-Policy': csp },
      contentType: 'text/html; charset=utf-8',
      body: canvasBridge(state && JSON.stringify(state), null, null) + viewerBridge(1) + html
    });
    if (pathname === '/preview') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    if (pathname.startsWith(prefix)) return route.fulfill({
      contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: files[pathname.slice(prefix.length)]
    });
    return route.abort();
  });
  const root = page.frameLocator('iframe');
  const target = selector => root.locator(selector);
  const frame = () => page.frames()[1];
  const view = () => frame().evaluate(() => window.bloom.exposed);
  const saved = () => frame().evaluate(() => window.bloom.state);
  const posts = () => page.evaluate(() => window.posts);
  const deliver = async message => {
    await page.evaluate(message => window.viewer.postMessage(message), message);
    await frame().waitForFunction(m => m.type === 'status' ? bloom.status === m.status :
      bloom.reply?.status === m.status && bloom.reply.text === m.text, message);
  };
  const action = args => page.evaluate(args => new Promise(resolve => {
    const {port1,port2} = new MessageChannel();
    port1.onmessage = e => resolve(e.data);
    document.querySelector('iframe').contentWindow.postMessage({ type: 'bloom:action', action: 'setMood', args }, '*', [port2]);
  }), args);
  async function capture(label) {
    if (!SHOTS) return;
    await page.screenshot({ path: SHOTS + '/' + label + '.png' });
  }
  async function matrix(label) {
    for (const [width, height] of widths) {
      await page.setViewportSize({ width, height });
      await frame().waitForFunction(w => innerWidth === w, width);
      const issues = await frame().evaluate(() => {
        const result = [];
        if (document.documentElement.scrollWidth > innerWidth) result.push('horizontal overflow');
        for (const id of ['journal', 'first', 'second', 'line', 'send']) {
          const box = document.getElementById(id).getBoundingClientRect();
          if (box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth + 1 ||
            box.bottom > innerHeight + 1 || box.top < 0) result.push(id + ' outside target bounds');
        }
        if (document.querySelector('#dialogue').clientHeight < 40) result.push('dialogue too short');
        return result;
      });
      if (issues.length) problems.push([label, width, height, issues]);
      await capture([label, width, height].join('-'));
    }
  }
  await page.goto(origin);
  await target('#first').waitFor();
  await page.waitForFunction(() => window.viewer != null);
  assert.equal(await frame().title(), 'Starfall');
  const initial = { location: 'Bellwater', character: 'Liora', mood: 'curious', turn: 0 };
  assert.deepEqual(await view(), initial);
  assert.equal(await frame().evaluate(() => document.getAnimations().length), 0);
  await matrix('opening');
  await page.setViewportSize({width: 360, height: 480});
  await target('#first').tap();
  await page.waitForFunction(() => window.posts.length === 1);
  assert.equal((await posts())[0].userInitiated, true);
  assert.match((await posts())[0].text, /I hear my own voice/);
  assert(await target('#second').isDisabled());
  await deliver({ type: 'status', status: 'pending' });
  assert.match(await target('#status').textContent(), /Review/);
  await capture('review');
  await deliver({ type: 'status', status: 'dismissed' });
  assert(await target('#second').isEnabled());
  await target('#second').tap();
  await page.waitForFunction(() => window.posts.length === 2);
  assert.match((await posts())[1].text, /I hear you singing/);
  // Binding a dedicated App chat replaces the sandbox on the first direct send.
  const continuation = JSON.parse((await posts())[1].resume);
  assert.deepEqual(continuation, { line: 'I hear you singing.', mood: 'hopeful' });
  await page.evaluate(() => {
    window.viewer = null;
    document.querySelector('iframe').src = '/app?bound=1';
  });
  await page.waitForFunction(() => window.viewer != null);
  await target('#first').waitFor();
  await deliver({ type: 'status', status: 'shared' });
  await matrix('waiting');
  await deliver({ status: 'running', text: 'Listen', continuation });
  assert.equal((await view()).mood, 'hopeful');
  await deliver({ status: 'running', text: 'Listen again.' });
  assert.equal(await target('#dialogue').textContent(), 'Listen again.');
  const long = 'The bell is ringing. '.repeat(160) + '星'.repeat(200);
  await deliver({ status: 'running', text: long });
  await matrix('stream');
  await page.setViewportSize({ width: 360, height: 480 });
  await target('#dialogue').evaluate(node => { node.scrollTop = 12; });
  await deliver({ status: 'running', text: long + ' Still ringing…' });
  assert.equal(await target('#dialogue').evaluate(node => node.scrollTop), 12);
  await deliver({ status: 'done', text: long + ' <b>Look!</b>' });
  assert.equal(await target('#dialogue b').count(), 0);
  assert.equal(await target('#dialogue').evaluate(node => node.scrollTop), 12);
  assert.equal((await saved()).history[0].line, continuation.line);
  await matrix('long');
  await page.setViewportSize({width: 390, height: 844});
  const custom = 'The private letter is mine.';
  await target('#line').fill(custom);
  await target('#line').press('Enter');
  await page.waitForFunction(() => window.posts.length === 3);
  assert.equal((await posts())[2].userInitiated, true);
  assert.match((await posts())[2].text, /The private letter is mine/);
  await deliver({ status: 'stopped', text: 'Partial words' });
  assert.match(await target('#status').textContent(), /stopped/);
  assert.equal(await target('#line').inputValue(), custom);
  await matrix('stopped');
  await target('#send').tap();
  await deliver({ status: 'failed', text: '' });
  assert.equal(await target('#line').inputValue(), custom);
  assert(await target('#send').isEnabled());
  await matrix('failed');
  await target('#send').tap();
  await deliver({type: 'status', status: 'error'});
  assert(await target('#send').isEnabled());
  await target('#send').tap();
  await target('#line').fill('My next draft');
  await deliver({ status: 'done', text: 'Keep this reply private.' });
  assert.equal(await target('#line').inputValue(), 'My next draft');
  assert.equal((await saved()).history.at(-1).line, custom);
  assert(!JSON.stringify(await saved()).includes('My next draft'));
  assert.deepEqual(await view(), { ...initial, turn: 2 });
  assert.deepEqual(await action({mood: 'unknown'}), {ok: false});
  assert.deepEqual(await action({mood: 'hopeful', extra: 1}), {ok: false});
  const exposed = { ...initial, turn: 2, mood: 'hopeful' };
  assert.deepEqual(await action({mood: 'hopeful'}), {ok: true, value: exposed, selection: exposed});
  assert.equal((await posts()).length, 6);
  state = await saved();
  await page.reload();
  await target('#first').waitFor();
  assert.deepEqual(await view(), exposed);
  assert.equal(await target('#dialogue').textContent(), 'Keep this reply private.');
  assert.equal((await posts()).length, 0);
  await matrix('done');
  await target('#journal').tap();
  assert.match(await target('#log').textContent(), /The private letter is mine/);
  await matrix('journal');
  await page.keyboard.press('Escape');
  await target('dialog').waitFor({ state: 'hidden' });
  await page.setViewportSize({width: 390, height: 844});
  // Shared App chat snapshots need no local proposal. They still respect the
  // reading position and stay out of the public scene after save.
  await deliver({ status: 'running', text: long });
  await target('#dialogue').evaluate(node => { node.scrollTop = 20; });
  await deliver({ status: 'running', text: long + ' shared' });
  assert.equal(await target('#dialogue').evaluate(node => node.scrollTop), 20);
  for (let n = 0; n < 4; n++) await deliver({ status: 'done', text: '星'.repeat(16000) + n });
  assert(Buffer.byteLength(JSON.stringify(await saved())) < 100000);
  assert.deepEqual(await view(), { ...exposed, turn: 6 });
  assert.equal((await posts()).length, 0);
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await page.goto(origin + '/preview');
  assert(await page.evaluate(() => document.getAnimations().length > 0));
  await page.tap('#second');
  await page.waitForSelector('#first:enabled');
  assert.match(await page.textContent('#dialogue'), /lullaby/);
  await page.tap('#first');
  await page.waitForSelector('#first:enabled');
  await page.tap('#second');
  await page.waitForSelector('#first:enabled');
  assert.match(await page.textContent('#dialogue'), /Mama/);
  await page.tap('#first');
  assert.match(await page.textContent('#dialogue'), /star in your palm/);
  assert.deepEqual(problems, []);
  console.log('Starfall passed in ' + BROWSER + ' across ' + widths.length + ' layouts.');
} finally {
  await browser.close();
}
