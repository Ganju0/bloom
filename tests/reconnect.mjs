import { openMobileApp } from './mobile-launcher.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, firefox, webkit } from 'playwright';
import { randomUUID } from 'node:crypto';
import { app } from '../server/index.mjs';
import { lanAddress, lanServer } from '../server/lan.mjs';

// Use native EventSource, including the browser-supplied Last-Event-ID.
const engines = { chromium, firefox, webkit };
for (const name of new Set((process.env.BLOOM_TEST_BROWSER || 'firefox').split(',').map(s => s.trim()))) {
  if (!Object.hasOwn(engines, name)) throw Error('Unknown browser ' + name);
  test(name + ' phone and laptop recover an interrupted event stream over HTTPS', { timeout: 45000 }, t => reconnect(t, engines[name]));
}

async function reconnect(t, engine) {
  const key = randomUUID();
  const directory = mkdtempSync(join(tmpdir(), 'bloom-resume-'));
  let stream;
  const provider = async (url, { signal }) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'Test model' }] });
    return new Response(new ReadableStream({
      start(c) {
        stream = c;
        signal.addEventListener('abort', () => c.error(signal.reason));
      },
    }));
  };
  function output(content) {
    const data = JSON.stringify({ choices: [{ delta: { content } }] });
    stream.enqueue(new TextEncoder().encode('data: ' + data + '\n\n'));
  }
  const start = () => app({ directory, fetcher: provider });
  let service = start();
  const ip = lanAddress(process.env.BLOOM_LAN_IP);
  const cursors = [];
  let phoneEvents, laptopEvents, holdThread;
  let reads = 0, appends = 0;
  let failRead = false;
  const { server } = lanServer(directory, (req, res) => {
    const device = req.headers['x-test-device'];
    if (req.headers['x-test-key'] !== key || !['phone', 'laptop'].includes(device)) return res.writeHead(404).end();
    if (device === 'laptop' && req.url.startsWith('/api/events')) laptopEvents = res;
    if (device === 'phone') {
      if (req.url.startsWith('/api/events')) {
        phoneEvents = res;
        cursors.push(req.headers['last-event-id']);
        const sendFrame=res.write.bind(res);
        res.write=(record,...rest)=>{
          if (String(record).includes('"event":"append"')) appends++;
          return sendFrame(record,...rest);
        };
      }
      if (req.url.startsWith('/api/thread')) {
        reads++;
        if (failRead) {
          failRead = false;
          return res.writeHead(503).end(JSON.stringify({ error: 'Snapshot temporarily unavailable' }));
        }
        if (holdThread) {
          const end = res.end.bind(res);
          res.end = (data) => {
            holdThread(() => end(data));
            holdThread = undefined;
            return res;
          };
        }
      }
    }
    return service.handle(req, res);
  }, ip);
  let browser;
  t.after(async () => {
    await browser?.close();
    server.close();
    await service.close();
    server.closeAllConnections();
    rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, '0.0.0.0');
  await once(server, 'listening');
  const origin = 'https://' + ip + ':' + server.address().port;
  browser = await engine.launch({ timeout: 15000 });
  const { core } = service;
  const { id } = core.state().chats.find((c) => c.room === core.state().rooms[0].id);
  await core.action('connect', { name: 'Fixture', url: 'https://example.invalid' });

  async function open(device, width, height) {
    const page = await browser.newPage({
      viewport: { width, height },
      extraHTTPHeaders: { 'X-Test-Device': device, 'X-Test-Key': key },
      hasTouch: device === 'phone',
      ignoreHTTPSErrors: true,
    });
    page.setDefaultTimeout(6500);
    await page.goto(origin);
    await page.locator('.composer textarea').waitFor();
    return page;
  }
  const laptop = await open('laptop', 1366, 820);
  const phone = await open('phone', 390, 844);
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const draft = phone.locator('.composer textarea');
  const disconnected = phone.getByText('Reconnecting…', { exact: true });
  const send = async (text) => {
    await laptop.locator('.composer textarea').fill(text);
    await button(laptop, 'Send').click();
    await button(phone, 'Stop reply').waitFor();
  };
  await draft.fill('Unsent on the phone');
  await send('Keep writing');
  output('First part');
  await phone.getByText('First part', { exact: true }).waitFor();
  await sleep(120);
  output(' also streamed');
  await phone.getByText('First part also streamed', { exact: true }).waitFor();
  assert.ok(appends > 0, 'The phone received a compact live checkpoint');
  phoneEvents.end();
  await disconnected.waitFor();
  const before = reads;
  await sleep(120); // Cross the provider checkpoint interval.
  output(' and second part');
  const partial = 'First part also streamed and second part';
  await laptop.getByText(partial, { exact: true }).waitFor();
  await phone.getByText(partial, { exact: true }).waitFor();
  assert.ok(cursors.at(-1), 'The browser should resume at its last received event');
  assert.equal(reads, before, 'a missed checkpoint should not download the entire tree');
  assert.equal(await draft.inputValue(), 'Unsent on the phone');
  await button(phone, 'Stop reply').tap();
  await button(laptop, 'Stop reply').waitFor({ state: 'hidden' });
  assert.equal(core.thread(id).turns.at(-1).content, partial);
  assert.equal(core.thread(id).runs.length, 1);
  assert.equal(core.thread(id).runs[0].status, 'stopped');

  // A snapshot requested before the next checkpoint can finish after replay.
  await button(phone, 'Stop reply').waitFor({ state: 'hidden' });
  const held = new Promise((resolve) => (holdThread = resolve));
  await send('Slow snapshot');
  const release = await held;
  phoneEvents.end();
  await disconnected.waitFor();
  output('Arrived during sleep');
  await laptop.getByText('Arrived during sleep', { exact: true }).waitFor();
  await disconnected.waitFor({ state: 'hidden' });
  // Wait for the next event to cause a state read, so the replay has been delivered.
  const state = phone.waitForRequest('**/api/state');
  await core.action('note', { room: core.thread(id).chat.room, title: 'Awake' });
  await state;
  release();
  await phone.getByText('Arrived during sleep', { exact: true }).waitFor();
  await button(phone, 'Hard Stop').tap();
  await button(laptop, 'Stop reply').waitFor({ state: 'hidden' });
  assert.equal(await draft.inputValue(), 'Unsent on the phone');

  // Simulate a suspended connection which still looks open on the phone.
  await button(phone, 'Stop reply').waitFor({ state: 'hidden' });
  await send('Resume on wake');
  await phone.getByText('Resume on wake', { exact: true }).waitFor();
  phoneEvents.write = () => true;
  const beforeWake = reads;
  output('While backgrounded');
  await laptop.getByText('While backgrounded', { exact: true }).waitFor();
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await phone.getByText('While backgrounded', { exact: true }).waitFor();
  assert.equal(reads, beforeWake);
  await button(laptop, 'Stop reply').click();
  await button(phone, 'Stop reply').waitFor({ state: 'hidden' });
  assert.equal(await draft.inputValue(), 'Unsent on the phone');

  // Back-forward cache lifecycle. A hidden page can have acknowledged an
  // invalidation without starting the corresponding GET before it froze.
  await phone.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted:true })));
  await laptop.locator('.composer textarea').fill('During navigation');
  await button(laptop, 'Send').click();
  await button(laptop,'Stop reply').waitFor();
  output('Received when the page returns');
  await laptop.getByText('Received when the page returns',{exact:true}).waitFor();
  const restored = phone.waitForResponse(r => r.url().includes('/api/thread?'));
  await phone.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted:true })));
  await restored;
  await phone.getByText('Received when the page returns',{exact:true}).waitFor();
  // The snapshot can paint before the new leaf's IndexedDB read finishes.
  // Check the draft as soon as the restored composer accepts input.
  await phone.locator('.composer textarea:enabled').waitFor();
  assert.equal(await draft.inputValue(), 'Unsent on the phone');
  await button(phone,'Stop reply').tap();
  await button(laptop,'Stop reply').waitFor({state:'hidden'});

  await send('Stop before output');
  await phone.getByText('Stop before output', { exact: true }).waitFor();
  phoneEvents.end();
  await disconnected.waitFor();
  await button(laptop, 'Stop reply').click();
  await button(phone, 'Stop reply').waitFor({ state: 'hidden' });
  await phone.locator('.stream article.user:last-child').waitFor();
  assert.equal(core.thread(id).turns.at(-1).content, 'Stop before output');
  assert.equal(core.thread(id).runs.length, 5);

  // Restart on the same HTTPS listener. The new server has no replay history.
  await send('Restart mid-reply');
  output('Saved before restart');
  await phone.getByText('Saved before restart', { exact: true }).waitFor();
  await openMobileApp(phone, 'Workspace', 'Notes', 'tap');
  const title = phone.getByPlaceholder('Title');
  await title.fill('Keep this edit');
  const beforeRestart = reads;
  await service.close();
  service = start();
  await disconnected.waitFor();
  await disconnected.waitFor({ state: 'hidden' });
  await button(laptop, 'Stop reply').waitFor({ state: 'hidden' });
  assert.equal(await title.inputValue(), 'Keep this edit');
  await button(phone, 'Chat').tap();
  await phone.getByText('Saved before restart', { exact: true }).waitFor();
  await button(phone, 'Stop reply').waitFor({ state: 'hidden' });
  assert.ok(reads > beforeRestart);
  assert.equal(service.core.thread(id).runs.length, 6);
  assert.equal(service.core.thread(id).runs[0].status, 'interrupted');
  await phone.getByText('Reply interrupted', { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), 'Unsent on the phone');

  // A burst of changes while asleep needs only the current tree.
  const turn = service.core.thread(id).chat.leaf;
  const beforeEdits = reads;
  phoneEvents.write = () => true;
  for (let i = 1; i <= 24; i++)
    await service.core.action('edit', { chat: id, turn, text: 'Revision ' + i });
  await phone.evaluate(() => window.dispatchEvent(new Event('online')));
  await phone.getByText('Revision 24', { exact: true }).waitFor();
  assert.ok(reads - beforeEdits <= 2, 'coalesce updates for the same chat during replay');

  // The event cursor can advance before its associated snapshot finishes.
  phoneEvents.write = () => true;
  for (let i = 0; i < 256; i++)
    await service.core.action('renameChat', { chat: id, title: 'Long gap ' + i });
  await service.core.action('edit', { chat: id, turn, text: 'After the gap' });
  failRead = true;
  await phone.evaluate(() => window.dispatchEvent(new Event('online')));
  await phone.getByText('After the gap', { exact: true }).waitFor();
  assert.equal(failRead, false);
  assert.equal(await phone.getByRole('alert').count(), 0);
  assert.equal(await draft.inputValue(), 'Unsent on the phone');

  // Finish while the reader is scrolled up and a different chat occupies the laptop split.
  await send('A longer story');
  // Exact repeats trip the reply loop guard before the second device reconnects.
  output('Once upon a time. ' + Array.from({ length: 200 }, (_, i) =>
    'At mile ' + (i + 1) + ', the river ran through the woods. ').join(''));
  await phone.getByText(/Once upon a time/).first().waitFor();
  await button(laptop, 'Side by side').click();
  const second = laptop.locator('[data-pane=second] .composer textarea');
  await second.fill('Separate draft');
  const reading = phone.locator('.stream');
  await reading.evaluate((el) => (el.scrollTop = 150));
  phoneEvents.end();
  await disconnected.waitFor();
  output('The end.');
  stream.enqueue(new TextEncoder().encode(
    'data: {"usage":{"prompt_tokens":40,"completion_tokens":2000}}\n\ndata: [DONE]\n\n',
  ));
  stream.close();
  await laptop.getByText(/The end\.$/).first().waitFor();
  await phone.getByText(/The end\.$/).first().waitFor();
  await button(phone, 'Stop reply').waitFor({ state: 'hidden' });
  assert.equal(await reading.evaluate((el) => el.scrollTop), 150);
  assert.equal(await draft.inputValue(), 'Unsent on the phone');
  assert.equal(await second.inputValue(), 'Separate draft');
  const runs = service.core.thread(id).runs;
  assert.equal(runs.length, 7);
  assert.equal(runs[0].status, 'done');
  assert.equal(runs[0].output, 2000);

  // Switching the shared branch must neither move drafts onto a sibling nor
  // copy them between the two independent browser storage contexts.
  const first = laptop.locator('[data-pane=first] .composer textarea');
  const waitForDraft = (page, text) => page.waitForFunction(value =>
    document.querySelector('[data-pane=first] .composer textarea:enabled')?.value === value, text);
  const original = service.core.thread(id).chat.leaf;
  await first.fill('Only on the laptop');
  const image = phone.getByAltText('Image preview');
  await phone.getByLabel('File attachment').setInputFiles({
    name:'phone.png', mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await image.waitFor();
  await service.core.action('branch', {chat:id, turn:original});
  const sibling = service.core.thread(id).chat.leaf;
  await Promise.all([waitForDraft(phone,''),waitForDraft(laptop,'')]);
  assert.equal(await image.count(),0);
  await draft.fill('Phone draft on sibling');
  await service.core.action('select',{chat:id,turn:original});
  await Promise.all([waitForDraft(phone,'Unsent on the phone'),waitForDraft(laptop,'Only on the laptop')]);
  await image.waitFor();
  assert.equal(await laptop.getByAltText('Image preview').count(),0);
  assert.equal(await second.inputValue(), 'Separate draft');
  await service.core.action('select',{chat:id,turn:sibling});
  await Promise.all([waitForDraft(phone,'Phone draft on sibling'),waitForDraft(laptop,'')]);
  await phone.reload();
  await waitForDraft(phone,'Phone draft on sibling');
  assert.equal(await image.count(),0);

  laptopEvents.write = () => true;
  await service.core.action('renameChat', { chat: id, title: 'Changed on another device' });
  await laptop.evaluate(() => window.dispatchEvent(new Event('focus')));
  await laptop.getByText('Changed on another device', { exact: true }).first().waitFor();
  assert.equal(await second.inputValue(), 'Separate draft');
}
