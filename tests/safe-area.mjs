import assert from 'node:assert/strict';

// Start with the browser's own styles. Then emulate a viewport that still exposes a gesture area.
// Device keyboard, browser chrome and touch delivery still need real hardware.
export async function checkSafeArea(p, shot) {
  const native = { width: 390, height: 844 };
  const portrait = { ...native, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
  const narrow = { width: 320, height: 568, insets: { top: 24, bottom: 16, left: 0, right: 0 } };
  const landscape = { width: 844, height: 390, insets: { top: 0, bottom: 21, left: 47, right: 47 } };

  await p.setViewportSize(native);
  await p.goto('/');
  const phone = p.locator('main.phone');
  const nav = phone.locator('nav.mobile');
  const composer = phone.locator('.composer textarea');
  await composer.waitFor();
  const viewport = await p.locator('meta[name="viewport"]').getAttribute('content');
  assert.doesNotMatch(viewport, /viewport-fit\s*=\s*cover/i, 'Allow the browser to fit its own safe area');
  assert.match(viewport, /interactive-widget=resizes-content/);

  const resize = async ({ width, height, insets }) => {
    await p.setViewportSize({ width, height });
    await phone.evaluate((el, sides) => {
      for (const [side, size] of Object.entries(sides)) el.style.setProperty('--safe-' + side, size + 'px');
    }, insets);
  };
  const check = async ({ width, height, insets = {} }, sheet = 'full', keyboardTop) => {
    const { top = 0, left = 0, right = 0 } = insets;
    // The browser already fits the bottom. A stale inset must not reveal the
    // gray root below the bar, even though the bar itself measures 58 pixels.
    const edge = keyboardTop ?? height;
    await p.waitForTimeout(320); // let the sheet transition finish
    const bar = await nav.boundingBox();
    assert.ok(await nav.evaluate((bar, y)=>bar.contains(document.elementFromPoint(innerWidth/2,y-1)),edge),
      'The last visible pixel belongs to navigation, even with a nonzero bottom inset');
    assert.equal(bar.height, 58, 'A gesture inset must never increase the bar height');
    assert.equal(bar.y + bar.height, edge, 'Bar flush with the usable bottom edge');
    assert.equal(bar.width, width);
    assert.equal((await phone.boundingBox()).height, edge);
    assert.equal(await nav.evaluate(el => getComputedStyle(el).paddingBottom), '0px');
    const controls = await nav.locator('button').all();
    assert.equal(controls.length, 5);
    for (const button of controls) {
      const rect = await button.boundingBox();
      assert.ok(rect && rect.y >= bar.y && rect.y + rect.height <= edge);
      assert.ok(rect.x >= left && rect.x + rect.width <= width - right);
      assert.ok(await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), 'A bar control is covered');
    }

    const chat = await phone.locator('.chat.' + sheet).boundingBox();
    const grip = await phone.locator('.grip').boundingBox();
    assert.equal(chat.x, left);
    assert.equal(chat.width, width - left - right);
    assert.equal(chat.y + chat.height, bar.y);
    assert.ok(Math.abs(grip.y-chat.y)<=1,'Header follows the top border');
    assert.ok(grip.height>=44,'Phone controls have full touch targets');
    if (sheet === 'full') {
      const exposed = Math.min(180, Math.max(0, (edge-540)*.46));
      assert.ok(Math.abs(chat.y-top-exposed)<1,'Wallpaper strip contracts when keyboard opens');
      const input = await composer.boundingBox();
      assert.ok(input.y >= grip.y + grip.height && input.y + input.height <= bar.y);
    } else {
      const app = await phone.locator('.window').boundingBox();
      assert.equal(app.y, top);
      assert.equal(app.x, left);
      assert.equal(app.width, width - left - right);
      assert.ok(Math.abs(app.y + app.height - grip.y) < 1, 'App should meet the grip');
      if (sheet === 'peek') assert.equal(chat.height, 44);
      if (sheet === 'half') assert.ok(Math.abs(chat.height - (bar.y - top) / 2) < 1);
    }
  };

  await check(native);
  await shot('chat-native');
  await resize(portrait);
  await check(portrait);
  await shot('chat-insets');

  // A visual-only keyboard already covers the home indicator, even if the inset is stale.
  const keyboard = height => p.evaluate(value => {
    if (value) Object.defineProperty(visualViewport, 'height', { configurable: true, value });
    else delete visualViewport.height;
    visualViewport.dispatchEvent(new Event('resize'));
  }, height);
  for (const [screen, edge] of [[portrait, 390], [landscape, 240]]) {
    await resize(screen);
    await composer.focus();
    await keyboard(edge);
    await check(screen, 'full', edge);
    await shot(screen === portrait ? 'chat-insets-keyboard' : 'chat-keyboard-landscape');
    await keyboard(null);
    await check(screen);
  }

  await phone.getByRole('button', { name: 'Home', exact: true }).click();
  await phone.getByRole('button', { name: 'Settings', exact: true }).click();
  await resize(narrow);
  await check(narrow, 'peek');
  await resize(landscape);
  await check(landscape, 'peek');
  await phone.getByRole('button', { name: 'Chat defaults', exact: true }).click();
  await phone.getByLabel('Message page size').click({ trial: true });
  await shot('settings-insets-landscape');

  // Drag slowly enough to stop at Half. App and chat must divide only the available height.
  const grip = await phone.locator('.grip').boundingBox();
  const pane = await phone.locator('.panes').boundingBox();
  const x = grip.x + grip.width / 2;
  await p.mouse.move(x, grip.y + 8);
  await p.mouse.down();
  await p.mouse.move(x, pane.y + pane.height / 2 + 8, { steps: 6 });
  await p.waitForTimeout(340);
  await p.mouse.up();
  await check(landscape, 'half');
  await resize(portrait);
  await check(portrait, 'half');
  await shot('settings-insets-half');
}
