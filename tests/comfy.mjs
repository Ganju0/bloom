import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const mockObjectInfo = {
  CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }] } } },
  EmptyLatentImage: {
    input: { required: { width: ['INT', { default: 1024, min: 256, max: 2048, step: 64 }], height: ['INT', { default: 1024, min: 256, max: 2048, step: 64 }] } },
  },
  KSampler: {
    input: {
      required: {
        seed: ['INT', { default: 0, min: 0, max: 9999999, control_after_generate: true }],
        steps: ['INT', { default: 12, min: 1, max: 50 }],
        cfg: ['FLOAT', { default: 6, min: 1, max: 20, step: 0.5 }],
        sampler_name: [['euler', 'dpmpp_2m']],
      },
    },
  },
  LoraLoaderModelOnly: {
    input: {
      required: {
        lora_name: [['darkbrush.safetensors', 'none']],
        strength_model: ['FLOAT', { default: 0.8, min: 0, max: 2, step: 0.05 }],
      },
    },
  },
  SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'Bloom' }] } } },
};

const mockWorkflow = {
  '1': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'Cherry blossoms at dusk' } },
  '2': { class_type: 'EmptyLatentImage', inputs: { width: 832, height: 1216 } },
  '3': { class_type: 'KSampler', inputs: { seed: 99, steps: 12, cfg: 6, sampler_name: 'euler', positive: ['1', 0], latent_image: ['2', 0] } },
  '4': { class_type: 'SaveImage', inputs: { images: ['3', 0], filename_prefix: 'Sakura' } },
  '5': { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'darkbrush.safetensors', strength_model: 0.8 } },
};

let comfySeq = 0;

export function comfyFetch(url, options) {
  const u = String(url);
  if (u.includes('comfy-browser.invalid')) {
    if (u.endsWith('/system_stats'))
      return Response.json({ system: { comfyui_version: '0.48.0' }, devices: [{ name: 'RTX 5090', vram_total: 32e9, vram_free: 28e9 }] });
    if (u.endsWith('/object_info')) return Response.json(mockObjectInfo);
    if (u.includes('/api/userdata?dir=workflows')) return Response.json(['sakura_t2i.json']);
    if (u.includes('/api/userdata/workflows%2Fsakura_t2i.json')) return Response.json(mockWorkflow);
    if (u.endsWith('/prompt')) return Response.json({ prompt_id: 'bpid-' + ++comfySeq });
    if (u.includes('/history/bpid-')) {
      const pid = u.split('/history/')[1];
      const images = [{ filename: 'sakura.png', subfolder: '', type: 'output' }];
      if (process.env.CHECK_OUTPUTS && pid === 'bpid-2') images.push({ filename: 'missing.png', type: 'output' });
      return Response.json({
        [pid]: {
          status: { completed: true, status_str: 'success' },
          outputs: { '4': { images } },
        },
      });
    }
    if (u.includes('/view?filename=missing.png')) return new Response(null, { status: 503 });
    if (u.includes('/view?')) return new Response(tinyPng, { headers: { 'Content-Type': 'image/png' } });
    return Response.json({ ok: true });
  }
  const body = JSON.parse(options.body);
  const hasTool = body.messages?.some((m) => m.role === 'tool');
  if (!hasTool && Array.isArray(body.tools)) {
    const tool = body.tools.find((t) => t.function.name === 'comfy_list_workflows');
    if (tool) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_list',
                  type: 'function',
                  function: { name: 'comfy_list_workflows', arguments: '{}' },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
  }
  const toolMsgs = body.messages.filter((m) => m.role === 'tool');
  if (toolMsgs.length === 1) {
    const list = JSON.parse(toolMsgs[0].content);
    const wf = list.workflows[0];
    return Response.json({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call_studio',
                type: 'function',
                function: {
                  name: 'comfy_send_to_studio',
                  arguments: JSON.stringify({ workflowId: wf.id, values: { prompt: 'Studio drafted lantern' } }),
                },
              },
              {
                id: 'call_gen',
                type: 'function',
                function: {
                  name: 'comfy_generate',
                  arguments: JSON.stringify({
                    workflowId: wf.id,
                    values: { prompt: 'Moonlit torii gate' },
                    setWallpaper: 'mobile',
                  }),
                },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    });
  }
  return Response.json({
    choices: [{ message: { content: 'Prepared your moonlit torii gate render — tap Approve & run!' }, finish_reason: 'stop' }],
  });
}

