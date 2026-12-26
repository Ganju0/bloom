import assert from 'node:assert/strict';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let slowQueue = false;

const fillerModels = Array.from({ length: 41 }, (_, i) => ({
  name: `Filler Model ${String(i + 1).padStart(2, '0')}`,
  count: 0,
  queued: 0,
  jobs: 0,
  eta: 100 + i,
  performance: 10,
  type: 'image',
}));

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
      { name: 'Fraction Eta', count: 1, queued: 0, jobs: 0, eta: 0.4, performance: 30, type: 'image' },
      { name: 'Minute Round Eta', count: 1, queued: 0, jobs: 0, eta: 59.6, performance: 30, type: 'image' },
      ...fillerModels,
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
    const body = options.body ? String(options.body) : '';
    if (body.includes('FAIL_KUDOS')) {
      return Response.json(
        { rc: 'KudosUpfront', message: 'Not enough kudos for this request.' },
        { status: 403 },
      );
    }
    if (body.includes('SLOW_QUEUE')) {
      slowQueue = true;
      return Response.json({ id: 'horde-slow-1', kudos: 10 }, { status: 202 });
    }
    return Response.json({ id: 'horde-browser-1', kudos: 10 }, { status: 202 });
  }
  if (u.includes('/generate/check/')) {
    if (slowQueue || u.includes('horde-slow-1')) {
      return Response.json({
        finished: 0,
        processing: 0,
        restarted: 0,
        waiting: 1,
        done: false,
        faulted: false,
        wait_time: 40,
        queue_position: 12,
        kudos: 10,
        is_possible: true,
      });
    }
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
    slowQueue = false;
    return Response.json({ done: false, generations: [] });
  }
  if (u.includes('/r2/out-1.png')) {
    return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  }
  return new Response('Not found', { status: 404 });
}

async function assertNoOverflow(p, label) {
  const result = await p.evaluate(() => {
    const win = document.querySelector('.mediaStudio');
    const doc = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
    return {
      studio: win ? Math.max(0, win.scrollWidth - win.clientWidth) : 0,
      doc,
    };
  });
  assert.ok(
    result.studio <= 2,
    `Expected zero horizontal overflow in Media Studio (${label}), got ${result.studio}px`,
  );
  assert.ok(result.doc <= 1, `Expected zero document horizontal overflow (${label}), got ${result.doc}px`);
}

async function measurePhoneTargets(p, label) {
  const result = await p.evaluate(() => {
    const roots = [];
    const page = document.querySelector('.mediaStudio .page:not([inert])');
    if (page) roots.push({ root: page, floor: 35.5, dialog: false });
    for (const dialog of document.querySelectorAll('.pop[role="dialog"]')) {
      const r = dialog.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) roots.push({ root: dialog, floor: 43.5, dialog: true });
    }
    if (!roots.length) return { count: 0, small: [{ name: 'missing page' }] };
    const small = [];
    let count = 0;
    for (const { root, floor, dialog } of roots) {
      for (const el of root.querySelectorAll('button, select, input:not([type="hidden"]), summary, a.button')) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        count++;
        const name = ((dialog ? 'dialog:' : '') + (el.getAttribute('aria-label') || el.textContent || el.tagName))
          .trim()
          .slice(0, 56);
        const heightFloor = el.matches('input[type="range"]') ? 35.5 : floor;
        if (r.height < heightFloor) small.push({ name, h: r.height, w: r.width, floor: heightFloor });
        if (r.width < 35.5) small.push({ name, w: r.width, floor: 35.5 });
        if (el.tagName === 'BUTTON' && el.querySelector(':scope > svg:only-child') && r.width < 43.5) {
          small.push({ name, iconWidth: r.width });
        }
      }
    }
    return { count, small };
  });
  assert.ok(result.count > 5, `Expected controls on active page (${label}), got ${result.count}`);
  assert.deepEqual(result.small, [], `Phone targets below floor (${label}): ${JSON.stringify(result.small)}`);
}

