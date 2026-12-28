import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export function notesReply(body) {
  const replies = body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
  const ask = (name, args) => ({
    tool_calls: [{ id: 'step' + replies.length, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  });
  let message;
  if (!replies.length) message = ask('notes_list', { query: 'Moon' });
  else if (replies.length === 1) {
    if (replies[0].notes?.length) {
      const { id, revision } = replies[0].notes[0];
      message = ask('notes_read', { id, revision });
    } else {
      message = ask('notes_write', { title: 'Moon gate', body: 'Silver key' });
    }
  } else if (replies[1].status === 'created') {
    message = { content: 'Created Moon gate.' };
  } else {
    message = { content: replies[1].content === 'Silver key' ? 'Found the silver key.' : 'Wrong note.' };
  }
  return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
}

export async function checkAccess(p, core, shot, waitForPage) {
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  const capture = async (name, tab = 'AI Access', focus) => {
    for (const width of process.env.FAST_ACCESS ? [320, 390] : [320, 360, 768, 1280, 1920, 390]) {
      await p.setViewportSize({ width, height: width === 320 ? 568 : width === 360 ? 740 : 844 });
      await waitForPage(tab);
      if (focus) {
        // Center the full row so Firefox never pans to an adjacent tab to center its right-hand switch.
        const row = focus.locator('..');
        await row.scrollIntoViewIfNeeded();
        await row.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      }
      await shot(name + '-' + width);
      if (focus) {
        assert.ok(await focus.evaluate(el => {
          const page = el.closest('.page').getBoundingClientRect();
          const target = el.getBoundingClientRect();
          return target.top >= page.top && target.bottom <= page.bottom;
        }), name + ' in view at ' + width);
      }
      const bad = await p
        .locator(`.page[aria-label="${tab}"]:visible`)
        .first()
        .evaluate((el) =>
          [el, ...el.querySelectorAll('.row,button,select,input,summary')]
            .filter(
              (n) =>
                n.offsetWidth &&
                (n.getBoundingClientRect().right > innerWidth + 1 ||
                  n.getBoundingClientRect().left < -1 ||
                  (innerWidth <= 390 && n.matches('button[role=switch],.toolFilters button') &&
                    (n.offsetWidth < 44 || n.offsetHeight < 44)) ||
                  (n.matches('.row,.page') && n.scrollWidth > n.clientWidth + 1)),
            )
            .map((n) => [n.className, n.innerText, n.scrollWidth, n.clientWidth]),
        );
      assert.deepEqual(bad, [], name + ' at ' + width);
    }
  };

  await core.action('connect', { name: 'Test', url: 'https://notes.invalid/v1' });
  const room = core.state().rooms[0].id;
  const chat = core.state().chats.find((c) => c.room === room).id;
  await core.action('hordeConfig', { enabled: true, skipCheck: true, baseUrl: 'https://horde.invalid/api/v2' });

  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await openMobileApp(p, 'System tools', 'Settings', 'tap');
  await waitForPage('AI Access');
  await capture('settings-ai-access');

  const access = p.getByRole('region', { name: 'AI Access' });
  const change = async (scope, name, checked) => {
    await scope.getByRole('switch', { name, exact: true, checked: !checked }).tap();
    await scope.getByRole('switch', { name, exact: true, checked }).waitFor();
  };
  const character = () => core.state().rooms.find(r => r.id === room);
  const host = access.getByRole('switch', { name: 'Pi Agent & shell' });
  await capture('settings-host-access', 'AI Access', host);
  await access.getByRole('switch', { name: 'Ask before running ComfyUI', exact: true }).waitFor();
  await access.getByText(/run Bash commands.*computer running Bloom/).tap();
  assert.equal(await host.getAttribute('aria-checked'), 'false', 'Reading the host warning grants nothing');
  await change(access, 'Character card editing', true);
  assert.equal(character().characterGrant.images, false);
  await access.getByText(/clears pending edits/).waitFor();
  await change(access, 'Include artwork', true);
  assert.equal(character().characterGrant.images, true);
  await change(access, 'Include artwork', false);
  assert.equal(character().characterGrant.images, false);
  await change(access, 'Character card editing', false);
  assert.equal(character().characterGrant, null);
  assert.equal(character().piHost, false);

  // Direct inline toggles on AI Access
  const horde = p.getByRole('switch', { name: 'AI Horde tools' });
  assert.equal(await horde.getAttribute('aria-checked'), 'false');
  await horde.tap();
  await p.locator('[aria-label="AI Horde tools"][aria-checked=true]').waitFor();
  assert.equal(core.state().rooms.find((r) => r.id === room).comfy.horde, true);
  await horde.tap();
  await p.locator('[aria-label="AI Horde tools"][aria-checked=false]').waitFor();

  const unlimited = p.getByRole('switch', { name: 'Unlimited tool calls' });
  assert.equal(await unlimited.getAttribute('aria-checked'), 'false');
  await unlimited.tap();
  await p.locator('[aria-label="Unlimited tool calls"][aria-checked=true]').waitFor();
  assert.ok(core.state().rooms.find((r) => r.id === room).unlimitedTools);
  await unlimited.tap();
  await p.locator('[aria-label="Unlimited tool calls"][aria-checked=false]').waitFor();

  // Simple On/Off switch for Room notes works even with 0 existing notes, allowing the character to create & read notes!
  const notesSwitch = access.getByRole('switch', { name: 'Room notes' });
  assert.equal(await notesSwitch.getAttribute('aria-checked'), 'false');
  await notesSwitch.tap();
  await p.locator('[aria-label="Room notes"][aria-checked=true]').waitFor();

  // Shared Files 1-tap switch also toggles on directly with 0 files
  const filesSwitch = access.getByRole('switch', { name: 'Shared Files' });
  assert.equal(await filesSwitch.getAttribute('aria-checked'), 'false');
  await filesSwitch.tap();
  await p.locator('[aria-label="Shared Files"][aria-checked=true]').waitFor();
  assert.equal(core.state().rooms.find((r) => r.id === room).fileGrants[0]?.all, true);

  // Apps & Jobs tab holds Visible apps cleanly separately from AI permissions
  await tap('Apps & Jobs');
  await waitForPage('Apps & Jobs');
  const apps = p.locator('.installedAppsSection');
  await capture('settings-installed-tools', 'Apps & Jobs');
  await apps.getByText(/permissions in AI Access/).waitFor();
  assert.doesNotMatch(await apps.innerText(), /v1\.0\.0|Window \+ Background/);
  assert.equal(await apps.getByRole('switch').count(), core.state().installedApps.filter(app => app.builtin).length);
  const grants = character().fileGrants;
  await change(apps, 'Shared Files in all rooms', false);
  assert.deepEqual(character().fileGrants, grants);
  await change(apps, 'Shared Files in all rooms', true);
  assert.deepEqual(character().fileGrants, grants);
  assert.equal(character().piHost, false);
  const visible = p.locator('.visibleApps').getByRole('switch', { name: 'Notes', exact: true });
  await visible.tap();
  await visible.and(p.locator('[aria-checked=false]')).waitFor();
  assert.ok(core.state().appVisibility.chats[core.state().chats.find(c=>c.room===room).id].hidden.includes('notes'));
  assert.equal(core.state().appVisibility.rooms[room],undefined);
  assert.equal(await visible.getAttribute('aria-checked'), 'false');
  await capture('settings-apps-jobs', 'Apps & Jobs');

  // Character creates "Moon gate" in empty room via notes_write, then reads it on the next turn
  await tap('Chat');
  await p.locator('.composer textarea').fill('Create the moon gate note');
  await tap('Send');
  await p.getByText('Created Moon gate.', { exact: true }).waitFor();

  await p.locator('.composer textarea').fill('Please look up the moon gate');
  await tap('Send');
  await p.getByText('Found the silver key.', { exact: true }).waitFor();
  assert.ok(core.thread(chat).appActivity.length >= 4);

  // Turn Room notes off in 1 tap
  await openMobileApp(p, 'System tools', 'Settings', 'tap');
  await tap('AI Access');
  await waitForPage('AI Access');
  await notesSwitch.tap();
  await p.locator('[aria-label="Room notes"][aria-checked=false]').waitFor();
  assert.equal(core.state().rooms[0].noteGrants.length, 0);
}