export async function checkComfy(p, core, shot, waitForPage) {
  await core.action('connect', {
    name: 'Comfy LLM',
    provider: 'compatible',
    url: 'https://llm.invalid/v1',
    key: '',
  });
  if (process.env.UI_SCALE) await p.addInitScript(uiScale =>
    localStorage.setItem('bloom-a.ui', JSON.stringify({uiScale})), Number(process.env.UI_SCALE));
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await p.locator('.phone').waitFor();

  // Open Media Studio from Recents and connect + sync ComfyUI.
  await openMobileApp(p, 'Workspace', 'Media Studio', 'tap');
  const createPage = p.getByRole('region', { name: 'Create' });
  const provider = p.getByLabel('Image generation backend');
  assert.ok(await provider.evaluate(el => !!el.closest('.window > header')), 'Provider belongs in the window title');
  for (const width of [320, 360, 390, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: 844 });
    await p.waitForTimeout(130);
    const box = await provider.boundingBox();
    const close = await p.getByRole('button', { name: 'Close Media Studio' }).boundingBox();
    assert.ok(box.x + box.width <= close.x && close.x + close.width <= width, 'Provider and Close fit at ' + width);
    if (width <= 390) assert.ok(box.height >= 44);
    await shot('comfy-setup-' + width);
  }
  await p.getByRole('button', { name: 'Gallery', exact: true }).tap();
  await waitForPage('Gallery');
  await p.getByRole('button', { name: 'Videos', exact: true }).tap();
  await p.getByText('No videos yet', { exact: true }).waitFor();
  await p.getByRole('button', { name: 'Show all media', exact: true }).tap();
  await p.getByRole('region', {name: 'Gallery'}).getByRole('button', { name: 'Create media', exact: true }).tap();
  await waitForPage('Create');
  await createPage.getByLabel('ComfyUI URL').fill('http://comfy-browser.invalid:8189');
  await createPage.getByRole('button', { name: 'Connect', exact: true }).tap();
  await createPage.getByLabel('Workflow', { exact: true }).waitFor();
  await shot('comfy-create');
  const [width, height] = await Promise.all(['Width', 'Height'].map(name => createPage.getByLabel(name, { exact: true }).boundingBox()));
  assert.ok(Math.abs(width.y - height.y) < 2);
  await p.setViewportSize({ width: 1280, height: 800 });
  await shot('comfy-desktop');
  await p.setViewportSize({ width: 390, height: 844 });

  // Verify zero horizontal overflow at 390 and 320.
  assert.equal(await p.locator('.mediaStudio').evaluate((el) => el.scrollWidth > el.clientWidth + 1), false);
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(150);
  assert.equal(await p.locator('.mediaStudio').evaluate((el) => el.scrollWidth > el.clientWidth + 1), false);
  await p.setViewportSize({ width: 390, height: 844 });

  // Run Generate from Create and check output lands in Gallery.
  await p.getByRole('button', { name: 'Generate', exact: true }).tap();
  await p.locator('.mediaPreviewGrid .mediaTile').first().waitFor();

  // A tiled desktop window should behave like a narrow phone on the same viewport.
  const previewLayout = async (name, beside) => {
    await shot(name);
    const layout = await createPage.evaluate((page) => {
      const box = (selector) => page.querySelector(selector).getBoundingClientRect();
      const form = box('.mediaFields');
      const tile = box('.mediaPreviewGrid .mediaTile');
      const bar = box('.hordeActionBar');
      const bounds = page.getBoundingClientRect();
      return {
        beside: tile.left >= form.right && tile.top < bar.top,
        below: tile.top >= bar.bottom,
        fits: page.scrollWidth <= page.clientWidth + 1 && tile.right <= bounds.right + 1,
        visible: tile.top >= bounds.top && tile.bottom <= bounds.bottom + 1,
        width: bounds.width,
      };
    });
    assert.ok(layout.fits && (beside ? layout.beside && layout.visible : layout.below),
      name + ' output placement: ' + JSON.stringify(layout));
  };
  const widthInput = createPage.getByLabel('Width', { exact: true });
  await widthInput.fill('768');
  await previewLayout('comfy-result-phone', false);
  await p.setViewportSize({ width: 1280, height: 800 });
  await previewLayout('comfy-result-desktop', true);
  await p.getByRole('button', { name: 'Tile windows' }).click();
  await p.getByRole('button', { name: '2 columns' }).click();
  await previewLayout('comfy-result-tiled', false);
  await p.getByRole('button', { name: 'Restore Media Studio' }).click();
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.getByRole('button', { name: 'Maximize Media Studio' }).click();
  await previewLayout('comfy-result-wide', true);
  await p.getByRole('button', { name: 'Gallery', exact: true }).click();
  await waitForPage('Gallery');
  const galleryItem = p.locator('.mediaMasonry .mediaTile').first();
  await galleryItem.waitFor();
  await shot('comfy-gallery-wide');
  assert.ok((await galleryItem.boundingBox()).width < 300, 'Wide Gallery should keep thumbnail-sized columns');
  await p.getByRole('button', { name: 'Queue', exact: true }).click();
  await waitForPage('Queue');
  const queueTile = p.getByRole('region', { name: 'Queue' }).locator('.mediaTile').first();
  await queueTile.waitFor();
  await shot('comfy-queue');
  await provider.selectOption('horde');
  await p.getByText('No AI Horde jobs yet', { exact: true }).waitFor();
  await provider.selectOption('comfy');
  await queueTile.waitFor();
  assert.ok((await queueTile.boundingBox()).width < 240, 'Queue output should leave room for more jobs');
  await p.getByRole('button', { name: 'Create', exact: true }).click();
  await waitForPage('Create');
  assert.equal(await widthInput.inputValue(), '768');
  await p.getByRole('button', { name: 'Restore Media Studio' }).click();
  await p.setViewportSize({ width: 390, height: 844 });

  await p.getByRole('button', { name: 'Gallery', exact: true }).tap();
  await waitForPage('Gallery');
  await p.locator('.mediaMasonry .mediaTile').first().waitFor();
  const suffix = await p.evaluate(async () => {
    const source = document.querySelector('.mediaMasonry .mediaTile img').src.replace(/&thumb=1$/, '');
    const response = await fetch(source, { headers: { Range: 'bytes=-4' } });
    return [response.status, ...new Uint8Array(await response.arrayBuffer())];
  });
  assert.deepEqual(suffix, [206, ...tinyPng.subarray(-4)]);
  await shot('comfy-gallery');

  // Open Workflows -> Edit UI and verify visual node mapper renders cleanly, plus Stability Matrix sync & trigger pills.
  const smDir = mkdtempSync(join(tmpdir(), 'bloom-sm-ui-'));
  try {
    mkdirSync(join(smDir, 'Workflows'), { recursive: true });
    mkdirSync(join(smDir, 'Models', 'Lora'), { recursive: true });
    writeFileSync(
      join(smDir, 'settings.json'),
      JSON.stringify({
        InstalledPackages: [
          { Id: 'sm-c', DisplayName: 'ComfyUI', PackageName: 'ComfyUI', Version: { InstalledReleaseVersion: 'v0.47.0' }, LibraryPath: 'Packages/ComfyUI' },
        ],
      }),
    );
    writeFileSync(join(smDir, 'Workflows', 'sm_sketch.json'), JSON.stringify(mockWorkflow));
    writeFileSync(join(smDir, 'Models', 'Lora', 'darkbrush.safetensors'), 'fake');
    writeFileSync(
      join(smDir, 'Models', 'Lora', 'darkbrush.cm-info.json'),
      JSON.stringify({ ModelName: 'Dark Brush', BaseModel: 'SDXL 1.0', TrainedWords: ['darkbrush ink'] }),
    );
    await p.getByRole('button', { name: 'Workflows', exact: true }).tap();
    await waitForPage('Workflows');
    const wfPage = p.getByRole('region', { name: 'Workflows' });
    const setup = wfPage.locator('.mediaConnectionSettings');
    assert.equal(await setup.evaluate(el => el.open), false);
    await setup.locator('summary').first().tap();
    await wfPage.getByLabel('Stability Matrix Data folder').fill(smDir);
    await wfPage.getByRole('button', { name: 'Connect & sync' }).tap();
    await wfPage.getByText(/1 models|1 workflows/).first().waitFor();
    await setup.locator('summary').first().tap();
    await shot('workflow-list');
    await wfPage.getByRole('button', { name: 'Use Sm Sketch in Create' }).tap();
    await waitForPage('Create');
    assert.match(await createPage.getByLabel('Workflow', { exact: true }).locator('option:checked').innerText(), /Sm Sketch/);
    await p.getByRole('button', { name: 'Workflows', exact: true }).tap();
    await waitForPage('Workflows');
    await wfPage.getByRole('button', { name: 'Edit UI' }).first().tap();
    await p.getByText(/Mapped controls/).waitFor();
    await shot('comfy-mapper');
    const mapper = p.getByRole('dialog', {name: 'Edit workflow UI'});
    const dismiss = mapper.getByRole('button', {name: 'Dismiss'});
    const name = mapper.getByLabel('Workflow name');
    await name.fill('Harbor sketch');
    p.once('dialog', popup => popup.dismiss());
    await dismiss.tap();
    assert.equal(await name.inputValue(), 'Harbor sketch');
    p.once('dialog', popup => popup.accept());
    await dismiss.tap();
    await mapper.waitFor({state: 'detached'});
    await waitForPage('Workflows');
  } finally {
    rmSync(smDir, { recursive: true, force: true });
  }
  await p.getByRole('button', { name: 'Close app', exact: true }).tap();

  // Verify ComfyUI tools start ON by default for Sakura in Settings -> Apps, then toggle Ask before running.
  await openMobileApp(p, 'System tools', 'Settings', 'tap');
  assert.equal(
    await p.getByRole('switch', { name: 'ComfyUI tools' }).getAttribute('aria-checked'),
    'true',
  );
  await p.getByRole('switch', { name: 'Ask before running' }).tap();

  // Ask Sakura in Chat -> inline Studio draft card + approval card appear -> Approve & run -> inline image renders & wallpaper set -> Open in Media Studio pre-fills prompt!
  await p.getByRole('button', { name: 'Chat', exact: true }).tap();
  await p.locator('.composer textarea').fill('Draw a moonlit torii gate');
  await p.getByRole('button', { name: 'Send', exact: true }).tap();
  await p.getByRole('button', { name: 'Open in Media Studio' }).waitFor();
  await p.getByRole('button', { name: 'Approve & run' }).waitFor();
  await p.getByText(/also changes.*wallpaper/i).waitFor();
  await shot('comfy-chat-approve');
  await p.getByRole('button', { name: 'Approve & run' }).tap();
  await p.locator('.chatMediaItem img').waitFor();
  if (process.env.CHECK_OUTPUTS) {
    const notice = '1 output saved in Gallery';
    const card = p.locator('.chatMediaJob').filter({ hasText: notice });
    await card.getByRole('alert').filter({ hasText: '503' }).waitFor();
    assert.equal(core.state().wallpapers.length, 0);
    for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
      await p.setViewportSize({ width, height });
      await card.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await card.getByText(notice).waitFor();
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await shot('outputs-chat-' + width);
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await p.getByRole('button', { name: 'Open in Media Studio' }).tap();
    await p.getByRole('button', { name: 'Queue', exact: true }).tap();
    await waitForPage('Queue');
    const row = p.locator('.memoryItem').filter({ hasText: notice });
    await row.getByRole('alert').filter({ hasText: '503' }).waitFor();
    assert.doesNotMatch(await row.innerText(), /Also changes/);
    for (const [width, height] of [[1280, 800], [390, 844], [320, 568]]) {
      await p.setViewportSize({ width, height });
      await waitForPage('Queue');
      await row.scrollIntoViewIfNeeded();
      assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await shot('outputs-queue-' + width);
    }
    await row.locator('.mediaTile').tap();
    await p.getByRole('link', { name: 'Download', exact: true }).waitFor();
    return;
  }
  assert.ok(core.state().wallpapers.some((w) => w.view === 'mobile'));
  await shot('comfy-chat-done');

  await p.getByRole('button', { name: 'Open in Media Studio' }).tap();
  await p.getByText(/Draft sent from Sakura/).waitFor();
  assert.equal(
    await p.getByRole('region', { name: 'Create' }).getByLabel('Prompt').inputValue(),
    'Studio drafted lantern',
  );
}
