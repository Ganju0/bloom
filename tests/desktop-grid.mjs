import assert from 'node:assert/strict';

export async function checkDesktopGrid(p, shot) {
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.goto('https://127.0.0.1:3003/');
  await p.waitForSelector('nav.taskbar');

  // Open 4 distinct desktop app windows via Apps launcher
  for (const appName of ['Characters', 'Models', 'Notes', 'Settings']) {
    await p.getByRole('button', { name: 'Apps', exact: true }).click();
    await p.locator('.pop').getByRole('button', { name: appName, exact: true }).first().click();
  }
  assert.equal(await p.locator('.glass.window').count(), 4, '4 windows should be open');

  // Tile into 2x2 grid
  await p.getByRole('button', { name: 'Tile windows', exact: true }).click();
  await p.getByRole('button', { name: '2×2 grid', exact: true }).click();

  const rects = await p.evaluate(() =>
    Array.from(document.querySelectorAll('.glass.window')).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        title: el.querySelector('header')?.textContent?.trim() || '',
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    }),
  );
  assert.equal(rects.length, 4);
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    assert.ok(a.w >= 200 && a.h >= 200, `window ${i} has usable size`);
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 1280 && a.y + a.h <= 765, `window ${i} stays inside viewport`);
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      const overlap = a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1 && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;
      assert.equal(overlap, false, `windows ${i} and ${j} must not overlap in 2x2 grid`);
    }
  }
  await shot('desktop-grid-4');

  // Cycle focus predictably 4 times with Alt+` and verify round-robin return to initial top window
  const topTitle = () =>
    p.evaluate(() => {
      const wins = Array.from(document.querySelectorAll('.glass.window'));
      wins.sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0));
      const top = wins[wins.length - 1];
      return top?.querySelector('header')?.textContent?.trim() || '';
    });
  const firstTop = await topTitle();
  const visited = new Set();
  for (let i = 0; i < 4; i++) {
    await p.keyboard.press('Alt+Backquote');
    visited.add(await topTitle());
  }
  assert.equal(visited.size, 4, 'Alt+` should visit all 4 windows in one cycle');
  assert.equal(await topTitle(), firstTop, '4 presses should return to initial focused window');
}
