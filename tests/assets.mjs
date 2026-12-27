import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkAssets(p, core, shot, waitForPage) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  const field = name => p.getByRole(name === 'Selected asset' ? 'combobox' : 'textbox',{name,exact:true}).first();
  const original = {name:'main',type:'icon',uri:'ccdefault:',ext:'png',extra:{value:42}};
  const {room} = await core.action('saveCard',{version:3,fields:{name:'Artwork',assets:[original]}});
  const url = 'https://example.invalid/' + 'background'.repeat(18);
  const requests = [];
  p.on('request', req => { if (req.url().startsWith('https://example.invalid/')) requests.push(req.url()); });
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters'); await click('Edit Artwork');
  await click('Data'); await waitForPage('Data');
  await click('Add asset');
  await field('Asset name').fill('Backdrop');
  await field('Asset type').fill('background');
  await field('Extension').fill('webp');
  await field('Asset URI').fill(url);
  await click('Move asset up');
  assert.equal(await field('Selected asset').inputValue(),'0');
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width === 320 ? 568 : 844});
    await field('Asset URI').evaluate(el => el.scrollIntoView({block:'center'}));
    await shot('assets-'+width);
    assert.ok(await p.locator('.cardAssets').evaluate(el => el.scrollWidth <= el.clientWidth+1 &&
      [...el.querySelectorAll('input,select,textarea,button')].every(f => {
        const r = f.getBoundingClientRect();
        return r.left >= -1 && r.right <= innerWidth+1 && (innerWidth > 390 || r.height >= 44);
      })));
  }
  await click('Add asset');
  p.once('dialog',d => d.accept());
  await click('Remove asset');
  await click('Edit JSON');
  const raw = field('Assets · JSON');
  const value = await raw.inputValue();
  await raw.fill('[');
  await click('Save');
  await p.getByText('Invalid JSON in assets').waitFor();
  assert.equal(await raw.inputValue(),'[');
  await raw.fill(value);
  await click('Show fields');
  await click('Save');
  await p.getByRole('button',{name:'Edit Artwork'}).waitFor();
  const assets = JSON.parse(core.exportCard(room)).data.assets;
  assert.deepEqual(assets,[{name:'Backdrop',type:'background',uri:url,ext:'webp'},original]);
  assert.deepEqual(requests,[]);
}
