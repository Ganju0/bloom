import { openMobileApp, openMobileCategory } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { openThemes } from './theme-wallpaper.mjs';

const PNG_RED = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_BLUE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==',
  'base64',
);

function glassContrast([r, g, b, a], text) {
  // Bound the worst case by compositing the glass over white art.
  const luminance = rgb => rgb.slice(0, 3).reduce((sum, value, index) => {
    const c = value / 255;
    return sum + [0.2126, 0.7152, 0.0722][index] *
      (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  const background = [r, g, b].map(c => (c * a / 255) + (255 - a));
  return (luminance(text) + 0.05) / (luminance(background) + 0.05);
}

// Use the same landscape in two hues to catch a fixed base color underneath
// the automatic accent on the transcript, taskbar, Dialogue, and app windows.
async function checkRoomColors(page, shot) {
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  const surface = (selector, key = 'backgroundColor') => page.locator(selector).first().evaluate((el, key) => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = getComputedStyle(el)[key];
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  }, key);
  const observations = [];
  for (const [name, hue] of [['forest', 152], ['dusk', 25]]) {
    const color = amount => 'hsl(' + hue + ',52%,' + amount + '%)';
    await page.route('**/api/art?*', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="840">
        <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${color(35)}"/><stop offset=".62" stop-color="${color(80)}"/></linearGradient>
        <rect width="1280" height="840" fill="url(#sky)"/>
        <circle cx="727" cy="335" r="84" fill="#fffde8"/>
        <path fill="${color(31)}" d="M0 500L300 248L516 430L620 386L760 468L945 330L1280 502V840H0Z"/>
        <path fill="${color(19)}" d="M0 418Q200 350 630 600L970 510L1280 300V840H0Z"/>
        <path fill="${color(10)}" d="M0 464Q820 615 1280 800V840H0Z"/>
      </svg>`,
    }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.waitForFunction(() => {
      const pigment = document.querySelector('main')?.style.getPropertyValue('--pigment');
      return pigment && pigment !== '#aab8d4';
    });
    if (await page.locator('.chat.peek').isVisible()) await click('Chat');
    await page.locator('.chat.full .composer textarea').waitFor();
    await shot('glass-' + name + '-390');
    assert.equal((await surface('.chat article.card'))[3], 0, 'No second surface behind the answer');
    const article = await surface('.chat[data-reading=cards]');
    const nav = await surface('nav.mobile');
    assert.ok(glassContrast(article, await surface('.chat article.card .prose', 'color')) >= 4.5,
      name + ' message contrast on white artwork');
    assert.ok(glassContrast(nav, await surface('nav.mobile [aria-pressed=true]', 'color')) >= 4.5,
      name + ' taskbar contrast on white artwork');
    await click('Chat layout');
    await click('Dialogue');
    await page.locator('.chat.compact').waitFor();
    const dialogue = await page.locator('.chat.compact').evaluate(el => getComputedStyle(el).backgroundImage);
    await shot('dialogue-' + name + '-390');
    await click('Full chat');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('nav.taskbar').waitFor();
    await click('Notes');
    await page.getByLabel('Note text').fill('Listen for the ferry at sunrise.');
    await shot('glass-' + name + '-1280');
    observations.push({ name, article, nav, dialogue, notes: await surface('.window[data-surface=notes]') });
    await click('Close Notes');
    await page.unroute('**/api/art?*');
    // Leave the desktop before changing the viewport to start the next phone session.
    await page.goto('about:blank');
  }
  for (const { name, article, nav, notes } of observations) {
    for (const [key, [r, g, b, a]] of Object.entries({ article, nav, notes })) {
      const separation = name === 'forest' ? g - Math.max(r, b) : r - Math.max(g, b);
      assert.ok(a > 0 && separation >= 6, name + ' must tint ' + key + ' ' + [r, g, b, a]);
    }
  }
  assert.notEqual(observations[0].dialogue, observations[1].dialogue, 'Dialogue gradient must use the current room');
}

async function checkHostColors(context, core) {
  const page = await context.newPage();
  const room = core.state().rooms[0].id;
  const set = (view, image) => core.action('wallpaper', { room, view, image });
  const tint = expected => page.waitForFunction(value =>
    document.querySelector('main')?.style.getPropertyValue('--pigment') === value, expected, { timeout: 5000 });
  try {
    await page.addInitScript(() => {
      window.sampleReads = 0;
      const original = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        if (this.canvas.width === 32 && this.canvas.height === 32) {
          window.sampleReads++;
          throw new Error('Canvas sampling disabled');
        }
        return original.apply(this, args);
      };
    });
    await set('desktop', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVQI12N8EaTBwMDAwMDAxAADCBYAJ/ABaNYHqZ4AAAAASUVORK5CYII=');
    await set('mobile', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVQI12NUqTjAwMDAwMDAxAADCBYAJewBYrMh1L0AAAAASUVORK5CYII=');
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await tint('#6faadd');
    await page.setViewportSize({ width: 1366, height: 840 });
    await tint('#df8c75');
    await page.setViewportSize({ width: 390, height: 844 });
    await tint('#6faadd');
    assert.equal(await page.evaluate(() => window.sampleReads), 0);
  } finally {
    await page.close();
    await set('desktop', null);
    await set('mobile', null);
  }
}

export async function checkDesktopAppearance(page, core, shot, waitForPage) {
  await checkHostColors(page.context(), core);
  await checkRoomColors(page, shot);
  const room = core.state().rooms[0];
  const chat1 = core.state().chats.find((c) => c.room === room.id);
  const { chat: chat2Id } = await core.action('new', { room: room.id });
  const { chat: chat3Id } = await core.action('new', { room: room.id });
  await core.action('renameChat', { chat: chat1.id, title: 'Chat One' });
  await core.action('renameChat', { chat: chat2Id, title: 'Chat Two' });
  await core.action('renameChat', { chat: chat3Id, title: 'Chat Three' });

  core.uploadMedia(room.id, 'room-wall.png', PNG_RED, 'image/png');
  core.uploadMedia(room.id, 'chat-wall.png', PNG_BLUE, 'image/png');

  const countTurns = () =>
    core.state().chats.filter((c) => c.room === room.id).reduce((sum, c) => sum + (c.turns || 0), 0);
  const initialTurns = countTurns();

  const readStyle = () =>
    page.evaluate(() => {
      const main = document.querySelector('main');
      return {
        menuBg: main?.style.getPropertyValue('--menu-bg')?.trim() || '',
        popBg: main?.style.getPropertyValue('--pop-bg')?.trim() || '',
        wallpaper: main?.style.getPropertyValue('--wallpaper')?.replaceAll('\\', '').trim() || '',
        glass: main?.getAttribute('data-glass') || '',
      };
    });

  const switchChatMobile = async (title) => {
    const chatVisible = await page.locator('.chat.full').isVisible().catch(() => false);
    if (!chatVisible) {
      await page.getByRole('button', { name: 'Chat', exact: true }).first().click();
      await page.locator('.chat.full').waitFor({ state: 'visible' });
    }
    await page.locator('.chat [aria-label="Chat menu"]').first().click();
    await page.getByRole('button', { name: 'Chats & branches', exact: true }).click();
    await page.locator('.pop button.settingRow', { hasText: title }).first().click();
    await page.locator('.pop').waitFor({ state: 'detached' });
    // The popover closes before an uncached thread finishes loading.
    const target = core.state().chats.find(c => c.title === title && c.room === room.id);
    await page.waitForFunction(({room,id}) => JSON.parse(localStorage.getItem('bloom-a.active'))[room] === id, target);
  };

  // 1. Phone 320px: save Room default palette (Catppuccin) and Room default wallpaper
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto('/');
  await page.waitForSelector('.composer textarea');

  const themes = await openThemes(page, 'Customize');
  const scope = themes.locator('.scopeBar');
  const wallpaper = themes.getByRole('button', { name: 'Wallpaper', exact: true });
  assert.equal(await scope.getByRole('button', { name: 'Room default', exact: true }).getAttribute('aria-pressed'), 'true');
  await themes.getByRole('button', { name: 'Catppuccin', exact: true }).waitFor({ state: 'visible' });

  const overflowTheme320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(overflowTheme320, false, 'Theme with scope selector must not overflow at 320px');

  // Do not pause between optimistic edits. The next change must pick up the
  // acknowledged revision even while React is committing the previous one.
  const writes = [];
  const onWrite = response => {
    if (response.url().endsWith('/api/desktopAppearance')) writes.push(response.status());
  };
  page.on('response', onWrite);
  const controls = themes.locator('.surfaceControls');
  assert.equal(await controls.getByLabel('Style', { exact: true }).inputValue(), 'taskbar');
  const automatic = await page.locator('main').evaluate(el => el.style.getPropertyValue('--glass-tone'));
  const swatch = controls.locator('input[type=color]');
  assert.equal(await swatch.inputValue(), automatic);
  await controls.getByLabel('Blur', { exact: true }).fill('3');
  const waitForBar = color => page.waitForFunction(color =>
    document.querySelector('nav.mobile')?.style.getPropertyValue('--base') === color, color);
  await waitForBar(automatic);
  for (const color of ['#002240', '#123443', '#362019']) {
    await swatch.fill(color);
    await waitForBar(color);
  }
  await controls.getByRole('button', { name: 'Reset this style' }).click();
  await waitForBar('');

  await themes.getByRole('button', { name: 'Catppuccin', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#1e1e2e',
  );

  // Set Room default wallpaper from Gallery (index 1 = older room-wall.png)
  await wallpaper.click();
  await page.getByRole('button', { name: 'From Gallery', exact: true }).click();
  await page.locator('.artChoices button').nth(1).waitFor({ state: 'visible' });
  const overflowWall320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(overflowWall320, false, 'Wallpaper with scope selector must not overflow at 320px');
  await page.locator('.artChoices button').nth(1).click();
  await page.locator('.pop').waitFor({ state: 'detached' });

  // Wait for server persistence of room default
  await page.waitForFunction(async () => {
    const res = await fetch('/api/state').then((r) => r.json());
    return !!Object.values(res.desktopAppearances?.rooms || {}).find(
      (e) => e?.data?.theme?.surface === '#1e1e2e',
    );
  });

  const roomStyle = await readStyle();
  page.off('response', onWrite);
  assert.ok(writes.length && writes.every(status => status === 200), 'Failed a rapid style edit ' + writes);
  assert.equal(roomStyle.menuBg, '#1e1e2e');
  assert.match(roomStyle.wallpaper, /\/api\/background\?id=/);
  assert.doesNotMatch(roomStyle.wallpaper, /scope=chat/);

  // 2. Switch to Chat Three, leave an unsent draft, check Appearance 320px overflow, then override palette + wallpaper
  await page.getByRole('button', { name: 'Close app', exact: true }).first().click();
  await switchChatMobile('Chat Three');
  await page.locator('.composer textarea').fill('Keep my draft');

  // Verify Appearance popup at 320px has no overflow, defaults to This chat, and omits Bloom default
  await page.locator('.chat [aria-label="Chat menu"]').first().click();
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByRole('button', { name: 'This chat', exact: true }).waitFor({ state: 'visible' });
  assert.equal(
    await page.getByRole('button', { name: 'Bloom default', exact: true }).count(),
    0,
    'Bloom-level default selector must not be shown',
  );
  assert.equal(
    await page.getByRole('button', { name: 'This chat', exact: true }).getAttribute('aria-pressed'),
    'true',
  );
  const popOverflow = await page
    .locator('.pop .interior')
    .evaluate((el) => el.scrollWidth > el.clientWidth);
  assert.equal(popOverflow, false, 'Appearance scope bar must not overflow at 320px');
  await shot('desktop-appearance-scope-320');
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();

  // Customize Chat Three's palette in Themes.
  await openThemes(page, 'Customize');
  await scope.getByRole('button', { name: 'This chat', exact: true }).click();
  await themes.getByRole('button', { name: 'Nord', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#2e3440',
  );

  // Customize Chat Three wallpaper via Wallpaper -> This chat -> Gallery (index 0 = chat-wall.png)
  await wallpaper.click();
  await page.locator('.pop').getByRole('button', { name: 'This chat', exact: true }).click();
  await page.getByRole('button', { name: 'From Gallery', exact: true }).click();
  await page.locator('.artChoices button').first().waitFor({ state: 'visible' });
  await page.locator('.artChoices button').first().click();
  await page.locator('.pop').waitFor({ state: 'detached' });

  await page.waitForFunction(
    () => (document.querySelector('main')?.style.getPropertyValue('--wallpaper') || '').replaceAll('\\', '').includes('scope=chat'),
  );
  const chat3Style = await readStyle();
  assert.equal(chat3Style.menuBg, '#2e3440');
  assert.match(chat3Style.wallpaper, /scope=chat/);

  // 3. Change Room default to Gruvbox; Chats 1 & 2 follow while Chat 3 keeps Nord + chat wallpaper
  await scope.getByRole('button', { name: 'Room default', exact: true }).click();
  await themes.getByRole('button', { name: 'Gruvbox', exact: true }).click();
  await page.waitForFunction(async () => {
    const res = await fetch('/api/state').then((r) => r.json());
    return !!Object.values(res.desktopAppearances?.rooms || {}).find(
      (e) => e?.data?.theme?.surface === '#282828',
    );
  });
  await page.getByRole('button', { name: 'Close app', exact: true }).first().click();

  // Chat 3 still has Nord + chat wallpaper
  assert.equal((await readStyle()).menuBg, '#2e3440');
  assert.match((await readStyle()).wallpaper, /scope=chat/);

  // Chat 1 & Chat 2 inherit Gruvbox + room wallpaper
  await switchChatMobile('Chat One');
  assert.equal((await readStyle()).menuBg, '#282828');
  assert.doesNotMatch((await readStyle()).wallpaper, /scope=chat/);

  await switchChatMobile('Chat Two');
  assert.equal((await readStyle()).menuBg, '#282828');
  assert.doesNotMatch((await readStyle()).wallpaper, /scope=chat/);

  const restoreTheme = async () => {
    assert.equal((await readStyle()).menuBg, '#282828');
    assert.doesNotMatch((await readStyle()).wallpaper, /scope=chat/);
    await page.locator('.chat [aria-label="Chat menu"]').first().click();
    const button = page.locator('.pop').getByRole('button', {name:'Restore chat theme', exact:true});
    await button.waitFor();
    await shot('restore-chat-theme-320');
    await button.click();
    await page.locator('.pop').waitFor({state:'detached'});
    assert.equal((await readStyle()).menuBg, '#2e3440');
  };
  // 4. Create Chat 4 from customized Chat 3 -> inherits Room default (Gruvbox), not Chat 3's Nord
  await switchChatMobile('Chat Three');
  await restoreTheme();
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Keep my draft');

  await page.locator('.chat [aria-label="Chat menu"]').first().click();
  await page.locator('.pop').getByRole('button', { name: 'New chat', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#282828',
  );
  const chat4Style = await readStyle();
  assert.equal(chat4Style.menuBg, '#282828', 'New chat created from customized chat must inherit room default');
  assert.doesNotMatch(chat4Style.wallpaper, /scope=chat/);

  // 5. Reload persists Chat 3 override and Chat 1 room default
  await switchChatMobile('Chat Three');
  await restoreTheme();
  await page.reload();
  // The disabled composer can mount before IndexedDB returns the saved draft.
  await page.waitForSelector('.composer textarea:enabled');
  assert.equal((await readStyle()).menuBg, '#2e3440');
  assert.match((await readStyle()).wallpaper, /scope=chat/);
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Keep my draft');

  // 6. Opening Wallpaper on Chat 3 auto-selects This chat; Reset wallpaper clears ONLY Chat 3 wallpaper while preserving palette (Nord)
  await page.getByRole('button', { name: 'Recents', exact: true }).first().click();
  await page.locator('.pop').getByRole('button', { name: 'Wallpaper', exact: true }).click();
  assert.equal(
    await page.locator('.pop').getByRole('button', { name: 'This chat', exact: true }).getAttribute('aria-pressed'),
    'true',
    'Wallpaper popup must auto-select This chat when the visible wallpaper is chat-scoped',
  );
  await page.getByRole('button', { name: 'Reset wallpaper', exact: true }).click();
  await page.locator('.pop').waitFor({ state: 'detached' });
  await page.waitForFunction(
    () => !(document.querySelector('main')?.style.getPropertyValue('--wallpaper') || '').replaceAll('\\', '').includes('scope=chat'),
  );
  assert.equal((await readStyle()).menuBg, '#2e3440', 'Reset wallpaper must keep Chat 3 palette');

  // 7. Use room default from Chat menu -> Appearance restores Gruvbox without losing draft or sending a message
  await page.locator('.chat [aria-label="Chat menu"]').first().click();
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByRole('button', { name: 'Use room default', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#282828',
  );
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Keep my draft');
  assert.equal(countTurns(), initialTurns, 'Switching or resetting appearance must never send a message');

  // Launcher edits apply to the primary chat without touching its draft or permissions.
  const tap = name => page.getByRole('button', { name, exact: true }).first().tap();
  const visibility = page.locator('.visibleApps');
  const checkNotesShortcut = async visible => {
    const grid = await openMobileCategory(page, 'Workspace', 'tap');
    const notes = grid.getByRole('button', { name: 'Notes', exact: true });
    if (visible) await notes.waitFor();
    else assert.equal(await notes.count(), 0);
    await tap('Dismiss');
  };
  const tapList = async (name, role = 'button') => {
    await visibility.getByRole(role, { name, exact: true }).tap();
    await page.locator('.visibleApps[aria-busy=false]').waitFor();
  };
  const openList = async () => {
    await openMobileApp(page, 'System tools', 'Settings', 'tap');
    await tap('Apps & Jobs');
    await waitForPage('Apps & Jobs');
  };
  await openList();
  await tapList('Room default');
  await tapList('Notes', 'switch');
  await tapList('This chat');
  await visibility.getByText('Inheriting room default').waitFor();
  assert.equal(await visibility.getByRole('switch', { name: 'Notes' }).getAttribute('aria-checked'), 'false');
  await tapList('Notes', 'switch');
  await visibility.getByRole('button', { name: 'Use room default' }).scrollIntoViewIfNeeded();
  assert.ok(await visibility.evaluate(el => el.scrollWidth <= el.clientWidth));
  await shot('chat-visible-apps-320');
  await tap('Close app');
  await checkNotesShortcut(true);
  await switchChatMobile('Chat Two');
  await checkNotesShortcut(false);
  await switchChatMobile('Chat Three');
  await page.reload();
  await page.waitForSelector('.composer textarea');
  await checkNotesShortcut(true);
  await openList();
  await tapList('Use room default');
  await tap('Close app');
  await checkNotesShortcut(false);
  await tap('Chat');
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Keep my draft');

  // 8. Desktop 1280px side-by-side split view: focusing secondary reference pane keeps primary desktop
  // Give Chat Three a distinct Solarized override first, then switch primary to Chat One (Gruvbox).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.querySelector('main')?.classList.contains('desktop'));

  await openThemes(page, 'Customize');
  await scope.getByRole('button', { name: 'This chat', exact: true }).click();
  await themes.getByRole('button', { name: 'Solarized', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#073642',
  );
  const original = await themes.elementHandle();
  const rect = await themes.boundingBox();

  // Switch primary pane to Chat One (inherits Gruvbox)
  await page.locator('.chat .tab', { hasText: 'Chat One' }).first().click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#282828',
  );

  assert.ok(await original.evaluate(el=>el.isConnected),'Switching chats must keep Themes mounted');
  assert.deepEqual(await themes.boundingBox(),rect,'Window geometry survives a tab change');
  await shot('continuous-desktop-1280');
  await themes.getByRole('button', { name: 'Close Themes', exact: true }).click();

  // Open side-by-side split view and open Chat Three in the secondary pane
  await page.getByRole('button', { name: 'Side by side', exact: true }).click();
  const secondPane = page.locator('[data-pane="second"]');
  await secondPane.waitFor({ state: 'visible' });
  const chatThreeTab = secondPane.locator('.tab', { hasText: 'Chat Three' });
  if (await chatThreeTab.count()) {
    await chatThreeTab.first().click();
  } else {
    await secondPane.locator('[aria-label="Chat menu"]').first().click();
    await page.getByRole('button', { name: 'Chats & branches', exact: true }).click();
    await page.locator('.pop button.settingRow', { hasText: 'Chat Three' }).first().click();
    await page.locator('.pop').waitFor({ state: 'detached' });
  }
  await secondPane.locator('.composer textarea').click();
  await secondPane.locator('.composer textarea').fill('Reference note in second pane');

  assert.equal(
    (await readStyle()).menuBg,
    '#282828',
    'Focusing a secondary reference chat in split view must leave the primary desktop unchanged',
  );
  await shot('desktop-appearance-split-1280');
  assert.equal(countTurns(), initialTurns);

  // 9. Ambient decoration overlay + Reduce motion + Desktop History Undo at 320px phone
  await core.action('desktopDecoration', {
    scope: 'chat',
    room: room.id,
    chat: chat1.id,
    html: '<div style="position:fixed;inset:0;background:radial-gradient(circle,rgba(255,200,120,.15),transparent)"></div>',
  });
  await page.setViewportSize({ width: 320, height: 660 });
  await page.waitForFunction(() => document.querySelector('main')?.classList.contains('phone'));
  await page.locator('iframe.decoration').waitFor({ state: 'attached' });
  for (const width of [320, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 660 });
    await page.waitForSelector(width <= 640 ? 'nav.mobile' : 'nav.taskbar');
    const gap = await page.locator('iframe.decoration').evaluate(el =>
      document.querySelector('main > nav').getBoundingClientRect().top - el.getBoundingClientRect().bottom);
    assert.ok(Math.abs(gap) < 1, 'Decoration must meet the taskbar at ' + width + 'px, gap ' + gap);
  }
  const decoAttrs = await page.locator('iframe.decoration').evaluate((el) => ({
    inert: el.hasAttribute('inert'),
    sandbox: el.getAttribute('sandbox'),
    pointerEvents: getComputedStyle(el).pointerEvents,
    zIndex: getComputedStyle(el).zIndex,
    colorScheme: getComputedStyle(el).colorScheme,
    src: el.getAttribute('src') || '',
  }));
  assert.equal(decoAttrs.inert, true);
  assert.equal(decoAttrs.sandbox, 'allow-scripts');
  assert.equal(decoAttrs.pointerEvents, 'none');
  assert.equal(decoAttrs.zIndex, '-1');
  assert.equal(decoAttrs.colorScheme, 'dark');
  const decoRes = await page.evaluate(async (url) => {
    const r = await fetch(url);
    return { status: r.status, text: await r.text() };
  }, decoAttrs.src);
  assert.equal(decoRes.status, 200);
  assert.match(decoRes.text, /^<!doctype html>/i);
  assert.match(decoRes.text, /color-scheme:\s*dark!important/i);
  assert.match(decoRes.text, /background-color:\s*transparent!important/i);

  // Verify Chat menu -> Appearance stays focused on chat theming (no History tab)
  await page.locator('.chat [aria-label="Chat menu"]').first().click();
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByText('Ambient decoration').waitFor({ state: 'visible' });
  assert.equal(
    await page.locator('.pop .pageNames').getByRole('button', { name: 'History', exact: true }).count(),
    0,
    'Theme history must live in the Wallpaper popup, not Chat menu -> Appearance',
  );
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();

  // Open main Wallpaper popup -> Theme & desktop history at 320px, check zero overflow, and Undo decoration cleanly
  await page.getByRole('button', { name: 'Recents', exact: true }).first().click();
  await page.locator('.pop').getByRole('button', { name: 'Wallpaper', exact: true }).click();
  await page.locator('.pop .desktopHistoryBox summary').click();
  await page.locator('.pop .historyRow').first().waitFor({ state: 'visible' });
  const histOverflow = await page
    .locator('.pop .interior')
    .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert.equal(histOverflow, false, 'Wallpaper popup with Desktop history must not overflow at 320px');
  await shot('desktop-history-320');
  await page.locator('.pop .historyRow').first().getByRole('button', { name: 'Undo', exact: true }).click();
  await page.locator('iframe.decoration').waitFor({ state: 'detached' });
  assert.equal(countTurns(), initialTurns);
  await (await import('./saved-desktops.mjs')).checkSavedDesktops(page, core);
  assert.equal(countTurns(), initialTurns);
}
