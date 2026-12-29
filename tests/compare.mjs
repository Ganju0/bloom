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
  await p.goto('/');
  const tap = (name, root = p) => root.getByRole('button', { name, exact: true }).first().tap();
  const dialog = p.getByRole('dialog').last();
  const replies = p.locator('.replySheet');
  const original = () => core.thread(core.state().chats[0].id).chat.leaf;
  const prompt = 'What did they find under the pier?';
  const compose = p.locator('.composer textarea').first();

  const openSwitch = async () => {
    await p.getByRole('button',{ name:/^Switch model ·/ }).tap();
  };

  // Switch model is now clean single-select with filter chips (no checkboxes).
  await openSwitch();
  assert.equal(await dialog.locator('input[type="checkbox"]').count(), 0);
  await dialog.getByRole('button', { name: 'Custom', exact: true }).tap();
  await dialog.getByRole('button', { name: 'All', exact: true }).tap();
  await dialog.locator('.modelPick').filter({ hasText: 'Qwen-27B' }).first().tap();
  await dialog.waitFor({ state: 'hidden' });

  // Send an ordinary message first.
  await compose.fill(prompt);
  await shot('compose');
  await tap('Send');
  await p.getByRole('button', {name:'Stop reply', exact:true}).first().waitFor();
  const passage = Array.from({ length: 18 }, (_, i) =>
    'Marker ' + (i+1) + '. Below the pier, the river widened into another street. ' +
    'Across the water you could see the outlines of a house.').join('\n\n');
  story.write('A tiny lantern still burning beneath the water.\n\n' + passage, 'Look below the pier.');
  await p.getByText(/tiny lantern/).waitFor();
  await shot('stream');
  story.end();
  await p.locator('.composer').getByRole('button', { name: 'Send', exact: true }).waitFor();
  assert.equal(requests.length, 1);

  const firstReply = original();
  await compose.fill('Original draft');
  await p.locator('.stream').getByRole('button',{name:'Message actions'}).last().tap();
  await p.getByRole('button', { name: 'Compare with another model' }).last().tap();
  await dialog.waitFor();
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

  // Stage Creative preset WITHOUT running or loading any model yet.
  const modelSelect = dialog.getByLabel('Model to compare');
  const creativeValue = await modelSelect
    .locator('option')
    .evaluateAll((opts) => opts.find((o) => o.textContent?.includes('Creative'))?.getAttribute('value') || '');
  await modelSelect.selectOption(creativeValue);
  await tap('Add to comparison', dialog);

  const group = p.locator('.comparison').first();
  const active = group.locator('.testSlide:not([inert])');
  const pair = p.locator('.studioRound').first();
  await pair.getByText('Creative',{exact:true}).waitFor();
  assert.equal(requests.length, 1, 'Staging a comparison model must not send a request yet');
  await tap('Start',pair);
  await pair.getByText(/river had swallowed/).waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].temperature, 0.9);
  assert.equal(await pair.locator('[data-reply]').count(), 2);
  assert.equal(original(), firstReply);
  await shot('paired-thinking');
  const thoughts = pair.locator('.thinkingBlock');
  assert.equal(await thoughts.count(),2);
  await thoughts.last().locator('summary').tap();
  const reasoning = thoughts.last().locator('.prose');
  await reasoning.waitFor({state:'visible'});
  assert.equal(await reasoning.textContent(),'Check the river level.');
  assert.equal(await thoughts.first().evaluate(el=>el.open),false);
  await thoughts.last().locator('summary').tap();

  for (const width of [320, 360, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await shot('answers-' + width);
    assert.ok(await pair.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }

  // Long comparisons use the available screen, without navigating or changing the branch.
  assert.ok(await pair.evaluate(el => el.clientHeight < 500));
  await tap('Read both replies', pair);
  const reader = p.locator('.studioReader');
  const a = reader.locator('[aria-label="Reply A"]');
  const b = reader.locator('[aria-label="Reply B"]');
  const sides = reader.locator('.studioSides button');
  assert.ok(await a.evaluate(el => el.clientHeight > innerHeight * 0.65 && el.scrollHeight > el.clientHeight));
  assert.equal(await b.isVisible(), false);
  assert.equal(await reader.getByRole('button', { name: 'Preview B' }).count(), 0);
  await reader.getByText(/Current reply/).waitFor();
  await tap('Read B', reader);
  await reader.getByRole('button', { name: 'Preview B' }).waitFor();
  await tap('Read A', reader);
  assert.match(await a.textContent(), /Marker 18/);
  await a.evaluate(el => { el.scrollTop = 275; });
  if (p.context().browser()?.browserType().name() === 'chromium') {
    const touch = await p.context().newCDPSession(p);
    const swipe = (type, x) => touch.send('Input.dispatchTouchEvent', {
      type, touchPoints: x ? [{ x, y: 360 }] : [],
    });
    await swipe('touchStart', 284);
    await swipe('touchMove', 100);
    await swipe('touchEnd');
    await touch.detach();
  } else await sides.last().tap();
  await b.getByText(/river had swallowed/).waitFor();
  assert.equal(await a.isVisible(), false);
  await sides.first().tap();
  assert.equal(await a.evaluate(el => el.scrollTop), 275);
  await reader.locator('.studioQuestion summary').tap();
  await reader.locator('.studioQuestion > div').waitFor();
  assert.equal(await reader.locator('.studioQuestion > div').textContent(), prompt);
  await capture('reader', 320);
  await reader.locator('.studioQuestion summary').tap();
  await capture('reader', 1280);
  await b.waitFor();
  assert.ok((await a.boundingBox()).x < (await b.boundingBox()).x);
  await p.keyboard.press('Escape');
  await reader.waitFor({ state: 'hidden' });
  await p.setViewportSize({ width: 390, height: 844 });
  assert.equal(original(), firstReply);
  assert.equal(await compose.inputValue(), 'Original draft');
  assert.equal(requests.length, 2);

  // Inspect prompt & settings of the focused lane.
  await tap('Model tools',pair);
  await tap('Prompt & settings', group);
  await dialog.getByText('Generation settings').tap();
  await dialog.getByText(/"temperature": 0.9/).waitFor();
  await dialog.getByText('Sent prompt').waitFor();
  await capture('settings', 390);
  await tap('Dismiss',dialog);

  // Tweak & compare the same model using the quick Samplers UI + System & note tab, then press Start.
  await group.getByRole('button', { name: 'Tweak & compare' }).tap();
  await dialog.getByLabel('Temperature value', { exact: true }).fill('0.51');
  await dialog.getByRole('tab', { name: /System & note/ }).tap();
  await dialog.getByLabel('Author’s note').fill('Mention brass compass.');
  await tap('Add to comparison', dialog);
  assert.equal(requests.length, 2);
  await tap('Start',pair);
  await pair.getByText('Attempt 3').waitFor();
  const against = pair.getByLabel('Compare against');
  await against.selectOption({index:0});
  await pair.getByText(/river had swallowed/).waitFor();
  await tap('Model tools',pair);
  await active.getByText(/river had swallowed/).waitFor();
  await tap('Dismiss',replies);
  await against.selectOption({index:1});
  await pair.getByText('Attempt 3').waitFor();
  assert.equal(original(), firstReply);
  await tap('Model tools',pair);
  assert.equal(requests.length, 3);
  assert.equal(requests[2].temperature, 0.51);
  assert.match(requests[2].messages.map((m) => m.content).join('\n'), /Mention brass compass/);

  // Save the winning variant as a new Custom Model (carrying model + samplers + author's note).
  await group.getByRole('button', { name: 'Save setup' }).tap();
  await dialog.locator('input').fill('Brass Compass Preset');
  await tap('Save as custom model', dialog);
  await dialog.getByText(/Saved as custom model/).waitFor();
  await tap('Dismiss',dialog);

  // Browsing runs and editing a candidate do not change the original destination.
  await tap('Message actions',active);
  await tap('Edit message',dialog);
  const edited = 'A drowned city.\n\n' + passage;
  await dialog.locator('textarea[name=text]').fill(edited);
  await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
  await active.getByText(/A drowned city/).waitFor();
  assert.equal(original(), firstReply);
  assert.equal(await compose.inputValue(), 'Original draft');
  await tap('Dismiss', replies);
  await tap('Read both replies', pair);
  await sides.last().tap();
  await b.getByText(/A drowned city/).waitFor();
  assert.equal(await sides.last().locator('small').textContent(), 'Edited · ~' + Math.ceil(edited.length / 3) + 't');
  await capture('candidates', 320);
  assert.ok(await reader.locator('.studioReadFoot').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await p.setViewportSize({ width: 390, height: 844 });
  await b.evaluate(el => { el.scrollTop = 327; });
  await tap('Previous candidate', reader);
  await b.getByText(/river had swallowed/).waitFor();
  assert.equal(await b.evaluate(el => el.scrollTop), 0);
  await tap('Next candidate', reader);
  await b.getByText(/A drowned city/).waitFor();
  assert.equal(await b.evaluate(el => el.scrollTop), 327);
  assert.equal(original(), firstReply);
  assert.equal(await compose.inputValue(), 'Original draft');
  await tap('Preview B', reader);
  await p.locator('.bPreview').waitFor();
  await compose.fill('How deep?');
  await tap('Return to branch');
  await p.locator('.bPreview').waitFor({state:'hidden'});
  await p.locator('.stream').getByText(/tiny lantern/).waitFor();
  assert.equal(original(), firstReply);
  assert.equal(await compose.inputValue(), 'Original draft');
  await tap('Compare 3 replies');
  await tap('Resume draft',replies);
  await p.locator('.bPreview').waitFor();
  assert.equal(await compose.inputValue(), 'How deep?');
  assert.equal(original(), firstReply);
  await tap('Send');
  await p.getByText('Attempt 4').waitFor();
  assert.equal(requests.length, 4);
  assert.equal(requests[3].messages.at(-2).content, edited);
  assert.equal(requests[3].messages.at(-1).content, 'How deep?');

  // Extending an earlier comparison preserves the current descendant and its draft.
  const descendant = original();
  await compose.fill('Unsaved draft');
  await tap('Compare 3 replies');
  await tap('Add model',replies);
  const preciseValue = await dialog
    .getByLabel('Model to compare')
    .locator('option')
    .evaluateAll((opts) => opts.find((o) => o.textContent?.includes('Precise'))?.getAttribute('value') || '');
  await dialog.getByLabel('Model to compare').selectOption(preciseValue);
  await tap('Add to comparison', dialog);
  assert.equal(requests.length, 4);
  await tap('Start',pair);
  await pair.getByText('Attempt 5').waitFor();
  assert.equal(requests[4].temperature, 0.2);
  assert.equal(await compose.inputValue(), 'Unsaved draft');
  assert.equal(original(), descendant);
  await shot('extended');
  const extra = pair.locator('[data-reply]', {hasText:'Attempt 5'});
  await tap('Preview reply', extra);
  await p.locator('.bPreview').waitFor();
  await compose.fill('A new way home.');
  await tap('Send');
  await p.locator('.stream').getByText('Attempt 6').waitFor();
  await tap('Branches · 2');
  assert.equal(await replies.locator('.branchChoice').count(),2);
  await replies.locator('.branchChoice',{hasText:'Unsaved draft'}).tap();
  await p.locator('.stream').getByText('Attempt 4').waitFor();
  assert.equal(original(), descendant);
  assert.equal(await compose.inputValue(),'Unsaved draft');

  // Regeneration in Studio streams beside the selected answer.
  const lastPair = p.locator('.studioRound').last();
  await tap('Regenerate',lastPair);
  await p.locator('.stopCompose').waitFor();
  story.write('A second lantern breaks the surface.');
  await lastPair.getByText(/second lantern/).waitFor();
  assert.equal(await lastPair.getByText('Attempt 4').count(), 1);
  await p.locator('.stopCompose').tap();
  await p.locator('.stopCompose').waitFor({state:'hidden'});
  assert.equal(original(), descendant);
  assert.equal(await compose.inputValue(), 'Unsaved draft');
  // Arrowing through an earlier turn is local. Going back to the original
  // reply must return to the actual descendant and its unsent message.
  await tap('Chat layout');
  await tap('Chat',p.locator('.bPresentation'));
  const earlier = p.locator('.replyPager').first();
  await tap('Next reply',earlier);
  await p.locator('.bPreview').waitFor();
  assert.equal(original(), descendant);
  assert.equal(await compose.inputValue(),'');
  await tap('Previous reply',earlier);
  await p.locator('.bPreview').waitFor({state:'hidden'});
  await p.locator('.stream').getByText('Attempt 4').waitFor();
  assert.equal(await compose.inputValue(),'Unsaved draft');
  assert.equal(original(),descendant);
  assert.equal(requests.length,7);

  // Comparison history remains accessible from Switch model.
  await openSwitch();
  await tap('Comparison history', dialog);
  await shot('history');
  await dialog.getByText(prompt, { exact: false }).first().tap();
  await dialog.waitFor({ state: 'hidden' });
}

export async function checkRegens(p, core, requests, shot, story) {
  const { connection, model } = await core.action('connect', {
    name: 'Local',
    url: 'https://regen.invalid/v1',
    provider: 'compatible',
  });
  await core.action('saveCustomModel', {
    name: 'Creative',
    connection,
    model,
    tuning: { temperature: 0.82 },
  });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  const tap = (name, root = p) => root.getByRole('button', { name, exact: true }).first().tap();
  const compose = p.locator('.composer textarea').first();
  const dialog = p.getByRole('dialog');
  const number = dialog.getByLabel('Number of regens');
  await tap('Chat menu');
  assert.equal(await number.inputValue(), '1');
  await tap('More regens');
  assert.equal(await number.inputValue(), '2');
  await number.fill('3');
  await number.blur();
  for (const width of [320, 360, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await shot('menu-' + width);
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }
  await p.keyboard.press('Escape');
  await p.getByRole('button',{ name:/^Switch model ·/ }).tap();
  await dialog.locator('.modelPick').filter({ hasText: 'Qwen-27B' }).first().tap();
  await compose.fill('Where does the path lead?');
  await tap('Send');
  await p.getByText('Result 1', { exact: true }).waitFor();
  const firstReply = core.thread(core.state().chats[0].id).chat.leaf;
  await tap('Regenerate');
  await p.getByText('Result 4', { exact: true }).waitFor();
  assert.equal(requests.length, 4);
  assert.equal(await p.locator('.comparison').count(), 0);
  assert.equal(core.thread(core.state().chats[0].id).chat.leaf, firstReply);
  const replies = p.locator('.replySheet');
  assert.equal(await replies.count(),0);
  assert.equal(await p.locator('.stream').getByText(/^Result \d+$/).count(),1);
  const previous = p.getByRole('button',{name:'Previous reply',exact:true});
  const next = p.getByRole('button',{name:'Next reply',exact:true});
  await p.locator('.replyPager').getByText('4 / 4').waitFor();
  assert.equal(await next.isDisabled(),true);
  await shot('ordinary');
  await compose.fill('Draft at four');
  await previous.tap();
  await p.getByText('Result 3',{exact:true}).waitFor();
  assert.equal(await compose.inputValue(),'');
  await next.tap();
  await p.getByText('Result 4',{exact:true}).waitFor();
  await p.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='Draft at four');
  await tap('Return to branch');
  await p.getByText('Result 1',{exact:true}).waitFor();
  assert.equal(await previous.isDisabled(),true);
  await next.press('ArrowRight');
  await p.getByText('Result 2',{exact:true}).waitFor();
  assert.ok(await next.evaluate(el=>document.activeElement===el));
  await p.keyboard.press('ArrowLeft');
  await p.getByText('Result 1',{exact:true}).waitFor();
  assert.ok(await next.evaluate(el=>document.activeElement===el));
  assert.equal(core.thread(core.state().chats[0].id).chat.leaf, firstReply);
  assert.equal(requests.length,4);

  // Promote reply to comparison and test multi-regen across lanes.
  await p.reload();
  await tap('Chat menu');
  assert.equal(await number.inputValue(), '3');
  await tap('Dismiss');
  await p.locator('.stream').getByRole('button',{name:'Message actions'}).last().tap();
  await p.getByRole('button', { name: 'Compare with another model' }).last().tap();
  const regenCreative = await dialog
    .getByLabel('Model to compare')
    .locator('option')
    .evaluateAll((opts) => opts.find((o) => o.textContent?.includes('Creative'))?.getAttribute('value') || '');
  await dialog.getByLabel('Model to compare').selectOption(regenCreative);
  await tap('Add to comparison', dialog);
  const group = p.locator('.comparison');
  const pair = p.locator('.studioRound').last();
  await tap('Start',pair);
  await pair.getByText('Result 5').waitFor();
  await tap('Compare 5 replies',pair);
  assert.equal(await replies.locator('[data-reply]').count(),5);
  await tap('Dismiss',replies);
  await compose.fill('A draft for later');
  await tap('Compare 5 replies');
  await tap('Model tools',replies);
  await group.getByRole('button', { name: 'Regenerate all' }).waitFor();
  assert.equal(requests.length, 5);
  await tap('Regenerate all', group);
  await p.locator('.runningBar').getByText(/\/6/).waitFor();
  await group.getByRole('button', { name: 'Regenerate all' }).waitFor({ timeout: 8000 });
  assert.equal(requests.length, 11);
  assert.equal(await compose.inputValue(), 'A draft for later');
  for (const width of [320, 360, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await shot('results-' + width);
    assert.ok(await group.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }
  await tap('Back to replies',replies);
  assert.equal(await replies.locator('[data-reply]').count(),11);
  await replies.getByLabel('Search replies').fill('Result 9');
  const picked = replies.locator('[data-reply]', {hasText:'Result 9'});
  const target = await picked.getAttribute('data-reply');
  await tap('Use reply',picked);
  await p.locator('.stream').getByText('Result 9',{exact:true}).waitFor();
  assert.equal(core.thread(core.state().chats[0].id).chat.leaf,target);
  // The selected preset is independent of the chat's default model.
  await tap('Regenerate',pair);
  await pair.getByText('Result 14',{exact:true}).waitFor();
  assert.equal(requests.length,14);
  assert.ok(requests.slice(11).every(r=>r.temperature===requests[8].temperature && !r.tools?.length));
  assert.equal(core.thread(core.state().chats[0].id).chat.leaf,target);
  await tap('Chat layout');
  await tap('Chat',p.locator('.bPresentation'));
  await compose.fill('Unsent while stopped');
  await tap('Regenerate');
  await p.waitForFunction(()=>document.querySelector('.runningBar')?.textContent.includes('2/3'));
  story.write('', 'Compare the routes.');
  const sampleThinking = p.locator('.stream .thinkingBlock').last();
  await sampleThinking.locator('summary').tap();
  await sampleThinking.getByText('Compare the routes.').waitFor();
  story.write('Partial regeneration', ' Check the map.');
  await p.locator('.stream').getByText('Partial regeneration').waitFor();
  await sampleThinking.getByText(/Check the map/).waitFor();
  await sampleThinking.locator('summary').tap();
  assert.equal(await replies.count(),0);
  const stream = p.locator('.stream').first();
  story.write('\n\n' + Array.from({length:140}, (_,i) => 'At mile '+i+' the river widened beneath the moon. ').join(''));
  await p.waitForFunction(()=>{
    const el=document.querySelector('.stream');
    return el && el.scrollHeight > 1200 && el.scrollHeight-el.clientHeight-el.scrollTop <= 2;
  });
  await stream.evaluate(el=>{el.scrollTop=0;});
  await p.getByRole('button',{name:'Scroll to bottom'}).waitFor();
  story.write(' A ship on the horizon.');
  await stream.getByText(/ship on the horizon/).waitFor();
  assert.ok(await stream.evaluate(el=>el.scrollTop < 5),'Reading an earlier message must pause auto-scroll');
  await p.locator('.stopCompose').tap();
  await p.locator('.stopCompose').waitFor({state:'hidden'});
  await p.locator('.stream').getByText('Result 9',{exact:true}).waitFor();
  assert.equal(await compose.inputValue(),'Unsent while stopped');
  assert.equal(core.thread(core.state().chats[0].id).chat.leaf,target);
}
