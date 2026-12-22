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
}
