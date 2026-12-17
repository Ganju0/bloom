import assert from 'node:assert/strict';

const sseControllers = [];
let running = [
  {
    model: 'Qwen4-35B-EXL3',
    state: 'ready',
    cmd: '/opt/tabbyapi/llamaswap-run.sh --port 10041',
    ttl: 0,
  },
];
let unloadedModels = [];

export function pushSwapEvent(obj) {
  const chunk = new TextEncoder().encode(`event:message\ndata:${JSON.stringify(obj)}\n\n`);
  for (const c of sseControllers) {
    try {
      c.enqueue(chunk);
    } catch {}
  }
}

export function llamaSwapFetch(url, options = {}) {
  const u = String(url);
  if (u.endsWith('/v1/models')) {
    return Response.json({
      data: [
        { id: 'Qwen4-35B-EXL3', owned_by: 'llama-swap', meta: { llamaswap: { type: 'model' } } },
        { id: 'DeepSeek-V4-Q8', owned_by: 'llama-swap', meta: { llamaswap: { type: 'model' } } },
      ],
    });
  }
  if (u.endsWith('/api/events')) {
    const stream = new ReadableStream({
      start(controller) {
        sseControllers.push(controller);
        const enc = new TextEncoder();
        controller.enqueue(
          enc.encode(
            `event:message\ndata:${JSON.stringify({
              type: 'modelStatus',
              data: [
                { id: 'Qwen4-35B-EXL3', state: 'ready', name: '', description: '', unlisted: false },
                { id: 'DeepSeek-V4-Q8', state: 'stopped', name: '', description: '', unlisted: false },
              ],
            })}\n\n`,
          ),
        );
        controller.enqueue(
          enc.encode(
            `event:message\ndata:${JSON.stringify({
              type: 'logData',
              data: JSON.stringify({ data: 'INFO: exllamav3 ready on port 10041\n', source: 'upstream' }),
            })}\n\n`,
          ),
        );
        controller.enqueue(
          enc.encode(
            `event:message\ndata:${JSON.stringify({
              type: 'logData',
              data: JSON.stringify({ data: '[INFO] Request 127.0.0.1 "GET /running HTTP/1.1" 200\n', source: 'proxy' }),
            })}\n\n`,
          ),
        );
        options.signal?.addEventListener('abort', () => {
          try {
            controller.close();
          } catch {}
        });
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  }
  if (u.endsWith('/running')) return Response.json({ running });
  if (u.endsWith('/api/version')) return Response.json({ version: 'v250' });
  if (u.endsWith('/api/profiles')) return Response.json({ active: null, profiles: [] });
  if (u.endsWith('/api/metrics/activity')) {
    return Response.json({
      data: [
        {
          id: 7,
          timestamp: new Date().toISOString(),
          model: 'Qwen4-35B-EXL3',
          req_path: '/v1/chat/completions',
          resp_status_code: 200,
          duration_ms: 2150,
          tokens: { input_tokens: 1200, output_tokens: 140, prompt_per_second: 1950, tokens_per_second: 118.5 },
        },
      ],
    });
  }
  if (u.endsWith('/api/metrics/stats')) {
    return Response.json({
      total_requests: 12,
      total_output_tokens: 1840,
      prompt_histogram: { p50: 1950 },
      gen_histogram: { p50: 118.5 },
    });
  }
  if (u.includes('/upstream/') && u.endsWith('/props')) {
    return Response.json({ default_generation_settings: { n_ctx: 65536 } });
  }
  if (u.includes('/upstream/')) {
    return new Promise((resolve) => setTimeout(() => resolve(new Response('ok')), 400));
  }
  if (u.includes('/api/models/unload/')) {
    const m = decodeURIComponent(u.split('/api/models/unload/')[1]);
    unloadedModels.push(m);
    running = running.filter((r) => r.model !== m);
    pushSwapEvent({ type: 'modelStatus', data: [{ id: m, state: 'stopped' }] });
    return Response.json({ ok: true });
  }
  if (u.endsWith('/api/models/unload')) {
    unloadedModels.push('*');
    running = [];
    pushSwapEvent({
      type: 'modelStatus',
      data: [
        { id: 'Qwen4-35B-EXL3', state: 'stopped' },
        { id: 'DeepSeek-V4-Q8', state: 'stopped' },
      ],
    });
    return Response.json({ ok: true });
  }
  return Response.json({ ok: true });
}

export async function checkLlamaSwap(p, core, shot, waitForPage) {
  const conn = await core.action('connect', {
    name: 'Local Swap',
    provider: 'tabbyapi',
    url: 'http://llamaswap-browser.invalid:8888/v1',
    key: '',
  });
  await p.setViewportSize({ width: 390, height: 844 });
  const oldStar = conn.connection + ':DeepSeek-V4-Q8';
  await p.addInitScript((id) => localStorage.setItem('bloom-a.favoriteModels', JSON.stringify([id])), oldStar);
  await p.goto('http://127.0.0.1:3003/');
  await p.waitForSelector('.composer textarea');

  // 1. Default auto-follow picks the loaded llama-swap model (Qwen4-35B-EXL3) automatically,
  // and Switch model shows warm dot + star to the left of Start/Stop on one compact row!
  await p.waitForFunction(() =>
    document.querySelector('.composer textarea')?.placeholder?.includes('Qwen4-35B-EXL3'),
  );
  await p.getByRole('button', { name: 'Chat menu' }).click();
  await p.getByRole('button', { name: /Switch model/i }).click();
  await p.waitForSelector('.modelWarmDot');
  await p.waitForSelector('.modelSwitcher .modelSwapAction');
  const switcherGeom = await p.evaluate(() => {
    const row = document.querySelector('.modelSwitcher .modelEntry');
    const star = row?.querySelector('.modelStar')?.getBoundingClientRect();
    const swap = row?.querySelector('.modelSwapAction')?.getBoundingClientRect();
    const box = row?.getBoundingClientRect();
    return { rowH: box?.height, starX: star?.x, starY: star?.y, swapX: swap?.x, swapY: swap?.y };
  });
  assert.ok(switcherGeom.rowH <= 42, 'Switch model row should stay compact: ' + switcherGeom.rowH);
  assert.ok(Math.abs(switcherGeom.starY - switcherGeom.swapY) <= 4, 'Star and Start/Stop must share one row');
  assert.ok(switcherGeom.starX < switcherGeom.swapX, 'Star must sit to the left of Start/Stop');
  await shot('llamaswap-switcher-phone');
  await p.keyboard.press('Escape');

  // 2. Open Models app on phone: verify compact rows, star left of Start/Stop,
  // tapping model name opens ModelDetail (Samplers / Custom / Stats) without opening Chat!
  await p.getByRole('button', { name: 'Home' }).click();
  await p.getByRole('button', { name: 'Models', exact: true }).click();
  await p.waitForSelector('.window .modelEntry');
  // Switch an existing, explicitly configured API to automatic detection.
  await p.locator('.window .pageNames button', { hasText: 'APIs' }).tap();
  await waitForPage('APIs');
  const provider = p.getByLabel('Provider for Local Swap');
  assert.equal(await provider.inputValue(), 'tabbyapi');
  await provider.selectOption('auto');
  await p.getByText(/1 of 2 models identified/).waitFor();
  for (const width of [320, 360, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await shot('auto-api-' + width);
    assert.ok(
      await p.locator('.connection').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  }
  await p.locator('.window .pageNames button', { hasText: 'Models' }).tap();
  await waitForPage('Models');
  await p.locator('.window .modelPick', { hasText: 'DeepSeek-V4-Q8' }).tap();
  await p.locator('.modelDetailTitle small').filter({ hasText: 'OpenAI-compatible' }).waitFor();
  await p.getByRole('button', { name: 'Back to models' }).tap();
  await waitForPage('Models');
  const modelsGeom = await p.evaluate(() => {
    const row = document.querySelector('.window .modelEntry');
    const star = row?.querySelector('.modelStar')?.getBoundingClientRect();
    const swap = row?.querySelector('.modelSwapAction')?.getBoundingClientRect();
    const box = row?.getBoundingClientRect();
    return { rowH: box?.height, starX: star?.x, starY: star?.y, swapX: swap?.x, swapY: swap?.y };
  });
  assert.ok(modelsGeom.rowH <= 44, 'Models row should be compact: ' + modelsGeom.rowH);
  assert.ok(Math.abs(modelsGeom.starY - modelsGeom.swapY) <= 4, 'Models star and Start/Stop must share one row');
  assert.ok(modelsGeom.starX < modelsGeom.swapX, 'Models star must sit to the left of Start/Stop');
  await shot('models-compact-phone');
  const rows = p.locator('.window .modelEntry');
  assert.match(await rows.first().textContent(), /Qwen4-35B-EXL3/);
  assert.deepEqual(core.state().favoriteModels, [oldStar]);
  assert.equal(await rows.last().locator('.modelStar').getAttribute('aria-pressed'), 'true');
  // A separate origin has its own localStorage. It gets stars from the same SQLite server.
  const laptop = await p.context().newPage();
  await laptop.setViewportSize({ width: 1366, height: 850 });
  await laptop.goto('https://127.0.0.1:3003/');
  await laptop.getByRole('button', { name: 'Models', exact: true }).first().click();
  const synced = laptop.locator('.window .modelEntry').filter({ hasText: 'DeepSeek-V4-Q8' }).locator('.modelStar');
  await synced.waitFor();
  assert.equal(await synced.getAttribute('aria-pressed'), 'true');
  await synced.click();
  await p.waitForFunction(() => document.querySelectorAll('.window .modelStar[aria-pressed=true]').length === 0);
  await laptop.close();
  assert.deepEqual(core.state().favoriteModels, []);

  // Tap Qwen4-35B-EXL3 name -> opens Model Detail inside Models (does NOT open Chat!)
  await p.locator('.window .modelPick', { hasText: 'Qwen4-35B-EXL3' }).click();
  await p.waitForSelector('.modelDetail');
  await shot('models-detail-phone');

  // Create a custom model right from Model Detail -> Custom
  await p.locator('.modelDetail .pageNames button', { hasText: 'Custom' }).click();
  await waitForPage('Custom');
  await shot('models-new-phone');
  await p.fill('.modelDetail input[placeholder*="Custom"]', 'Qwen4 Creative');
  await p.getByRole('button', { name: 'Create custom model' }).click();
  await p.waitForFunction(() => document.querySelector('.modelDetailTitle strong')?.textContent?.includes('Qwen4 Creative'));
  const goDetail = async (label) => {
    await p.locator('.modelDetail .pageNames').getByRole('button', { name: label, exact: true }).click();
    await waitForPage(label);
  };
  await goDetail('Preset');
  await p.getByRole('textbox', { name: 'Model system prompt' }).fill('Prefer precise descriptions.');
  p.once('dialog', (dialog) => dialog.dismiss());
  await p.getByRole('button', { name: 'Back to models' }).click();
  assert.equal(await p.getByRole('textbox', { name: 'Model system prompt' }).inputValue(), 'Prefer precise descriptions.');
  p.once('dialog', (dialog) => dialog.dismiss());
  await p.getByRole('button', { name: 'Close app' }).click();
  assert.equal(await p.getByRole('textbox', { name: 'Model system prompt' }).inputValue(), 'Prefer precise descriptions.');
  await goDetail('Penalties');
  await p.getByLabel('Repeat penalty value').fill('1.14');
  await goDetail('Thinking');
  await goDetail('Extras');
  await p.locator('.modelDetail .modelNote').filter({ hasText: 'Auto · TabbyAPI' }).waitFor();
  await shot('auto-samplers');
  await goDetail('JSON');
  await p.locator('.modelDetail .requestPreview').waitFor();
  const preview = JSON.parse(await p.locator('.modelDetail .requestPreview pre').textContent());
  assert.equal(preview.repetition_penalty, 1.14);
  assert.equal(preview.repeat_penalty, undefined);
  await goDetail('Core');
  await p.getByLabel('Temperature value').fill('0.52');
  await p.locator('.modelDetailHead').getByRole('button', {name:'Save', exact:true}).click();
  await p.locator('.modelDetailHead').getByRole('button', {name:'Use', exact:true}).click();
  assert.equal(core.state().customModels[0].tuning.temperature, 0.52);
  assert.equal(core.state().customModels[0].tuning.system, 'Prefer precise descriptions.');
  for (const width of [320, 360, 768, 1280, 1920]) {
    await p.setViewportSize({width, height:width===320 ? 568 : 844});
    await p.waitForTimeout(180);
    await shot('model-editor-' + width);
    assert.ok(await p.locator('.modelDetail').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await goDetail('Preset');
  await shot('model-preset-desktop');
  await goDetail('Core');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(250);
  // A second device swaps away from the pinned preset. Both runtime sources change.
  running = [{model: 'DeepSeek-V4-Q8', state:'ready', cmd:'test',ttl:0}];
  pushSwapEvent({type:'modelStatus',data:[{id:'Qwen4-35B-EXL3',state:'stopped'},{id:'DeepSeek-V4-Q8',state:'ready'}]});
  await p.locator('.modelDetailHead button[aria-label="Start Qwen4-35B-EXL3"]').waitFor();
  assert.equal(await p.locator('.modelDetailHead .modelUseBtn').innerText(), 'Active');
  running = [{model:'Qwen4-35B-EXL3',state:'ready',cmd:'/opt/tabbyapi/llamaswap-run.sh --port 10041',ttl:0}];
  pushSwapEvent({type:'modelStatus',data:[{id:'Qwen4-35B-EXL3',state:'ready'},{id:'DeepSeek-V4-Q8',state:'stopped'}]});
  await p.locator('.modelDetailHead button[aria-label="Stop Qwen4-35B-EXL3"]').waitFor();
  await p.getByRole('button', { name: 'Back to models' }).click();
  await p.waitForSelector('.modelCustomTag');

  // Tapping Start on DeepSeek-V4-Q8 loads it and switches chat model WITHOUT closing Models
  await p.getByRole('button', { name: 'Start DeepSeek-V4-Q8' }).click();
  await p.waitForSelector('.window .modelEntry');
  await p.getByRole('button', { name: 'Close app' }).click();

  // 3. Open llama-swap app: verify Runtime (loaded model + launch cmd, no 45-model duplicate), Logs, Activity
  await p.getByRole('button', { name: 'llama-swap' }).click();
  await p.waitForSelector('.swapApp');
  await p.waitForFunction(() => document.body.innerText.includes('Warm · TabbyAPI'));
  await p.waitForFunction(() => document.querySelector('.swapCmd')?.textContent?.includes('llamaswap-run.sh'));
  await shot('llamaswap-runtime-phone');

  // Check zero horizontal overflow at narrow 320px width
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(100);
  const overflow320 = await p.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  assert.equal(overflow320, false, 'llama-swap app must not horizontally overflow at 320px');
  await p.setViewportSize({ width: 390, height: 844 });

  // Switch to Logs tab and confirm upstream + proxy logs
  await p.locator('.swapApp .pageNames button', { hasText: 'Logs' }).click();
  await waitForPage('Logs');
  await p.waitForFunction(() => document.querySelector('.swapLogView')?.textContent?.includes('exllamav3 ready'));
  await shot('llamaswap-logs-phone');

  // Switch to Activity tab and confirm request stats & history
  await p.locator('.swapApp .pageNames button', { hasText: 'Activity' }).click();
  await waitForPage('Activity');
  await p.waitForFunction(() => document.body.innerText.includes('118.5'));
  await shot('llamaswap-activity-phone');

  // 4. Return to Chat and verify slim loading strip + OOM error strip preserving draft
  await p.getByRole('button', { name: 'Close app' }).click();
  await p.getByRole('button', { name: 'Chat', exact: true }).click();
  await p.waitForSelector('.composer textarea');
  await p.fill('.composer textarea', 'Keep my unsent message safe');
  pushSwapEvent({ type: 'modelStatus', data: [{ id: 'DeepSeek-V4-Q8', state: 'starting' }] });
  await p.waitForSelector('.status.swapStrip');
  const loadingText = await p.locator('.status.swapStrip').innerText();
  assert.match(loadingText, /Loading DeepSeek-V4-Q8/);
  assert.match(loadingText, /Logs/);
  await shot('llamaswap-chat-loading');

  // Clicking Logs from the chat strip opens llama-swap directly to Logs
  await p.locator('.status.swapStrip button', { hasText: 'Logs' }).click();
  await p.waitForSelector('.swapLogView');
  await p.getByRole('button', { name: 'Close app' }).click();
  await p.getByRole('button', { name: 'Chat', exact: true }).click();

  // Simulate OOM crash during load -> verify error strip appears AND draft stays intact
  pushSwapEvent({
    type: 'logData',
    data: JSON.stringify({ data: 'RuntimeError: CUDA out of memory\n', source: 'upstream' }),
  });
  pushSwapEvent({ type: 'modelStatus', data: [{ id: 'DeepSeek-V4-Q8', state: 'stopped' }] });
  await p.waitForFunction(() =>
    document.querySelector('.status.error.swapStrip')?.textContent?.includes('CUDA out of memory'),
  );
  assert.equal(await p.locator('.composer textarea').inputValue(), 'Keep my unsent message safe');
  await shot('llamaswap-chat-oom');
  await p.getByRole('button', { name: 'Dismiss swap error' }).click();
  await p.waitForFunction(() => !document.querySelector('.status.error.swapStrip'));

  // 5. Desktop viewport: taskbar VRAM button opens llama-swap
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForSelector('nav.taskbar');
  await p.locator('nav.taskbar button[aria-label="llama-swap"]').click();
  await p.waitForSelector('.swapApp');
  await shot('llamaswap-desktop');
  assert.ok(unloadedModels.length === 0);
}
