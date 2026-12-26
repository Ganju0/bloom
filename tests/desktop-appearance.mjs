import assert from 'node:assert/strict';

const PNG_RED = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_BLUE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==',
  'base64',
);

export async function checkDesktopAppearance(page, core, shot, waitForPage) {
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
  await page.goto('https://127.0.0.1:3003/');
  await page.waitForSelector('.composer textarea');

  // Open Settings -> Theme (defaults to Room default)
  await page.getByRole('button', { name: 'Home', exact: true }).first().click();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Theme', exact: true }).click();
  await waitForPage('Theme');
  await page.getByRole('button', { name: 'Catppuccin', exact: true }).waitFor({ state: 'visible' });

  const overflowTheme320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(overflowTheme320, false, 'Theme with scope selector must not overflow at 320px');

  await page.getByRole('button', { name: 'Catppuccin', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#1e1e2e',
  );

  // Set Room default wallpaper from Gallery (index 1 = older room-wall.png)
  await page.getByRole('button', { name: 'Wallpaper', exact: true }).first().click();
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

  // Customize Chat Three palette to Nord via Settings -> Theme -> This chat
  await page.getByRole('button', { name: 'Home', exact: true }).first().click();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Theme', exact: true }).click();
  await waitForPage('Theme');
  await page.locator('.window .scopeBar').getByRole('button', { name: 'This chat', exact: true }).click();
  await page.getByRole('button', { name: 'Nord', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#2e3440',
  );

  // Customize Chat Three wallpaper via Wallpaper -> This chat -> Gallery (index 0 = chat-wall.png)
  await page.getByRole('button', { name: 'Wallpaper', exact: true }).first().click();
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
  await page.getByRole('button', { name: 'Theme', exact: true }).click();
  await waitForPage('Theme');
  await page.locator('.window .page[aria-label="Theme"]').evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.locator('.window .scopeBar').getByRole('button', { name: 'Room default', exact: true }).click();
  await page.getByRole('button', { name: 'Gruvbox', exact: true }).click();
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
    const button = page.getByRole('button', {name:'Restore chat theme', exact:true});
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
  await page.waitForSelector('.composer textarea');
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
  const notesShortcut = page.locator('.homegrid .shortcut', { hasText: 'Notes' });
  const tapList = async (name, role = 'button') => {
    await visibility.getByRole(role, { name, exact: true }).tap();
    await page.locator('.visibleApps[aria-busy=false]').waitFor();
  };
  const openList = async () => {
    await tap('Home');
    await tap('Settings');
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
  await notesShortcut.waitFor();
  await switchChatMobile('Chat Two');
  await tap('Home');
  assert.equal(await notesShortcut.count(), 0);
  await switchChatMobile('Chat Three');
  await page.reload();
  await page.waitForSelector('.composer textarea');
  await tap('Home');
  await notesShortcut.waitFor();
  await openList();
  await tapList('Use room default');
  await tap('Close app');
  assert.equal(await notesShortcut.count(), 0);
  await tap('Chat');
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Keep my draft');

  // 8. Desktop 1280px side-by-side split view: focusing secondary reference pane keeps primary desktop
  // Give Chat Three a distinct Solarized override first, then switch primary to Chat One (Gruvbox).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.querySelector('main')?.classList.contains('desktop'));

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Theme', exact: true }).click();
  await waitForPage('Theme');
  await page.locator('.window .scopeBar').getByRole('button', { name: 'This chat', exact: true }).click();
  await page.getByRole('button', { name: 'Solarized', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#073642',
  );
  const settings = page.locator('.window').filter({has:page.locator('.scopeBar')}).first();
  const original = await settings.elementHandle();
  const rect = await settings.boundingBox();

  // Switch primary pane to Chat One (inherits Gruvbox)
  await page.locator('.chat .tab', { hasText: 'Chat One' }).first().click();
  await page.waitForFunction(
    () => document.querySelector('main')?.style.getPropertyValue('--menu-bg')?.trim() === '#282828',
  );

  assert.ok(await original.evaluate(el=>el.isConnected),'Switching chats must keep Settings mounted');
  assert.deepEqual(await settings.boundingBox(),rect,'Window geometry survives a tab change');
  await shot('continuous-desktop-1280');
  await page.locator('.window header button[aria-label^="Close"]').first().click();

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
}
