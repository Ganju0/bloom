import assert from 'node:assert/strict';

export async function checkCompare(p, core, story, requests, shot) {
  const { connection, model } = await core.action('connect', {
    url: 'http://compare.invalid/v1',
    name: 'Local',
    provider: 'compatible',
  });
  for (const [name, temperature] of [
    ['Creative', 0.9],
    ['Precise', 0.2],
    ['Spare', 0.5],
    ['Other', 0.6],
    ['A long custom preset name with the same base model', 0.4],
  ])
    await core.action('saveCustomModel', { name, connection, model, tuning: { temperature } });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('https://127.0.0.1:3003/');
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  const dialog = p.getByRole('dialog');
  const prompt = 'What did they find under the pier?';
  const compose = p.locator('.composer textarea').first();

  const open = async (name) => {
    await tap('Chat menu');
    await tap('Switch model');
    if (name) await tap(name);
  };
  await open();
  assert.equal(await dialog.locator('textarea').count(), 0);
  const pick = (name) => dialog.locator('.compareChoice').filter({ hasText: name }).tap();
  const check = (name) => dialog.getByRole('checkbox', { name: 'Select Local · ' + name, exact: true });
  await check('Qwen-27B').check();
  await check('Creative').check();
  await dialog.getByText(/2 selected/).waitFor();
  const capture = async (name, width) => {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await shot(name + '-' + width);
    assert.ok(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().bottom <= innerHeight + 1,
      ),
    );
  };
  for (const width of [320, 360, 768, 1280, 1920, 390]) await capture('setup', width);
  await tap('Done');
  assert.equal(requests.length, 0);
  await compose.fill(prompt);
  await shot('compose');
  await tap('Send to 2');
  const group = p.locator('.comparison').first();
  const active = group.locator('.testSlide:not([inert])');
  await group.waitFor();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(requests.length, 1);
  story.write('A tiny lantern still burning beneath the water.');
  await active.getByText(/tiny lantern/).waitFor();
  await shot('stream');
  await p.reload();
  await active.getByText(/tiny lantern/).waitFor();
  story.end();
  await group.getByRole('button', {name:'Use reply'}).waitFor();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].messages, requests[1].messages);
  assert.equal(requests[1].temperature, 0.9);
  for (const width of [320,360,768,1280,1920,390]) {
    await p.setViewportSize({width,height:width===320 ? 568 : 844});
    await shot('answers-' + width);
    assert.ok(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await group.locator('.testTrack').evaluate(el => el.scrollLeft = el.clientWidth);
  await active.getByText(/river had swallowed/).waitFor();
  await tap('Prompt & settings');
  await dialog.getByText('Generation settings').tap();
  await dialog.getByText(/"temperature": 0.9/).waitFor();
  await dialog.getByText('Sent prompt').waitFor();
  await capture('settings', 390);
  await tap('Dismiss');
  await group.getByRole('button', { name: 'Tune this model' }).tap();
  await dialog.getByText('Samplers · Creative').waitFor();
  const temp = dialog.getByLabel('Temperature value', { exact: true });
  assert.equal(await temp.inputValue(), '0.9');
  await temp.fill('0.51');
  await temp.blur();
  await p.waitForFunction(() => document.activeElement?.tagName !== 'INPUT');
  await tap('Dismiss');
  await active.getByRole('button', { name: 'Regenerate' }).tap();
  await active.getByText('Attempt 3').waitFor();
  assert.equal(requests[2].temperature, 0.51);
  assert.equal(requests[1].temperature, 0.9);
  assert.deepEqual(requests[2].messages, requests[1].messages);
  await p.setViewportSize({width:320,height:568});
  await shot('rerun-320');
  assert.ok(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await p.setViewportSize({width:390,height:844});
  await group.getByLabel('Model run').selectOption('0');
  await active.getByText(/river had swallowed/).waitFor();
  await active.getByRole('button', { name: 'Edit message' }).tap();
  await dialog.locator('textarea[name=text]').fill('A drowned city.');
  await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
  await active.getByText('A drowned city.').waitFor();
  await active.getByRole('button', { name: 'Edit message' }).tap();
  await dialog.getByRole('button', { name: 'Version history' }).tap();
  await dialog.getByRole('button', { name: 'Restore version' }).waitFor();
  assert.match(await dialog.locator('textarea[name=text]').inputValue(), /river had swallowed/);
  await tap('Dismiss');
  await tap('Use reply');
  await compose.fill('How deep?');
  await tap('Send to 2');
  await p.getByText('Attempt 5').waitFor();
  assert.equal(requests[3].messages.at(-2).content, 'A drowned city.');
  assert.equal(requests[4].messages.at(-1).content, 'How deep?');
  await compose.fill('Unsaved draft');
  await group.getByRole('button', { name: 'Add models' }).tap();
  await pick('Precise');
  await tap('Run selected');
  await active.getByText('Attempt 6').waitFor();
  assert.equal(requests[5].temperature, 0.2);
  assert.deepEqual(requests[5].messages,requests[0].messages);
  assert.equal(await compose.inputValue(),'Unsaved draft');
  assert.equal(await p.locator('.comparison').count(),2);
  await group.getByRole('button', { name: 'Branch here' }).waitFor();
  await shot('extended');
  await open('Comparison history');
  await shot('history');
  await dialog.getByText(prompt,{exact:false}).first().tap();
  await dialog.waitFor({state:'hidden'});
  await compose.fill('Compare again');
  await open();
  await tap('Select all');
  await dialog.getByText(/6 selected/).waitFor();
  await tap('Done');
  assert.equal(await compose.inputValue(), 'Compare again');
  await tap('Send to 6');
  await p.getByRole('button',{name:'Stop comparison'}).waitFor();
  story.write('A partial thought that should survive Stop.');
  await p.getByText(/partial thought/).waitFor();
  await tap('Stop comparison');
  await p.getByRole('button',{name:'Stop comparison'}).waitFor({state:'hidden'});
  assert.equal(requests.length,7);
  await shot('stopped');
  await compose.fill('One more');
  await tap('Send to 6');
  await p.locator('.comparison').last().getByRole('button',{name:'Run again'}).waitFor();
  assert.equal(requests.length,13);
  await shot('failed-models');
  await open();
  await dialog.locator('.modelPick', {hasText:'Creative'}).tap();
  await dialog.getByText(/5 selected/).waitFor();
  await tap('Clear');
  await dialog.getByRole('searchbox').fill('Precise');
  await tap('Select matches');
  await dialog.getByText('1 selected').waitFor();
  await tap('Done');
  await p.locator('.composer').getByRole('button', {name:'Send',exact:true}).waitFor();
}

export async function checkRegens(p, core, requests, shot, story) {
  const {connection,model} = await core.action('connect',{
    name:'Local', url:'https://regen.invalid/v1', provider:'compatible',
  });
  await core.action('saveCustomModel',{name:'Creative',connection,model,tuning:{temperature:0.82}});
  await p.setViewportSize({width:390,height:844});
  await p.goto('https://127.0.0.1:3003/');
  const tap = (name, root=p) => root.getByRole('button',{name,exact:true}).first().tap();
  const compose = p.locator('.composer textarea').first();
  const dialog = p.getByRole('dialog');
  const number = dialog.getByLabel('Number of regens');
  await tap('Chat menu');
  assert.equal(await number.inputValue(),'1');
  await tap('More regens');
  assert.equal(await number.inputValue(),'2');
  await number.fill('3');
  await number.blur();
  for (const width of [320,360,768,1280,1920,390]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await shot('menu-'+width);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await tap('Switch model');
  await dialog.getByRole('button', { name:'Qwen-27B', exact:true }).tap();
  await compose.fill('Where does the path lead?');
  await tap('Send');
  await p.getByText('Result 1',{exact:true}).waitFor();
  await tap('Regenerate');
  await p.getByText('Result 4',{exact:true}).waitFor();
  assert.equal(requests.length,4);
  assert.equal(await p.locator('.comparison').count(),0);
  await shot('ordinary');
  await p.reload();
  await tap('Chat menu');
  assert.equal(await number.inputValue(),'3');
  await tap('Switch model');
  await dialog.getByLabel('Select Local · Creative',{exact:true}).check();
  await tap('Done');
  await compose.fill('What do they find?');
  await tap('Send to 2');
  const group=p.locator('.comparison');
  const active=group.locator('.testSlide:not([inert])');
  await group.getByRole('button',{name:'Regenerate all'}).waitFor();
  assert.equal(requests.length,6);
  await tap('Next model',group);
  await active.getByText('Result 6').waitFor();
  await compose.fill('A draft for later');
  await tap('Regenerate',active);
  await active.getByText('Result 9').waitFor();
  assert.deepEqual(requests.slice(6).map(r=>r.temperature),[0.82,0.82,0.82]);
  const runs = group.getByLabel('Model run');
  assert.equal(await runs.locator('option').count(),4);
  await tap('Regenerate all',group);
  await p.locator('.runningBar').getByText(/1\/6/).waitFor();
  await shot('queue');
  await group.getByRole('button',{name:'Regenerate all'}).waitFor({timeout:8000});
  assert.equal(requests.length,15);
  assert.ok(Number.isInteger(requests[4].seed));
  assert.equal(requests[4].seed,requests[5].seed);
  const seeds=requests.slice(9,12).map(r=>r.seed);
  assert.deepEqual(requests.slice(12,15).map(r=>r.seed),seeds);
  assert.equal(new Set(requests.slice(5,12).map(r=>r.seed)).size,7);
  assert.deepEqual(requests.slice(9).map(r=>r.temperature),
    [requests[4].temperature,requests[4].temperature,requests[4].temperature,0.82,0.82,0.82]);
  for (const r of requests.slice(6)) assert.deepEqual(r.messages,requests[4].messages);
  await group.getByLabel('Compared model').selectOption({index:1});
  assert.equal(await runs.locator('option').count(),7);
  await active.getByText('Result 15').waitFor();
  await tap('Prompt & settings',group);
  await dialog.getByText('Run 7 · Seed '+seeds[2],{exact:true}).waitFor();
  await shot('seed');
  await tap('Dismiss',dialog);
  assert.equal(await compose.inputValue(),'A draft for later');
  for (const width of [320,360,768,1280,1920,390]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await shot('results-'+width);
    assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await runs.selectOption('0');
  await active.getByText('Result 6').waitFor();
  await tap('Previous model',group);
  assert.equal(await runs.locator('option').count(),4);
  await active.getByText('Result 5',{exact:true}).waitFor();
  await runs.selectOption('2');
  await tap('Next model',group);
  await active.getByText('Result 14',{exact:true}).waitFor();
  assert.equal(await runs.inputValue(),'5');

  // Start another comparison on the phone while the first is still streaming.
  await tap('Regenerate all',group);
  await p.locator('.runningBar').getByText(/1\/6/).waitFor();
  const original=core.state().jobs.find(j=>j.status==='running').chat;
  await tap('Chat menu');
  await tap('New chat',dialog);
  await group.waitFor({state:'hidden'});
  await tap('Chat menu');
  assert.equal(await number.inputValue(),'1');
  await tap('Switch model');
  for (const name of ['Qwen-27B','Creative'])
    await dialog.getByLabel('Select Local · '+name,{exact:true}).check();
  await tap('Done');
  await compose.fill('What does the second group see?');
  await tap('Send to 2');
  const waiting=p.locator('.runningBar').getByText(/Waiting for server · 0\/2/);
  await waiting.waitFor();
  await p.reload();
  await waiting.waitFor();
  for (const width of [320,390,1280,390]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await shot('waiting-'+width);
    assert.ok(await waiting.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  assert.equal(requests.length,16);
  await tap('Stop comparison');
  await waiting.waitFor({state:'hidden'});
  assert.equal(core.thread(original).comparison.status,'running');
  story.write('The first group continues.');
  story.end();
  for(let i=0;i<100 && core.thread(original).comparison.status==='running';i++) await p.waitForTimeout(50);
  assert.equal(core.thread(original).comparison.status,'done');
  assert.equal(requests.length,21);
}
