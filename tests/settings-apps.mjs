import assert from 'node:assert/strict';

export async function checkSettingsApps(p, shot) {
  // 1. Desktop (1280px): open Settings -> Apps, inspect built-in tool, pause/resume, register & remove custom tool
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.goto('/');
  await p.waitForSelector('nav.taskbar');
  await p.getByRole('button', { name: 'Apps', exact: true }).click();
  await p.locator('.pop').getByRole('button', { name: 'Settings', exact: true }).first().click();

  const win = p.locator('.glass.window').last();
  // Only the explicitly broad shortcut changes both Pi grants together.
  await win.getByRole('button', { name: 'Enable tools and shell', exact: true }).click();
  for (const name of ['HTML Apps', 'Pi Agent & shell'])
    await win.getByRole('switch', { name, exact:true, checked:true }).waitFor();
  await win.getByRole('button', { name: 'Restrict access', exact: true }).click();
  for (const name of ['HTML Apps', 'Pi Agent & shell'])
    await win.getByRole('switch', { name, exact:true, checked:false }).waitFor();

  await win.getByRole('button', { name: 'Apps & Jobs', exact: true }).click();
  await win.getByText('Installed tools').waitFor();

  // Open Notes lookup background tool and inspect metadata
  await win.getByRole('button', { name: /Notes lookup/ }).click();
  await win.getByText('Background').first().waitFor();
  await win.getByText('1.0.0').first().waitFor();
  await win.getByText('Bloom').first().waitFor();
  await win.getByText('Last run').first().waitFor();
  await win.getByRole('button', { name: 'Pause', exact: true }).click();
  await win.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await shot('settings-apps-detail-1280');
  await win.getByRole('button', { name: 'AI Access', exact: true }).click();
  await win.getByText('Paused in Apps & Jobs · Room notes', {exact: true}).waitFor();
  assert.ok(await win.getByRole('switch',{name:'Room notes'}).isDisabled());
  assert.ok(await win.getByRole('button', {name:'Enable tools and shell'}).isDisabled());
  const globalAccess = win.locator('.accessScope');
  await globalAccess.getByRole('heading', {name:'All characters'}).waitFor();
  assert.equal(await globalAccess.getByRole('switch').count(), 2);
  await win.getByRole('button', { name: 'Apps & Jobs', exact: true }).click();
  await win.getByRole('button', { name: 'Resume', exact: true }).click();
  await win.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await win.getByRole('button', { name: 'Back to installed tools', exact: true }).click();

  // Register custom background tool, verify it appears, then remove it
  await win.getByRole('button', { name: '+ Register', exact: true }).click();
  await win.getByLabel('Tool name').fill('Journal watcher');
  await win.getByLabel('Rule trigger').fill('On new message');
  await win.getByLabel('Rule effect').fill('Track promised dates');
  await win.getByRole('button', { name: 'Install tool', exact: true }).click();
  await win.getByText('Journal watcher').first().waitFor();
  await win.getByText('Track promised dates').first().waitFor();
  await win.getByRole('button', { name: 'Remove', exact: true }).click();
  await win.getByText('Installed tools').waitFor();
  await win.getByText('Removed Journal watcher').waitFor();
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
  await p.getByText('Installed tools').waitFor();
  await shot('settings-apps-320');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 2, `320px viewport should not overflow horizontally (got ${overflow}px)`);
}
