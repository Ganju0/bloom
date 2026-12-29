import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

async function checkPiLayout(root, width) {
  const layout = await root.evaluate(el => {
    const box = selector => el.querySelector(selector)?.getBoundingClientRect();
    const header = box('.piSessionBar');
    const composer = box('.piComposer');
    const send = box('.piComposer [aria-label="Send"]');
    const model = box('[aria-label="Pi model"]');
    const target = box('[aria-label="Target HTML app or room"]');
    const stream = box('.piScrollArea');
    const frame = el.getBoundingClientRect();
    const small = [...el.querySelectorAll('button, select, textarea')].filter(control => {
      const r = control.getBoundingClientRect();
      return r.width && r.height && (r.height < 44 || r.width < 44);
    }).map(control => control.getAttribute('aria-label') || control.textContent);
    return {
      headerHeight: header.height,
      inside: send && send.left > composer.left && send.right < composer.right && send.bottom < composer.bottom,
      footer: model.top >= composer.bottom - 0.5 && target.top >= composer.bottom - 0.5 && target.bottom <= frame.bottom + 0.5,
      footerEdges: [composer.bottom, model.top, target.top, target.bottom, frame.bottom],
      aligned: [header, composer, stream].every(box => box.left === composer.left && box.right === composer.right),
      overflow: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
      small,
    };
  });
  assert.ok(layout.headerHeight <= 48, 'One session row at ' + width + 'px ' + JSON.stringify(layout));
  assert.ok(layout.footer && layout.inside && layout.aligned && !layout.overflow, 'Aligned composer and footer at ' + width + 'px ' + JSON.stringify(layout));
  if (width <= 480) assert.deepEqual(layout.small, [], 'Pi touch targets at ' + width);
}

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

