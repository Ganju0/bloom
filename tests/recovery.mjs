import assert from 'node:assert/strict';

export async function checkRecovery(p, core, story, requests, shot) {
  await core.action('connect', {
    url: 'http://example.invalid/v1',
    name: 'Local',
    provider: 'compatible',
  });
  const chat = core.state().chats[0].id;
  const thread = () => core.thread(chat);
  const button = (name) => p.getByRole('button', { name, exact: true }).last();
  const input = p.locator('.composer textarea');
  const latest = p.locator('.stream article').last();
  const stopped = async () => {
    await button('Stop reply').waitFor({ state: 'hidden' });
  };
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await input.fill('What did the owl see?');
  await button('Send').tap();
  // This laptop gets one snapshot and no live events. The Stop response
  // must be enough to remove its pending placeholder, even with SSE asleep.
  const laptop = await p.context().newPage();
  laptop.setDefaultTimeout(8000);
  await laptop.setViewportSize({ width: 1280, height: 800 });
  await laptop.bringToFront();
  await laptop.goto(p.url());
  await laptop.getByRole('button', { name: 'Stop reply', exact: true }).click();
  await laptop.getByText('Reply stopped', { exact: true }).waitFor();
  assert.equal(await laptop.locator('.stream article').count(), 2);
  await laptop.close();
  await p.bringToFront();
  await stopped();
  await button('Retry').waitFor();
  await shot('stopped-prompt');
  assert.equal(thread().turns.at(-1).role, 'user');
  await input.fill('Keep this for later');
  await button('Retry').tap();
  await button('Stop reply').waitFor();
  story.write('A lantern was floating');
  await p.getByText('A lantern was floating', { exact: true }).waitFor();
  await p.waitForFunction(() => document.querySelector('.composer textarea:enabled')?.value === 'Keep this for later');
  await p.evaluate(() => (window.bloomEvent = undefined));
  await button('Hard Stop').tap();
  await stopped();
  await latest.getByText('Reply stopped', { exact: true }).waitFor();
  await shot('stopped-answer');
  await p.reload();
  await latest.getByText('Reply stopped', { exact: true }).waitFor();
  await p.locator('.composer textarea:enabled').waitFor();
  assert.equal(requests.length, 2);
  assert.equal(await input.inputValue(), 'Keep this for later');
  await latest.getByRole('button', { name: 'Continue', exact: true }).tap();
  await p.getByText('A lantern was floating above the lake.', { exact: true }).waitFor();
  assert.equal(await p.locator('.recovery').count(), 0);
  assert.equal(await input.inputValue(), 'Keep this for later');
  await p.setViewportSize({ width: 320, height: 568 });
  await button('Send').tap();
  await latest.getByText('Reply interrupted', { exact: true }).waitFor();
  await shot('interrupted-answer');
  assert.equal(
    await latest.locator('.recovery').evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  );
  assert.equal(await p.locator('.status.error').count(), 0);
  await p.setViewportSize({ width: 1280, height: 800 });
  await button('Side by side').click();
  await p.locator('[data-pane=second] .composer textarea:enabled').waitFor();
  await shot('recovery-desktop');
  assert.equal(await p.locator('.recovery').count(), 1);
  await p.setViewportSize({ width:390, height:844 });
  await p.reload();
  await input.first().fill('Check the repeated reply');
  await button('Send').tap();
  await p.getByText(/Stopped a repeating reply loop/).first().waitFor();
  await latest.getByText(/Stopped a repeating reply loop/).waitFor();
  assert.equal(await latest.getByRole('button', {name:'Continue', exact:true}).count(),0);
  await latest.getByRole('button', {name:'Regenerate', exact:true}).waitFor();
  assert.ok(thread().turns.at(-1).content.length < 3000);
  const count = requests.length;
  await shot('loop-recovery');
  await p.reload();
  await p.getByText(/Stopped a repeating reply loop/).first().waitFor();
  assert.equal(requests.length, count);
  await input.first().fill('Check repeated thinking');
  await button('Send').tap();
  await p.getByText(/Stopped a repeating thinking loop/).first().waitFor();
  await button('Retry').waitFor();
  assert.equal(thread().turns.at(-1).role,'user');
  assert.equal(requests.length, count + 1);
}
