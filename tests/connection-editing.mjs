import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkConnectionEditing(page, core, shot, reloadAfterSync) {
  await core.action('connect', {
    name: 'Local Test',
    url: 'https://test.invalid/v1',
    provider: 'auto',
    key: 'sk-test-secret',
  });

  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto('/');
  await page.waitForSelector('.composer textarea');

  // Open Models app -> verify search has the full Models tab at 320px
  await openMobileApp(page, 'System tools', 'Models');
  await page.locator('.modelCatalogue input[type=search]').waitFor();
  assert.equal(await page.locator('.modelCatalogue').getByRole('button',{name:'Add API'}).count(),0);
  const overflowModels = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflowModels, false, 'Models tab must not overflow at 320px');

  // Switch to APIs tab and edit connection in place
  await page.getByRole('button', { name: 'APIs', exact: true }).click();
  await page.getByRole('button', { name: 'Edit connection', exact: true }).first().click();
  await page.waitForFunction(() => document.body.innerText.includes('Edit API connection'));
  await shot('connection-edit-320');

  const overflowEdit = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflowEdit, false, 'Edit API connection form must not overflow at 320px');

  // Verify Clear saved API key checkbox is shown because hasKey is true
  await page.getByText('Clear saved API key').waitFor({ state: 'visible' });

  // Rename connection and save without re-entering key
  const nameInput = page.locator('input[name="name"]');
  await nameInput.fill('Renamed Local');
  await page.getByRole('button', { name: 'Save connection', exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Renamed Local'));

  // Verify connection ID and saved key were preserved
  const conns = core.state().connections;
  assert.equal(conns.length, 1);
  assert.equal(conns[0].name, 'Renamed Local');
  assert.equal(conns[0].hasKey, true);

  // A second API at the same host but a stopped port can be added and edited.
  const button = name => page.getByRole('button', { name, exact: true }).first();
  await button('APIs').click();
  await button('Add API').click();
  await nameInput.fill('Stopped server');
  await page.getByLabel('API base URL').fill('https://test.invalid:9100');
  await button('Save connection').click();
  const status = page.locator('.apiForm [role=status]');
  await status.getByText(/Saved Stopped server/).waitFor();
  const offline = core.state().connections.find(c => c.name === 'Stopped server');
  assert.equal(offline.url, 'https://test.invalid:9100/v1');
  assert.deepEqual(offline.models, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await shot('connection-offline-320');
  const row = page.locator('.connection').filter({hasText: 'Renamed Local'});
  await row.getByRole('button', {name:'Edit connection'}).click();
  await page.getByLabel('API base URL').fill('https://test.invalid:9100/v1');
  await button('Save connection').click();
  await status.getByText(/Saved Renamed Local/).waitFor();
  const updated = core.state().connections.find(c => c.id === conns[0].id);
  assert.equal(updated.hasKey, true);
  assert.deepEqual(updated.models, []);
  await reloadAfterSync();
  await page.locator('nav.mobile').waitFor();
  await openMobileApp(page, 'System tools', 'Models');
  await button('APIs').click();
  await row.getByText(/9100.*No models yet/).waitFor();
  await page.setViewportSize({width:1280,height:800});
  await row.getByRole('button', {name:'Edit connection'}).click();
  await page.getByLabel('API base URL').fill('https://test.invalid:9200/v1');
  await button('Save connection').click();
  await page.locator('.window .page[aria-label="Models"]').getByText('Qwen-27B').first().waitFor();
  assert.deepEqual(core.state().connections.find(c=>c.id===updated.id).models, ['Qwen-27B']);
}