export async function checkPiAgent(p, core, screenshot) {
  const shot = async (name, page = p) => {
    if (page === p) await screenshot(name);
    if (!process.env.SHOTS) return;
    if (page !== p) await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png' });
    const boxes = await page.locator('.piAgentRoot').evaluate(el => [...el.querySelectorAll(
      'button, input, select, textarea, summary, strong, small, .piTargetText, [role=status], [role=alert]',
    )].flatMap(item => {
      const { x, y, width, height } = item.getBoundingClientRect();
      if (!width || !height || y + height <= 0 || y >= innerHeight) return [];
      return [[item.getAttribute('aria-label') || item.innerText || item.tagName, ...[x, y, width, height].map(Math.round)]];
    }));
    writeFileSync(process.env.SHOTS + '/' + name + '.json', JSON.stringify(boxes));
  };
  // A fresh phone can prepare a task before connecting a model.
  await p.setViewportSize({ width: 320, height: 660 });
  await p.goto('/');
  await openMobileApp(p, 'System tools', 'Pi Agent', 'tap');
  const piRoot = p.locator('.piAgentRoot');
  const piInput = piRoot.getByLabel('Message Pi Agent');
  const setup = piRoot.getByRole('button', { name: 'Set up model' });
  await setup.waitFor();
  await shot('pi-fresh-320');
  await piRoot.getByRole('button', { name: 'Check storage' }).tap();
  assert.match(await piInput.inputValue(), /free disk space/);
  assert.ok(await piRoot.getByRole('button', { name: 'Send' }).isDisabled());
  await shot('pi-unconnected-320');
  await piInput.fill('');
  await setup.tap();
  await p.locator('.window[data-surface="models"]').waitFor();
  await p.goto('about:blank');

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
  await p.goto('/');
  await p.locator('.composer textarea').waitFor();

  // Type a background chat draft so we can confirm Pi Agent leaves it intact
  await p.locator('.composer textarea').fill('Keep my room A draft intact');

  // Open Apps -> Pi Agent
  await p.getByRole('button', { name: /^Apps$/i }).first().click();
  await p.getByRole('button', { name: /Pi Agent/i }).first().click();
  await piRoot.waitFor();

  // Confirm no duplicate Pi windows if triggered again
  assert.equal(await p.locator('.piAgentRoot').count(), 1);

  await piInput.waitFor();
  for (const width of [1280, 1920, 768, 390, 360, 320]) {
    await p.setViewportSize({ width, height: width === 320 ? 660 : width <= 390 ? 844 : 820 });
    if (width <= 768) await ensurePiForegroundOnMobile();
    await shot('pi-start-' + width);
    await checkPiLayout(piRoot, width);
  }
  assert.equal(await piRoot.getByText(/practical workspace assistant/i).count(), 0);
  await piInput.focus();
  assert.equal(await piInput.evaluate((el) => document.activeElement === el), true);

  // Per-session draft preservation
  const sessionSelect = piRoot.getByRole('button', { name: /^Switch session/ });
  const firstSessionVal = await sessionSelect.getAttribute('value');
  const attachSelect = piRoot.getByLabel('Target HTML app or room');
  const more = piRoot.getByRole('button', { name: /^Session options/ });
  const back = piRoot.getByRole('button', { name: 'Back to Pi conversation' });
  const starters = piRoot.getByRole('group', { name: 'Start a task' });
  for (const [title, prompt, target] of [
    ['New room app', /Build an HTML app/, 'create:' + roomA],
    ['Edit room app', /Update this app/, roomA + ':' + appId],
    ['Make a Canvas', /interactive Canvas/, ''],
    ['Check storage', /Check free disk space/, ''],
  ]) {
    if (title === 'Edit room app') await starters.getByLabel(title).selectOption(target);
    else await starters.getByRole('button', { name: title }).click();
    assert.match(await piInput.inputValue(), prompt);
    assert.equal(await attachSelect.inputValue(), target);
    assert.ok(await piInput.evaluate(el => el === document.activeElement), 'Focus draft after ' + title);
    assert.equal(await starters.count(), 0, 'Do not replace a draft with a starter');
    if (target) await attachSelect.selectOption('');
    await piInput.fill('');
  }
  const first = (await core.action('piState', {})).sessions.find(s => s.id === firstSessionVal);
  assert.deepEqual(first.messages, []);
  assert.equal(first.latestJob, null, 'Starter actions must never run a task');
  await attachSelect.selectOption(roomA + ':' + appId);
  await piInput.fill('Session 1 unsent draft');
  await piRoot.getByRole('button', { name: /New session/i }).click();
  await p.waitForFunction(() => {
    const el = document.querySelector('.piAgentRoot textarea');
    return el && el.value === '';
  });
  await sessionSelect.click();
  await shot('pi-sessions-320');
  await piRoot.locator('.piSearchResult').getByText('Workspace Session', { exact: true }).click();
  assert.equal(await sessionSelect.getAttribute('value'), firstSessionVal);
  assert.equal(await starters.count(), 0);
  assert.equal(await piInput.inputValue(), 'Session 1 unsent draft');
  assert.equal(await attachSelect.inputValue(), roomA + ':' + appId,
    'A draft for an app must not switch back to the host after visiting another session');
  await attachSelect.selectOption('');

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
  assert.ok(await stopBtn.evaluate(button => button.closest('.piInput').querySelector('[role=status]')
    ?.innerText.includes('Host shell')), 'Identify the active workspace at the Stop control');
  await stopBtn.click();
  await piRoot.getByText('Stopped').waitFor();

  // A second task can be stopped from Notes without closing it or losing the draft.
  await piInput.fill('SLOW_PI_TASK');
  await piRoot.getByRole('button', { name: 'Send', exact: true }).click();
  await stopBtn.waitFor();
  await openMobileApp(p, 'Workspace', 'Notes', 'tap');
  const peek = p.locator('.piPeek');
  await peek.getByRole('button', {name:/Return to Pi/}).tap();
  await stopBtn.waitFor();
  await openMobileApp(p, 'Workspace', 'Notes', 'tap');
  const body = p.locator('.fileApp:visible').getByLabel('Note text');
  await body.fill('Crossing the river at noon.');
  await body.blur();
  for (const width of [320, 360, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 640 : 780 });
    await screenshot('pi-notes-' + width);
    assert.ok(await peek.locator('strong').evaluate(el => el.clientWidth >= 140), 'Visible Pi task title');
    assert.ok(await peek.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      [...el.querySelectorAll('button')].every(b => b.clientHeight >= 44)));
  }
  const stopped = p.waitForRequest(r=>r.url().endsWith('/api/piStop'));
  await peek.getByRole('button',{name:/Stop Pi/}).tap();
  const stopBody = (await stopped).postDataJSON();
  assert.ok(stopBody.jobId && stopBody.sessionId === firstSessionVal);
  await peek.waitFor({state:'hidden'});
  assert.equal(await body.inputValue(), 'Crossing the river at noon.');
  await p.getByRole('button',{name:'Open chat', exact:true}).waitFor();
  await p.setViewportSize({width:320,height:660});
  await openMobileApp(p, 'System tools', 'Pi Agent', 'tap');

  // Select installed HTML app, switch to "Review first" mode, and run inspect + propose (no internal Vault/SDK jargon on screen)
  assert.equal(await piRoot.getByText(/SDK v/i).count(), 0, 'internal SDK version jargon should not appear');
  const directSwitch = piRoot.getByRole('switch', { name: 'Direct save' });
  const saveMode = piRoot.getByRole('button', { name: /^HTML app edits/ });
  assert.match(await saveMode.innerText(), /Direct save/);
  await saveMode.click();
  await shot('pi-options-320');
  assert.equal(await directSwitch.getAttribute('aria-checked'), 'true');
  await directSwitch.click();
  assert.equal(await directSwitch.getAttribute('aria-checked'), 'false');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.activeElement.matches('.piSaveMode'));
  assert.match(await saveMode.innerText(), /Review first/);
  await p.setViewportSize({ width: 1280, height: 820 });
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
        const launcher = p.locator('.shade.launcher .recents');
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
  await attachSelect.selectOption('');
  await checkTarget();
  await shot('pi-workspace-320');
  await attachSelect.selectOption(`create:${roomA}`);
  await checkTarget();
  await attachSelect.selectOption(`${roomA}:${appId}`);
  await checkTarget();
  assert.match(await saveMode.innerText(), /Review first/);
  await more.click();
  assert.equal(await directSwitch.getAttribute('aria-checked'), 'false');
  await back.click();

  // The composer and the proposal need to stay usable even on short landscape phones.
  for (const [width, height] of [[568, 320], [667, 375], [844, 390]]) {
    await p.setViewportSize({ width, height });
    await ensurePiForegroundOnMobile();
    await checkNoProposalOverlap(p, `phone-landscape-${width}x${height}`);
    await attachSelect.scrollIntoViewIfNeeded();
    await checkTarget();
    await shot(`pi-landscape-${width}x${height}`);
  }

  // Apply proposal explicitly and confirm HTML App upgraded to v2 while preserving description and offering 1-tap Open app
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

  await checkPiWorkspace(p, core, piRoot, shot);

  // Delegate a multi-file app from chat while the character's host access stays off.
  await p.getByRole('button', { name: /^Settings$/i }).first().click();
  const piBuilderSwitch = p.getByRole('switch', { name: 'HTML Apps', exact: true });
  const hostSwitch = p.getByRole('switch', { name: 'Pi Agent & shell', exact: true });
  await piBuilderSwitch.waitFor();
  assert.equal(await piBuilderSwitch.getAttribute('aria-checked'), 'false');
  assert.equal(await hostSwitch.getAttribute('aria-checked'), 'false');
  await piBuilderSwitch.click();
  await p.waitForFunction(
    () => document.querySelector('[role="switch"][aria-label="HTML Apps"]')?.getAttribute('aria-checked') === 'true',
  );
  assert.equal(await hostSwitch.getAttribute('aria-checked'), 'false');
  const declarations = await p.locator('.toolNames code').textContent();
  assert.match(declarations, /pi_build_webapp/);
  assert.doesNotMatch(declarations, /pi_bash|pi_task|\bpi_(read|write|edit)\b/);
  const [connection] = core.state().connections;
  const { customModel } = await core.action('saveCustomModel', {
    name: 'Developer with a long descriptive name', connection: connection.id, model: connection.models[0],
    tuning: { temperature: 0.16 },
  });
  const destination = 'custom:' + customModel.id;
  const phone = await p.context().browser().newPage({
    ignoreHTTPSErrors: true, hasTouch: true, viewport: { width: 320, height: 660 },
  });
  phone.setDefaultTimeout(5000);
  try {
    await phone.context().addCookies(await p.context().cookies());
    await phone.goto(p.url());
    await openMobileApp(phone, 'System tools', 'Settings', 'tap');
    const picker = phone.getByRole('combobox', { name: 'Coding model' });
    assert.equal(await picker.inputValue(), '');
    await picker.selectOption(destination);
    const selected = ref => document.querySelector('select[aria-label="Coding model"]')?.value === ref;
    await p.waitForFunction(selected, destination);
    await phone.waitForFunction(selected, destination);
    for (const [width, height] of [[320, 660], [390, 844], [844, 390]]) {
      await phone.setViewportSize({ width, height });
      await picker.scrollIntoViewIfNeeded();
      assert.equal(await picker.inputValue(), destination);
      assert.ok(await picker.evaluate(el => {
        const b = el.getBoundingClientRect();
        const visible = el.parentElement.querySelector('.piTargetText');
        const fits = innerWidth > 390 || (visible.clientHeight && visible.innerText === el.selectedOptions[0].textContent &&
          visible.scrollWidth <= visible.clientWidth + 1 && visible.getBoundingClientRect().bottom <= b.bottom);
        return fits && b.height >= 44 && b.left >= 0 && b.right <= innerWidth &&
          document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el;
      }), 'Reachable coding model at ' + width);
      if (process.env.SHOTS) await phone.screenshot({ path: process.env.SHOTS + '/pi-coding-' + width + '.png' });
    }
    await p.getByRole('combobox', { name: 'Coding model' }).selectOption('');
    await phone.waitForFunction(selected, '');
    await picker.selectOption(destination);
    await p.waitForFunction(selected, destination);
    await phone.setViewportSize({ width: 320, height: 660 });
    // Another device removed this app while the browser still held its draft.
    await phone.evaluate(id => {
      localStorage.setItem('bloom-a.piSession', JSON.stringify(id));
      localStorage.setItem('bloom-a.piDrafts', JSON.stringify({ [id]: 'Update the old app' }));
      localStorage.setItem('bloom-a.piDraftTargets', JSON.stringify({ [id]: 'missing:app' }));
    }, firstSessionVal);
    await openMobileApp(phone, 'System tools', 'Pi Agent', 'tap');
    const standalone = phone.locator('.piAgentRoot');
    const model = standalone.getByLabel('Pi model');
    await model.selectOption(destination);
    const message = standalone.getByLabel('Message Pi Agent');
    const target = standalone.getByLabel('Target HTML app or room');
    await standalone.getByText('Unavailable · Choose again', { exact: true }).first().waitFor();
    assert.equal(await message.inputValue(), 'Update the old app');
    assert.equal(await target.inputValue(), 'missing:app');
    assert.ok(await standalone.getByRole('button', { name: 'Send', exact: true }).isDisabled(),
      'A removed target cannot send its draft to the host');
    await target.selectOption(roomA + ':' + appId);
    const task = 'Review the controls.\nKeep the app usable on phones.\n'.repeat(4);
    await message.fill(task);
    await phone.setViewportSize({ width: 320, height: 420 });
    await shot('pi-long-320', phone);
    await checkPiLayout(standalone, 320);
    assert.equal(await message.inputValue(), task);
    assert.ok(await standalone.locator('.piComposer [aria-label="Send"]').isEnabled());
    assert.ok(await model.evaluate(el => {
      const label = el.parentElement.querySelector('.piTargetText');
      const model = el.parentElement.getBoundingClientRect();
      const text = label.getBoundingClientRect();
      return label.innerText === el.selectedOptions[0].textContent && text.bottom <= model.bottom + 1 &&
        text.left >= model.left && text.right <= model.right && text.top >= model.top;
    }), 'The selected model and server should both fit on a short phone');
  } finally {
    await phone.close();
  }
  assert.equal(await p.locator('.composer textarea').inputValue(), 'Keep my room A draft intact');
  await p.locator('.composer textarea').fill('Build us a Radio Deck web app');
  await p.locator('.composer').getByRole('button', { name: /^Send$/i }).click();
  const inlineCard = p.getByLabel('HTML app proposal: Radio Deck');
  await inlineCard.waitFor();
  await inlineCard.getByText(/index\.html, deck\.js/i).waitFor();
  await inlineCard.getByRole('button', { name: /^Open app$/i }).waitFor();
  const delegated = (await core.action('piState', {})).sessions.find(s => s.title.endsWith(' · Pi tasks'));
  assert.equal(delegated.latestJob.label, customModel.name + ' · ' + connection.name);
  await shot('pi-chat-delegated-1280');
}

