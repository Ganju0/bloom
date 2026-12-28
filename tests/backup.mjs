import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkBackup(p,core,shot,waitForPage) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  const {id:chat} = core.state().chats[0];
  const first = await core.action('backupTree',{chat});
  const second = await core.action('backupTree',{chat});
  const before = core.thread(chat);
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Chats');
  await click('Manage & stats');
  await waitForPage('Manage & stats');
  const panel = p.locator('.window:visible .treeBackups');
  await panel.locator('summary').click();
  const select = panel.getByLabel('Saved backup');
  const contents = panel.getByRole('region',{name:'Backup contents'});
  assert.equal(await select.inputValue(),second.id);
  await click('Preview backup');
  await contents.waitFor();
  assert.equal(await contents.locator('dd').first().innerText(),String(before.turns.length));
  assert.deepEqual(core.thread(chat),before);
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width===320 ? 568 : 844});
    await contents.scrollIntoViewIfNeeded();
    await shot('backup-preview-'+width);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    const restore = panel.getByRole('button',{name:'Restore as new chat'});
    await restore.scrollIntoViewIfNeeded();
    assert.ok(await restore.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  }
  await click('Hide preview');
  await contents.waitFor({state:'detached'});
  await click('Preview backup');
  await contents.waitFor();
  await select.selectOption(first.id);
  await contents.waitFor({state:'detached'});
  await click('Preview backup');
  await contents.waitFor();
  await core.action('removeBackup',{chat,id:first.id});
  await panel.getByText(/That backup was removed/).waitFor();
  assert.equal(await panel.count(),1,'Refreshing Stats must keep one backup picker');
  assert.equal(await contents.count(),0);
  assert.equal(await panel.getByRole('button',{name:'Restore as new chat'}).count(),0);
  await select.selectOption(second.id);
  await click('Preview backup');
  await contents.waitFor();
  await click('Restore as new chat');
  await panel.waitFor({state:'hidden'});
  assert.ok(core.state().chats.some(c => c.title.endsWith(' · Restored')));
}
