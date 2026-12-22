import assert from 'node:assert/strict';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export async function checkThemeWallpaper(page, core, shot) {
  const room = core.state().rooms[0];
  core.uploadMedia(room.id, 'stage.png', PNG_1X1, 'image/png');

  // 1. Phone 320px: Theme presets + Wallpaper Gallery picker + independent crop/fit
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto('https://127.0.0.1:3003/');
  await page.waitForSelector('.composer textarea');

  // Open Settings -> Theme
  await page.getByRole('button', { name: 'Home', exact: true }).first().click();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Theme', exact: true }).click();

  for (const name of ['Catppuccin', 'Gruvbox', 'Nord', 'Dracula', 'Tokyo Night', 'One Dark', 'Solarized']) {
    await page.getByRole('button', { name, exact: true }).waitFor({ state: 'visible' });
  }
  const overflowTheme = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflowTheme, false, 'Theme presets must not overflow at 320px');

  await page.getByRole('button', { name: 'Catppuccin', exact: true }).click();
  assert.equal(
    await page.getByRole('button', { name: 'Catppuccin', exact: true }).getAttribute('aria-pressed'),
    'true',
  );
  const catVars = await page.evaluate(() => {
    const s = document.querySelector('main')?.style;
    return { menu: s?.getPropertyValue('--menu-bg'), pop: s?.getPropertyValue('--pop-bg') };
  });
  assert.equal(catVars.menu, '#1e1e2e');
  assert.equal(catVars.pop, '#181825');

  await page.getByRole('button', { name: 'Nord', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Nord', exact: true }).getAttribute('aria-pressed'), 'true');
  const nordMenu = await page.evaluate(() => document.querySelector('main')?.style.getPropertyValue('--menu-bg'));
  assert.equal(nordMenu, '#2e3440');
  await shot('theme-presets-320');

  // Open Wallpaper popup from Settings -> Theme
  await page.getByRole('button', { name: 'Wallpaper', exact: true }).first().click();

  await page.getByRole('button', { name: 'From Gallery', exact: true }).click();
  const pickBtn = page.locator('.artChoices button').first();
  await pickBtn.waitFor({ state: 'visible' });
  const overflowWall = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflowWall, false, 'Wallpaper popup must not overflow at 320px');

  await pickBtn.click();
  await page.locator('.pop').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Wallpaper', exact: true }).first().click();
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