export async function checkHorde(p, core, shot, waitForPage) {
  // 1. Phone viewport (390x844)
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await p.locator('.phone').waitFor();
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Media Studio', exact: true }).tap();
  const createPage = p.getByRole('region', { name: 'Create' });

  // Switch backend toggle to AI Horde
  await p.getByRole('button', { name: 'AI Horde', exact: true }).click();
  await p.getByRole('button', { name: 'Connect AI Horde' }).waitFor();

  // Configure mock Horde URL via Advanced endpoint and connect with API key
  await p.locator('summary', { hasText: 'Advanced endpoint' }).click();
  await p.getByLabel('AI Horde API URL').fill('https://horde-browser.invalid/api/v2');
  await createPage.getByText('HTTPS is required except for localhost testing.').waitFor();
  await p.getByLabel('AI Horde API key').fill('browser-test-key-123');
  await p.getByRole('button', { name: 'Connect with API key' }).click();

  // Wait for live model picker and account kudos pill
  await p.getByLabel('AI Horde Model', { exact: true }).waitFor();
  await createPage.getByText('BrowserUser#522132 · 9,800 kudos', { exact: true }).waitFor();
  await createPage.getByLabel('Style', { exact: true }).locator('option', { hasText: 'Cinematic Film' }).waitFor({ state: 'attached' });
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
  await createPage.getByText('Latest output · Deliberate', { exact: true }).waitFor();
  await shot('horde-phone-generated');

  // 2. Sticky action bar shows progress + Stop in place while scrolled mid-form.
  await p.getByLabel('Prompt', { exact: true }).fill('SLOW_QUEUE rainy alley');
  await createPage.evaluate((el) => {
    el.scrollTop = Math.min(240, Math.max(0, el.scrollHeight - el.clientHeight - 80));
  });
  const scrolled = await createPage.evaluate((el) => ({
    top: el.scrollTop,
    max: el.scrollHeight - el.clientHeight,
  }));
  assert.ok(scrolled.top > 20, `Expected Create form to be mid-scroll before Generate, got ${scrolled.top}`);
  const generateBefore = await p.getByRole('button', { name: 'Generate on AI Horde' }).boundingBox();
  assert.ok(generateBefore && generateBefore.y >= 0 && generateBefore.y + generateBefore.height <= 844);
  await p.getByRole('button', { name: 'Generate on AI Horde' }).click();
  await createPage.getByText(/Queue #12/).waitFor({ timeout: 8000 });
  // Chromium can scroll the clicked button to its natural position, next
  // to the previous output. Re-establish the same mid-form test position.
  await createPage.evaluate((el, top) => { el.scrollTop = top; }, scrolled.top);
  const sticky = await p.evaluate(() => {
    const page = document.querySelector('.mediaStudio .page:not([inert])');
    const bar = page.querySelector('.hordeActionBar');
    const stop = bar.querySelector('button.danger');
    const progress = bar.querySelector('progress[aria-label="Generation progress"]');
    const br = bar.getBoundingClientRect();
    const sr = stop.getBoundingClientRect();
    const pr = progress.getBoundingClientRect();
    const pageRect = page.getBoundingClientRect();
    return {
      scrollTop: page.scrollTop,
      maxScroll: page.scrollHeight - page.clientHeight,
      vh: window.innerHeight,
      pageBottom: pageRect.bottom,
      bar: { top: br.top, bottom: br.bottom, height: br.height },
      stop: { top: sr.top, bottom: sr.bottom, width: sr.width, height: sr.height },
      progress: { top: pr.top, bottom: pr.bottom, height: pr.height },
      bg: getComputedStyle(bar).backgroundColor,
    };
  });
  assert.ok(sticky.scrollTop > 20 && sticky.scrollTop <= sticky.maxScroll, 'Progress bar should be measured while mid-scroll');
  assert.ok(sticky.bar.top >= 0 && sticky.bar.bottom <= sticky.vh + 1, `Action bar outside viewport: ${JSON.stringify(sticky)}`);
  assert.ok(
    Math.abs(sticky.bar.bottom - sticky.pageBottom) <= 1,
    `Sticky action bar should be flush with the scrollport bottom: ${JSON.stringify(sticky)}`,
  );
  assert.ok(sticky.stop.top >= 0 && sticky.stop.bottom <= sticky.vh + 1, `Stop outside viewport: ${JSON.stringify(sticky)}`);
  assert.ok(sticky.progress.top >= 0 && sticky.progress.bottom <= sticky.vh + 1, `Progress outside viewport: ${JSON.stringify(sticky)}`);
  assert.ok(sticky.stop.height >= 36, `Stop too small: ${sticky.stop.height}`);
  assert.notEqual(sticky.bg, 'rgba(0, 0, 0, 0)');
  assert.notEqual(sticky.bg, 'transparent');
  await shot('horde-sticky-progress');
  await createPage.getByRole('button', { name: 'Stop', exact: true }).click();
  await p.getByRole('button', { name: 'Generate on AI Horde' }).waitFor();
  await createPage.getByText('Previous output · Deliberate', { exact: true }).waitFor();

  // 3. Async Horde failure surfaces inline role=alert in Create (no silent failure).
  await p.getByLabel('Prompt', { exact: true }).fill('FAIL_KUDOS neon alley');
  await p.getByRole('button', { name: 'Generate on AI Horde' }).click();
  const failureAlert = createPage.getByRole('alert').filter({ hasText: /Generation failed/i });
  await failureAlert.waitFor({ timeout: 8000 });
  const failureText = await failureAlert.innerText();
  assert.match(failureText, /kudos/i);
  assert.match(failureText, /Queue tab/i);
  assert.equal(await p.getByRole('button', { name: 'Generate on AI Horde' }).isEnabled(), true);
  await createPage.getByText('Previous output · Deliberate', { exact: true }).waitFor();
  await createPage.evaluate((el) => { el.scrollTop = 0; });
  const failLayout390 = await p.evaluate(() => {
    const page = document.querySelector('.mediaStudio .page:not([inert])');
    const bar = page.querySelector('.hordeActionBar');
    const alert = [...page.querySelectorAll('[role="alert"]')].find((el) => /Generation failed/i.test(el.textContent || ''));
    const ar = alert.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const pr = page.getBoundingClientRect();
    return {
      alertTop: ar.top,
      alertBottom: ar.bottom,
      vh: window.innerHeight,
      barHeight: br.height,
      barBottom: br.bottom,
      pageBottom: pr.bottom,
      notice: Boolean(bar.querySelector('.hordeBarNotice')),
    };
  });
  assert.ok(failLayout390.alertTop >= 0 && failLayout390.alertBottom <= failLayout390.vh, `Failure alert offscreen: ${JSON.stringify(failLayout390)}`);
  assert.ok(failLayout390.barHeight <= 90, `Failure state sticky bar too tall at 390: ${JSON.stringify(failLayout390)}`);
  assert.equal(failLayout390.notice, true);
  assert.ok(Math.abs(failLayout390.barBottom - failLayout390.pageBottom) <= 1, `Idle failure bar not flush: ${JSON.stringify(failLayout390)}`);

  // 4. Preset apply resets fields omitted from the stored preset (Auto model/None style/Default scheduler).
  const moreDetails = createPage.locator('details', { hasText: 'More settings' }).first();
  if (!(await moreDetails.evaluate((el) => el.open))) {
    await moreDetails.locator('summary').click();
  }
  const loraDetails = createPage.locator('details', { hasText: 'LoRAs' }).first();
  if (!(await loraDetails.evaluate((el) => el.open))) {
    await loraDetails.locator('summary').click();
  }
  while (await createPage.getByRole('button', { name: 'Remove LoRA 1', exact: true }).count()) {
    await createPage.getByRole('button', { name: 'Remove LoRA 1', exact: true }).click();
  }
  await p.getByLabel('Prompt', { exact: true }).fill('');
  await p.getByLabel('Negative prompt', { exact: true }).fill('');
  await p.getByLabel('AI Horde Model', { exact: true }).selectOption('');
  await p.getByLabel('Style', { exact: true }).selectOption('');
  await p.getByLabel('Scheduler', { exact: true }).selectOption('');
  await p.getByRole('button', { name: 'Save Horde preset' }).click();
  await p.getByLabel('Preset name').fill('Defaults Preset');
  await p.getByRole('button', { name: 'Save', exact: true }).click();
  await p.getByLabel('AI Horde Preset', { exact: true }).locator('option', { hasText: 'Defaults Preset' }).waitFor({ state: 'attached' });

  await p.getByLabel('AI Horde Model', { exact: true }).selectOption('Deliberate');
  await p.getByLabel('Style', { exact: true }).selectOption('Cinematic Film');
  await p.getByLabel('Scheduler', { exact: true }).selectOption('normal');
  await p.getByLabel('Negative prompt', { exact: true }).fill('ugly');
  await p.getByLabel('Seed', { exact: true }).fill('1234');
  await p.getByLabel('Upscaler', { exact: true }).selectOption('RealESRGAN_x4plus');
  if (!(await loraDetails.evaluate((el) => el.open))) await loraDetails.locator('summary').click();
  await p.getByRole('button', { name: '+ Add LoRA' }).click();
  await p.getByLabel('LoRA 1 name').fill('12345');

  await p.getByLabel('AI Horde Preset', { exact: true }).selectOption({ label: 'Defaults Preset' });
  assert.equal(await p.getByLabel('AI Horde Model', { exact: true }).inputValue(), '');
  assert.equal(await p.getByLabel('Style', { exact: true }).inputValue(), '');
  assert.equal(await p.getByLabel('Scheduler', { exact: true }).inputValue(), '');
  assert.equal(await p.getByLabel('Negative prompt', { exact: true }).inputValue(), '');
  assert.equal(await p.getByLabel('Seed', { exact: true }).inputValue(), '');
  assert.equal(await p.getByLabel('Upscaler', { exact: true }).inputValue(), '');
  assert.match(await loraDetails.locator('summary').innerText(), /LoRAs · 0\/5/);
  assert.equal(await p.getByRole('switch', { name: 'Karras schedule' }).getAttribute('aria-checked'), 'true');

  // 5. LoRA cap helper + numeric version validation blocks submit.
  if (!(await loraDetails.evaluate((el) => el.open))) await loraDetails.locator('summary').click();
  for (let i = 0; i < 5; i++) await p.getByRole('button', { name: '+ Add LoRA' }).click();
  await createPage.getByText('Maximum 5 LoRAs (AI Horde limit).', { exact: true }).waitFor();
  assert.equal(await p.getByRole('button', { name: '+ Add LoRA' }).count(), 0);
  await p.getByLabel('LoRA 1 name').fill('my-style');
  await p.getByRole('switch', { name: /LoRA 1 Civitai Version ID/ }).click();
  const loraError = createPage.getByRole('alert').filter({ hasText: /numeric Civitai version ID/i });
  await loraError.waitFor();
  assert.equal(await p.getByLabel('LoRA 1 name').getAttribute('aria-invalid'), 'true');
  await p.getByLabel('Prompt', { exact: true }).fill('A test image');
  assert.equal(await p.getByRole('button', { name: 'Generate on AI Horde' }).isDisabled(), true);
  await p.getByLabel('LoRA 1 name').fill('12345');
  await loraError.waitFor({ state: 'detached' });
  assert.equal(await p.getByRole('button', { name: 'Generate on AI Horde' }).isEnabled(), true);
  for (let i = 0; i < 5; i++) {
    await p.getByRole('button', { name: 'Remove LoRA 1', exact: true }).click();
  }

  // 6. Models tab works, renders all returned rows, and surfaces catalog failures.
  await p.getByLabel('Sections').getByRole('button', { name: 'Models', exact: true }).click();
  await waitForPage('Models');
  const modelsPage = p.getByRole('region', { name: 'Models' });
  const connOpen = await p.locator('.mediaConnectionSettings').evaluate((el) => el.hasAttribute('open'));
  assert.equal(connOpen, false, 'AI Horde connection settings should start collapsed');
  const fluxRow = p.getByRole('button', { name: 'Use Flux.1-Schnell fp8 in Create' });
  await fluxRow.waitFor();
  const fluxText = await fluxRow.innerText();
  assert.match(fluxText, /9 workers/);
  assert.match(fluxText, /1 job queued/);
  assert.match(fluxText, /ETA ~12s/);
  assert.match(fluxText, /Use/);
  await modelsPage.getByText('Active Models · 45', { exact: true }).waitFor();
  await modelsPage.getByText('Popular Styles · 1', { exact: true }).waitFor();
  const fracText = await p.getByRole('button', { name: 'Use Fraction Eta in Create' }).innerText();
  assert.match(fracText, /ETA <1s/);
  const minuteText = await p.getByRole('button', { name: 'Use Minute Round Eta in Create' }).innerText();
  assert.match(minuteText, /ETA ~1m/);
  await p.getByRole('button', { name: 'Use Filler Model 41 in Create' }).waitFor({ state: 'attached' });
  await p.getByRole('button', { name: 'Use Cinematic Film in Create' }).waitFor();
  const styleBeforeModels = await p.evaluate(() => {
    const page = document.querySelector('.mediaStudio .page[aria-label="Models"]');
    const headings = [...page.querySelectorAll('strong')];
    const style = headings.find((h) => h.textContent?.startsWith('Popular Styles'));
    const models = headings.find((h) => h.textContent?.startsWith('Active Models'));
    return Boolean(style && models && style.getBoundingClientRect().top < models.getBoundingClientRect().top);
  });
  assert.equal(styleBeforeModels, true, 'Popular Styles should appear above Active Models');

  // Status-only rejection: status bar must say Connection failed, Models must hide Connected as.
  await p.route('**/api/horde-status', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.getByRole('button', { name: 'Refresh catalog' }).click();
  await modelsPage.getByRole('alert').filter({ hasText: /Couldn't reach AI Horde/ }).waitFor();
  const connDetails = modelsPage.locator('.mediaConnectionSettings');
  if (!(await connDetails.evaluate((el) => el.open))) await connDetails.locator('summary').click();
  assert.equal(await modelsPage.getByText(/Connected as/).count(), 0, 'Models must not show Connected as while status failed');
  assert.match(await connDetails.locator('summary').innerText(), /Connection failed/);
  assert.match(await connDetails.locator('[role="alert"]').innerText(), /Could not reach AI Horde/);
  await p.getByLabel('Sections').getByRole('button', { name: 'Create', exact: true }).click();
  await waitForPage('Create');
  await createPage.getByText('AI Horde · Connection failed', { exact: true }).waitFor();
  assert.equal(await createPage.getByText(/9,800 kudos/).count(), 0);
  const statusOnlyAlertText = await createPage.getByRole('alert').filter({ hasText: /Couldn't reach AI Horde/ }).innerText();
  assert.equal(/Could not reach AI Horde.*Could not reach AI Horde/i.test(statusOnlyAlertText), false);
  await p.unroute('**/api/horde-status');
  await p.getByLabel('Sections').getByRole('button', { name: 'Models', exact: true }).click();
  await waitForPage('Models');
  await p.getByRole('button', { name: 'Refresh catalog' }).click();
  await p.waitForFunction(
    () => !document.querySelector('.mediaStudio .page[aria-label="Models"] [role="alert"]'),
    null,
    { timeout: 8000 },
  );

  // Catalog failure shows an inline alert and keeps the Style control rendered.
  await p.route('**/api/horde-status', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.route('**/api/horde-models*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.route('**/api/horde-styles*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.getByRole('button', { name: 'Refresh catalog' }).click();
  const catalogAlert = modelsPage.getByRole('alert').filter({ hasText: /Couldn't load AI Horde models or styles/ });
  await catalogAlert.waitFor();
  await p.getByLabel('Sections').getByRole('button', { name: 'Create', exact: true }).click();
  await waitForPage('Create');
  const catalogAlertCreate = createPage.getByRole('alert').filter({ hasText: /Couldn't load AI Horde models or styles/ });
  await catalogAlertCreate.waitFor();
  assert.equal(/Could not reach AI Horde.*Could not reach AI Horde/i.test(await catalogAlertCreate.innerText()), false);
  await createPage.getByText('AI Horde · Connection failed', { exact: true }).waitFor();
  assert.equal(await createPage.getByLabel('Style', { exact: true }).count(), 1);
  await p.unroute('**/api/horde-status');
  await p.unroute('**/api/horde-models*');
  await p.unroute('**/api/horde-styles*');
  await p.getByLabel('Sections').getByRole('button', { name: 'Models', exact: true }).click();
  await waitForPage('Models');
  await p.getByRole('button', { name: 'Refresh catalog' }).click();
  await p.waitForFunction(
    () => !document.querySelector('.mediaStudio .page[aria-label="Models"] [role="alert"]'),
    null,
    { timeout: 8000 },
  );

  // Blank-key reconnect keeps the saved key and shows the saved-key hint.
  const connDetails2 = modelsPage.locator('.mediaConnectionSettings');
  if (!(await connDetails2.evaluate((el) => el.open))) await connDetails2.locator('summary').click();
  await connDetails2.getByRole('button', { name: 'Disable', exact: true }).click();
  await p.getByLabel('Sections').getByRole('button', { name: 'Create', exact: true }).click();
  await waitForPage('Create');
  await p.getByRole('button', { name: 'AI Horde', exact: true }).click();
  await createPage.getByText('A key is saved. Leave this blank to keep using it.', { exact: true }).waitFor();
  const reconnectBtn = createPage.getByRole('button', { name: 'Reconnect with saved key' });
  await reconnectBtn.waitFor();
  await reconnectBtn.click();
  await createPage.getByText('BrowserUser#522132 · 9,800 kudos', { exact: true }).waitFor();
  assert.equal(core.state().comfy.horde.enabled, true);
  assert.equal(core.state().comfy.horde.hasKey, true);
  await assertNoOverflow(p, 'phone-390-reconnected');

  // 7. Gallery + Inspector metadata, focus entry, and Horde img2img source action.
  await p.getByLabel('Sections').getByRole('button', { name: 'Gallery', exact: true }).click();
  await waitForPage('Gallery');
  await p.locator('.mediaMasonry .mediaTile img').first().waitFor({ timeout: 5000 });
  await p.locator('.mediaMasonry .mediaTile').first().click();
  const dialog = p.getByRole('dialog');
  await dialog.waitFor();
  const metaText = await dialog.locator('.mediaMetaGrid').innerText();
  for (const expected of [
    'Backend',
    'AI Horde',
    'Model',
    'Deliberate',
    'Seed',
    '777777',
    'Worker',
    'BrowserVolunteer',
    'Kudos',
    '10',
    'Size',
    '1024×576',
    'Steps',
    '25',
    'Sampler',
    'k_euler_a',
    'Scheduler',
    'Karras',
  ]) {
    assert.ok(metaText.includes(expected), `Inspector metadata missing ${expected}: ${metaText}`);
  }
  assert.equal(
    await p.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
    true,
    'Inspector should move focus into the dialog',
  );
  await measurePhoneTargets(p, 'inspector-390');
  await shot('horde-inspector-meta');
  await dialog.getByRole('button', { name: 'Use as img2img source' }).click();
  await dialog.waitFor({ state: 'detached' });
  await createPage.locator('img[alt="img2img source"]').waitFor();
  await p.waitForFunction(
    () => Boolean(document.activeElement?.closest('.mediaStudio .page:not([inert])')),
    null,
    { timeout: 4000 },
  );
  const focusAfterSource = await p.evaluate(
    () => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName || '',
  );
  assert.match(String(focusAfterSource), /Clear input image|Prompt|TEXTAREA/i);

  // Upload failure surfaces an inline role=alert instead of failing silently.
  await p.route('**/api/media-upload*', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full on test server"}' }),
  );
  await createPage.locator('.mediaSlot input[type="file"]').setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  const uploadAlert = createPage.getByRole('alert').filter({ hasText: /Couldn.t upload image/ });
  await uploadAlert.waitFor();
  assert.match(await uploadAlert.innerText(), /Disk full on test server/);
  await p.unroute('**/api/media-upload*');

  // 8. Phone tap targets and zero overflow at 390 and 320, including Gallery filter row.
  await measurePhoneTargets(p, 'create-390');
  await p.setViewportSize({ width: 320, height: 568 });
  await assertNoOverflow(p, 'phone-320-create');
  await measurePhoneTargets(p, 'create-320');

  // Failure + LoRA alert at 320 must keep the sticky bar compact and alerts in-flow/on-screen at top.
  await createPage.evaluate((el) => { el.scrollTop = 0; });
  await p.getByLabel('Prompt', { exact: true }).fill('FAIL_KUDOS tiny phone');
  await p.getByRole('button', { name: 'Generate on AI Horde' }).click();
  await createPage.getByRole('alert').filter({ hasText: /Generation failed/i }).waitFor({ timeout: 8000 });
  const loraDetails320 = createPage.locator('details', { hasText: 'LoRAs' }).first();
  if (!(await loraDetails320.evaluate((el) => el.open))) await loraDetails320.locator('summary').click();
  await p.getByRole('button', { name: '+ Add LoRA' }).click();
  await p.getByLabel('LoRA 1 name').fill('bad-lora');
  await p.getByRole('switch', { name: /LoRA 1 Civitai Version ID/ }).click();
  await createPage.getByRole('alert').filter({ hasText: /numeric Civitai version ID/i }).first().waitFor();
  await createPage.evaluate((el) => { el.scrollTop = 0; });
  const compact320 = await p.evaluate(() => {
    const page = document.querySelector('.mediaStudio .page:not([inert])');
    const bar = page.querySelector('.hordeActionBar');
    const failure = [...page.querySelectorAll('[role="alert"]')].find((el) => /Generation failed/i.test(el.textContent || ''));
    const loraSummary = [...page.querySelectorAll('[role="alert"]')].find((el) => /Fix the LoRA version ID error/i.test(el.textContent || ''));
    const fr = failure.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const pr = page.getBoundingClientRect();
    return {
      barHeight: br.height,
      barBottom: br.bottom,
      pageBottom: pr.bottom,
      failureTop: fr.top,
      failureBottom: fr.bottom,
      vh: innerHeight,
      hasLoraSummary: Boolean(loraSummary),
      notice: Boolean(bar.querySelector('.hordeBarNotice')),
    };
  });
  assert.ok(compact320.barHeight <= 90, `Sticky bar too tall while failed + LoRA error at 320: ${JSON.stringify(compact320)}`);
  assert.ok(compact320.failureTop >= 0 && compact320.failureBottom <= compact320.vh, `Failure alert offscreen at top 320: ${JSON.stringify(compact320)}`);
  assert.equal(compact320.hasLoraSummary, true);
  assert.equal(compact320.notice, true);
  assert.ok(Math.abs(compact320.barBottom - compact320.pageBottom) <= 1, `Sticky bar not flush at 320: ${JSON.stringify(compact320)}`);
  await p.getByRole('button', { name: 'Remove LoRA 1', exact: true }).click();

  await p.getByLabel('Sections').getByRole('button', { name: 'Gallery', exact: true }).click();
  await waitForPage('Gallery');
  await p.locator('.mediaMasonry .mediaTile img').first().waitFor({ timeout: 5000 });
  await assertNoOverflow(p, 'phone-320-gallery');
  const filterRow = await p.evaluate(() => {
    const page = document.querySelector('.mediaStudio .page[aria-label="Gallery"]');
    const row = page.querySelector('.libraryActions');
    const studio = document.querySelector('.mediaStudio').getBoundingClientRect();
    const videos = [...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Videos');
    const vr = videos.getBoundingClientRect();
    return {
      rowOverflow: row.scrollWidth - row.clientWidth,
      videosRight: vr.right,
      studioRight: studio.right,
    };
  });
  assert.ok(filterRow.rowOverflow <= 1, `Gallery filter row overflows at 320: ${JSON.stringify(filterRow)}`);
  assert.ok(filterRow.videosRight <= filterRow.studioRight + 1, `Videos chip clipped at 320: ${JSON.stringify(filterRow)}`);
  await measurePhoneTargets(p, 'gallery-320');
  await p.locator('.mediaMasonry .mediaTile').first().click();
  const dialog320 = p.getByRole('dialog');
  await dialog320.waitFor();
  await measurePhoneTargets(p, 'inspector-320');
  await dialog320.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await dialog320.waitFor({ state: 'detached' });
  await p.setViewportSize({ width: 390, height: 844 });

  // 9. Verify switching back to ComfyUI backend preserves ComfyUI UI
  await p.getByLabel('Sections').getByRole('button', { name: 'Create', exact: true }).click();
  await waitForPage('Create');
  await p.getByRole('button', { name: 'ComfyUI', exact: true }).click();
  await p.getByRole('region', { name: 'Create' }).getByLabel('ComfyUI URL').waitFor();

  // 10. Verify desktop viewport (1280x720) in AI Horde mode
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.getByRole('button', { name: 'AI Horde', exact: true }).click();
  await p.getByLabel('AI Horde Model', { exact: true }).waitFor();
  await assertNoOverflow(p, 'desktop-1280');
  await shot('horde-desktop');

  // A long desktop form can scroll while the output and Generate stay in view.
  await createPage.evaluate((page) => { page.scrollTop = 200; });
  await shot('horde-result-desktop');
  const desktop = await createPage.evaluate((page) => {
    const bounds = page.getBoundingClientRect();
    const output = page.querySelector('.mediaPreviewGrid .mediaTile').getBoundingClientRect();
    const generate = page.querySelector('.mediaGenerate').getBoundingClientRect();
    return {
      scrolled: page.scrollTop > 0,
      fits: page.scrollWidth <= page.clientWidth + 1 && output.left >= generate.right,
      visible: [output, generate].every((box) => box.top >= bounds.top && box.bottom <= bounds.bottom + 1),
    };
  });
  assert.ok(desktop.scrolled && desktop.fits && desktop.visible, 'Desktop output: ' + JSON.stringify(desktop));

  // 11. Fresh load with all status/catalog requests rejected still shows Connection failed, not Key saved.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.route('**/api/horde-status', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.route('**/api/horde-models*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.route('**/api/horde-styles*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
  await p.reload();
  await p.locator('.phone').waitFor();
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Media Studio', exact: true }).tap();
  const freshCreate = p.getByRole('region', { name: 'Create' });
  await freshCreate.getByRole('alert').filter({ hasText: /Couldn't load AI Horde models or styles/ }).waitFor();
  await freshCreate.getByText('AI Horde · Connection failed', { exact: true }).waitFor();
  assert.equal(await freshCreate.getByText(/AI Horde · Key saved|AI Horde · Anonymous \(free\)/).count(), 0);
  assert.equal(await freshCreate.getByLabel('Style', { exact: true }).count(), 1);
  assert.equal(await freshCreate.getByLabel('Style', { exact: true }).isDisabled(), true);
  await p.unroute('**/api/horde-status');
  await p.unroute('**/api/horde-models*');
  await p.unroute('**/api/horde-styles*');
}
