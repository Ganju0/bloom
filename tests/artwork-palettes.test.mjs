import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../server/index.mjs';
import { artworkPalettes } from '../server/artwork-palettes.mjs';
import { encodeCardPng } from '../server/cards.mjs';
import { resolveDesktopAppearance } from '../src/desktop-appearance.mjs';

const warm = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVQI12N8EaTBwMDAwMDAxAADCBYAJ/ABaNYHqZ4AAAAASUVORK5CYII=';
const cool = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVQI12NUqTjAwMDAwMDAxAADCBYAJewBYrMh1L0AAAAASUVORK5CYII=';
const image = base64 => 'data:image/png;base64,' + base64;

test('identical uploads and simultaneous devices share a decode, changed bytes get a new one', async () => {
  let runs = 0;
  const palette = artworkPalettes(async () => ++runs);
  const red = Buffer.from(warm, 'base64');
  assert.deepEqual(await Promise.all([palette(red), palette(Buffer.from(red))]), [1, 1]);
  assert.equal(await palette(Buffer.from(cool, 'base64')), 2);
  assert.equal(await palette(red), 1);
  assert.equal(await artworkPalettes()(Buffer.from('no image')), null);
});

test('host colors follow imported portraits, scope, phone art, reset, replacement and restart', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-art-'));
  const start = () => app({ directory, starters: [] });
  let service = start();
  t.after(async () => { await service.close(); rmSync(directory, { recursive: true, force: true }); });
  const action = (name, body) => service.core.action(name, body);
  const png = encodeCardPng(Buffer.from(warm, 'base64'), { name: 'Ferry' });
  const { room, chat } = await action('import', png);
  const { chat: other } = await action('new', { room });
  function resolved(view = 'desktop', chatId = chat) {
    const data = service.core.state();
    return resolveDesktopAppearance({ data, room: data.rooms.find(r => r.id === room), chatId, view });
  }
  async function colors(view = 'desktop', chatId = chat) {
    const { url } = resolved(view, chatId).wallpaper;
    const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
    await service.handle({ method: 'GET', url: url + '&palette=1', headers: {} }, res);
    assert.equal(res.status, 200);
    return JSON.parse(res.body);
  }
  assert.equal(service.core.state().rooms[0].original, undefined);
  const portrait = resolved().wallpaper.url;
  const amber = await colors();
  assert.ok(amber.light > 0 && amber.light < 1);
  assert.ok(amber.tint.slice(1,3) > amber.tint.slice(5));
  await action('wallpaper', { room, view: 'mobile', image: image(cool) });
  const blue = await colors('mobile');
  assert.ok(blue.tint.slice(1,3) < blue.tint.slice(5));
  assert.deepEqual(await colors(), amber);
  await action('wallpaper', { room, chat, scope: 'chat', view: 'mobile', image: image(warm) });
  assert.deepEqual(await colors('mobile'), amber);
  assert.deepEqual(await colors('mobile', other), blue);
  await action('wallpaper', { room, chat, scope: 'chat', view: 'mobile', image: null });
  assert.deepEqual(await colors('mobile'), blue);
  assert.deepEqual(Buffer.from(service.core.art(room)), png);
  const before = resolved().wallpaper.url;
  await action('saveCard', { room, version: 2, fields: { name: 'Ferry' }, images: { portrait: image(cool) } });
  assert.notEqual(resolved().wallpaper.url, before);
  assert.notEqual(resolved().wallpaper.url, portrait);
  assert.deepEqual(await colors(), blue);
  const saved = service.core.state().desktopAppearances;
  await service.close();
  service = start();
  assert.deepEqual(await colors(), blue);
  assert.deepEqual(service.core.state().desktopAppearances, saved);
});
