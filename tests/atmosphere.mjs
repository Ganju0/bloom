import assert from 'node:assert/strict';

export async function checkAtmosphere(p, shot) {
  await p.setViewportSize({ width: 320, height: 640 });
  await p.goto('https://127.0.0.1:3003/');
  await p.waitForSelector('main');

  // 1. Off by default: no .atmosphere overlay rendered
  const initialCount = await p.locator('.atmosphere').count();
  assert.equal(initialCount, 0, 'Atmosphere must be off by default');

  // Open Home -> Settings -> Theme on phone (320 px)
  await p.getByRole('button', { name: 'Home', exact: true }).first().tap();
  await p.getByRole('button', { name: 'Settings', exact: true }).first().tap();
  await p.getByRole('button', { name: 'Theme', exact: true }).first().tap();
  const group = p.getByRole('group', { name: 'Atmosphere scene' });
  await group.waitFor({ state: 'visible' });
  await group.scrollIntoViewIfNeeded();

  // Verify Off is pressed and Strength slider is disabled when Off
  assert.equal(await group.getByRole('button', { name: 'Off' }).getAttribute('aria-pressed'), 'true');
  const strength = p.getByLabel('Strength');
  assert.equal(await strength.isDisabled(), true, 'Strength slider should be disabled while Off');

  // 2. Toggle through all 4 scene treatments and verify controls stay stable & no overflow at 320 px
  let prevRect = null;
  for (const [id, label] of [
    ['vignette', 'Vignette'],
    ['hearth', 'Hearth'],
    ['paper', 'Paper'],
    ['crt', 'CRT'],
  ]) {
    const btn = group.getByRole('button', { name: label });
    await btn.tap();
    assert.equal(await btn.getAttribute('aria-pressed'), 'true');
    const overlay = p.locator(`.atmosphere[data-scene="${id}"]`);
    await overlay.waitFor({ state: 'visible' });

    const metrics = await p.evaluate(() => {
      const el = document.querySelector('.atmosphere');
      const cs = el ? getComputedStyle(el) : null;
      return {
        pointerEvents: cs?.pointerEvents,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        strength: getComputedStyle(document.querySelector('main')).getPropertyValue('--scene-strength').trim(),
      };
    });
    assert.equal(metrics.pointerEvents, 'none', `${id} overlay must not block pointer events`);
    assert.equal(metrics.overflow, false, `No horizontal overflow at 320 px with ${id}`);
    assert.equal(metrics.strength, '0.55');

    const rect = await group.boundingBox();
    if (prevRect) {
      assert.ok(
        Math.abs(rect.y - prevRect.y) <= 1 && Math.abs(rect.height - prevRect.height) <= 1,
        `Controls must stay stable when switching to ${id}`,
      );
    }
    prevRect = rect;
  }

  // 3. Adjust Strength slider and verify CSS variable updates
  assert.equal(await strength.isDisabled(), false);
  await strength.fill('80');
  await strength.dispatchEvent('input');
  const updatedStrength = await p.evaluate(() =>
    getComputedStyle(document.querySelector('main')).getPropertyValue('--scene-strength').trim(),
  );
  assert.equal(updatedStrength, '0.8');

  // 4. Verify Hearth respects data-reduced (no animation)
  await group.getByRole('button', { name: 'Hearth' }).tap();
  await p.evaluate(() => document.querySelector('main')?.setAttribute('data-reduced', 'true'));
  const anim = await p.evaluate(() => getComputedStyle(document.querySelector('.atmosphere')).animationName);
  assert.equal(anim, 'none', 'Hearth animation must pause under reduced motion');
  await p.evaluate(() => document.querySelector('main')?.removeAttribute('data-reduced'));

  await shot('atmosphere-320');

  // 5. Verify desktop (1280 px) layout + turning back Off removes overlay
  await p.setViewportSize({ width: 1280, height: 800 });
  const desktopOverflow = await p.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(desktopOverflow, false, 'No horizontal overflow at 1280 px');

  await group.getByRole('button', { name: 'Off' }).click();
  assert.equal(await p.locator('.atmosphere').count(), 0, 'Turning Off must remove .atmosphere');
  await shot('atmosphere-1280');
}
