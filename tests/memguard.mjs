import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkMemoryConflict(p, core, shot, waitForPage) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  const room = core.state().rooms[0];
  const {entry} = await core.action('memoryAdd',{room:room.id,content:'Before'});
  const base = {room:room.id,id:entry.id,expectedUpdated:entry.updatedAt};
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters'); await click('Edit '+room.card.name);
  await click('Memory'); await waitForPage('Memory');
  await click('Edit memory');
  const draft = p.getByLabel('Edit memory',{exact:true});
  await draft.fill('Unsaved draft');
  const {entry:latest} = await core.action('memoryUpdate',{...base, content:'New version'});
  await p.getByText('Memory changed elsewhere').waitFor();
  assert.equal(await draft.inputValue(),'Unsaved draft');
  assert.ok(await p.locator('.memoryItem').getByRole('button',{name:'Save',exact:true}).isDisabled());
  const move = p.getByRole('button',{name:'Move draft to new entry'});
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width === 320 ? 568 : 844});
    await move.scrollIntoViewIfNeeded();
    await shot('memory-conflict-'+width);
    assert.ok(await p.locator('.memoryPanel').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await core.action('memoryDelete',{...base,expectedUpdated:latest.updatedAt});
  await p.getByText('Memory removed elsewhere').waitFor();
  assert.equal(await draft.inputValue(),'Unsaved draft');
  await move.click();
  assert.equal(await p.getByLabel('New memory').inputValue(),'Unsaved draft');
  assert.equal(core.memories(room.id).length,0);
  await click('Save memory');
  await p.locator('.memoryItem').getByText('Unsaved draft',{exact:true}).waitFor();
  const saved = core.memories(room.id)[0];
  assert.notEqual(saved.id,entry.id);
  await click('Delete memory');
  const confirm = p.locator('.memoryItem').getByRole('button',{name:'Delete',exact:true});
  await confirm.waitFor();
  await core.action('memoryUpdate',{room:room.id,id:saved.id,expectedUpdated:saved.updatedAt,content:'Keep this'});
  await p.getByText('Keep this',{exact:true}).waitFor();
  assert.equal(await confirm.count(),0);
}
