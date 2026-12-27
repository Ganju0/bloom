import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeCharx, readCharx } from '../server/charx.mjs';

export async function checkCharx(p, core, shot, waitForPage, fixture) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters');
  const bytes = writeCharx({name:'Archive',first_mes:'Restored greeting'},Buffer.from(fixture.portrait,'base64'),new Map());
  await p.getByLabel('Import JSON, PNG or CHARX').setInputFiles({name:'card.charx',mimeType:'application/zip',buffer:bytes});
  await p.getByText('Restored greeting',{exact:true}).first().waitFor();
  await openMobileApp(p, 'Workspace', 'Characters'); await click('Edit Archive');
  await click('Data'); await waitForPage('Data');
  const link = p.getByText('Download saved CHARX',{exact:true});
  await link.scrollIntoViewIfNeeded();
  for (const width of [320,390,1280]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await link.scrollIntoViewIfNeeded();
    await shot('charx-'+width);
    assert.ok(await link.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
  }
  const [download] = await Promise.all([p.waitForEvent('download'),link.click()]);
  assert.equal(download.suggestedFilename(),'Archive.charx');
  const exported = readCharx(readFileSync(await download.path()));
  assert.equal(exported.card.data.name,'Archive');
  assert.deepEqual(exported.image,Buffer.from(fixture.portrait,'base64'));
}
