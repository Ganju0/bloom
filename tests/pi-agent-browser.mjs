import assert from 'node:assert/strict';

async function checkNoProposalOverlap(page, label) {
  await page
    .waitForFunction(
      () => {
        const root = document.querySelector('.piAgentRoot');
        const scroll = document.querySelector('.piScrollArea');
        const applyBtn = Array.from(document.querySelectorAll('.piProposalActions button')).find((b) =>
          /Apply v/i.test(b.textContent || ''),
        );
        if (!root || !scroll || !applyBtn) return false;
        const br = applyBtn.getBoundingClientRect();
        const sr = scroll.getBoundingClientRect();
        if (br.width <= 0 || br.height <= 0) return false;
        if (br.bottom > sr.bottom + 2 || br.top < sr.top - 2) return false;
        const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
        return Boolean(hit && root.contains(hit));
      },
      { timeout: 1500 },
    )
    .catch(() => {});
  const layout = await page.evaluate(() => {
    const root = document.querySelector('.piAgentRoot');
    const scroll = document.querySelector('.piScrollArea');
    const card = document.querySelector('.piProposalCard');
    const body = document.querySelector('.piProposalBody');
    const actions = document.querySelector('.piProposalActions');
    const composer = document.querySelector('.piComposer');
    const iframe = document.querySelector('.piProposalBody iframe');
    const applyBtn = Array.from(document.querySelectorAll('.piProposalActions button')).find((b) =>
      /Apply v/i.test(b.textContent || ''),
    );
    const r = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
    return {
      root: r(root),
      scroll: r(scroll),
      card: r(card),
      body: r(body),
      actions: r(actions),
      composer: r(composer),
      iframe: r(iframe),
      applyBtn: r(applyBtn),
      applyHitInPi: (() => {
        if (!applyBtn || !root) return false;
        const br = applyBtn.getBoundingClientRect();
        if (br.width <= 0 || br.height <= 0) return false;
        const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
        return Boolean(hit && root.contains(hit));
      })(),
    };
  });
  assert.equal(layout.applyHitInPi, true, `${label}: Apply button is occluded or off-screen (elementFromPoint did not hit Pi Agent)`);
  assert.ok(layout.card && layout.card.height >= 60, `${label}: proposal card collapsed (${layout.card?.height}px)`);
  assert.ok(layout.actions && layout.actions.height >= 30, `${label}: actions row collapsed`);
  assert.ok(layout.applyBtn && layout.applyBtn.height >= 28, `${label}: Apply button missing or collapsed`);
  assert.ok(
    layout.composer && layout.root && layout.composer.bottom <= layout.root.bottom + 2 && layout.composer.height >= 36,
    `${label}: composer clipped (composer.bottom=${layout.composer?.bottom}, root.bottom=${layout.root?.bottom})`,
  );
  assert.ok(
    layout.scroll && layout.applyBtn.bottom <= layout.scroll.bottom + 2 && layout.applyBtn.top >= layout.scroll.top - 2,
    `${label}: Apply button clipped outside scroll area (apply=${layout.applyBtn.top}..${layout.applyBtn.bottom}, scroll=${layout.scroll?.top}..${layout.scroll?.bottom})`,
  );
  if (layout.body) {
    assert.ok(
      layout.actions.top >= layout.body.bottom - 2,
      `${label}: actions row (${layout.actions.top}) overlaps proposal body (${layout.body.bottom})`,
    );
  }
  if (layout.iframe) {
    assert.ok(
      layout.actions.top >= layout.iframe.bottom - 2,
      `${label}: actions row (${layout.actions.top}) overlaps preview iframe (${layout.iframe.bottom})`,
    );
  }
}

