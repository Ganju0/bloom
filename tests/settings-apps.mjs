import assert from 'node:assert/strict';

export async function checkSettingsApps(p, shot) {
  // 1. Desktop (1280px): open Settings -> Apps, inspect built-in tool, pause/resume, register & remove custom tool
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.goto('/');
  await p.waitForSelector('nav.taskbar');
  await p.getByRole('button', { name: 'Apps', exact: true }).click();
  await p.locator('.pop').getByRole('button', { name: 'Settings', exact: true }).first().click();

  const win = p.locator('.glass.window').last();
  const access = win.getByRole('region', { name: 'AI Access' });
  const switchFor = (name, checked) => win.getByRole('switch', { name, exact: true, checked });
  const toggle = async (name, checked) => {
    await switchFor(name, !checked).click();
    await switchFor(name, checked).waitFor();
  };
  const failOnce = (endpoint) => p.route('**/api/' + endpoint,
    route => route.fulfill({ status: 409, json: { error: 'The setting changed on another device.' } }), { times: 1 });
  const host = 'Pi Agent & shell';
  await switchFor(host, false).waitFor();
  assert.equal(await access.getByRole('button', { name: /Enable tools|Restrict access/ }).count(), 0);
  assert.equal(await access.locator('.characterGrants').getByRole('switch', { name: host }).count(), 0);
  await toggle('HTML Apps', true);
  await switchFor(host, false).waitFor();
  await failOnce('roomToolOptions');
  await switchFor(host, false).click();
  await access.locator('.accessScope').getByRole('alert').waitFor();
  await switchFor(host, false).waitFor();
  await toggle(host, true);
  assert.equal(await access.getByRole('alert').count(), 0);
  await toggle('HTML Apps', false);
  await switchFor(host, true).waitFor();
  await toggle(host, false);
  await toggle('Room notes', true);

  await win.getByRole('button', { name: 'Apps & Jobs', exact: true }).click();
  const tools = win.locator('.installedAppsSection');
  const filters = tools.getByRole('group', { name: 'Filter installed tools' });
  const globalNotes = 'Room notes in all rooms';
  await filters.getByRole('button', { name: /^All/, pressed: true }).waitFor();
  assert.equal(await filters.locator('button.primary').count(), 0);
  await filters.getByRole('button', { name: /^Background/ }).click();
  await filters.getByRole('button', { name: /^Background/, pressed: true }).waitFor();
  await failOnce('appPause');
  await switchFor(globalNotes, true).click();
  await tools.locator('.toolRow').filter({ hasText: 'Room notes' }).getByRole('alert').waitFor();
  await toggle(globalNotes, false);
  assert.equal(await tools.getByRole('alert').count(), 0);
  await filters.getByRole('button', { name: 'Paused (1)' }).click();
  assert.equal(await tools.getByRole('switch').count(), 1);
  await tools.getByRole('button', { name: 'Room notes', exact: true }).click();
  await win.getByText('Last run').first().waitFor();
  assert.doesNotMatch(await win.locator('.installedAppDetail').innerText(), /Version|1\.0\.0|Window \+ Background/);
  await win.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await shot('settings-apps-detail-1280');
  await win.getByRole('button', { name: 'AI Access', exact: true }).click();
  await switchFor('Room notes', true).getByText('Paused in Apps & Jobs', {exact:true}).waitFor();
  assert.ok(await switchFor('Room notes', true).isDisabled());
  assert.equal(await access.getByRole('switch', { name: /Desktop styling|Live views/ }).count(), 0);
  await toggle(host, true);
  await toggle(host, false);
  await win.getByRole('button', { name: 'Apps & Jobs', exact: true }).click();
  await win.getByRole('button', { name: 'Resume', exact: true }).click();
  await win.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await win.getByRole('button', { name: 'Back to installed tools', exact: true }).click();
  await tools.getByText('No tools are paused.').waitFor();
  await filters.getByRole('button', { name: /^All/ }).click();
  await switchFor(globalNotes, true).waitFor();
  await win.getByRole('button', { name: 'AI Access', exact: true }).click();
  await switchFor('Room notes', true).waitFor();
  await toggle('Room notes', false);
  await win.getByRole('button', { name: 'Apps & Jobs', exact: true }).click();

  // Register custom background tool, verify it appears, then remove it
  await win.getByRole('button', { name: '+ Register', exact: true }).click();
  await win.getByLabel('Tool name').fill('Journal watcher');
  await win.getByLabel('Rule trigger').fill('On new message');
  await win.getByLabel('Rule effect').fill('Track promised dates');
  await win.getByRole('button', { name: 'Install tool', exact: true }).click();
  await win.getByText('Journal watcher').first().waitFor();
  await win.getByText('1.0.0', { exact: true }).waitFor();
  await win.getByText('Track promised dates').first().waitFor();
  await win.getByRole('button', { name: 'Remove', exact: true }).click();
  await filters.waitFor();
  await win.getByText('Removed Journal watcher').waitFor();
  await win.getByRole('button', { name: 'Journal watcher', exact: true }).waitFor({ state: 'detached' });
  assert.equal(await win.getByRole('button', { name: /Journal watcher/ }).count(), 0, 'Removed tool should disappear from list');

  // Create, pause/resume, and delete an Automated local rule (F-03)
  await win.getByRole('button', { name: '+ Add rule', exact: true }).click();
  await win.getByLabel('Rule name').fill('Harbor promise');
  await win.getByLabel('Phrase to match').fill('I promise');
  await win.getByLabel('Note title').fill('Promises');
  await win.getByLabel('Note body').fill('Check harbor');
  await win.getByRole('button', { name: 'Save rule', exact: true }).click();
  await win.getByText('Harbor promise').first().waitFor();
  await win.getByRole('button', { name: 'Pause rule', exact: true }).click();
  await win.getByRole('button', { name: 'Resume rule', exact: true }).waitFor();
  await win.getByRole('button', { name: 'Delete rule', exact: true }).click();
  await win.getByText('Deleted rule Harbor promise').waitFor();

  // 2. Phone (320px): resize into phone layout and verify Settings -> Apps renders cleanly with no horizontal overflow
  await p.setViewportSize({ width: 320, height: 640 });
  await filters.waitFor();
  await shot('settings-apps-320');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 2, `320px viewport should not overflow horizontally (got ${overflow}px)`);
}
