import assert from 'node:assert/strict';

export async function checkLore(p, core, shot, waitForPage) {
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('https://127.0.0.1:3003/');
  await tap('Home');
  await tap('Characters');
  await tap('Edit Sakura');
  await tap('Lore');
  await waitForPage('Lore');
  await tap('Add lore entry');
  await p.getByLabel('Entry name').fill('Moon gate');
  await p.getByLabel('Keys · one per line').fill('gate');
  await p.getByLabel('Lore content').fill('The moon gate opens at midnight.');
  await shot('entry');
  await p.getByText('Matching rules', { exact: true }).tap();
  await p.getByLabel('Messages to scan').fill('3');
  await p.getByRole('switch', { name: 'Match case' }).tap();
  await p.getByRole('switch', { name: 'Whole words' }).tap();
  await p.getByRole('combobox', { name: 'Secondary condition' }).selectOption('3');
  await p.getByLabel('Secondary keys · one per line').fill('moon\nnight');
  for (const [width, height] of [[320,568],[360,740],[390,844],[768,960],[1280,800],[1920,1080]]) {
    await p.setViewportSize({ width, height });
    await waitForPage('Lore');
    const pane = p.locator('.cardEditor .page[aria-label="Lore"]');
    await pane.evaluate((el) => el.scrollTop = el.scrollHeight);
    await shot('rules-' + width);
    assert.ok(await p.locator('.cardEditor .pageNames').evaluate((strip) =>
      strip.scrollWidth <= strip.clientWidth + 1
    ), 'All six sections fit at default scale');
    const tabs = p.locator('.cardEditor .pageNames button');
    assert.ok(await tabs.evaluateAll((buttons) => buttons.every((button) =>
      button.scrollWidth <= button.clientWidth + 1 && button.getBoundingClientRect().width >= 44
    )), 'Card section names need room on a ' + width + ' px screen');
    assert.ok(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await waitForPage('Lore');
  await p.getByLabel('Insert lore').selectOption('before_char');
  await p.getByLabel('Insertion order').fill('17');
  await tap('Save');
  await p.getByRole('button', { name: 'Edit Sakura' }).waitFor();
  const room = core.state().rooms.find((r) => r.card.name === 'Sakura');
  const entry = room.card.character_book.entries.at(-1);
  assert.equal(entry.insertion_order, 17);
  assert.equal(entry.position, 'before_char');
  assert.equal(entry.extensions.selectiveLogic, 3);
  assert.equal(entry.extensions.scan_depth, 3);
  assert.equal(entry.extensions.match_whole_words, true);
  const { id: chat, leaf } = core.state().chats.find((c) => c.room === room.id);
  const inspect = async (text) => JSON.stringify(await core.action('inspect', {
    chat, leaf, profile: { context: 8192 }, text,
  }));
  assert.match(await inspect('moon gate at night'), /opens at midnight/);
  for (const text of ['moon Gate at night', 'moon gate', 'moon gateway at night'])
    assert.doesNotMatch(await inspect(text), /opens at midnight/);
}
