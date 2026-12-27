// The same app may also be listed as a running window below the shortcuts.
export async function openMobileCategory(page, category, action = 'click') {
  await page.locator('nav.mobile').getByRole('button', { name: 'Recents', exact: true })[action]();
  const launcher = page.locator('.bLauncher');
  await launcher.locator('.pageNames').getByRole('button', { name: category, exact: true })[action]();
  // A page can become active before horizontal scrolling has settled.
  await page.waitForFunction(label => {
    const panel = document.querySelector('.bLauncher .page:not([inert])');
    if (!panel?.clientWidth || panel.getAttribute('aria-label') !== label) return false;
    const track = panel.parentElement;
    return Math.abs(track.scrollLeft - [...track.children].indexOf(panel) * track.clientWidth) < 1;
  }, category);
  const grid = launcher.locator('.page:not([inert]) .appgrid');
  await grid.waitFor();
  return grid;
}

export async function openMobileApp(page, category, name, action = 'click') {
  const grid = await openMobileCategory(page, category, action);
  await grid.getByRole('button', { name, exact: true })[action]();
}
