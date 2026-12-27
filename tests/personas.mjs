import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkPersonas(p, core, shot, waitForPage) {
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters', 'tap');
  await tap('Personas');
  await waitForPage('Personas');
  await shot('empty');
  await tap('New persona');
  await p.getByLabel('Persona name').fill('Rin');
  await p.getByLabel('Description', { exact: true }).fill('A travelling scholar from the Northern Isles.');
  await shot('editor');
  await p.getByLabel('Insert description').selectOption('at_depth');
  await p.getByRole('combobox', { name: 'Message role' }).selectOption('user');
  await p.getByLabel('Messages after description').fill('1');
  const picker = p.locator('.personaEditor input[type=file]');
  await picker.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('bad') });
  await p.locator('.personaEditor [role=alert]').waitFor();
  await shot('unreadable');
  await picker.setInputFiles('docs/design/screens/home.png');
  await p.locator('.portraitPicker img').waitFor();
  const widths = [[320,568],[360,740],[390,844],[768,960],[1280,800],[1920,1080]];
  const check = async (state) => {
    for (const [width, height] of widths) {
      await p.setViewportSize({width, height});
      await waitForPage('Personas');
      await shot(state + '-' + width);
      if (state === 'placement' && width <= 390) {
        const depth = await p.getByLabel('Messages after description').boundingBox();
        const pane = await p.locator('.page[aria-label="Personas"]').boundingBox();
        assert.ok(depth.y + depth.height <= pane.y + pane.height);
      }
      assert.equal(await p.locator('.page[aria-label="Personas"]').evaluate((el) =>
        el.scrollWidth <= el.clientWidth + 1 &&
        [...el.querySelectorAll('button, select, input:not([hidden]), textarea')].every((input) => {
          const r = input.getBoundingClientRect();
          return r.left >= el.getBoundingClientRect().left - 1 && r.right <= el.getBoundingClientRect().right + 1;
        })), true);
    }
    await p.setViewportSize({width: 390, height: 844});
    await waitForPage('Personas');
  };
  await check('placement');
  await tap('Save persona');
  const select = p.getByLabel('Default for new chats');
  await select.waitFor();
  const [rin] = core.state().personas;
  await select.selectOption(rin.id);
  await p.waitForFunction((id) => document.querySelector('.personaChoice select').value === id, rin.id);
  await shot('default');
  await p.getByRole('button', { name: /Rin A travelling scholar/ }).tap();
  await p.getByText('Chatting as Rin').waitFor();
  assert.ok(await p.locator('.personaList img').evaluate((el) => el.naturalWidth > 0));
  await check('active');
  await tap('Edit Rin');
  await p.getByLabel('Insert description').selectOption('after_char');
  assert.equal(await p.getByLabel('Messages after description').count(), 0);
  await p.getByRole('button', { name: 'Remove portrait' }).tap();
  await tap('Save persona');
  await p.getByText('Chatting as Rin').waitFor();
  assert.equal(core.state().personas[0].portrait, null);
  assert.equal(core.state().personas[0].isDefault, 1);
  await tap('Reset this branch to You');
  await p.getByText('Chatting as You').waitFor();
  await select.selectOption('');
  await p.waitForFunction(() => document.querySelector('.personaChoice select').value === '');
  assert.equal(core.state().personas[0].isDefault, 0);
}
