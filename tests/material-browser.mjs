// BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/material-browser.mjs
// Two independent clients share only the server. A viewport resize cannot test inheritance across devices.
import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';
import { openThemes, selectThemeTab } from './theme-wallpaper.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const bar = page => page.locator('main > nav');
const composer = page => page.locator('.composer textarea').first();

for (const engine of (process.env.BLOOM_TEST_BROWSER || 'chromium').split(',')) {
  test(engine + ' room styles, chat override and independent drafts', { timeout: 60000 }, async t => {
    const directory = mkdtempSync(join(tmpdir(), 'bloom-material-'));
    const key = randomUUID(), errors = [];
    const service = app({
      directory, reports: join(directory, 'reports'),
      starters: [{ source: 'material-test', card: { name: 'Sakura', first_mes: 'Welcome back.' } }],
      readSystem: () => ({ cpu: 'Fixture', load: 0, free: 4e9, total: 8e9, uptime: 3600, gpu: [] }),
    });
    const { server } = lanServer(directory, (req, res) =>
      req.headers['x-workspace'] === key ? service.handle(req, res) : res.writeHead(403).end());
    let browser;
    t.after(async () => {
      await browser?.close();
      server.close();
      server.closeAllConnections();
      await service.close();
      rmSync(directory, { recursive: true, force: true });
    });
    server.listen(0, '0.0.0.0');
    await once(server, 'listening');
    browser = await ({ chromium, firefox, webkit })[engine].launch();
    const open = async (width, height) => {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 640,
        ignoreHTTPSErrors: true, extraHTTPHeaders: { 'X-Workspace': key } });
      page.setDefaultTimeout(7000);
      page.on('pageerror', e => errors.push(e.message));
      page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]); });
      await page.goto('https://127.0.0.1:' + server.address().port);
      await composer(page).waitFor();
      return page;
    };
    const phone = await open(320, 700), laptop = await open(1366, 840);
    const { room, id: chat } = service.core.state().chats[0];
    const stored = () => service.core.state().desktopAppearances;
    const themes = phone.locator('.window[data-surface=themes]');
    const choices = themes.getByRole('group', { name: 'Desktop style', exact: true });
    const scope = themes.locator('.scopeBar');
    const tab = name => selectThemeTab(phone, name, 'tap');
    const laptopPalette = color => laptop.waitForFunction(expected =>
      document.querySelector('main').style.getPropertyValue('--menu-bg') === expected, color);
    const onBoth = async material => {
      for (const page of [phone, laptop]) {
        await page.locator('main.bloomB[data-material="' + material + '"]').waitFor();
        const values = await bar(page).evaluate(el => {
          const style = getComputedStyle(el);
          return {
            blur: style.backdropFilter || style.webkitBackdropFilter,
            font: getComputedStyle(el.querySelector('button')).fontFamily,
            color: style.getPropertyValue('--base').trim(),
            fits: el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth,
          };
        });
        assert.ok(values.fits, material + ' taskbar fits ' + page.viewportSize().width);
        if (material === 'glass') assert.match(values.blur, /blur\([1-9]/);
        else assert.match(values.blur, /^(none|blur\(0px\))$/);
        if (material === 'matte' || material === 'terminal')
          assert.equal(values.color, '#112334', 'the user’s taskbar color survives a style change');
        if (material === 'terminal') assert.match(values.font, /mono/i);
      }
    };
    const choose = async label => {
      const target = button(choices, label);
      await target.tap();
      await onBoth(label.toLowerCase());
      assert.equal(await target.getAttribute('aria-pressed'), 'true');
      assert.equal(await choices.locator('[aria-pressed=true]').count(), 1);
    };

    await onBoth('glass');
    await composer(phone).fill('A phone draft');
    await composer(laptop).fill('A laptop draft');
    await openThemes(phone);
    await choices.waitFor();
    assert.equal(await button(themes, 'Library').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await themes.locator('.pageNames button').allTextContents(), ['Library', 'Customize', 'Saved']);
    assert.ok(await choices.evaluate(el => {
      const panel = el.closest('.page');
      return Math.abs(panel.getBoundingClientRect().left - panel.parentElement.getBoundingClientRect().left) < 1;
    }), 'The Library page aligns with the window');
    assert.equal(await button(choices, 'Glass').getAttribute('aria-pressed'), 'true');
    assert.equal(await choices.getByRole('button').count(), 4);
    assert.ok(await choices.evaluate(el => el.scrollWidth <= el.clientWidth &&
      [...el.querySelectorAll('button')].every(b => b.offsetHeight >= 44 && b.offsetWidth >= 44)));

    // Verify the light style on a plain taskbar before supplying any custom colors.
    await button(scope, 'This chat').tap();
    await choose('Paper');
    assert.equal(stored().chats[chat].data.theme.material, 'paper');
    await tab('Customize');
    await button(themes, 'Nord').tap();
    await laptopPalette('#2e3440');
    await onBoth('paper');
    const readings = await bar(phone).evaluate(el => {
      const ctx = document.createElement('canvas').getContext('2d');
      const paint = color => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
      };
      const luminance = () => {
        const rgb = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
        return rgb.reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] *
          (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4), 0);
      };
      return [...el.querySelectorAll('button')].filter(b => b.offsetWidth).map(b => {
        paint(getComputedStyle(el).backgroundColor);
        paint(getComputedStyle(b).backgroundColor);
        const background = luminance();
        paint(getComputedStyle(b).color);
        const text = luminance();
        return [b.innerText, (background + 0.05) / (text + 0.05)];
      });
    });
    assert.ok(readings.length >= 4);
    for (const [name, contrast] of readings) {
      assert.ok(contrast >= 4.5, 'Paper with Nord needs legible ' + name + ' text, measured ' + contrast);
    }
    await button(scope, 'Use room default').tap();
    await onBoth('glass');
    await button(scope, 'Room default').tap();

    const controls = themes.locator('.surfaceControls');
    await controls.getByLabel('Style', { exact: true }).selectOption('taskbar');
    await controls.getByLabel('Color').fill('#112334');
    await laptop.waitForFunction(() => document.querySelector('nav.taskbar').style.getPropertyValue('--base') === '#112334');
    await tab('Library');
    await choose('Matte');
    await tab('Customize');
    await button(themes, 'Nord').tap();
    await laptopPalette('#2e3440');
    await onBoth('matte');
    assert.equal(stored().rooms[room].data.theme.material, 'matte');
    assert.equal(stored().chats[chat], undefined);

    await button(scope, 'This chat').tap();
    await tab('Library');
    await choose('Terminal');
    assert.equal(stored().rooms[room].data.theme.material, 'matte');
    assert.equal(stored().chats[chat].data.theme.material, 'terminal');
    await laptop.reload();
    await onBoth('terminal');
    await laptop.waitForFunction(() => document.querySelector('.composer textarea')?.value === 'A laptop draft');

    // Visit Notes, switch to the unsent chat and resume both apps from Recents.
    await openMobileApp(phone, 'Workspace', 'Notes', 'tap');
    await phone.getByLabel('Note text').fill('Remember this note');
    await button(bar(phone), 'Chat').tap();
    assert.equal(await composer(phone).inputValue(), 'A phone draft');
    const resume = async name => {
      await button(bar(phone), 'Recents').tap();
      await button(phone.locator('.recents'), name).tap();
    };
    await resume('Notes');
    await phone.getByLabel('Note text').waitFor();
    assert.equal(await phone.getByLabel('Note text').inputValue(), 'Remember this note');
    await resume('Themes');
    assert.equal(await button(choices, 'Terminal').getAttribute('aria-pressed'), 'true');
    await tab('Customize');
    await button(themes, 'Catppuccin').tap();
    await laptopPalette('#1e1e2e');
    await tab('Library');
    await button(themes, 'Follow room style').tap();
    await onBoth('matte');
    assert.equal(stored().chats[chat].data.theme.surface, '#1e1e2e', 'following a room style keeps the chat palette');
    await button(scope, 'Use room default').tap();
    await laptopPalette('#2e3440');
    assert.equal(stored().chats[chat], undefined);
    await button(scope, 'Room default').tap();
    await button(scope, 'Reset desktop').tap();
    await onBoth('glass');
    assert.equal(stored().rooms[room], undefined);
    await button(bar(phone), 'Chat').tap();
    assert.equal(await composer(phone).inputValue(), 'A phone draft');
    assert.equal(await composer(laptop).inputValue(), 'A laptop draft');
    assert.deepEqual(errors, []);
  });
}
