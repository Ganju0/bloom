import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Independent clients have their own page tracks. Wait for horizontal scrolling
// to finish before tapping controls on the selected page.
export async function selectThemeTab(page, name, action = 'click') {
  const themes = page.locator('.window[data-surface=themes]');
  await themes.locator('.pageNames').getByRole('button', { name, exact: true })[action]();
  await page.waitForFunction(label => {
    const panel = document.querySelector('.window[data-surface=themes] .page:not([inert])');
    if (!panel?.clientWidth || panel.getAttribute('aria-label') !== label) return false;
    const track = panel.parentElement;
    return track.scrollLeft === [...track.children].indexOf(panel) * track.clientWidth;
  }, name);
}

export async function openThemes(page, tab) {
  const nav = page.locator('main > nav');
  const mobile = await nav.evaluate(el => el.classList.contains('mobile'));
  const action = mobile ? 'tap' : 'click';
  if (mobile) await openMobileApp(page, 'Workspace', 'Themes', 'tap');
  else {
    await nav.getByRole('button', { name: 'Apps', exact: true }).click();
    await page.locator('.bLauncher .appgrid').getByRole('button', { name: 'Themes', exact: true }).click();
  }
  const themes = page.locator('.window[data-surface=themes]');
  await themes.locator('.scopeBar').waitFor();
  if (tab) await selectThemeTab(page, tab, action);
  return themes;
}

async function checkUIScale(page, settings, shot) {
  const slider = settings.getByLabel('UI scale', {exact:true});
  const reset = settings.getByRole('button', {name:'Reset UI scale'});
  const scale = p => p.locator('main').evaluate(el => el.style.getPropertyValue('--ui'));
  const draftSize = p => p.locator('.composer textarea').first().evaluate(el => getComputedStyle(el).fontSize);
  const originalSize = await draftSize(page);
  assert.equal(await slider.inputValue(), '100');
  assert.equal(await slider.getAttribute('step'), '5');
  const desktop = await page.context().newPage();
  try {
    for (const value of [60, 150]) {
      await slider.press(value === 60 ? 'Home' : 'End');
      await shot('scale-' + value + '-320');
      assert.equal(await slider.inputValue(), String(value));
      assert.equal(await scale(page), String(value / 100));
      assert.equal(await draftSize(page), originalSize);
      assert.ok(await settings.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await reset.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
      }));
      // A fresh desktop page reads the saved value through the startup bounds.
      await desktop.goto('/');
      await desktop.locator('main.desktop').waitFor();
      assert.equal(await scale(desktop), String(value / 100));
      assert.equal(await draftSize(desktop), originalSize);
    }
  } finally {
    await desktop.close();
  }
  await reset.click();
  assert.equal(await scale(page), '1');
  assert.equal(await slider.inputValue(), '100');
}

