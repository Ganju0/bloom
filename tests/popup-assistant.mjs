import assert from 'node:assert/strict';

export function popupReply(body, signal) {
  const q = body.messages.at(-1).content;
  if (q === 'Keep writing')
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const content = q === 'Long answer' ? 'First line.\n' + 'Long answer. '.repeat(300) + 'Last line.'
    : q === 'How do I open Chats?' ? 'Open Recents and choose Chats under Workspace.'
    : q.startsWith('{') ? q.includes('dusk') ? 'Meet at dusk.' : 'Meet at the pier at dawn.'
    : 'Open Settings under System tools in Recents.';
  return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
}

export async function checkPopupAssistant(page, core, requests, shot) {
  const dialog = page.locator('.popupAssistantDialog');
  const button = name => dialog.getByRole('button', { name, exact: true });
  const input = dialog.getByLabel('Ask Bloom assistant');
  const phone = width => page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
  const fits = async () => {
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const layout = await dialog.evaluate(el => {
      const box = el.getBoundingClientRect();
      const controls = [...el.querySelectorAll('button, input, select')];
      return {
        fits: box.x >= 0 && box.y >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1,
        horizontal: el.scrollWidth > el.clientWidth || [...el.querySelectorAll('div')].some(n =>
          n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).textOverflow !== 'ellipsis'),
        small: controls.filter(n => n.offsetHeight < 44 || n.offsetWidth < 44).map(n => n.outerHTML.slice(0, 100)),
      };
    });
    assert.deepEqual(layout, { fits: true, horizontal: false, small: [] });
  };
  const send = async (text, label = 'Send') => {
    await input.fill(text);
    const waiting = page.waitForResponse('**/api/assistantAsk');
    await button(label).tap();
    const response = await waiting;
    assert.equal(response.ok(), true, await response.text());
    await page.waitForFunction(() => !document.querySelector('.popupAssistantDialog input')?.readOnly);
    return response.json();
  };
  const intro = process.env.CHECK_POPUP === 'SAKURA';
  await phone(320);
  await page.goto('/');
  await page.getByRole('button',{name:'Ask assistant (Alt+K)',exact:true}).tap();
  await button('Up the hill').tap();
  await dialog.getByText(/castle beyond/).waitFor();
  await fits();
  await shot('ask-welcome-320');
  await button('To the lake').tap();
  await dialog.getByText(/boat on the shore/).waitFor();
  await button(intro ? 'Use Sakura' : 'Keep anonymous').tap();
  await input.waitFor();
  const chosen = intro ? 'Sakura' : 'Bloom Assistant';
  assert.equal(await dialog.locator('.popupAssistantHead strong').innerText(), chosen);
  assert.equal(requests.length, 0);
  await button('Model').tap();
  await button('Open Models').waitFor();
  await fits();
  await shot('ask-no-model-320');

  // Desktop 1280x800 check
  // Switching to desktop starts a system read. Drain it before navigating
  // so WebKit does not cancel an in-flight fetch from the previous page.
  const system = page.waitForResponse(response => new URL(response.url()).pathname === '/api/system');
  await page.setViewportSize({ width: 1280, height: 800 });
  await (await system).finished();
  await page.goto('/');
  await page.waitForSelector('.popupAssistantTrigger');

  // Open via Alt+K keyboard shortcut
  await page.keyboard.press('Alt+k');
  await page.waitForSelector('.popupAssistantDialog');
  const badgeText = await page.locator('.popupAssistantDialog').innerText();
  assert.match(badgeText, /without calling a model or reading your chat/i);
  assert.match(badgeText, /Local help uses built-in answers/i);
  assert.equal(await dialog.locator('.popupAssistantHead strong').innerText(), chosen);
  assert.equal(await button('Use Sakura').count(), 0);
  await page.getByRole('button', { name: 'Customize', exact: true }).click();
  await dialog.getByLabel('Model instructions').waitFor();
  await page.locator('.popupAssistantDialog').getByRole('button', { name: 'Back', exact: true }).click();

  // Ask a settings question
  await page.fill('input[aria-label="Ask Bloom assistant"]', 'How do Settings work?');
  await page.click('.popupAssistantDialog button[type="submit"]');
  await page.waitForFunction(() => {
    const el = document.querySelector('.popupAssistantDialog');
    return Boolean(el && el.textContent && el.textContent.includes('Open Settings'));
  });

  // Check zero horizontal overflow on desktop
  const desktopOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(desktopOverflow, false, 'Desktop should have no horizontal overflow');

  // Close with Escape
  await page.keyboard.press('Escape');
  await page.waitForSelector('.popupAssistantDialog', { state: 'detached' });

  // Phone 320x640 check: opens anchored near top, does NOT auto-focus input, text box stays visible
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('.popupAssistantTrigger');
  await page.waitForSelector('.popupAssistantDialog');
  const box = await page.locator('.popupAssistantDialog').boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 320.5, 'Dialog must fit within 320px viewport');
  assert.ok(box.y < 80, 'Phone dialog should anchor near the top so keyboard does not push it away');
  await fits();
  await shot('ask-local-320');
  const phoneInput = page.locator('.popupAssistantDialog input[aria-label="Ask Bloom assistant"]');
  const inputBox = await phoneInput.boundingBox();
  assert.ok(inputBox && inputBox.height >= 32 && inputBox.y + inputBox.height <= 640, 'Text box must be visible on phone');
  const autoFocused = await phoneInput.evaluate((el) => document.activeElement === el);
  assert.equal(autoFocused, false, 'Phone Ask dialog must not auto-open the keyboard on open');
  const phoneOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(phoneOverflow, false, '320px phone should have no horizontal overflow');

  await page.click('button[aria-label="Close assistant"]');
  await page.waitForSelector('.popupAssistantDialog', { state: 'detached' });

  // The Ask shortcut now has a stable position in the phone navigation bar.
  for (const [width,height] of [[320,568],[844,390]]) {
    await page.setViewportSize({width,height});
    const nav=page.locator('nav.mobile');
    const ask=nav.getByRole('button',{name:'Ask assistant (Alt+K)',exact:true});
    await ask.click({trial:true});
    // The visual viewport can move the entire bar between two protocol reads.
    // Measure both in the same frame once the button is stable after rotation.
    const {box,bar}=await ask.evaluate(button=>({
      box:button.getBoundingClientRect().toJSON(),
      bar:button.closest('nav.mobile').getBoundingClientRect().toJSON(),
    }));
    assert.ok(box.top>=bar.top && box.bottom<=bar.bottom);
    assert.ok(box.width>=44 && box.height>=44);
  }
  await page.getByRole('button', { name: 'Chat menu', exact: true }).click();
  await page.waitForSelector('.pop');
  const menuBox = await page.locator('.pop').boundingBox();
  assert.ok(menuBox && menuBox.y >= 0, `Landscape Chat menu must stay on screen (y=${menuBox?.y})`);
  assert.ok(menuBox.y + menuBox.height <= 390.5, 'Landscape Chat menu must stay inside viewport');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pop', { state: 'detached' });

  // A second client can change the context without appending a turn.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button',{name:'Ask assistant (Alt+K)',exact:true}).click();
  const ask = dialog.getByRole('button', { name: 'How do context limits and Inspect work?' });
  const apply = dialog.getByRole('button', { name: 'Approve & apply' });
  const first = page.waitForResponse('**/api/assistantAsk');
  await ask.click();
  const { proposals } = await (await first).json();
  const { chat, leaf, contextId } = proposals.find((p) => p.kind === 'set_note_depth');
  const ok = await page.evaluate(async (branch) => {
    const response = await fetch('/api/context', {
      method: 'POST',
      headers: { 'X-Bloom': '1' },
      body: JSON.stringify({ ...branch, persona: 'You', depth: 7 }),
    });
    return response.ok;
  }, { chat, leaf, contextId });
  assert.equal(ok, true);
  await apply.click();
  await dialog.getByRole('alert').filter({ hasText: /branch changed/i }).waitFor();
  await ask.click();
  await apply.nth(1).click();
  await dialog.getByRole('button', { name: 'Applied' }).waitFor();
  assert.equal(await dialog.getByRole('alert').count(), 0);

  await button('Close assistant').tap();
  const { connection } = await core.action('connect', { name: 'Test endpoint', url: 'https://ask.invalid/v1' });
  const profile = { connection, model: 'Qwen-27B', context: 16384, reserve: 128 };
  const version = core.thread(chat).chat;
  await core.action('generate', { chat, leaf: version.leaf, contextId: version.contextId, profile, text: 'Meet at dawn.' });
  for (let tries = 0; tries < 200 && core.state().jobs.some(j => j.status === 'running'); tries++)
    await page.waitForTimeout(10);
  assert.equal(core.state().jobs.find(j => j.chat === chat).status, 'done');
  await page.reload();
  await page.getByRole('button',{name:'Ask assistant (Alt+K)',exact:true}).tap();
  await button('Customize').tap();
  await dialog.getByLabel('Model instructions').fill('Keep answers practical.');
  await fits();
  await shot('ask-settings-390');
  await button('Save assistant settings').tap();
  await button('Model').tap();
  await button('Review messages').waitFor();
  await dialog.getByText(/Test endpoint · Qwen-27B/).waitFor();
  await send('Where are my settings?');
  assert.equal(requests.length, 2);
  assert.match(requests.at(-1).messages[0].content, /Keep answers practical/);
  assert.match(requests.at(-1).messages[0].content, /Chat defaults/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Meet at dawn|Sakura waves/);
  await input.fill('Keep writing');
  await button('Send').tap();
  await button('Stop').waitFor();
  await shot('ask-running-390');
  await button('Stop').tap();
  await dialog.getByRole('alert').filter({ hasText: /stopped/i }).waitFor();
  assert.equal(await input.inputValue(), 'Keep writing');
  await send('Long answer');
  const feed = dialog.locator('.popupAssistantFeed');
  await feed.getByText(/Last line/).waitFor();
  await fits();
  assert.ok(await feed.evaluate(el => el.scrollHeight > el.clientHeight));
  await feed.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await shot('ask-long-390');
  const inspect = async scope => {
    await button('Review messages').tap();
    await dialog.getByLabel('Source').selectOption(scope);
    await dialog.getByLabel('Range').selectOption('2');
    await button('Preview messages').tap();
    await dialog.getByLabel('Ask for').waitFor();
    await dialog.getByText('Meet at dawn.', { exact: true }).waitFor();
    await fits();
  };
  const target = core.thread(chat).turns.find(t => t.content === 'Meet at dawn.').id;
  await phone(320);
  await inspect('visible');
  assert.equal(requests.length, 4);
  await shot('ask-preview-320');
  const keyboard = height => page.evaluate(value => {
    const root = document.querySelector('main');
    if (value) {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value });
      root.style.setProperty('--safe-top', '24px');
      root.style.setProperty('--safe-bottom', '16px');
    } else {
      delete visualViewport.height;
      root.style.removeProperty('--safe-top');
      root.style.removeProperty('--safe-bottom');
    }
    visualViewport.dispatchEvent(new Event('resize'));
  }, height);
  await input.tap();
  await keyboard(280);
  await page.waitForTimeout(100);
  assert.ok(await input.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.bottom <= visualViewport.height && document.elementFromPoint(box.x + 20, box.bottom - 4) === el;
  }), 'Share input must remain visible above the visual keyboard');
  await shot('ask-keyboard-320');
  await keyboard(null);
  await button('Back').tap();
  await send('How do I open Chats?');
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Meet at dawn|Sakura waves/);

  for (const scope of ['visible', 'context']) {
    await inspect(scope);
    await dialog.getByLabel('Ask for').selectOption(target);
    const before = core.thread(chat).chat.contextId;
    await send(scope === 'visible' ? 'Add the meeting place at the pier.' : 'Change dawn to dusk.', 'Share once');
    await button('Apply correction').last().waitFor();
    assert.match(JSON.stringify(requests.at(-1)), /Meet at dawn/);
    await fits();
    assert.equal(core.thread(chat).chat.contextId, before);
    await shot('ask-' + scope + '-correction-320');
    await button('Apply correction').last().tap();
    await button('Undo').waitFor();
    const thread = () => core.thread(chat);
    const visibleText = () => thread().turns.find(t => t.id === target).content;
    assert.equal(visibleText(), scope === 'visible' ? 'Meet at the pier at dawn.' : 'Meet at dawn.');
    assert.equal(thread().chat.edits?.[target]?.text, scope === 'context' ? 'Meet at dusk.' : undefined);
    await button('Close assistant').tap();
    await page.getByRole('button',{name:'Ask assistant (Alt+K)',exact:true}).tap();
    await button('Undo').tap();
    await dialog.getByText(scope === 'visible' ? 'Visible text restored for message #2.'
      : 'Model context restored for message #2.', { exact: true }).waitFor();
    assert.equal(visibleText(), 'Meet at dawn.');
    assert.equal(thread().chat.edits?.[target]?.text, undefined);
    assert.equal(thread().turns.length, 3);
  }

  await inspect('context');
  await dialog.getByLabel('Ask for').selectOption(target);
  await send('Try the change again.', 'Share once');
  await button('Apply correction').last().waitFor();
  const current = core.thread(chat).chat;
  await core.action('edit', { chat, leaf: current.leaf, contextId: current.contextId, turn: target, text: 'A newer edit.' });
  await button('Apply correction').last().tap();
  await dialog.getByRole('alert').filter({ hasText: /branch changed/i }).waitFor();
  assert.equal(core.thread(chat).turns.find(t => t.id === target).content, 'A newer edit.');
  await shot('ask-stale-320');
  for (const [width, height] of [[360, 740], [844, 390], [768, 900], [1280, 800], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    if (width === 360 || height === 390) await fits();
    if (height === 390) {
      await input.tap();
      await keyboard(240);
      await page.waitForTimeout(100);
      assert.ok(await input.evaluate(el => el.getBoundingClientRect().bottom <= visualViewport.height),
        'Composer must remain visible in short landscape');
      await keyboard(null);
    }
    await shot('ask-finish-' + width);
  }
}
