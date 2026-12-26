import assert from 'node:assert/strict';

export async function checkPopupAssistant(page) {
  // Desktop 1280x800 check
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('https://127.0.0.1:3003/');
  await page.waitForSelector('.popupAssistantTrigger');

  // Open via Alt+K keyboard shortcut
  await page.keyboard.press('Alt+k');
  await page.waitForSelector('.popupAssistantDialog');
  const badgeText = await page.locator('.popupAssistantDialog').innerText();
  assert.match(badgeText, /Conversation not loaded/i);
  assert.match(badgeText, /Local help .no model calls./i);
  await page.getByRole('button', { name: 'Customize', exact: true }).click();
  await page.getByText('Stored for future model-powered help.', { exact: false }).waitFor();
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

  // Phone gripAsk alignment & hit target (UI-BUG-4) + landscape Chat menu fit (UI-BUG-2)
  const gripBox320 = await page.locator('.chat .grip').boundingBox();
  const askBox320 = await page.locator('.grip .gripAsk').boundingBox();
  assert.ok(gripBox320 && askBox320, 'Phone grip and gripAsk must be visible at 320px');
  assert.ok(askBox320.y >= gripBox320.y, `gripAsk must not clip above grip (${askBox320.y} < ${gripBox320.y})`);
  assert.ok(askBox320.width >= 32, `gripAsk width should be >= 32px, got ${askBox320.width}`);

  await page.setViewportSize({ width: 844, height: 390 });
  const gripBoxLand = await page.locator('.chat .grip').boundingBox();
  const askBoxLand = await page.locator('.grip .gripAsk').boundingBox();
  assert.ok(gripBoxLand && askBoxLand && askBoxLand.y >= gripBoxLand.y, 'gripAsk must not clip in phone landscape');
  await page.getByRole('button', { name: 'Chat menu', exact: true }).click();
  await page.waitForSelector('.pop');
  const menuBox = await page.locator('.pop').boundingBox();
  assert.ok(menuBox && menuBox.y >= gripBoxLand.y + gripBoxLand.height, `Landscape Chat menu must stay below grip (y=${menuBox?.y})`);
  assert.ok(menuBox.y + menuBox.height <= 390.5, 'Landscape Chat menu must stay inside viewport');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pop', { state: 'detached' });

  // A second client can change the context without appending a turn.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.gripAsk').click();
  const dialog = page.locator('.popupAssistantDialog');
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
}
