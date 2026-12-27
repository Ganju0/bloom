import assert from 'node:assert/strict';
import { openMobileCategory } from './mobile-launcher.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export async function checkAgents(p,shot,fixture) {
  const base='/';
  const button=(name,page=p)=>page.getByRole('button',{name,exact:true}).first();
  const state=(text,page=p)=>page.locator('.agentStatus').getByText(text,{exact:true}).waitFor();
  const editor=p.locator('.agentApp .ovisComposer textarea');
  const app=p.locator('.agentApp');
  async function check(name) {
    await shot(name);
    const broken=await app.evaluate(el=>[el,...el.querySelectorAll('.agentMain,.agentHead,.agentStatus,.agentRail,.agentDropdown,.agentStart,.agentSession,.agentList,.agentActions,.agentSettings,.agentAsk,.agentUsage,.agentUsagePanel,.ovisComposer')].filter(x=>
      x.clientWidth && x.scrollWidth>x.clientWidth+2).map(x=>x.className));
    assert.deepEqual(broken,[]);
  }
  const legacy=[];
  p.on('request',r=>{if (r.url().includes('/api/ovis')) legacy.push(r.url());});
  async function launch(page,width) {
    await page.setViewportSize({width,height:width===320?568:800});
    await page.goto(base);
    const scope = width<700 ? await openMobileCategory(page, 'System tools') : page;
    const launcher=button('Agents',scope);
    await launcher.waitFor();
    assert.equal(await button('Ovis',scope).count(),0);
    // The taskbar can restore the app before its first sync completes.
    // Clicking a pressed taskbar button would minimize that window.
    if (width<700 || (await launcher.getAttribute('aria-pressed')!=='true' && !await page.locator('.agentApp').isVisible()))
      await launcher.click();
    await page.locator('.agentApp').waitFor();
  }
  // The updated bundle may be served by the previous process before
  // the host is restarted. Existing sessions must stay usable.
  const oldSync='**/api/agents/sync*';
  let resumeSync;
  const restart=new Promise(resolve=>{resumeSync=resolve;});
  await p.route(oldSync,async route=>{
    if (route.request().url().includes('since=previous')) {
      await restart;
      return route.fulfill({json:{unchanged:true}});
    }
    return route.fulfill({json:{version:'previous',root:'workspace',codex:true,agy:true,
      sessions:[{id:'old',title:'Existing conversation',folder:'.',provider:'codex',updated:1,state:'Ready'}]}});
  },{times:2});
  await launch(p,360);
  await button('Existing conversation').waitFor();
  await app.getByText(/Restart the Bloom server/).waitFor();
  assert.equal(await button('View Trash').count(),0);
  await check('previous-host-360');
  fixture.library.empty=true;
  resumeSync();
  await app.getByText(/No saved conversations/).waitFor();
  await check('empty-360');
  Object.assign(fixture.library,{empty:false,agyFailure:true,codexFailure:true});
  await button('Refresh conversations and usage').click();
  await app.getByText('Antigravity history unavailable').waitFor();
  await app.getByText('Codex history unavailable').waitFor();
  assert.equal(await app.getByText(/No saved conversations/).count(),0);
  await check('offline-360');
  Object.assign(fixture.library,{agyFailure:false,codexFailure:false,
    codexRows:[{id:'parent',cwd:join(fixture.options.root,'..'),name:'Review another workspace'}]});
  await button('Refresh conversations and usage').click();
  await button('Canvas fixes').waitFor();
  await app.getByText('Codex history unavailable').waitFor({state:'hidden'});
  await button('Review another workspace').waitFor();
  await check('outside-360');
  await button('Review another workspace').click();
  await app.getByText('Reply 48',{exact:true}).waitFor();
  await app.locator('.agentMain .agentPreview').waitFor();
  await check('preview-360');
  await button('Earlier messages').click();
  await app.getByText('Reply 36',{exact:true}).waitFor();
  await button('Newer messages').click();
  await app.getByText('Reply 48',{exact:true}).waitFor();
  assert.match(await app.locator('.agentPreview .ovisTurn').first().innerText(),/Question 37/);
  await button('Back to sessions').click();
  delete fixture.library.codexRows;
  await button('Refresh conversations and usage').click();
  await button('Review the keyboard layout').waitFor();
  await button('Canvas fixes').waitFor();
  assert.equal(await button('Release notes').isDisabled(),true);
  assert.equal(await app.getByText(/1234567|thread ID/).count(),0);
  assert.equal(fixture.calls.filter(c=>['thread/start','thread/resume','session/load','session/new','turn/start','session/prompt'].includes(c.method)).length,0);
  await check('library-360');
  await button('Codex usage').waitFor();
  assert.match(await button('Codex usage').innerText(),/5h 80%.*Weekly 64%/);
  assert.match(await button('Antigravity usage').innerText(),/5h 0%.*Weekly 50%/);
  await button('Codex usage').click();
  await app.getByText(/Resets in/).first().waitFor();
  const bar=app.locator('.agentUsagePanel .ovisBarTrack').first();
  assert.ok(await bar.evaluate(el=>el.clientWidth>240 && Math.abs(el.firstChild.clientWidth/el.clientWidth-.8)<.01));
  await check('limits-360');
  fixture.library.usageFailure=true;
  await button('Refresh Codex usage').click();
  await app.getByText('Limits unavailable').waitFor();
  assert.doesNotMatch(await app.innerText(),/Private CLI|5h 80%/);
  await check('limits-offline-360');
  fixture.library.usageFailure=false;
  await button('Refresh conversations and usage').click();
  await app.getByText(/5h 80%/).waitFor();
  await app.getByRole('region',{name:'Codex limits'}).waitFor({state:'hidden'});
  for (const width of [768,1280,1920]) {
    await p.setViewportSize({width,height:860});
    await p.locator('main.phone').waitFor({state:'hidden'});
    if (await button('Maximize Agents').isVisible()) await button('Maximize Agents').click();
    if (width===768) {
      // A docked chat leaves a phone-sized app column on a narrow tablet.
      await button('New session').waitFor();
      assert.ok((await app.boundingBox()).width<=680);
      await check('library-docked-768');
      await button('Hide chat').click();
    }
    await button('Start Codex').waitFor();
    await button('New session').waitFor({state:'hidden'});
    await check('library-start-'+width);
  }
  await p.setViewportSize({width:360,height:800});
  await button('New session').click();
  await button('Start Codex').waitFor();
  await check('new-360');
  await button('Start Codex').click();
  await state('Ready');
  const peer=fixture.peers.at(-1);
  await button('Sessions').click();
  await button('New session').click();
  assert.equal(await button('Codex draft').count(),0);
  await button('Start Codex').click();
  await state('Ready');
  assert.equal(fixture.calls.filter(c=>c.method==='thread/start').length,0);
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('bloom-a.agent-session')),'');
  await editor.fill('Unsent text');
  await button('Sessions').click();
  assert.equal(await button('Codex draft').count(),0);
  await p.keyboard.press('Escape');
  assert.equal(await editor.inputValue(),'Unsent text');
  await editor.clear();
  await check('unsent-360');
  peer.receive('account/rateLimits/updated',{rateLimits:{primary:{windowDurationMins:300,usedPercent:12},
    secondary:{windowDurationMins:10080,usedPercent:25}}});
  await app.getByText(/5h 88%/).waitFor();
  await button('Session settings').click();
  await app.getByLabel('Model for the next prompt').selectOption('fast');
  await app.getByLabel('Reasoning effort').selectOption('high');
  assert.equal(await app.getByText(/Trash|Delete/).count(),0);
  await check('settings-360');
  await button('Done').click();
  await editor.fill('Review the phone layout after the keyboard closes.');
  await button('Send').click();
  await state('Working');
  assert.ok(await p.evaluate(()=>sessionStorage.getItem('bloom-a.agent-session')));
  await app.getByText('4 tool calls').waitFor();
  await editor.fill('Keep this draft');
  await editor.evaluate(el=>el.setSelectionRange(5,9));
  peer.receive('error',{willRetry:true});
  await state('Retrying');
  await check('retry-360');
  peer.text('I will check landscape next.');
  await state('Working');
  await app.getByText(/check landscape/).waitFor();
  assert.equal(await editor.inputValue(),'Keep this draft');
  assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),[5,9]);
  await check('working-360');
  const turn=fixture.calls.find(c=>c.method==='turn/start');
  assert.equal(turn.params.model,'fast');
  assert.equal(turn.params.effort,'high');
  await button('Sessions').click();
  await check('sessions-360');
  await app.locator('.agentDropdown').getByText('Active',{exact:true}).waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await app.locator('.agentDropdown').count(),0);
  await button('Sessions').click();
  await app.locator('.agentDropdown .agentList button').first().click();
  await state('Working');
  assert.equal(await editor.inputValue(),'Keep this draft');
  await button('Back to sessions').click();
  await app.locator('.agentRail').waitFor();
  await app.locator('.agentRail .agentList button').first().click();
  await state('Working');
  assert.equal(await editor.inputValue(),'Keep this draft');
  await button('Codex usage').click();
  await app.getByRole('region',{name:'Codex limits'}).waitFor();
  peer.receive('account/rateLimits/updated',{rateLimitsByLimitId:{
    codex:{primary:{windowDurationMins:300,usedPercent:12}},
    priority:{normalModelSlug:'fast',limitName:'Fast',primary:{windowDurationMins:300,usedPercent:39}},
  }});
  await app.getByText('5h 61% left').waitFor();
  assert.deepEqual(await app.locator('.agentUsagePanel .ovisQuotaValue').allTextContents(),['61%','88%']);
  await check('work-limits-360');
  peer.receive('account/rateLimits/updated',{rateLimits:{primary:{windowDurationMins:300,usedPercent:12},
    secondary:{windowDurationMins:10080,usedPercent:25}}});
  await app.getByText(/5h 88%/).waitFor();
  await p.keyboard.press('Escape');
  await app.getByRole('region',{name:'Codex limits'}).waitFor({state:'hidden'});
  peer.ask();
  await state('Needs input');
  await p.setViewportSize({width:320,height:568});
  await check('approval-320');
  await launch(p,390);
  await state('Needs input');
  await check('reload-390');
  const laptop=await p.context().newPage();
  laptop.setDefaultTimeout(4500);
  await launch(laptop,1280);
  await laptop.locator('.agentList button').first().click();
  await state('Needs input',laptop);
  await button('Allow once',laptop).click();
  await state('Working');
  assert.equal(fixture.calls.find(c=>c.method==='reply').value.decision,'accept');
  await button('Stop',laptop).click();
  await state('Stopped');
  assert.equal(await app.locator('.agentAsk').count(),0);
  await check('stopped-390');
  await button('Session settings',laptop).click();
  assert.equal(await laptop.locator('.agentApp').getByText(/Trash|Delete/).count(),0);
  assert.equal(fixture.calls.filter(c=>c.method==='thread/start').length,1);
  await laptop.close();
  await button('Sessions').click();
  await button('Canvas fixes').click();
  await app.getByText('I checked the canvas.').waitFor();
  await editor.fill('Check the layout.');
  await button('Send').click();
  await state('Working');
  await app.getByText(/Ready to check/).waitFor();
  await check('agy-390');
  await editor.fill('Antigravity draft');
  await button('Sessions').click();
  await check('switch-390');
  const dropdown=app.locator('.agentDropdown');
  assert.match(await dropdown.locator('.agentList button').first().innerText(),/Working/);
  await dropdown.getByText(/Review the phone/).click();
  await state('Stopped');
  assert.equal(await editor.inputValue(),'');
  await button('Sessions').click();
  await dropdown.getByText('Canvas fixes').click();
  await state('Working');
  assert.equal(await editor.inputValue(),'Antigravity draft');
  const agy=fixture.peers.at(-1);
  // Choosing another folder used to display its transcript in the title
  // menu, above the composer for a different conversation.
  fixture.library.codexRows=[{id:'parent',cwd:join(fixture.options.root,'..'),name:'Review another workspace'}];
  await p.setViewportSize({width:1272,height:761});
  await button('Sessions').click();
  await button('Refresh conversations').click();
  await button('Review another workspace').click();
  await app.getByText('Reply 48',{exact:true}).waitFor();
  assert.equal(await dropdown.count(),0);
  assert.equal(await editor.count(),0);
  await app.locator('.agentMain .agentPreview').waitFor();
  await check('outside-main-1272');
  await button('Refresh history').click();
  await app.getByText('Reply 48',{exact:true}).waitFor();
  await button('Back to sessions').click();
  await app.locator('.agentRail').waitFor();
  await check('back-1272');
  delete fixture.library.codexRows;
  await button('Refresh conversations and usage').click();
  await button('Review the keyboard layout').waitFor();
  await button('Canvas fixes').click();
  await state('Working');
  assert.equal(await editor.inputValue(),'Antigravity draft');
  assert.equal(fixture.calls.filter(c=>c.method==='thread/resume').length,0);
  await p.setViewportSize({width:390,height:800});
  agy.ask();
  await state('Needs input');
  assert.equal(await app.getByText('Always').count(),0);
  await button('Decline').click();
  await state('Working');
  agy.finish();
  await state('Ready');
  await button('Sessions').click();
  await button('Review the keyboard layout').waitFor();
  await check('import-390');
  assert.equal(await app.getByText(/Trash|Delete/).count(),0);
  assert.equal(fixture.calls.filter(c=>c.method==='session/load').length,1);
  await button('Review the keyboard layout').click();
  await app.getByText('Reply 48',{exact:true}).waitFor();
  for (let i=0;i<10 && !await app.getByText('Question 1',{exact:true}).count();i++) {
    await app.locator('.ovisChat').evaluate(el=>{el.scrollTop=0;});
    await p.waitForTimeout(120);
    const earlier=app.locator('.agentMore:visible');
    if (await earlier.count()) await earlier.click();
    await p.waitForTimeout(120);
  }
  await app.getByText('Question 1',{exact:true}).waitFor();
  for (const width of [768,1280,1920]) {
    await p.setViewportSize({width,height:860});
    await p.locator('main.phone').waitFor({state:'hidden'});
    if (await button('Maximize Agents').isVisible()) await button('Maximize Agents').click();
    await check('history-'+width);
  }
  await app.locator('.ovisComposer textarea').fill('Use the desktop keyboard.');
  await app.locator('.ovisComposer textarea').press('Enter');
  await state('Working');
  await check('working-1920');
  await button('Sessions').click();
  await check('switch-1920');
  await app.locator('.ovisComposer textarea').click();
  await dropdown.waitFor({state:'hidden'});
  await button('Show sessions sidebar').click();
  await app.locator('.agentRail').waitFor();
  assert.equal(await button('Sessions').count(),0);
  await check('pinned-1920');
  await p.setViewportSize({width:360,height:680});
  await button('Sessions').click();
  await check('pinned-phone-360');
  await p.setViewportSize({width:1920,height:860});
  await button('Hide sessions sidebar').click();
  await app.locator('.agentRail').waitFor({state:'hidden'});
  fixture.peers.at(-1).disconnect('The agent process ended.');
  await state('Failed');
  await p.setViewportSize({width:360,height:660});
  await check('disconnected-360');
  await button('Reconnect Codex').click();
  await state('Ready');
  assert.equal(fixture.calls.filter(c=>c.method==='turn/start').length,2,'Reconnect sent a prompt');
  await button('Sessions').click();
  await button('New session').click();
  await app.getByLabel('Project subfolder').fill('../');
  await button('Start Codex').click();
  await app.getByText('Choose a folder inside the project root.').waitFor();
  await check('folder-360');
  // Simulate a provider with many similarly named saved threads. No path or
  // long ID should be needed to find or reopen the final conversation.
  const folder=join(fixture.options.root,'stories');
  mkdirSync(folder);
  fixture.library.extra=Array.from({length:93},(_,i)=>({
    id:'library-'+i,cwd:folder,updatedAt:Math.floor(Date.now()/1000)-i*3600,
    preview:i===92?'Finish the lighthouse story':'Chapter '+(i+1)+' · Review continuity and adjust the lighting on the gallery wall',
  }));
  fixture.library.agyFailure=true;
  await button('Sessions').click();
  await p.setViewportSize({width:320,height:568});
  await button('Refresh conversations and usage').click();
  await app.getByText('Antigravity history unavailable').first().waitFor();
  await button('Show more conversations').waitFor();
  await check('many-320');
  const group=app.getByLabel('Show conversations');
  await group.selectOption('saved');
  assert.equal(await button('Canvas fixes').count(),0);
  await check('saved-320');
  const field=app.getByRole('searchbox',{name:'Find a conversation'}).first();
  await field.fill('lighthouse');
  await button('Finish the lighthouse story').waitFor();
  await check('filter-320');
  await field.clear();
  await group.selectOption('all');
  await button('Refresh conversations and usage').click();
  await app.getByText('Antigravity history unavailable').first().waitFor();
  await button('Show more conversations').click();
  await app.getByText(/Chapter 67 ·/).first().waitFor();
  await button('Show more conversations').click();
  await button('Finish the lighthouse story').waitFor();
  await field.fill('lighthouse');
  fixture.library.agyFailure=false;
  await button('Retry').click();
  await app.getByText('Antigravity history unavailable').first().waitFor({state:'hidden'});
  await field.clear();
  await button('Show more conversations').click();
  await button('Show more conversations').click();
  await button('Finish the lighthouse story').click();
  await state('Ready');
  assert.equal(fixture.calls.filter(c=>c.method==='thread/resume').at(-1).params.cwd,folder);
  assert.equal(fixture.calls.filter(c=>c.method==='turn/start').length,2);
  await button('Sessions').click();
  await check('dropdown-320');
  await p.setViewportSize({width:1280,height:860});
  await check('library-1280');
  fixture.library.codexRows=[{id:'parent',cwd:join(fixture.options.root,'..'),name:'Review another workspace'}];
  await button('Refresh conversations').click();
  await button('Review another workspace').click();
  await app.locator('.agentContinue .primary').click();
  await state('Ready');
  await editor.waitFor();
  assert.equal(fixture.calls.filter(c=>c.method==='thread/resume').at(-1).params.cwd,fixture.options.root);
  assert.equal(fixture.calls.filter(c=>c.method==='turn/start').length,2,'Changing folder sent a prompt');
  assert.deepEqual(legacy,[]);
}
