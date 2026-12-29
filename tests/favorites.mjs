import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkFavorites(p,core,shot,settle) {
  const {connection} = await core.action('connect',{name:'Router',url:'https://example.invalid/v1'});
  const ref = connection+':Model 44';
  const change = starred => core.action('modelFavorite',{ref,starred});
  await change(true);
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  await openMobileApp(p, 'System tools', 'Models');
  const models = p.locator('.window:visible .modelPick');
  const star = p.getByRole('button',{name:'Favorite Router · Model 44',exact:true});
  const first = async () => (await models.first().textContent()).trim();
  await star.waitFor();
  // Finish loading before intercepting this test's intentional pair of reads.
  await settle();
  assert.equal(await first(),'Model 44');

  // The write triggers a local refresh and a second one via the server event.
  // Let the superseded read finish while the newer snapshot is still in flight.
  const reads = [];
  await p.route('**/api/state', route => {
    if (core.state().favoriteModels.includes(ref)) return route.fallback();
    reads.push(route);
  });
  await star.click();
  assert.equal(await first(),'Model 1');
  for (let i=0;i<100 && reads.length<2;i++) await p.waitForTimeout(20);
  assert.ok(reads.length>=2,'Expected the write and event to overlap');
  const last = reads.pop();
  for (const read of reads) await read.fulfill({json:core.state()});
  await shot('favorites-pending-320');
  assert.equal(await first(),'Model 1','Discarding an old response must not reorder the list');
  await last.fulfill({json:core.state()});
  await p.unroute('**/api/state');
  await change(true);
  await models.first().filter({hasText:'Model 44'}).waitFor();
  // Hold the first write while another two taps reverse it twice. The first
  // and last writes request the same value but belong to separate interactions.
  const writes = [];
  await p.route('**/api/modelFavorite', route => { writes.push(route); });
  for (const expected of ['Model 1', 'Model 44', 'Model 1']) {
    await star.click();
    assert.equal(await first(),expected);
  }
  async function write(index, starred) {
    for (let i=0;i<100 && !writes[index];i++) await p.waitForTimeout(20);
    assert.equal(writes.length,index+1);
    const route = writes[index];
    assert.deepEqual(route.request().postDataJSON(),{ref,starred});
    return route;
  }
  await (await write(0,false)).fallback();
  await (await write(1,true)).fallback();
  const final = await write(2,false);
  assert.deepEqual(core.state().favoriteModels,[ref]);
  await shot('favorites-three-taps');
  assert.equal(await first(),'Model 1');
  const saved = p.waitForResponse('**/api/state');
  await final.fallback();
  await saved;
  await p.unroute('**/api/modelFavorite');
  assert.deepEqual(core.state().favoriteModels,[]);
  // A rejected tap must return to the last saved order and allow a later sync.
  await p.route('**/api/modelFavorite', route => route.fulfill({
    status:409,json:{error:'Favorite was not saved'},
  }),{times:1});
  await star.click();
  await p.getByText('Favorite was not saved',{exact:true}).waitFor();
  await models.first().filter({hasText:/^Model 1$/}).waitFor();
  await change(true);
  await models.first().filter({hasText:'Model 44'}).waitFor();
  for (const width of [320,390,1280]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await shot('favorites-'+width);
    assert.equal(await first(),'Model 44');
    assert.ok(await models.first().evaluate(el => el.getBoundingClientRect().right<=innerWidth));
  }

  const search = p.getByRole('searchbox',{ name:'Search models' });
  const results = p.locator('.modelListWrap .results');
  const inspect = async name => {
    await models.filter({hasText:new RegExp('^' + name + '$')}).click();
    await p.locator('.modelDetail .pageNames').getByRole('button',{name:'Stats', exact:true}).click();
    await p.locator('.modelStatsPane').waitFor();
    await click('Back to models');
    await search.waitFor();
  };
  await search.fill('Model');
  await results.evaluate(el => {el.scrollTop = 760;});
  const visible = await models.evaluateAll(rows => {
    const pane = rows[0].closest('.results');
    const row = rows.find(el => Math.abs(el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 100) < 32);
    return {name:row.innerText.trim(), scroll:pane.scrollTop};
  });
  assert.ok(visible.scroll > 0);
  await inspect(visible.name);
  assert.equal(await search.inputValue(),'Model');
  assert.equal(await results.evaluate(el=>el.scrollTop),visible.scroll);
  await p.setViewportSize({width:320,height:568});
  await click('Favorites');
  await search.fill('44');
  await inspect('Model 44');
  assert.equal(await search.inputValue(),'44');
  assert.equal(await p.locator('.modelFilterChips [aria-pressed=true]').innerText(),'Favorites');
  await shot('favorites-return-320');
}
