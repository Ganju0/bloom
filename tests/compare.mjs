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
  const dialog = p.getByRole('dialog');
  const prompt = 'What did they find under the pier?';
  const compose = p.locator('.composer textarea').first();

  const openSwitch = async () => {
    await tap('Chat menu');
    await tap('Switch model');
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
  story.write('A tiny lantern still burning beneath the water.');
  await p.getByText(/tiny lantern/).waitFor();
  await shot('stream');
  story.end();
  await p.locator('.composer').getByRole('button', { name: 'Send', exact: true }).waitFor();
  assert.equal(requests.length, 1);

  // Promote the reply into a comparison right from the chat bubble.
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
  await group.waitFor();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(requests.length, 1, 'Staging a comparison model must not send a request yet');
  // Empty staged lane shows Start right inside the bubble.
  await active.getByRole('button', { name: 'Start', exact: true }).tap();
  await active.getByText(/river had swallowed/).waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].temperature, 0.9);
  assert.equal(await group.getByRole('button', { name: 'Use reply' }).count(), 0);

  for (const width of [320, 360, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await shot('answers-' + width);
    assert.ok(await group.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }

  // Inspect prompt & settings of the focused lane.
  await tap('Prompt & settings', group);
  await dialog.getByText('Generation settings').tap();
  await dialog.getByText(/"temperature": 0.9/).waitFor();
  await dialog.getByText('Sent prompt').waitFor();
  await capture('settings', 390);
  await tap('Dismiss');

  // Tweak & compare the same model using the quick Samplers UI + System & note tab, then press Start.
  await group.getByRole('button', { name: 'Tweak & compare' }).tap();
  await dialog.getByLabel('Temperature value', { exact: true }).fill('0.51');
  await dialog.getByRole('tab', { name: /System & note/ }).tap();
  await dialog.getByLabel('Author’s note').fill('Mention brass compass.');
  await tap('Add to comparison', dialog);
  assert.equal(requests.length, 2);
  await active.getByRole('button', { name: 'Start', exact: true }).tap();
  await active.getByText('Attempt 3').waitFor();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].temperature, 0.51);
  assert.match(requests[2].messages.map((m) => m.content).join('\n'), /Mention brass compass/);

  // Save the winning variant as a new Custom Model (carrying model + samplers + author's note).
  await group.getByRole('button', { name: 'Save setup' }).tap();
  await dialog.locator('input').fill('Brass Compass Preset');
  await tap('Save as custom model', dialog);
  await dialog.getByText(/Saved as custom model/).waitFor();
  await tap('Dismiss');

  // Edit the focused comparison reply, then send a follow-up — sending auto-selects it (no Use reply needed!).
  await active.getByRole('button', { name: 'Edit message' }).tap();
  await dialog.locator('textarea[name=text]').fill('A drowned city.');
  await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
  await active.getByText('A drowned city.').waitFor();
  await compose.fill('How deep?');
  await tap('Send');
  await p.getByText('Attempt 4').waitFor();
  assert.equal(requests.length, 4);
  assert.equal(requests[3].messages.at(-2).content, 'A drowned city.');
  assert.equal(requests[3].messages.at(-1).content, 'How deep?');

  // Extending an earlier comparison preserves unsaved draft and shows Branch here.
  await compose.fill('Unsaved draft');
  await group.getByRole('button', { name: 'Add models' }).tap();
  const preciseValue = await dialog
    .getByLabel('Model to compare')
    .locator('option')
    .evaluateAll((opts) => opts.find((o) => o.textContent?.includes('Precise'))?.getAttribute('value') || '');
  await dialog.getByLabel('Model to compare').selectOption(preciseValue);
  await tap('Add to comparison', dialog);
  assert.equal(requests.length, 4);
  await active.getByRole('button', { name: 'Start', exact: true }).tap();
  await active.getByText('Attempt 5').waitFor();
  assert.equal(requests[4].temperature, 0.2);
  assert.equal(await compose.inputValue(), 'Unsaved draft');
  await group.getByRole('button', { name: 'Branch here' }).waitFor();
  await shot('extended');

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
  await tap('Switch model');
  await dialog.locator('.modelPick').filter({ hasText: 'Qwen-27B' }).first().tap();
  await compose.fill('Where does the path lead?');
  await tap('Send');
  await p.getByText('Result 1', { exact: true }).waitFor();
  await tap('Regenerate');
  await p.getByText('Result 4', { exact: true }).waitFor();
  assert.equal(requests.length, 4);
  assert.equal(await p.locator('.comparison').count(), 0);
  await shot('ordinary');

  // Promote reply to comparison and test multi-regen across lanes.
  await p.reload();
  await tap('Chat menu');
  assert.equal(await number.inputValue(), '3');
  await tap('Dismiss');
  await p.getByRole('button', { name: 'Compare with another model' }).last().tap();
  const regenCreative = await dialog
    .getByLabel('Model to compare')
    .locator('option')
    .evaluateAll((opts) => opts.find((o) => o.textContent?.includes('Creative'))?.getAttribute('value') || '');
  await dialog.getByLabel('Model to compare').selectOption(regenCreative);
  await tap('Add to comparison', dialog);
  const group = p.locator('.comparison');
  const active = group.locator('.testSlide:not([inert])');
  await active.getByRole('button', { name: 'Start', exact: true }).tap();
  await group.getByRole('button', { name: 'Regenerate all' }).waitFor();
  assert.equal(requests.length, 5);
  await active.getByText('Result 5').waitFor();
  await compose.fill('A draft for later');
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
}
