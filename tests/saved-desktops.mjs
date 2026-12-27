import assert from 'node:assert/strict';

export async function checkSavedDesktops(page, core) {
  const room = core.state().rooms[0].id;
  // The launcher visibility scenario hides Notes for this room.
  const visibility = core.state().appVisibility.rooms[room];
  if (visibility?.hidden.includes('notes')) await core.action('appVisibility', {
    room, scope: 'room', hidden: visibility.hidden.filter(id => id !== 'notes'), expectedRevision: visibility.revision,
  });
  const { app } = await core.action('vaultSaveApp', { room, title: 'Beacon',
    html: '<button onclick="this.textContent=\'Lit\'">Light</button>' });
  const errors = [];
  const device = async (width, height) => {
    const p = await page.context().browser().newPage({
      ignoreHTTPSErrors: true, hasTouch: true, viewport: { width, height },
    });
    await p.context().addCookies(await page.context().cookies());
    p.on('pageerror', error => errors.push(error.message));
    p.setDefaultTimeout(5000);
    await p.goto(page.url());
    await p.locator('.composer textarea').first().waitFor();
    return p;
  };
  const button = (p, name) => p.getByRole('button', { name, exact: true }).first();
  const desktop = p => p.locator('.standaloneHtml[data-desktop] iframe[title="Beacon"]');
  const composer = (p, mode) => p.locator('.panes .chat[data-layout=' + mode + '] .composer textarea');
  const row = (p, name) => p.locator('.savedDesktopRow', { hasText: name });
  const open = async p => {
    if (p.viewportSize().width < 600) await button(p, 'Home').tap();
    await button(p, 'Settings').click();
    if (!await p.locator('.savedDesktops').isVisible()) await button(p, 'Theme').click();
    const saved = p.locator('.savedDesktops');
    await saved.waitFor();
    if (!await saved.evaluate(el => el.open)) await saved.locator('summary').click();
    return saved;
  };
  const save = async (p, name) => {
    const saved = await open(p);
    await saved.getByLabel('Desktop configuration name').fill(name);
    await saved.getByRole('button', { name: 'Save', exact: true }).click();
    await row(p, name).waitFor();
  };
  const restore = async (p, name) => {
    await row(p, name).getByRole('button', { name: 'Restore' }).click();
    await p.locator('.savedDesktops').waitFor({ state: 'hidden' });
  };
  const shot = (p, name) => process.env.SHOTS && p.screenshot({ path: process.env.SHOTS + '/' + name + '.png' });
  const phone = await device(320, 640);
  const laptop = await device(1280, 800);
  try {
    await button(phone, 'Home').tap();
    await button(phone, 'Beacon').tap();
    const frame = phone.frameLocator('.standaloneHtml iframe[title="Beacon"]');
    await frame.getByRole('button', { name: 'Light' }).tap();
    await button(phone, 'App menu').tap();
    await phone.getByRole('menuitem', { name: 'Use as desktop' }).tap();
    await desktop(phone).waitFor();
    await button(phone, 'Chat').tap();
    await button(phone, 'Chat layout').tap();
    await button(phone, 'Dialogue').tap();
    await composer(phone, 'dialogue').fill('Keep this draft');
    await save(phone, 'Harbor');
    assert.match(await row(phone, 'Harbor').innerText(), /Dialogue.*Beacon/s);
    assert.ok(await phone.locator('.savedDesktops').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await phone.getByText('Saved desktop "Harbor".').tap();
    await row(phone, 'Harbor').scrollIntoViewIfNeeded();
    await shot(phone, 'saved-desktop-320');
    await button(phone, 'Home').tap();
    await button(phone, 'Chat').tap();
    await button(phone, 'Return to window').tap();
    await desktop(phone).waitFor({ state: 'detached' });
    await button(phone, 'Chat').tap();
    await button(phone, 'Full chat').tap();
    await button(phone, 'Chat layout').tap();
    await button(phone, 'Studio').tap();
    await save(phone, 'Workbench');
    assert.match(await row(phone, 'Workbench').innerText(), /Studio/);
    await restore(phone, 'Harbor');
    await desktop(phone).waitFor();
    await frame.getByRole('button', { name: 'Lit' }).waitFor();
    assert.equal(await composer(phone, 'dialogue').inputValue(), 'Keep this draft');
    await shot(phone, 'saved-desktop-restored-320');

    // A second device sees the names but only opens the app on explicit Restore.
    await open(laptop);
    await row(laptop, 'Harbor').waitFor();
    assert.equal(await desktop(laptop).count(), 0);
    await restore(laptop, 'Harbor');
    await desktop(laptop).waitFor();
    await composer(laptop, 'dialogue').fill('Independent draft');
    await shot(laptop, 'saved-desktop-restored-1280');
    await button(laptop, 'Notes').click();
    const note = laptop.getByLabel('Note text');
    await note.fill('Unsaved changes');
    await open(laptop);
    await restore(laptop, 'Workbench');
    await desktop(laptop).waitFor({ state: 'detached' });
    assert.equal(await composer(laptop, 'studio').inputValue(), 'Independent draft');
    await open(laptop);
    await laptop.locator('.desktopHistoryBox:not(.savedDesktops) summary').click();
    const latest = laptop.locator('.window .historyRow').first();
    await latest.getByText('Restored "Workbench"', { exact: true }).waitFor();
    await latest.getByRole('button', { name: 'Undo' }).click();
    await desktop(laptop).waitFor();
    assert.equal(await composer(laptop, 'dialogue').inputValue(), 'Independent draft');
    assert.equal(await note.inputValue(), 'Unsaved changes');
    await frame.getByRole('button', { name: 'Lit' }).waitFor();
    const original = core.state().rooms.find(r => r.id === room).card.name;
    await core.action('room', { name: 'Hilltop', greeting: 'Far from the harbor.' });
    for (const name of ['Hilltop', original]) {
      await button(phone, 'Home').tap();
      await button(phone, 'Characters').tap();
      await button(phone, 'Open ' + name).tap();
      await phone.locator('.bWho').getByText(name, { exact: true }).waitFor();
      if (name === 'Hilltop') {
        await composer(phone, 'chat').waitFor();
        assert.equal(await desktop(phone).count(), 0);
      }
    }
    await phone.setViewportSize({ width: 1280, height: 800 });
    await phone.locator('main.desktop').waitFor();
    assert.equal(await composer(phone, 'dialogue').inputValue(), 'Keep this draft');
    await desktop(phone).waitFor();
    await core.action('vaultDeleteApp', { room, appId: app.id });
    await desktop(phone).waitFor({ state: 'detached' });
    await open(laptop);
    await row(laptop, 'Harbor').getByText(/App unavailable/).waitFor();
    await restore(laptop, 'Harbor');
    await laptop.getByText(/Desktop app unavailable/).waitFor();
    assert.equal(await desktop(laptop).count(), 0);
    assert.equal(await composer(laptop, 'dialogue').inputValue(), 'Independent draft');
    assert.deepEqual(errors, []);
  } finally {
    await phone.close();
    await laptop.close();
  }
}
