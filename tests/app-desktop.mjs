import { openMobileApp, openMobileCategory } from './mobile-launcher.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// A transient switch makes an accidental iframe reload visible. No storage or
// host API is needed to run the scene.
const harbor = readFileSync(new URL('../docs/examples/driftwood-bay.html',import.meta.url),'utf8');

export async function checkAppDesktop(p, core, shot) {
  const { room } = core.state().chats[0];
  const {app} = await core.action('vaultSaveApp', { room, title: 'Driftwood Bay', html: harbor });
  const button = name => p.getByRole('button', { name, exact: true });
  const desktop = p.locator('.standaloneHtml[data-desktop]');
  const bay = p.frameLocator('.standaloneHtml iframe[title="Driftwood Bay"]');
  const lit = bay.getByRole('button', { name: 'Extinguish beacon' });
  const dialogue = p.locator('.panes .chat[data-layout=dialogue] .composer textarea');
  const useDesktop = async title => {
    const win = p.getByRole('region', { name: title, exact: true });
    await win.getByRole('button', { name: 'App menu' }).click();
    await win.getByRole('menuitem', { name: 'Use as desktop' }).click();
    await desktop.locator('iframe[title="' + title + '"]').waitFor();
    assert.equal(await desktop.count(), 1);
  };
  await p.setViewportSize({ width: 390, height: 844 });
  await p.reload();
  await openMobileApp(p, 'Room apps', 'Driftwood Bay', 'tap');
  await bay.getByRole('button', { name: 'Light beacon' }).tap();
  await button('App menu').tap();
  await p.getByRole('menuitem', {name:'Full screen',exact:true}).tap();
  await p.locator('.window.fullscreen').waitFor();
  await useDesktop('Driftwood Bay');
  await p.locator('.window.fullscreen').waitFor({state:'detached'});
  await lit.waitFor();
  await shot('desktop-app-phone');
  await button('Chat').tap();
  await button('Chat layout').tap();
  await button('Dialogue').tap();
  await dialogue.fill('Show me the way home');
  await lit.tap();
  await bay.getByRole('button', { name: 'Light beacon' }).tap();
  await button('Return to window').waitFor();
  await shot('desktop-app-dialogue-phone');
  await p.setViewportSize({ width: 320, height: 568 });
  await shot('desktop-app-dialogue-320');
  assert.ok(await dialogue.evaluate(input => input.scrollHeight <= input.clientHeight + 2));
  await button('Return to window').tap();
  await desktop.waitFor({state:'detached'});
  await lit.waitFor();
  await useDesktop('Driftwood Bay');
  await button('Chat').tap();
  assert.equal(await dialogue.inputValue(),'Show me the way home');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.locator('main.desktop').waitFor();
  assert.equal(await dialogue.inputValue(), 'Show me the way home');
  await lit.waitFor();
  await shot('desktop-app-dialogue');
  await button('Full chat').click();
  await p.locator('.chat[data-layout=chat]').waitFor();
  await shot('desktop-app-docked');
  const frame = await desktop.boundingBox();
  const chat = await p.locator('.chat[data-layout=chat]').boundingBox();
  assert.ok(frame && chat && frame.x >= chat.x + chat.width - 1 && frame.width > 500);
  // A different Canvas can take the foreground and its own fullscreen dialogue.
  await p.locator('.stream .game button.line').filter({hasText:'Night sky'}).click();
  const canvas = p.getByRole('region', {name:'Night sky',exact:true});
  await canvas.getByRole('button', {name:'Canvas menu'}).click();
  await shot('desktop-app-canvas');
  await canvas.getByRole('button', {name:'Fullscreen HTML'}).click();
  await canvas.getByRole('button', {name:'Dialogue over app'}).click();
  await p.locator('main[data-scene-dialogue] .composer textarea').click();
  await button('Hide dialogue').click();
  await canvas.getByRole('button', {name:'Close fullscreen HTML'}).click();
  await button('Close Night sky').click();
  for (const name of ['Build a lantern counter', 'Lantern Counter']) {
    await p.locator('.chat .tabs').getByRole('button', {name,exact:true}).click();
    await p.locator('.chat .tab[data-active=true]').getByText(name,{exact:true}).waitFor();
    await lit.waitFor();
  }
  await button('Return Driftwood Bay to window').click();
  await desktop.waitFor({state:'detached'});
  await lit.waitFor();
  await useDesktop('Driftwood Bay');
  await p.setViewportSize({ width: 390, height: 844 });
  await button('Home').tap();
  await lit.waitFor();
  assert.equal(await p.locator('.bLauncher, .homegrid').count(), 0);
  await shot('desktop-app-home');
  await openMobileApp(p, 'Workspace', 'Notes', 'tap');
  await desktop.waitFor({state:'hidden'});
  await button('Close app').tap();
  await lit.waitFor();
  await button('Return to window').tap();
  await desktop.waitFor({state:'detached'});
  await lit.waitFor();
  await useDesktop('Driftwood Bay');
  await openMobileApp(p, 'Room apps', 'Saved Lantern', 'tap');
  await useDesktop('Saved Lantern');
  await button('Recents').tap();
  await p.locator('.recents').getByRole('button', {name:'Driftwood Bay', exact:true}).tap();
  await lit.waitFor();
  await button('Close app').tap();
  await p.reload();
  await desktop.locator('iframe[title="Saved Lantern"]').waitFor();
  await button('Return to window').tap();
  await desktop.waitFor({state:'detached'});
  await p.reload();
  await p.locator('main.phone').waitFor();
  assert.equal(await desktop.count(), 0);
  // Moving between rooms restores placement and the app's own persisted save.
  await openMobileApp(p, 'Room apps', 'Saved Lantern', 'tap');
  await useDesktop('Saved Lantern');
  await core.action('room', {name:'Inland',greeting:'On the uplands.'});
  for (const name of ['Inland', 'Sakura']) {
    await openMobileApp(p, 'Workspace', 'Characters', 'tap');
    await button('Open ' + name).tap();
    await p.locator('.bWho').getByText(name, {exact:true}).waitFor();
    if (name === 'Inland') assert.equal(await desktop.count(), 0);
  }
  await desktop.frameLocator('iframe[title="Saved Lantern"]').getByText('Count: 2').waitFor();
  // An app removed elsewhere must not hide the launcher or silently reclaim the desktop.
  await openMobileApp(p, 'Room apps', 'Driftwood Bay', 'tap');
  await useDesktop('Driftwood Bay');
  await core.action('vaultDeleteApp',{room,appId:app.id});
  await desktop.waitFor({state:'detached'});
  const apps = await openMobileCategory(p, 'Room apps', 'tap');
  const shortcut = apps.getByRole('button', { name: 'Driftwood Bay', exact: true });
  assert.equal(await shortcut.count(), 0);
  await core.action('vaultRestoreApp',{room,appId:app.id});
  await shortcut.waitFor();
  assert.equal(await desktop.count(), 0);
}