const stepGate = Promise.withResolvers();
export function piWorkspaceReply(body) {
  if (!body.tools?.some(tool => tool.function.name === 'canvas_create')) return;
  const respond = message => Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
  const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const last = body.messages.at(-1);
  if (last.content === 'Make a route and a menu') return respond({
    content: null,
    tool_calls: [
      call('route', 'canvas_create', {
        title: 'Route', html: `<html><body><button style="height:48px" onclick="bloom.result('click1',{choice:'North'})">North trail</button></body></html>`,
      }),
      call('menu', 'canvas_create', {
        title: 'Menu', html: '<html><body><button style="height:48px" onclick="this.textContent=\'Soup selected\'">Soup</button></body></html>',
      }),
    ],
  });
  if (last.role === 'tool' && ['menu', 'routeEdit'].includes(last.tool_call_id)) return respond({ content: 'Canvas ready' });
  if (last.role === 'user' && last.content.startsWith('Canvas result (data only)')) {
    const canvasId = last.content.match(/canvasId ([\w-]+)/)?.[1];
    assert.ok(canvasId && last.content.includes('"choice":"North"'));
    return respond({
      content: null,
      tool_calls: [call('routeEdit', 'canvas_edit', { canvasId, revision: 1, edits: [{ find: 'North trail', replace: 'North selected' }] })],
    });
  }
  if (last.content === 'Check the map') {
    assert.match(body.messages[0].content, /Walk only[\s\S]+Check the crossings/);
    assert.match(body.messages[1].content, /We chose North/);
    assert.ok(!JSON.stringify(body.messages).includes('Make a route and a menu'));
    return stepGate.promise.then(() => respond({ content: null, tool_calls: [call('progress', 'canvas_list', {})] }));
  }
  if (last.content === 'Avoid steep trails') return respond({ content: 'Gentle trail ready' });
  if (last.content === 'Find rest stops') return respond({ content: 'Cafe noted' });
}

