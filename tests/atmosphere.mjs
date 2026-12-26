import assert from 'node:assert/strict';

// Keep the original scenario flag. The glass/filter pickers were retired in
// favor of scoped surface controls. Existing appearances must stay recoverable.
export async function checkAtmosphere(p, shot, core, waitForPage) {
  await core.action('connect', { name: 'Test', url: 'https://desktop.invalid/v1' });
  const { id: chat, room } = core.state().chats[0];
  await p.setViewportSize({ width: 320, height: 640 });
  await p.goto('https://127.0.0.1:3003/');
  await p.waitForSelector('.composer textarea');
  await p.evaluate(room => {
    localStorage.setItem('bloom-a.appearance', JSON.stringify({
      [room]: { adaptive: false, scene: 'hearth', sceneStrength: 40 },
    }));
    localStorage.setItem('bloom-a.surfaces', JSON.stringify({ [room]: { surface: '#191930' } }));
  }, room);
  await p.reload();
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
  await p.locator('.window .scopeBar').getByRole('button', { name: 'Reset desktop' }).waitFor();
  await panel.scrollIntoViewIfNeeded();
  assert.equal(await p.locator('.scenePills,.glass-options').count(), 0);
  const color = panel.getByLabel('Color');
  const presetBar = await style('nav.mobile', '--base');
  await select('settings');
  await color.fill('#172735');
  await stored('settings', 'color', '#172735');
  assert.equal(await style('main', '--menu-bg'), '#191930');
  assert.equal(await p.locator('main').getAttribute('data-glass'), 'classic');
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

  // Exercise the actual tool loop, the owner's Undo and a clone on touch.
  await p.setViewportSize({ width: 360, height: 760 });
  await p.waitForSelector('nav.mobile');
  await button('Home').tap();
  await button('Chat').tap();
  const composer = p.locator('.composer textarea');
  const send = async (text, receipt) => {
    await composer.fill(text);
    await button('Send').tap();
    await p.getByText(receipt, { exact: true }).waitFor();
  };
  await send('Save the studio.', 'Saved the studio.');
  await send('Change the colors.', 'Changed the colors.');
  await send('Bring back the studio.', 'Restored the studio.');
  await p.waitForSelector('iframe.decoration');
  assert.equal(await style('main', '--menu-bg'), '#2e3440');
  const leaf = core.thread(chat).chat.leaf;
  await composer.fill('Keep this draft');
  await open();
  await p.locator('.savedDesktops summary').tap();
  await p.locator('.savedDesktopName', { hasText: 'Studio' }).waitFor();
  await p.locator('.desktopHistoryBox:not(.savedDesktops) summary').tap();
  const history = p.locator('.window .historyRow').first();
  await history.getByText('Restored "Studio"', { exact: true }).waitFor();
  await shot('config-history-360');
  await history.getByRole('button', { name: 'Undo' }).tap();
  await p.locator('iframe.decoration').waitFor({ state:'detached' });
  assert.equal(await style('main', '--menu-bg'), '#282828');
  await p.locator('.window .scopeBar').getByRole('button', { name: 'This chat' }).tap();
  await p.locator('.savedDesktopRow').getByRole('button', { name: 'Restore' }).tap();
  await p.waitForSelector('iframe.decoration');
  assert.equal(await style('main', '--menu-bg'), '#2e3440');
  assert.equal(core.thread(chat).chat.leaf, leaf);
  await button('Home').tap();
  await button('Chat').tap();
  assert.equal(await composer.inputValue(), 'Keep this draft');
  await button('Home').tap();
  await button('Characters').tap();
  await button('New group').tap();
  await button('Clone session').tap();
  assert.ok(await p.getByLabel('Theme, wallpapers and decorations').isChecked());
  await p.getByLabel('Active conversation, branches & settings').uncheck();
  await p.getByLabel('Group name').fill('Studio cast');
  await shot('clone-studio-360');
  await button('Clone into group').tap();
  await p.locator('.groupCreator').waitFor({ state: 'detached' });
  const copy = core.state().rooms.find(r => r.card.name === 'Studio cast');
  assert.ok(copy?.group);
  const copied = core.state().chats.find(c => c.room === copy.id);
  await p.waitForFunction(id => document.querySelector('iframe.decoration')?.src.includes(id), copied.id);
  assert.equal(await style('main', '--menu-bg'), '#2e3440');
  assert.equal(core.decoration(copy.id, 'chat', copied.id).html, '<div>On air</div>');
  assert.equal(core.thread(chat).chat.leaf, leaf);
}

export function desktopReply(body) {
  const text = body.messages.findLast(m => m.role === 'user').content;
  const call = (name, args, id) => ({ type: 'function', id, function: { name, arguments: JSON.stringify(args) } });
  const [content, tool_calls] = text.includes('Save the studio')
    ? ['Saved the studio.', [
      call('desktop_update', { preset: 'nord', decoration: '<div>On air</div>' }, 'a'),
      call('desktop_config', { action: 'save', name: 'Studio' }, 'b'),
    ]]
    : text.includes('Change the colors')
      ? ['Changed the colors.', [call('desktop_update', { preset: 'gruvbox', decoration: '' }, 'c')]]
      : ['Restored the studio.', [call('desktop_config', { action: 'apply', name: 'Studio' }, 'd')]];
  const answered = body.messages.some(m => m.role === 'tool');
  return Response.json({ choices: [{
    message: answered ? { content } : { content: null, tool_calls },
    finish_reason: answered ? 'stop' : 'tool_calls',
  }] });
}
