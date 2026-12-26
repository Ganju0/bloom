import assert from 'node:assert/strict';

// Keep the original scenario flag. The glass/filter pickers were retired in
// favor of scoped surface controls. Existing appearances must stay recoverable.
export async function checkAtmosphere(p, shot, core, waitForPage) {
  const { id: chat, room } = core.state().chats[0];
  await core.action('desktopAppearance', {
    room, scope: 'room', look: { adaptive: false, scene: 'hearth', sceneStrength: 40 },
  });
  await p.setViewportSize({ width: 320, height: 640 });
  await p.goto('https://127.0.0.1:3003/');
  const button = name => p.getByRole('button', { name, exact: true }).first();
  const open = async () => {
    await button('Home').tap();
    await button('Settings').tap();
    await button('Theme').tap();
    await waitForPage('Theme');
  };
  const panel = p.locator('.surfaceControls');
  const select = id => panel.getByLabel('Style', { exact: true }).selectOption(id);
  const stored = async (target, field, value) => {
    await p.waitForFunction(async args => {
      const state = await fetch('/api/state').then(r => r.json());
      return state.desktopAppearances.rooms[args.room].data.theme?.surfaces?.[args.target]?.[args.field] === args.value;
    }, { room, target, field, value });
  };
  const style = (selector, name) => p.locator(selector).first().evaluate((el, key) =>
    getComputedStyle(el).getPropertyValue(key).trim(), name);

  await p.waitForSelector('.atmosphere[data-scene=hearth]');
  assert.equal(await p.locator('main').getAttribute('data-glass'), 'classic');
  await p.locator('.composer textarea').fill('Draft in progress');
  await open();
  await panel.scrollIntoViewIfNeeded();
  assert.equal(await p.locator('.scenePills,.glass-options').count(), 0);
  const color = panel.getByLabel('Color');
  const presetBar = await style('nav.mobile', '--base');
  await select('settings');
  await color.fill('#172735');
  await stored('settings', 'color', '#172735');
  const win = '.window[data-surface=settings]';
  assert.equal(await style(win, '--base'), '#172735');
  assert.equal(await style('nav.mobile', '--base'), presetBar);
  await select('taskbar');
  await color.fill('#112334');
  await stored('taskbar', 'color', '#112334');
  await panel.getByLabel('Blur', { exact: true }).fill('7');
  await stored('taskbar', 'blur', 7);
  assert.equal(await style('nav.mobile', '--base'), '#112334');
  assert.equal(await style('nav.mobile', 'backdrop-filter'), 'blur(7px)');
  await select('composer');
  await color.fill('#ffffff');
  await stored('composer', 'color', '#ffffff');
  await panel.getByLabel('Opacity', { exact: true }).fill('82');
  await stored('composer', 'opacity', 82);
  await panel.getByText(/keep text readable/).waitFor();
  assert.notEqual(await style('main', '--composer-base'), '#ffffff');
  assert.equal(await style(win, '--base'), '#172735');
  assert.equal(await style('nav.mobile', '--base'), '#112334');
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
  await shot('surfaces-320');
  await button('Close app').tap();
  await button('Chat').tap();
  assert.match(await style('.chat .composer', 'background-color'), /0\.82/);
  assert.equal(await p.locator('.composer textarea').inputValue(), 'Draft in progress');
  await p.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await style('.atmosphere', 'animation-name'), 'none');
  await shot('surfaces-chat-320');

  await p.reload();
  await p.waitForSelector('.composer textarea');
  assert.equal(await style('nav.mobile', '--base'), '#112334');
  await open();
  await select('composer');
  await panel.getByRole('button', { name: 'Reset this style' }).tap();
  await stored('composer', 'color', undefined);
  assert.equal(await p.locator('main').getAttribute('data-composer'), null);
  assert.equal(await style(win, '--base'), '#172735');
  assert.equal(await style('nav.mobile', '--base'), '#112334');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForSelector('nav.taskbar');
  await p.locator('.pins button[aria-label="Notes"]').click();
  await p.waitForSelector('.window[data-surface=notes]');
  assert.equal(await style('nav.taskbar', '--base'), '#112334');
  assert.equal(await style(win, '--base'), '#172735');
  assert.notEqual(await style('.window[data-surface=notes]', '--base'), '#172735');
  await shot('surfaces-1280');
  await p.locator('nav.taskbar .pins button[aria-label="Settings"]').click();
  await p.locator('.window .scopeBar').getByRole('button', { name: 'Reset desktop' }).click();
  await p.waitForFunction(() => !document.querySelector('.atmosphere'));
  assert.notEqual(await style(win, '--base'), '#172735');
  assert.notEqual(await style('nav.taskbar', '--base'), '#112334');
  assert.equal(await p.locator('.composer textarea').inputValue(), 'Draft in progress');
  assert.equal(core.state().desktopAppearances.chats[chat], undefined);
}
