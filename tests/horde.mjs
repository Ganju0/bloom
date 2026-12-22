import assert from 'node:assert/strict';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export async function hordeFetch(url, options = {}) {
  const u = String(url);
  const method = (options.method || 'GET').toUpperCase();

  if (u.endsWith('/status/heartbeat')) {
    return new Response('OK', { status: 200 });
  }
  if (u.endsWith('/find_user')) {
    const anon = !options.headers?.apikey || options.headers.apikey === '0000000000';
    return Response.json({
      id: anon ? 0 : 522132,
      username: anon ? 'Anonymous#0' : 'BrowserUser#522132',
      kudos: anon ? -50 : 9800,
      trusted: !anon,
      concurrency: 10,
      worker_count: 1,
    });
  }
  if (u.includes('/status/models')) {
    return Response.json([
      { name: 'Deliberate', count: 16, queued: 20, jobs: 1, eta: 8, performance: 50, type: 'image' },
      { name: 'Flux.1-Schnell fp8', count: 9, queued: 10, jobs: 1, eta: 12, performance: 40, type: 'image' },
    ]);
  }
  if (u.includes('/styles/image')) {
    return Response.json([
      {
        id: 'style-cinematic',
        name: 'Cinematic Film',
        info: 'Dramatic cinema look',
        prompt: '{p}, cinematic ### {np}',
        models: ['Deliberate'],
        tags: ['cinematic'],
        nsfw: false,
        use_count: 500,
        creator: 'db0#1',
      },
    ]);
  }
  if (u.endsWith('/generate/async') && method === 'POST') {
    return Response.json({ id: 'horde-browser-1', kudos: 10 }, { status: 202 });
  }
  if (u.includes('/generate/check/')) {
    return Response.json({
      finished: 1,
      processing: 0,
      restarted: 0,
      waiting: 0,
      done: true,
      faulted: false,
      wait_time: 0,
      queue_position: 0,
      kudos: 10,
      is_possible: true,
    });
  }
  if (u.includes('/generate/status/') && method === 'GET') {
    return Response.json({
      done: true,
      faulted: false,
      kudos: 10,
      generations: [
        {
          id: 'gen-browser-1',
          img: 'https://horde-browser.invalid/r2/out-1.png',
          seed: '777777',
          model: 'Deliberate',
          worker_id: 'w-browser',
          worker_name: 'BrowserVolunteer',
          censored: false,
          gen_metadata: [],
        },
      ],
    });
  }
  if (u.includes('/generate/status/') && method === 'DELETE') {
    return Response.json({ done: false, generations: [] });
  }
  if (u.includes('/r2/out-1.png')) {
    return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  }
  return new Response('Not found', { status: 404 });
}

async function assertNoOverflow(p, label) {
  const overflow = await p.evaluate(() => {
    const win = document.querySelector('.mediaStudio');
    if (!win) return 0;
    return Math.max(0, win.scrollWidth - win.clientWidth);
  });
  assert.ok(overflow <= 2, `Expected zero horizontal overflow in Media Studio (${label}), got ${overflow}px`);
}

export async function checkHorde(p, core, shot, waitForPage) {
  // 1. Phone viewport (390x844)
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('https://127.0.0.1:3003/');
  await p.locator('.phone').waitFor();
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Media Studio', exact: true }).tap();

  // Switch backend toggle to AI Horde
  await p.getByRole('button', { name: 'AI Horde', exact: true }).click();
  await p.getByRole('button', { name: 'Connect AI Horde' }).waitFor();

  // Configure mock Horde URL via Advanced endpoint and connect with API key
  await p.locator('summary', { hasText: 'Advanced endpoint' }).click();
  await p.getByLabel('AI Horde API URL').fill('https://horde-browser.invalid/api/v2');
  await p.getByLabel('AI Horde API key').fill('browser-test-key-123');
  await p.getByRole('button', { name: 'Connect with API key' }).click();

  // Wait for live model picker and account kudos pill
  await p.getByLabel('AI Horde Model', { exact: true }).waitFor();
  await p.getByRole('region', { name: 'Create' }).getByText('BrowserUser#522132 · 9,800 kudos', { exact: true }).waitFor();
  await assertNoOverflow(p, 'phone-390');

  // Verify narrow 320px phone viewport has zero horizontal overflow
  await p.setViewportSize({ width: 320, height: 568 });
  await assertNoOverflow(p, 'phone-320');
  await p.setViewportSize({ width: 390, height: 844 });

  // Fill prompt, select model, add a LoRA, and generate
  await p.getByLabel('AI Horde Model', { exact: true }).selectOption('Deliberate');
  await p.getByLabel('Prompt', { exact: true }).fill('A neon rainy alley in Tokyo');
  await p.getByRole('button', { name: '16:9', exact: true }).click();

  await p.locator('summary', { hasText: /LoRAs/ }).click();
  await p.getByRole('button', { name: '+ Add LoRA' }).click();
  await p.getByLabel('LoRA 1 name').fill('12345');

  await p.getByRole('button', { name: 'Generate on AI Horde' }).click();
  const previewImg = p.locator('.mediaPreviewGrid .mediaTile img').first();
  await previewImg.waitFor({ state: 'attached', timeout: 10000 });
  await previewImg.scrollIntoViewIfNeeded();
  await previewImg.waitFor({ state: 'visible', timeout: 5000 });
  await shot('horde-phone-generated');

  // Verify Models tab works & connection settings start collapsed
  await p.getByRole('button', { name: 'Models', exact: true }).click();
  const connOpen = await p.locator('.mediaConnectionSettings').evaluate((el) => el.hasAttribute('open'));
  assert.equal(connOpen, false, 'AI Horde connection settings should start collapsed');
  await p.getByRole('button', { name: /Flux\.1-Schnell fp8/ }).waitFor();

  // Verify Gallery tab shows generated image
  await p.getByLabel('Sections').getByRole('button', { name: 'Gallery', exact: true }).click();
  await p.locator('.mediaMasonry .mediaTile img').first().waitFor({ timeout: 5000 });

  // Verify switching back to ComfyUI backend preserves ComfyUI UI
  await p.getByRole('button', { name: 'Create', exact: true }).click();
  await p.getByRole('button', { name: 'ComfyUI', exact: true }).click();
  await p.getByRole('region', { name: 'Create' }).getByLabel('ComfyUI URL').waitFor();

  // Verify desktop viewport (1280x720) in AI Horde mode
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.getByRole('button', { name: 'AI Horde', exact: true }).click();
  await p.getByLabel('AI Horde Model', { exact: true }).waitFor();
  await assertNoOverflow(p, 'desktop-1280');
  await shot('horde-desktop');
}
