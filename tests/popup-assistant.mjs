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

  // Phone 320x640 check
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('.popupAssistantTrigger');
  await page.waitForSelector('.popupAssistantDialog');
  const box = await page.locator('.popupAssistantDialog').boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 320.5, 'Dialog must fit within 320px viewport');
  const phoneOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(phoneOverflow, false, '320px phone should have no horizontal overflow');

  await page.click('button[aria-label="Close assistant"]');
  await page.waitForSelector('.popupAssistantDialog', { state: 'detached' });
}
