import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkDevice(p, core, shot, directory, shots) {
  const runs = join(directory, 'device-runs');
  const sentinel = 'Private-test-sentence';
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, 'latest.json'), JSON.stringify({
    finishedAt: new Date().toISOString(),
    results: [{check:'matrix',status:'blocked',passed:2,blocked:1,details:[sentinel]}],
  }));
  const button = (el, name) => el.getByRole('button',{name,exact:true});
  const nav = p.locator('nav.mobile');
  const app = p.locator('[data-surface=diagnostics]');
  const view = async (width, height = 844) => {
    await p.setViewportSize({width,height});
    await p.waitForTimeout(350);
  };
  const checkWidth = async () => {
    assert.ok(await app.locator('.deviceChecks').evaluate(el=>
      el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1));
  };
  await view(390);
  await p.goto('https://127.0.0.1:3003/');
  await button(nav,'Home').click();
  await button(p,'Diagnostics').first().click();
  await button(app,'Run checks').waitFor();
  await shot('device-start');
  await button(app,'Run checks').click();
  await app.getByText('Three stream updates').waitFor({timeout:10000});
  const saved = app.getByText(/^Saved · /);
  await saved.waitFor({timeout:6000});
  const receipt = await saved.innerText();
  assert.equal(await button(app,'Save to host').count(),0);
  await shot('device-checked');
  assert.match(receipt,/^Saved · [a-f0-9]{8}$/);
  const field = app.getByLabel('Typing sample');
  await field.pressSequentially(sentinel);
  await button(app,'Looks good').click();
  await app.getByText('Host tests').click();
  await app.getByText('2 passed · 1 blocked').waitFor();
  assert.ok(!(await app.textContent()).includes(sentinel));
  await button(app,'Start recording').click();
  await button(nav,'Chat').click();
  const composer = p.locator('.composer textarea').first();
  await composer.pressSequentially(sentinel,{delay:10});
  await button(nav,'Home').click();
  await button(p,'Ovis').first().click();
  await p.locator('.ovisChat').getByText('Done already.').waitFor();
  await p.locator('.ovisComposer textarea').pressSequentially(sentinel,{delay:10});
  await p.waitForTimeout(100);
  await button(nav,'Recents').click();
  await shot('device-finish');
  await p.locator('.recents').getByText('Finish recording').click();
  await button(app,'View report').click();
  await app.getByLabel('Report category').selectOption('history');
  await shot('device-report');
  await saved.waitFor();
  assert.equal(await saved.innerText(),receipt);
  const files = readdirSync(join(runs,'devices'));
  assert.equal(files.length,1);
  const json = readFileSync(join(runs,'devices',files[0]),'utf8');
  assert.ok(!json.includes(sentinel));
  const report = JSON.parse(json);
  assert.equal(report.issue,'history');
  assert.equal(report.keyboard,'ok');
  assert.equal(report.checks.barHeight,34);
  assert.equal(report.checks.bottomGap,0);
  assert.equal(report.checks.reachable,5);
  assert.ok(report.checks.typingCount > 0);
  assert.ok(report.checks.inputDispatchMax >= report.checks.inputDispatchP95);
  assert.ok(report.events.some(e=>e[1]==='input' && e[2]==='chat'));
  for (const kind of ['input','transcript','replyFrame','response']) {
    assert.ok(report.events.some(e=>e[1]===kind && e[2]==='ovis'),kind+' in Ovis');
  }
  await app.getByText('Review report').click();
  await checkWidth();
  await app.getByText('Review report').click();
  for (const width of [320,360,768,1280,1920]) {
    await view(width,width===320 ? 568 : 850);
    if (await button(app,'Maximize Diagnostics').isVisible()) await button(app,'Maximize Diagnostics').click();
    await button(app,'Run checks').scrollIntoViewIfNeeded();
    await checkWidth();
    await shot('device-'+width);
  }
  // Drop writes and refresh. The latest revision must survive, without the typing sample.
  await view(390);
  const openAgain = async () => {
    await p.reload();
    await nav.waitFor();
    if (!await app.isVisible()) {
      await button(nav,'Home').click();
      await button(p,'Diagnostics').first().click();
    }
    await button(app,'Run checks').waitFor();
  };
  const path = '**/api/device-checks';
  const down = route=>route.request().method()==='POST' ? route.fulfill({status:503}) : route.fallback();
  await p.route(path,down);
  await app.getByLabel('Report category').selectOption('typing');
  await button(app,'Retry now').waitFor();
  await shot('device-pending');
  assert.ok(!await p.evaluate(text=>Object.keys(sessionStorage)
    .some(k=>k.includes('device-checks') && sessionStorage.getItem(k).includes(text)),sentinel));
  await p.unroute(path,down);
  await openAgain();
  await saved.waitFor();
  assert.equal(await saved.innerText(),receipt);
  assert.equal(await app.getByLabel('Report category').inputValue(),'typing');
  assert.equal(JSON.parse(readFileSync(join(runs,'devices',files[0]))).issue,'typing');
  assert.equal(readdirSync(join(runs,'devices')).length,1);
  await button(app,'Record again').click();
  await button(nav,'Chat').click();
  await composer.pressSequentially('Hi');
  await p.waitForTimeout(100);
  await openAgain();
  await saved.waitFor();
  assert.notEqual(await saved.innerText(),receipt);
  assert.equal(readdirSync(join(runs,'devices')).length,2);
  await app.getByText('Recorded events').waitFor();
  await button(app,'Clear results').click();
  assert.equal(await field.inputValue(),'');
  assert.equal(await app.getByText('Device report').count(),0);
  // An ordinary launch never advertises Diagnostics. A URL opt-in has no host access.
  await p.route(/^https:\/\/127\.0\.0\.1:3003\/(?:\?diagnostics=1)?$/,route=>route.fulfill({
    contentType:'text/html',body:readFileSync('public/index.html','utf8'),
  }));
  await view(390);
  await p.goto('https://127.0.0.1:3003/');
  await button(nav,'Home').click();
  assert.equal(await button(p,'Diagnostics').count(),0);
  await p.goto('https://127.0.0.1:3003/?diagnostics=1');
  await button(nav,'Home').click();
  await button(p,'Diagnostics').first().click();
  await button(app,'Run checks').click();
  await button(app,'Download JSON').waitFor({timeout:10000});
  assert.equal(await button(app,'Save to host').count(),0);
  assert.equal(await app.getByText('Host tests').count(),0);
  await app.getByText('Only on this device').waitFor();
  assert.equal(readdirSync(join(runs,'devices')).length,2);
  await shot('device-download-only');
}