export async function checkPiAgent(p, core, shot) {
  await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['pi-model'] });
  const roomA = core.state().chats[0].room;
  const saved = await core.action('vaultSaveApp', {
    room: roomA,
    title: 'Dice Broken',
    description: 'Keep this description',
    html: '<!doctype html><html><head><title>Dice Broken</title></head><body><button>Broken</button></body></html>',
  });
  const appId = saved.app.id;

  // Desktop 1280x820 check
  await p.setViewportSize({ width: 1280, height: 820 });
  await p.goto('https://127.0.0.1:3003/');
  await p.locator('.composer textarea').waitFor();

  // Type a background chat draft so we can confirm Pi Agent leaves it intact
  await p.locator('.composer textarea').fill('Keep my room A draft intact');

  // Open Apps -> Pi Agent
  await p.getByRole('button', { name: /^Apps$/i }).first().click();
  await p.getByRole('button', { name: /Pi Agent/i }).first().click();
  const piRoot = p.locator('.piAgentRoot');
  await piRoot.waitFor();

  // Confirm no duplicate Pi windows if triggered again
  assert.equal(await p.locator('.piAgentRoot').count(), 1);

  // Confirm default persona is visible & keyboard focus works on Pi textarea
  await p.getByText(/practical workspace assistant/i).waitFor();
  const piInput = piRoot.getByLabel('Message Pi Agent');
  await piInput.focus();
  assert.equal(await piInput.evaluate((el) => document.activeElement === el), true);

  // Per-session draft preservation
  const sessionSelect = piRoot.getByLabel('Pi session');
  const firstSessionVal = await sessionSelect.inputValue();
  await piInput.fill('Session 1 unsent draft');
  await piRoot.getByRole('button', { name: /New session/i }).click();
  await p.waitForFunction(() => {
    const el = document.querySelector('.piAgentRoot textarea');
    return el && el.value === '';
  });
  await sessionSelect.selectOption(firstSessionVal);
  assert.equal(await piInput.inputValue(), 'Session 1 unsent draft');

  // General question answer
  await piInput.fill('What is 6 * 7?');
  await piRoot.getByRole('button', { name: /^Send$/i }).click();
  await piRoot.getByText('Answer: 42.').waitFor();

  // Visible Stop cancels a slow run cleanly (and only ONE Stop button appears inside Pi Agent)
  await piInput.fill('SLOW_PI_TASK');
  await piRoot.getByRole('button', { name: /^Send$/i }).click();
  const stopBtn = piRoot.getByRole('button', { name: /^Stop$/i });
  await stopBtn.waitFor();
  assert.equal(await stopBtn.count(), 1, 'expected exactly one Stop button inside Pi Agent');
  await stopBtn.click();
  await piRoot.getByText('Stopped').waitFor();

  // Select installed web app, switch to "Review first" mode, and run inspect + propose (no internal Vault/SDK jargon on screen)
  assert.equal(await piRoot.getByText(/SDK v/i).count(), 0, 'internal SDK version jargon should not appear');
  const directSwitch = piRoot.getByRole('switch', { name: 'Direct save' });
  assert.equal(await directSwitch.getAttribute('aria-checked'), 'true');
  await directSwitch.click();
  assert.equal(await directSwitch.getAttribute('aria-checked'), 'false');
  const attachSelect = piRoot.getByLabel('Target web app or room');
  await attachSelect.selectOption(`${roomA}:${appId}`);
  await piInput.fill('Fix Dice Broken');
  await piRoot.getByRole('button', { name: /^Send$/i }).click();
  await piRoot.getByText(/Proposed update: Dice Fixed/i).waitFor();

  // Open preview and check desktop layout (1280x820)
  await piRoot.getByRole('button', { name: /^Preview$/i }).click();
  await piRoot.locator('iframe[title="Preview Dice Fixed"]').waitFor();
  await checkNoProposalOverlap(p, 'desktop-1280x820');
  await shot('pi-desktop-1280');

  // Ensure Pi Agent is foreground on mobile viewports (not behind full chat sheet)
  async function ensurePiForegroundOnMobile() {
    await p.waitForTimeout(150);
    const hitInPi = await p.evaluate(() => {
      const root = document.querySelector('.piAgentRoot');
      if (!root) return false;
      const r = root.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && root.contains(hit));
    });
    if (!hitInPi) {
      const launcherBtn = p.getByRole('button', { name: /^(Recents|Apps)$/i }).first();
      if (await launcherBtn.isVisible()) {
        await launcherBtn.click();
        const launcher = p.locator('.shade.launcher');
        await launcher.getByRole('button', { name: /^Pi Agent$/i }).first().click();
        await p.waitForFunction(
          () => {
            const root = document.querySelector('.piAgentRoot');
            if (!root) return false;
            const r = root.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return false;
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return Boolean(hit && root.contains(hit));
          },
          { timeout: 2500 },
        );
      }
    }
    await p.evaluate(() => {
      const el = document.querySelector('.piScrollArea');
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  const checkTarget = async () => {
    const target = await attachSelect.evaluate((el) => {
      const option = el.selectedOptions[0].textContent;
      const box = el.getBoundingClientRect();
      const label = el.parentElement.querySelector('.piTargetText');
      const rect = label?.getBoundingClientRect();
      return {
        option,
        visible: label?.innerText,
        fits: rect && label.clientHeight > 0 && rect.height <= el.parentElement.clientHeight &&
          rect.left >= box.left && rect.right <= box.right &&
          rect.top >= box.top && rect.bottom <= box.bottom &&
          label.scrollWidth <= label.clientWidth + 1 && label.scrollHeight <= label.clientHeight + 1,
        reachable: box.height >= 44 && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el,
      };
    });
    assert.ok(target.visible === target.option && target.fits && target.reachable,
      'Show the full selected destination and keep the native picker tappable: ' + JSON.stringify(target));
  };

  // Phone portrait 390x844
  await p.setViewportSize({ width: 390, height: 844 });
  await ensurePiForegroundOnMobile();
  await checkNoProposalOverlap(p, 'phone-390x844');
  const touchHeight390 = await piRoot.getByRole('button', { name: /Apply v2/i }).evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(touchHeight390 >= 44, `phone 390 Apply button height ${touchHeight390} < 44`);
  await shot('pi-phone-390');
  await checkTarget();

  // Phone narrow 320x660
  await p.setViewportSize({ width: 320, height: 660 });
  await ensurePiForegroundOnMobile();
  await checkNoProposalOverlap(p, 'phone-320x660');
  await shot('pi-phone-320');
  await checkTarget();
  await piRoot.getByRole('button', { name: 'Unpin target' }).click();
  await checkTarget();
  await shot('pi-workspace-320');
  await attachSelect.selectOption(`create:${roomA}`);
  await checkTarget();
  await attachSelect.selectOption(`${roomA}:${appId}`);
  await checkTarget();
  assert.equal(await directSwitch.getAttribute('aria-checked'), 'false');

  // Phone landscape 844x390
  await p.setViewportSize({ width: 844, height: 390 });
  await ensurePiForegroundOnMobile();
  await checkNoProposalOverlap(p, 'phone-landscape-844x390');
  await shot('pi-landscape-844x390');

  // Apply proposal explicitly and confirm Web App upgraded to v2 while preserving description and offering 1-tap Open app
  await p.setViewportSize({ width: 1280, height: 820 });
  await p.waitForTimeout(100);
  await piRoot.getByRole('button', { name: /Apply v2/i }).click();
  await piRoot.getByRole('button', { name: /^Open app$/i }).waitFor();
  const updated = core.vaultApp(appId);
  assert.equal(updated.version, 2);
  assert.equal(updated.description, 'Keep this description');
  assert.ok(updated.html.includes('Roll Fixed'));

  // Confirm background chat draft stayed completely intact
  assert.equal(await p.locator('.composer textarea').inputValue(), 'Keep my room A draft intact');

  // Toggle "Pi Agent & shell" On in Settings -> AI Access, and delegate a multi-file web app from chat (installs directly!)
  await p.getByRole('button', { name: /^Settings$/i }).first().click();
  const piBuilderSwitch = p.getByRole('switch', { name: /Pi Agent & shell/i });
  await piBuilderSwitch.waitFor();
  assert.equal(await piBuilderSwitch.getAttribute('aria-checked'), 'false');
  await piBuilderSwitch.click();
  await p.waitForFunction(
    () => document.querySelector('[role="switch"][aria-label="Pi Agent & shell"]')?.getAttribute('aria-checked') === 'true',
  );
  await p.locator('.composer textarea').fill('Build us a Radio Deck web app');
  await p.locator('.composer').getByRole('button', { name: /^Send$/i }).click();
  const inlineCard = p.getByLabel('Web app proposal: Radio Deck');
  await inlineCard.waitFor();
  await inlineCard.getByText(/index\.html, deck\.js/i).waitFor();
  await inlineCard.getByRole('button', { name: /^Open app$/i }).waitFor();
  await shot('pi-chat-delegated-1280');
}
