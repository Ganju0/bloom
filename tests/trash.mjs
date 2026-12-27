import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkTrash(p, core, shot, waitForPage) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  const {room} = await core.action('room',{name:'Recovered',greeting:'Welcome back'});
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters'); await click('Edit Recovered');
  await click('Data'); await waitForPage('Data');
  p.once('dialog', d => d.accept());
  await click('Move to Trash');
  await click('Trash · 1');
  const restore = p.getByRole('button',{name:'Restore Recovered'});
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await restore.scrollIntoViewIfNeeded();
    assert.ok(await restore.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.offsetHeight >= 44));
    await shot('trash-'+width);
  }
  await restore.click();
  await click('Open Recovered');
  await p.getByText('Welcome back',{exact:true}).first().waitFor();
  assert.ok(core.state().rooms.some(r => r.id === room));
  // A move from a second client must take the current pane to a live room.
  const current = core.state().rooms.find(r => r.id === room);
  await core.action('trashRoom',{room,expectedRevision:current.editRevision});
  await p.getByText('Welcome to Bloom.',{exact:true}).first().waitFor();
  assert.equal(await p.getByText('Welcome back',{exact:true}).count(),0);
  await openMobileApp(p, 'Workspace', 'Characters');
  const remaining = core.state().rooms[0];
  await click('Edit ' + remaining.card.name); await click('Data'); await waitForPage('Data');
  assert.ok(await p.getByRole('button',{name:'Move to Trash'}).isDisabled());
  await core.action('recoverRoom',{room,token:core.state().trashedRooms[0].token});
  await p.waitForFunction(() => [...document.querySelectorAll('button')].some(el =>
    el.textContent === 'Move to Trash' && !el.disabled));
  assert.equal(await p.getByText('Welcome back',{exact:true}).count(),0);
}
