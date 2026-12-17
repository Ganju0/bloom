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
    ['A long custom preset name with the same base model', 0.4],
  ])
    await core.action('saveCustomModel', { name, connection, model, tuning: { temperature } });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('https://127.0.0.1:3003/');
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  const dialog = p.getByRole('dialog');
  const prompt = 'What did they find under the pier?';
  const compose = p.locator('.composer textarea').first();
  await compose.fill(prompt);
  const open = async (name) => {
    await tap('Chat menu');
    await tap('Switch model');
    await tap(name);
  };
  await open('Compare models');
  assert.equal(await p.getByLabel('Comparison message').inputValue(), prompt);
  const pick = (name) => dialog.locator('.compareChoice').filter({ hasText: name }).tap();
  if (!(await dialog.locator('.compareChoice[aria-pressed=true]').count())) await pick(/^\+Qwen/);
  await pick('Creative');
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
  await tap('Compare');
  await p.getByText('Generating…', { exact: true }).waitFor();
  assert.equal(requests.length, 1);
  story.write('A tiny lantern still burning beneath the water.');
  await dialog.getByText(/tiny lantern/).waitFor();
  await shot('stream');
  await tap('Dismiss');
  await p.reload();
  await open('Review comparison');
  await dialog.getByText(/tiny lantern/).waitFor();
  story.end();
  await dialog
    .locator('.page:not([inert])')
    .getByRole('button', { name: 'Keep this reply' })
    .waitFor();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].messages, requests[1].messages);
  assert.equal(requests[1].temperature, 0.9);
  for (const width of [320, 360, 768, 1280, 1920, 390]) await capture('answers', width);
  const track = dialog.locator('.pageTrack');
  await track.evaluate((el) => (el.scrollLeft = el.clientWidth));
  await dialog
    .locator('.pageNames button[aria-pressed="true"]')
    .filter({ hasText: 'Creative' })
    .waitFor();
  const visible = dialog.locator('.page:not([inert])');
  await visible.locator('.compareStats > summary').tap();
  await visible.getByText('Generation settings').tap();
  await visible.getByText(/"temperature": 0.9/).waitFor();
  await capture('settings', 320);
  assert.ok(await dialog.locator('.comparePrompt').evaluate((el) => el.clientHeight >= 16));
  await visible.locator('.compareStats > summary').tap();
  await dialog
    .locator('.page:not([inert])')
    .getByText(/river had swallowed/)
    .waitFor();
  await dialog.locator('.page:not([inert])').getByRole('button', { name: 'Keep this reply' }).tap();
  await dialog.waitFor({ state: 'hidden' });
  await p
    .locator('.stream')
    .getByText(/river had swallowed/)
    .waitFor();
  assert.equal(await compose.inputValue(), '');
  await compose.fill('Compare again');
  await open('Compare models');
  if (!(await dialog.locator('.compareChoice[aria-pressed=true]').count())) await pick(/^\+Qwen/);
  for (const name of ['Precise', 'Creative', 'long custom']) await pick(name);
  await tap('Compare');
  await dialog.getByText('Generating…', { exact: true }).waitFor();
  await capture('four', 320);
  story.write('A partial thought that should survive Stop.');
  await dialog.getByText(/partial thought/).waitFor();
  await tap('Stop comparison');
  await dialog.getByText('Comparison stopped').waitFor();
  assert.equal(requests.length, 3);
  await capture('stopped', 360);
  await tap('New comparison');
  await p.getByLabel('Comparison message').fill('One more');
  await tap('Compare');
  await dialog.getByText('No finished replies').waitFor();
  await capture('failed', 360);
  assert.equal(requests.length, 7);
}
