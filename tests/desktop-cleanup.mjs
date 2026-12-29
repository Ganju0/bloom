import assert from 'node:assert/strict';

export async function checkDesktopCleanup(p, core, shot) {
  for (let i = 100; i < 220; i++) {
    await core.action('saveCard', {
      version: 3, fields: { name: 'Card ' + i, tags: ['Mystery', 'Rain'], description: 'A detective in the rain. '.repeat(6) },
    });
  }
  const click = (parent, name) => parent.getByRole('button', { name, exact: true }).first().click();
  async function open(name) {
    await click(p.locator('nav.taskbar'), 'Apps');
    await click(p.locator('.pop'), name);
    const win = p.locator('.window').and(p.getByRole('region', { name, exact: true }));
    await win.waitFor();
    return win;
  }
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto('/');
  const win = await open('Characters');
  await click(win, 'Maximize Characters');
  await p.waitForTimeout(300);
  await shot('library-max');
  const gallery = win.locator('.gallery');
  const tile = gallery.locator('.cover').first();
  assert.ok((await tile.boundingBox()).width < 600, 'Wide list uses multiple columns');
  const search = win.getByRole('searchbox', { name: 'Search characters or tags' });
  await click(win, 'Grid view');
  await gallery.evaluate(el => el.scrollTop = el.scrollHeight);
  const last = gallery.locator('.edit-character').last();
  await last.scrollIntoViewIfNeeded();
  const position = await gallery.evaluate(el=>el.scrollTop);
  await last.click();
  await win.locator('.cardEditor').getByRole('button',{name:'Back',exact:true}).click();
  assert.ok(position > 0 && Math.abs((await gallery.evaluate(el=>el.scrollTop)) - position)<2,
    'Returning from the editor keeps the same part of the character library');
  await click(win, 'List view');
  await search.fill('Card 17');
  await click(win, 'Edit Card 175');
  const description = win.locator('textarea[name=description]');
  await description.fill('Draft for 175');
  await shot('edit-wide');
  const other = win.getByRole('button', {name:'Edit Card 176', exact:true});
  p.once('dialog',d=>d.dismiss());
  await other.click();
  assert.equal(await description.inputValue(),'Draft for 175');
  await click(win,'Restore Characters');
  await p.waitForTimeout(320);
  assert.equal(await other.isVisible(),false);
  assert.equal(await description.inputValue(),'Draft for 175');
  await click(win,'Maximize Characters');
  await click(win,'Save');
  await search.waitFor();
  assert.equal(await search.inputValue(),'Card 17');
  await click(win,'Edit Card 175');
  assert.equal(await description.inputValue(),'Draft for 175');
  await other.click();
  await win.locator('.editorTitle').filter({hasText:'Card 176'}).waitFor();
  assert.notEqual(await description.inputValue(),'Draft for 175');
  await click(win,'Close Characters');

  const monitor = await open('System');
  let fail = false;
  await p.route('**/api/system',r=>r.fulfill({
    status: fail?503:200,contentType:'application/json',
    body:JSON.stringify(fail?{error:'Unavailable'}:{cpu:'Test CPU',gpu:[],total:4096,free:2048}),
  }));
  const cpu = monitor.getByText('Test CPU');
  await cpu.waitFor({timeout:15000});
  fail=true;
  await monitor.getByRole('status').waitFor({timeout:15000});
  assert.ok(await cpu.isVisible());
  await shot('system-stale');
  fail=false;
  await monitor.getByRole('status').waitFor({state:'hidden',timeout:15000});
  assert.ok(await cpu.isVisible());
}
