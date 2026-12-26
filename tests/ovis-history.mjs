import assert from 'node:assert/strict';

// CHECK_CODEX=1 npm run test:browser, after a real round trip through the disposable bridge.
export async function checkOvisHistory(p, click, shot, snapshot, remote, conversations) {
  const [first, second] = snapshot.panes;
  first.agent = 'codex';
  Object.assign(second, { tab_id: 'w1:t2', agent: 'agy', agent_status: 'done' });
  snapshot.tabs.push({ ...snapshot.tabs[0], tab_id: second.tab_id, label: 'second', number: 2 });
  const native = conversations.p1;
  const reply = (text) => ({ role: 'assistant', ts: null, parts: [{ kind: 'text', text }] });
  conversations.p2 = { source: 'agy-transcript', turns: [reply('Other tab only.')] };
  const chat = p.locator('.ovisChat');
  const header = p.locator('.ovisHeaderQuota');
  const tabs = p.locator('.ovisPages .pageNames button');
  const settled = (index) => p.waitForFunction((index) => {
    const track = document.querySelector('.ovisPages .pageTrack');
    return track && Math.abs(track.scrollLeft - index * track.clientWidth) < 2;
  }, index);
  const openTab = async (index) => {
    await tabs.filter({ hasText: 'Chats' }).click();
    await settled(2);
    await p.locator('.ovisChatRow').nth(index).click();
    await settled(1);
  };
  const refresh = async () => {
    const done = p.waitForResponse('**/api/ovis/read?*');
    await click('Refresh Ovis');
    await done;
  };
  await refresh();
  await openTab(1);
  await chat.getByText('Other tab only.').waitFor();
  assert.doesNotMatch(await chat.textContent(), /Done already|Working on it/);
  await header.getByText('Antigravity · 5h 80% · Weekly 42% left').waitFor();
  await shot('codex-other-tab');
  conversations.p1 = { source: 'scrollback', turns: [] };
  await openTab(0);
  await chat.getByText('Waiting for full history', { exact: false }).waitFor();
  await chat.getByText('Done already.').waitFor();
  assert.match(await chat.textContent(), /Conversation line 0/);
  assert.doesNotMatch(await chat.textContent(), /Other tab only|Draft suggestion/);
  await header.getByText('Codex · 5h 88% · Weekly 5% left').waitFor();
  await shot('codex-restored');
  await p.setViewportSize({ width: 320, height: 568 });
  await settled(1);
  const mobile = p.locator('.ovisStatusQuota');
  await mobile.getByText('Codex · 5h 88% · Weekly 5% left').waitFor();
  assert.ok(await mobile.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 &&
    el.getBoundingClientRect().right <= innerWidth + 1));
  await shot('codex-restored-320');
  const distanceToEnd = () => chat.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  console.log('Sticky distance at 320', await distanceToEnd());
  assert.ok(await distanceToEnd() < 3, 'keep the latest reply visible after restoring on a phone');
  await chat.evaluate((el) => { el.scrollTop = 0; });
  await p.waitForTimeout(60);
  await p.setViewportSize({ width: 1280, height: 800 });
  await settled(1);
  assert.ok(await distanceToEnd() > 100, 'keep the reader in earlier messages across a resize');
  conversations.p1 = { source: 'codex-transcript', turns: [] };
  await refresh();
  await chat.getByText('Done already.').waitFor();
  await openTab(1);
  await p.route('**/api/ovis/conversation?pane_id=p1*', (route) =>
    route.fulfill({ status: 503, json: { error: 'temporary' } }), { times: 1 });
  const unavailable = p.waitForResponse((res) => res.url().includes('/ovis/conversation?') && res.status() === 503);
  await openTab(0);
  await unavailable;
  await chat.getByText('Working on it.').waitFor();
  await p.route('**/api/ovis/codex-usage?refresh=1', (route) =>
    route.fulfill({ json: { available: false, limits: [] } }), { times: 1 });
  await refresh();
  await header.getByText('Codex · Limits unavailable').waitFor();
  await shot('codex-unavailable');
  await p.route('**/api/ovis/codex-usage?refresh=1', (route) => route.fulfill({ json: {
    available: true,
    limits: [
      { id: 'other', model: 'unrelated', windows: [{ label: '5h', remainingPercent: 73 }] },
      { id: 'codex', windows: [{ label: 'Weekly', remainingPercent: 0 }] },
    ],
  } }), { times: 1 });
  await refresh();
  await header.getByText('Codex · Weekly 0% left').waitFor();
  const visibility = (hidden) => p.evaluate((hidden) => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value: hidden },
      visibilityState: { configurable: true, value: hidden ? 'hidden' : 'visible' },
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await visibility(true);
  const polls = [];
  const record = (request) => {
    if (request.url().includes('/ovis/conversation?')) polls.push(request);
  };
  p.on('request', record);
  conversations.p1 = { ...native, turns: [...native.turns, reply('Resumed Codex.')] };
  await p.waitForTimeout(2200);
  assert.equal(polls.length, 0, 'hidden tab pauses transcript polls');
  const resumed = p.waitForRequest('**/api/ovis/conversation?*', { timeout: 1500 });
  await visibility(false);
  assert.equal((await resumed).headers()['if-none-match'], undefined);
  p.off('request', record);
  await chat.getByText('Resumed Codex.').waitFor();
  assert.equal(await chat.getByText('Done already.').count(), 1);
  await header.getByText('Codex · 5h 88% · Weekly 5% left').waitFor();

  // Reuse the same workspace, tab and pane IDs on an SSH machine.
  remote.panes[0] = { ...first };
  conversations.p1 = { source: 'scrollback', turns: [] };
  await p.route('**/api/ovis/conversation?*machine_id=remote-1', (route) =>
    route.fulfill({ json: conversations.p1 }));
  await tabs.filter({ hasText: 'Workspaces' }).click();
  await settled(0);
  await click('Open n100');
  await header.getByText('Codex · Limits unavailable').waitFor();
  await chat.getByText('Waiting for Codex history.', { exact: false }).waitFor();
  assert.doesNotMatch(await chat.textContent(), /Resumed Codex|Done already/);
  await click('Open ai');
  await chat.getByText('Resumed Codex.').waitFor();
  await tabs.filter({ hasText: 'Ovis' }).click();
  await settled(1);

  // A different harness taking over the pane invalidates the Codex cache.
  first.agent = 'omp';
  await refresh();
  await p.locator('.ovisStatusText').getByText(/omp/).waitFor();
  assert.equal(await header.count(), 0);
  assert.doesNotMatch(await chat.textContent(), /Resumed Codex|Done already/);
  first.agent = 'codex';
  await refresh();
  await chat.getByText('Waiting for Codex history.', { exact: false }).waitFor();
  assert.doesNotMatch(await chat.textContent(), /Resumed Codex|Done already/);
}