export async function checkThemeWallpaper(page, core, shot) {
  const room = core.state().rooms[0];
  core.uploadMedia(room.id, 'stage.png', PNG_1X1, 'image/png');

  // 1. Phone 320px: Theme presets + Wallpaper Gallery picker + independent crop/fit
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto('/');
  await page.waitForSelector('.composer textarea');

  // Settings keeps device preferences and shortcuts, while Themes owns the editor.
  await openMobileApp(page, 'System tools', 'Settings');
  await page.getByRole('button', { name: 'Theme', exact: true }).click();
  const settings = page.locator('.window[data-surface=settings] .page[aria-label=Theme]:not([inert])');
  await settings.getByLabel('UI scale', { exact: true }).waitFor();
  await checkUIScale(page, settings, shot);
  assert.equal(await settings.locator('.materialPicker,.themePresets,.surfaceControls,.scopeBar,.savedDesktops').count(), 0);
  await settings.getByRole('button', { name: 'Wallpaper', exact: true }).click();
  await page.locator('.pop').getByRole('button', { name: 'From Gallery', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await settings.getByRole('button', { name: 'Open Themes', exact: true }).click();
  const themes = page.locator('.window[data-surface=themes]');
  await themes.locator('.page[aria-label=Library]:not([inert]) .materialPicker').waitFor();
  await selectThemeTab(page, 'Customize');

  const presets = themes.getByRole('group', { name: 'Theme presets', exact: true });
  const preset = name => presets.getByRole('button', { name, exact: true });
  for (const name of ['Artwork', 'Catppuccin', 'Gruvbox', 'Nord', 'Dracula', 'Tokyo Night', 'One Dark', 'Solarized']) {
    await preset(name).waitFor({ state: 'visible' });
  }
  const overflowTheme = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflowTheme, false, 'Theme presets must not overflow at 320px');

  await preset('Catppuccin').click();
  assert.equal(await preset('Catppuccin').getAttribute('aria-pressed'), 'true');
  const catVars = await page.evaluate(() => {
    const s = document.querySelector('main')?.style;
    return { menu: s?.getPropertyValue('--menu-bg'), pop: s?.getPropertyValue('--pop-bg') };
  });
  assert.equal(catVars.menu, '#1e1e2e');
  assert.equal(catVars.pop, '#181825');

  await preset('Nord').click();
  assert.equal(await preset('Nord').getAttribute('aria-pressed'), 'true');
  const nordMenu = await page.evaluate(() => document.querySelector('main')?.style.getPropertyValue('--menu-bg'));
  assert.equal(nordMenu, '#2e3440');
  await presets.scrollIntoViewIfNeeded();
  await shot('theme-presets-320');

  // Open Wallpaper from Themes -> Customize.
  const wallpaper = themes.getByRole('button', { name: 'Wallpaper', exact: true });
  await wallpaper.click();

  await page.getByRole('button', { name: 'From Gallery', exact: true }).click();
  const pickBtn = page.locator('.artChoices button').first();
  await pickBtn.waitFor({ state: 'visible' });
  const overflowWall = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflowWall, false, 'Wallpaper popup must not overflow at 320px');

  await pickBtn.click();
  await page.locator('.pop').waitFor({ state: 'detached' });
  await wallpaper.click();
  await page.waitForFunction(() => document.body.innerText.includes('Phone · Custom image'));

  // Adjust Phone Fit to Contain and custom X/Y/Zoom
  await page.getByRole('button', { name: 'Contain', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Contain', exact: true }).getAttribute('aria-pressed'), 'true');
  const sliders = page.locator('.wallGallery input[type="range"]');
  await sliders.nth(0).fill('25');
  await sliders.nth(1).fill('70');
  await sliders.nth(2).fill('140');

  const phoneVars = await page.evaluate(() => {
    const s = document.querySelector('main')?.style;
    return {
      fit: s?.getPropertyValue('--fit'),
      pos: s?.getPropertyValue('--position'),
      zoom: s?.getPropertyValue('--zoom'),
    };
  });
  assert.equal(phoneVars.fit, 'contain');
  assert.equal(phoneVars.pos, '25% 70%');
  assert.equal(phoneVars.zoom, '1.4');
  await shot('wallpaper-crop-320');

  // 2. Desktop 1280px: framing must be independent from Phone
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.querySelector('main')?.classList.contains('desktop'));
  const desktopVars = await page.evaluate(() => {
    const s = document.querySelector('main')?.style;
    return {
      fit: s?.getPropertyValue('--fit'),
      zoom: s?.getPropertyValue('--zoom'),
    };
  });
  assert.equal(desktopVars.fit, 'cover', 'Desktop fit should stay independent from Phone');
  assert.equal(desktopVars.zoom, '1', 'Desktop zoom should stay independent from Phone');

  // 3. Return to Phone 390px: Phone framing is preserved, Reset framing restores cover/100%
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('main')?.classList.contains('phone'));
  const phoneRestored = await page.evaluate(() => ({
    fit: document.querySelector('main')?.style.getPropertyValue('--fit'),
    zoom: document.querySelector('main')?.style.getPropertyValue('--zoom'),
  }));
  assert.equal(phoneRestored.fit, 'contain');
  assert.equal(phoneRestored.zoom, '1.4');

  await page.getByRole('button', { name: 'Reset framing', exact: true }).click();
  const afterResetFrame = await page.evaluate(() => ({
    fit: document.querySelector('main')?.style.getPropertyValue('--fit'),
    zoom: document.querySelector('main')?.style.getPropertyValue('--zoom'),
  }));
  assert.equal(afterResetFrame.fit, 'cover');
  assert.equal(afterResetFrame.zoom, '1');

  await page.getByRole('button', { name: 'Reset wallpaper', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.pop'));
}