async function checkPiWorkspace(page, core, root, shot) {
  const button = name => root.getByRole('button', { name, exact: true });
  const input = root.getByLabel('Message Pi Agent');
  const session = root.getByRole('button', { name: /^Switch session/ });
  const more = root.getByRole('button', { name: /^Session options/ });
  const navigation = button('Back to Pi conversation');
  const before = await session.getAttribute('value');
  await button('New session').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await input.fill('Make a route and a menu');
  assert.notEqual(await session.getAttribute('value'), before, 'First draft belongs to the new Pi session');
  await button('Send').click();
  await root.getByText('Canvas ready', { exact: true }).waitFor();
  const route = root.locator('.piCanvas[aria-label="Route Canvas"]');
  const menu = root.locator('.piCanvas[aria-label="Menu Canvas"]');
  assert.equal(await root.locator('.piCanvas iframe').count(), 2);
  const frame = route.frameLocator('iframe');
  const other = menu.frameLocator('iframe');
  assert.equal(await route.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
  await other.getByRole('button', { name: 'Soup' }).click();
  await input.fill('Saved draft');
  await page.evaluate(() => window.postMessage({ type: 'bloom:result', id: 'spoof', value: { choice: 'South' } }, '*'));
  await route.getByRole('button', { name: 'Expand Canvas' }).click();
  await frame.getByRole('button', { name: 'North trail' }).click();
  await route.getByText('{"choice":"North"}', { exact: true }).waitFor();
  assert.equal(await root.getByLabel('Review Canvas result').count(), 1);
  const source = await session.getAttribute('value');
  const sourceState = async () => (await core.action('piState', {})).sessions.find(s => s.id === source);
  assert.equal((await sourceState()).messages.length, 2);
  await page.setViewportSize({ width: 320, height: 660 });
  await button('Send result').scrollIntoViewIfNeeded();
  await shot('pi-canvas-review-320');
  await button('Send result').click();
  await frame.getByRole('button', { name: 'North selected' }).waitFor();
  assert.equal(await input.inputValue(), 'Saved draft');
  assert.equal((await sourceState()).messages.filter(m => m.content.includes('Canvas result')).length, 1);
  await button('Close expanded Canvas').click();
  await other.getByRole('button', { name: 'Soup selected' }).waitFor();
  await route.getByRole('button', { name: 'Options' }).click();
  await route.getByRole('button', { name: 'Restore' }).click();
  await route.getByText('Route · v3').waitFor();
  await frame.getByRole('button', { name: 'North trail' }).waitFor();
  await route.getByRole('button', { name: 'Options' }).click();
  await route.getByRole('button', { name: 'Save to Room apps' }).click();
  await route.getByText(/Saved to Room apps in/).waitFor();
  const promoted = core.state().rooms.flatMap(r => r.vaultApps || []).find(app => app.title === 'Route');
  assert.ok(promoted && core.vaultApp(promoted.id).html.includes('North trail'));
  await other.getByRole('button', { name: 'Soup selected' }).evaluate(button => {
    const view = button.ownerDocument.defaultView;
    view.dispatchEvent(new view.ErrorEvent('error', { message: 'Kitchen closed ' + 'X'.repeat(600) }));
  });
  await menu.getByRole('button', { name: 'Review report' }).click();
  const report = JSON.parse(await menu.locator('.piReview pre').textContent());
  assert.equal(report.error.length, 320);
  await menu.getByRole('button', { name: 'Dismiss' }).click();
  await menu.locator('.piReview').waitFor({ state: 'hidden' });
  assert.equal((await sourceState()).messages.length, 4);

  await session.click();
  await root.getByLabel('Search Pi sessions').fill('Canvas ready');
  await root.locator('.piSearchResult').getByText('Make a route and a menu').click();
  await more.click();
  await button('Context & skills').click();
  await button('Fork session').click();
  await page.waitForFunction(old => document.querySelector('.piSessionPick').value !== old, source);
  assert.equal(await input.inputValue(), '');
  assert.equal(await root.locator('.piCanvas').count(), 0);
  await more.click();
  await button('Context & skills').click();
  await root.getByLabel('Session name').fill('Trail planning');
  await button('Compact context').click();
  await root.getByLabel(/Recap of the first/).fill('We chose North');
  await root.getByLabel('Project instructions').fill('Walk only');
  await button('Add skill').click();
  await root.getByLabel('Skill name').fill('Safety');
  await root.getByLabel('Skill instructions').fill('Check the crossings');
  await button('Save session').scrollIntoViewIfNeeded();
  await shot('pi-skills-320');
  await button('Save session').click();
  await input.fill('Check the map');
  await button('Send').click();
  await button('Stop').waitFor();
  for (const width of [320, 360, 390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: width > 700 ? 820 : 780 });
    await shot('pi-running-' + width);
    assert.ok(await root.evaluate(el => {
      const stop = el.querySelector('.piInput button.stop')?.getBoundingClientRect();
      const activity = el.querySelector('.piInput [role=status]')?.getBoundingClientRect();
      return stop && activity && stop.top < activity.bottom && stop.bottom > activity.top &&
        el.querySelectorAll('[role=status]').length === 1 &&
        el.scrollWidth <= el.clientWidth + 1;
    }), 'One status next to Stop at ' + width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await session.click();
  await root.locator('.piSearchResult[aria-current=true]').getByText('Running', { exact: true }).waitFor();
  assert.equal(await button('Stop').count(), 1);
  await navigation.click();
  await button('Open run log').click();
  await root.locator('.piRun').first().waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.matches('.piLogLink'));
  await input.fill('Find rest stops');
  await root.getByLabel('How to send').selectOption('followUp');
  await button('Queue').click();
  await input.fill('Avoid steep trails');
  await root.getByLabel('How to send').selectOption('steer');
  for (const [width, height] of [[320, 420], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await shot('pi-short-' + width);
    for (const item of [button('Steer'), button('Stop'), root.locator('.piProgress strong')]) {
      assert.ok(await item.evaluate(el => {
        const b = el.getBoundingClientRect();
        const root = el.closest('.piAgentRoot').getBoundingClientRect();
        return b.bottom <= root.bottom && b.top >= root.top &&
          el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      }), 'Short screen at ' + width + 'px should keep ' + await item.innerText() + ' visible');
    }
  }
  await page.setViewportSize({ width: 320, height: 660 });
  await button('Steer').click();
  await more.click();
  await button('Run log').click();
  await root.locator('.piLogEvent').getByText('Avoid steep trails').waitFor();
  await shot('pi-steering-320');
  assert.equal(await button('Stop').count(), 1);
  stepGate.resolve();
  await root.locator('.piLogEvent').getByText('Steering · delivered').waitFor();
  await root.locator('.piLogEvent').getByText('canvas list · done').waitFor();
  await navigation.click();
  await root.getByText('Gentle trail ready').waitFor();
  await root.getByText('Cafe noted').waitFor();
  await session.click();
  await root.locator('.piSearchResult').getByText('Make a route and a menu').click();
  assert.equal(await session.getAttribute('value'), source);
  assert.equal(await input.inputValue(), 'Saved draft');
  assert.equal((await sourceState()).context.summary, '');
  for (const width of [320, 360, 390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: width < 768 ? 720 : 900 });
    await route.scrollIntoViewIfNeeded();
    const overflow = await root.evaluate(el => el.scrollWidth > el.clientWidth + 1 ||
      el.querySelector('.piScrollArea').scrollWidth > el.querySelector('.piScrollArea').clientWidth + 1);
    assert.equal(overflow, false, 'Pi should fit at ' + width);
    if (width === 1280) {
      await route.getByRole('button', { name: 'Expand Canvas' }).click();
      assert.ok(await root.locator('.piConversation').isVisible(), 'Wide Pi can read alongside a Canvas');
      await shot('pi-expanded-1280');
      await button('Close expanded Canvas').click();
    }
    if ([360, 768, 1280, 1920].includes(width)) await shot('pi-canvas-' + width);
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}
