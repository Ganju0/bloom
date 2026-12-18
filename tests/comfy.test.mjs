import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { compileWorkflow, autoMapWorkflow, validateBindings, applyWorkflowValues } from '../server/comfy.mjs';

const sampleObjectInfo = {
  CLIPTextEncode: {
    input: { required: { text: ['STRING', { multiline: true }], clip: ['CLIP'] } },
  },
  KSampler: {
    input: {
      required: {
        model: ['MODEL'],
        seed: ['INT', { default: 0, min: 0, max: 999999999, control_after_generate: true }],
        steps: ['INT', { default: 20, min: 1, max: 100 }],
        cfg: ['FLOAT', { default: 7, min: 0, max: 30, step: 0.5 }],
        sampler_name: [['euler', 'dpmpp_2m']],
        scheduler: [['normal', 'karras']],
        positive: ['CONDITIONING'],
        negative: ['CONDITIONING'],
        latent_image: ['LATENT'],
        denoise: ['FLOAT', { default: 1, min: 0, max: 1, step: 0.05 }],
      },
    },
  },
  EmptyLatentImage: {
    input: {
      required: {
        width: ['INT', { default: 1024, min: 64, max: 2048, step: 8 }],
        height: ['INT', { default: 1024, min: 64, max: 2048, step: 8 }],
        batch_size: ['INT', { default: 1, min: 1, max: 4 }],
      },
    },
  },
  LoadImage: {
    input: { required: { image: [['example.png', 'portrait.png']] } },
  },
  SaveImage: {
    input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'Bloom' }] } },
  },
  SaveVideo: {
    input: { required: { video: ['VIDEO'], filename_prefix: ['STRING', { default: 'BloomVid' }] } },
  },
  LoraLoaderModelOnly: {
    input: {
      required: {
        model: ['MODEL'],
        lora_name: [['none', 'sketch.safetensors']],
        strength_model: ['FLOAT', { default: 0.8, min: 0, max: 2, step: 0.05 }],
      },
    },
  },
};

const subgraphUiWorkflow = {
  id: 'wf-sub',
  nodes: [
    { id: 1, type: 'LoadImage', mode: 0, inputs: [], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }], widgets_values: ['example.png', 'image'] },
    { id: 2, type: 'Reroute', mode: 4, inputs: [{ name: '', type: 'IMAGE', link: 1 }], outputs: [{ name: '', type: 'IMAGE', links: [2] }] },
    {
      id: 3,
      type: 'sub-uuid-1',
      mode: 0,
      inputs: [{ name: 'img_in', type: 'IMAGE', link: 2 }],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [3] }],
      widgets_values: ['A lantern in rain', 42, 'randomize', 0.75],
    },
    { id: 4, type: 'SaveImage', mode: 0, inputs: [{ name: 'images', type: 'IMAGE', link: 3 }], outputs: [], widgets_values: ['Out'] },
    { id: 5, type: 'MarkdownNote', title: 'Tips', mode: 0, widgets_values: ['Use trigger word: lantern'] },
  ],
  links: [
    [1, 1, 0, 2, 0, 'IMAGE'],
    [2, 2, 0, 3, 0, 'IMAGE'],
    [3, 3, 0, 4, 0, 'IMAGE'],
  ],
  definitions: {
    subgraphs: [
      {
        id: 'sub-uuid-1',
        name: 'Mini Gen',
        inputNode: { id: -10 },
        outputNode: { id: -20 },
        inputs: [
          { name: 'img_in', type: 'IMAGE', linkIds: [10] },
          { name: 'prompt', label: 'prompt', type: 'STRING', linkIds: [11] },
          { name: 'seed', label: 'seed', type: 'INT', linkIds: [12] },
          { name: 'strength_model', label: 'lora_strength', type: 'FLOAT', linkIds: [13] },
        ],
        outputs: [{ name: 'IMAGE', type: 'IMAGE', linkIds: [14] }],
        nodes: [
          { id: 10, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', type: 'STRING', link: 11 }], widgets_values: ['default'] },
          { id: 11, type: 'LoraLoaderModelOnly', mode: 0, inputs: [{ name: 'strength_model', type: 'FLOAT', link: 13 }], widgets_values: ['sketch.safetensors', 0.5] },
          { id: 12, type: 'KSampler', mode: 0, inputs: [{ name: 'seed', type: 'INT', link: 12 }], outputs: [{ name: 'LATENT', type: 'IMAGE', links: [14] }], widgets_values: [1, 'fixed', 16, 6.5, 'euler', 'normal', 1] },
        ],
        links: [
          { id: 11, origin_id: -10, origin_slot: 1, target_id: 10, target_slot: 0, type: 'STRING' },
          { id: 12, origin_id: -10, origin_slot: 2, target_id: 12, target_slot: 0, type: 'INT' },
          { id: 13, origin_id: -10, origin_slot: 3, target_id: 11, target_slot: 0, type: 'FLOAT' },
          { id: 14, origin_id: 12, origin_slot: 0, target_id: -20, target_slot: 0, type: 'IMAGE' },
        ],
      },
    ],
  },
};

const apiWorkflow = {
  '1': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'Sunset meadow' } },
  '2': { class_type: 'CLIPTextEncode', _meta: { title: 'Negative Prompt' }, inputs: { text: 'blurry' } },
  '3': { class_type: 'EmptyLatentImage', inputs: { width: 832, height: 1216, batch_size: 1 } },
  '4': {
    class_type: 'KSampler',
    inputs: { seed: 123, steps: 20, cfg: 7, sampler_name: 'euler', scheduler: 'karras', denoise: 1, positive: ['1', 0], negative: ['2', 0], latent_image: ['3', 0] },
  },
  '5': { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: 'Bloom' } },
};

const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function waitFor(fn, timeout = 3000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw Error('Timed out waiting for condition.');
}

test('ComfyUI Studio keeps room media private, traverses the full Gallery, and cancels late prompt IDs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-comfy-isolation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let releasePrompt;
  let submitted;
  const promptStarted = new Promise((resolve) => (submitted = resolve));
  const promptGate = new Promise((resolve) => (releasePrompt = resolve));
  const calls = [];
  const core = createCore(join(dir, 'bloom.db'), {
    directory: dir,
    fetcher: async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('comfy.invalid')) {
        if (u.endsWith('/system_stats')) return Response.json({ system: {}, devices: [] });
        if (u.endsWith('/object_info')) return Response.json({});
        if (u.endsWith('/prompt')) {
          calls.push(['prompt', JSON.parse(opts.body)]);
          submitted();
          await promptGate;
          return Response.json({ prompt_id: 'late-prompt-id' });
        }
        if (u.endsWith('/interrupt')) { calls.push(['interrupt', JSON.parse(opts.body)]); return Response.json({}); }
        if (u.endsWith('/queue')) { calls.push(['queue', JSON.parse(opts.body)]); return Response.json({}); }
        return Response.json({});
      }
      throw Error('Unexpected external request ' + u);
    },
  });
  t.after(() => core.close());
  await core.action('comfyConfig', { url: 'http://comfy.invalid:8189' });
  const { workflow } = await core.action('comfyImport', {
    name: 'Cancel test',
    workflowJson: JSON.stringify({ '1': { class_type: 'CLIPTextEncode', inputs: { text: 'hello' } } }),
  });
  const roomA = core.state().rooms[0].id;
  const { room: roomB } = await core.action('room', { name: 'Private room' });
  const asset = core.uploadMedia(roomB, 'private.png', tinyPng, 'image/png');
  const { workflow: imageWorkflow } = await core.action('comfyImport', {
    name: 'Image flow',
    workflowJson: JSON.stringify({
      '1': { class_type: 'LoadImage', _meta: { title: 'Input image' }, inputs: { image: '' } },
      '2': { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'Bloom' } },
    }),
  });
  const imageJob = await core.action('comfyRun', {
    room: roomA,
    workflowId: imageWorkflow.id,
    values: { image: 'media:' + asset.id },
  });
  await waitFor(() => core.state().comfy.jobs.find((j) => j.id === imageJob.job.id)?.status === 'failed');
  assert.match(core.state().comfy.jobs.find((j) => j.id === imageJob.job.id).error, /Share this image/);
  assert.equal(calls.filter(([kind]) => kind === 'prompt').length, 0, 'private input is rejected before prompt submission');

  const pageIds = [];
  let before = '';
  for (let i = 0; i < 6; i++) {
    const page = core.gallery({ room: roomA, before });
    pageIds.push(...page.items.map((m) => m.id));
    if (!page.next) break;
    before = page.next;
  }
  for (let i = 0; i < 205; i++) core.uploadMedia(roomA, 'asset-' + i + '.png', tinyPng, 'image/png');
  const createdTimes = core.state().media.map((m) => m.createdAt);
  assert.ok(new Set(createdTimes).size < 205, 'fixture creates tied timestamps to exercise the cursor tie-breaker');
  before = '';
  pageIds.length = 0;
  for (let i = 0; i < 6; i++) {
    const page = core.gallery({ room: roomA, before });
    pageIds.push(...page.items.map((m) => m.id));
    if (!page.next) break;
    before = page.next;
  }
  assert.equal(pageIds.length, 205);
  assert.equal(new Set(pageIds).size, 205, 'equal timestamps paginate without omissions or duplicates');
  assert.ok(!pageIds.includes(asset.id), 'private media does not appear in another room gallery');

  const { job } = await core.action('comfyRun', { room: roomA, workflowId: workflow.id, values: { prompt: 'stop me' } });
  await promptStarted;
  const stopping = core.action('comfyStop', { id: job.id });
  releasePrompt();
  await stopping;
  await waitFor(() => core.state().comfy.jobs.find((j) => j.id === job.id)?.status === 'stopped');
  assert.ok(calls.some(([kind, body]) => kind === 'interrupt' && body.prompt_id === 'late-prompt-id'));
  assert.ok(calls.some(([kind, body]) => kind === 'queue' && body.delete.includes('late-prompt-id')));
});

test('compiles UI graphs with subgraphs, bypassed nodes, control_after_generate, and auto-maps bindings', () => {
  const compiled = compileWorkflow(subgraphUiWorkflow, sampleObjectInfo);
  assert.equal(compiled.format, 'ui');
  assert.equal(compiled.kind, 'image');
  assert.equal(compiled.notes.length, 1);
  assert.match(compiled.notes[0].text, /lantern/);
  assert.equal(compiled.api['3:10'].inputs.text, 'A lantern in rain');
  assert.equal(compiled.api['3:12'].inputs.seed, 42);
  assert.equal(compiled.api['3:12'].inputs.steps, 16);
  assert.equal(compiled.api['3:11'].inputs.strength_model, 0.75);
  assert.deepEqual(compiled.api['4'].inputs.images, ['3:12', 0]);

  const bindings = validateBindings(autoMapWorkflow(compiled, sampleObjectInfo), compiled.api, sampleObjectInfo);
  assert.ok(bindings.some((b) => b.slot === 'prompt' && b.nodeId === '3:10'));
  assert.ok(bindings.some((b) => b.slot === 'image' && b.nodeId === '1'));
  assert.ok(bindings.some((b) => b.slot === 'seed' && b.nodeId === '3:12'));
  assert.ok(bindings.some((b) => b.nodeId === '3:11' && b.input === 'strength_model'));

  const { prompt, applied } = applyWorkflowValues(
    compiled.api,
    bindings,
    { prompt: 'Neon alley', seed: -1 },
    { '3:11.strength_model': 1.2 },
  );
  assert.equal(prompt['3:10'].inputs.text, 'Neon alley');
  assert.equal(prompt['3:11'].inputs.strength_model, 1.2);
  assert.ok(Number.isSafeInteger(prompt['3:12'].inputs.seed) && prompt['3:12'].inputs.seed >= 0);
  assert.equal(applied.prompt, 'Neon alley');
});

test('syncs workflows, executes ComfyUI jobs with input uploads & AI tools, and honors approval & permissions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-comfy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const uploadedImages = [];
  const submittedPrompts = [];
  let llmStep = 0;

  const core = createCore(join(dir, 'bloom.db'), {
    directory: dir,
    fetcher: async (url, opts) => {
      const u = String(url);
      // Mock ComfyUI server
      if (u.includes('comfy.invalid')) {
        if (u.endsWith('/system_stats'))
          return Response.json({ system: { comfyui_version: '0.48.0' }, devices: [{ name: 'RTX 5090', vram_total: 32e9, vram_free: 28e9 }] });
        if (u.endsWith('/object_info')) return Response.json(sampleObjectInfo);
        if (u.includes('/api/userdata?dir=workflows')) return Response.json(['mini_sub.json']);
        if (u.includes('/api/userdata/workflows%2Fmini_sub.json')) return Response.json(subgraphUiWorkflow);
        if (u.endsWith('/upload/image')) {
          uploadedImages.push(true);
          return Response.json({ name: 'uploaded_ref.png', subfolder: '' });
        }
        if (u.endsWith('/prompt')) {
          const body = JSON.parse(opts.body);
          submittedPrompts.push(body.prompt);
          return Response.json({ prompt_id: 'pid-' + submittedPrompts.length });
        }
        if (u.includes('/history/pid-')) {
          const pid = u.split('/history/')[1];
          return Response.json({
            [pid]: {
              status: { completed: true, status_str: 'success' },
              outputs: { '4': { images: [{ filename: 'gen.png', subfolder: '', type: 'output' }] } },
            },
          });
        }
        if (u.includes('/view?')) return new Response(tinyPng, { headers: { 'Content-Type': 'image/png' } });
        if (u.endsWith('/interrupt') || u.endsWith('/queue')) return Response.json({ ok: true });
      }
      // Mock LLM server
      if (u.endsWith('/models')) return Response.json({ data: [{ id: 'tool-llm' }] });
      if (u.endsWith('/props') || u.endsWith('/api/ps')) return new Response(null, { status: 404 });
      const body = JSON.parse(opts.body);
      llmStep++;
      if (llmStep === 1) {
        assert.ok(body.tools.some((tool) => tool.function.name === 'comfy_import_workflow'));
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_imp',
                    type: 'function',
                    function: {
                      name: 'comfy_import_workflow',
                      arguments: JSON.stringify({ name: 'Sunset API', workflowJson: JSON.stringify(apiWorkflow) }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        });
      }
      if (llmStep === 2) {
        const imported = JSON.parse(body.messages.at(-1).content);
        assert.equal(imported.imported, true);
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_cfg',
                    type: 'function',
                    function: {
                      name: 'comfy_configure_ui',
                      arguments: JSON.stringify({
                        workflowId: imported.workflowId,
                        bindings: [
                          { key: 'prompt', label: 'Scene prompt', slot: 'prompt', nodeId: '1', input: 'text', type: 'textarea', section: 'main' },
                          { key: 'width', label: 'Width', slot: 'width', nodeId: '3', input: 'width', type: 'number', section: 'main' },
                          { key: 'cfg', label: 'Guidance', slot: 'cfg', nodeId: '4', input: 'cfg', type: 'slider', section: 'main' },
                        ],
                        presets: [{ name: 'Portrait', values: { width: 768, cfg: 5.5 } }],
                      }),
                    },
                  },
                  {
                    id: 'call_gen',
                    type: 'function',
                    function: {
                      name: 'comfy_generate',
                      arguments: JSON.stringify({
                        workflowId: imported.workflowId,
                        preset: 'Portrait',
                        values: { prompt: 'Misty mountain shrine' },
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
        choices: [{ message: { content: 'I imported Sunset API, configured the UI, and queued your shrine image.' }, finish_reason: 'stop' }],
      });
    },
  });
  t.after(() => core.close());

  const room = core.state().rooms[0];
  const chat = core.state().chats.find((c) => c.room === room.id);

  // Configure & sync ComfyUI
  const cfg = await core.action('comfyConfig', { url: 'http://comfy.invalid:8189' });
  assert.equal(cfg.url, 'http://comfy.invalid:8189');
  const sync = await core.action('comfySync', {});
  assert.equal(sync.count, 1);
  const syncedWf = core.state().comfy.workflows[0];
  assert.equal(syncedWf.name, 'Mini Sub');

  // Upload a gallery image and run synced workflow using media:<id> input
  const uploaded = core.uploadMedia(room.id, 'ref.png', tinyPng, 'image/png');
  const run1 = await core.action('comfyRun', {
    room: room.id,
    workflowId: syncedWf.id,
    values: { prompt: 'Rainy cafe', image: 'media:' + uploaded.id, seed: 77 },
  });
  await waitFor(() => core.state().comfy.jobs.find((j) => j.id === run1.job.id)?.status === 'done');
  assert.equal(uploadedImages.length, 1);
  assert.equal(submittedPrompts[0]['1'].inputs.image, 'uploaded_ref.png');
  assert.equal(submittedPrompts[0]['3:10'].inputs.text, 'Rainy cafe');

  // Re-syncing preserves custom bindings on the synced workflow
  await core.action('comfyConfigure', {
    id: syncedWf.id,
    bindings: [
      { key: 'prompt', label: 'Custom Prompt Label', slot: 'prompt', nodeId: '3:10', input: 'text', type: 'textarea', section: 'main' },
    ],
  });
  await core.action('comfySync', {});
  const afterResync = core.state().comfy.workflows.find((w) => w.id === syncedWf.id);
  assert.equal(afterResync.bindings[0].label, 'Custom Prompt Label');

  // Enable ComfyUI tools with Ask before running = true for Sakura, then let LLM import, configure UI & propose a run.
  await core.action('comfyGrant', { room: room.id, enabled: true, confirm: true });
  const conn = await core.action('connect', {
    name: 'LLM',
    provider: 'compatible',
    url: 'https://llm.invalid/v1',
    key: '',
  });
  const gen = await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Import this workflow, map it, and draw a mountain shrine.',
    profile: {
      connection: conn.connection,
      provider: 'compatible',
      model: 'tool-llm',
      context: 16384,
      reserve: 512,
      params: {},
    },
  });
  await waitFor(() => !core.state().jobs.some((j) => j.chat === chat.id && j.status === 'running'));

  // Verify AI imported & configured Sunset API with custom binding & preset
  const sunset = core.state().comfy.workflows.find((w) => w.name === 'Sunset API');
  assert.ok(sunset);
  assert.equal(sunset.bindings[0].label, 'Scene prompt');
  assert.equal(sunset.presets[0].name, 'Portrait');

  // Verify Inspect recorded comfyCalls
  const inspected = await core.action('inspect', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    job: gen.job,
  });
  assert.equal(inspected.comfyCalls.length, 3);
  assert.equal(inspected.comfyCalls[2].summary, 'Waiting for approval');

  // Job is awaiting approval; approving it runs ComfyUI and attaches media to the chat turn
  const pendingJob = core.thread(chat.id).comfyJobs.find((j) => j.status === 'awaiting_approval');
  assert.ok(pendingJob);
  assert.equal(core.thread(chat.id).recentActions[0].status,'awaiting_approval');
  assert.doesNotMatch(JSON.stringify(core.thread(chat.id).recentActions),/shrine|sunset|portrait/i);
  await core.action('comfyApprove', { id: pendingJob.id });
  await waitFor(() => core.state().comfy.jobs.find((j) => j.id === pendingJob.id)?.status === 'done');
  const finished = core.thread(chat.id).comfyJobs.find((j) => j.id === pendingJob.id);
  assert.equal(finished.mediaIds.length, 1);
  assert.equal(core.thread(chat.id).recentActions[0].status,'done');
  assert.equal(submittedPrompts.at(-1)['1'].inputs.text, 'Misty mountain shrine');
  assert.equal(submittedPrompts.at(-1)['3'].inputs.width, 768);
  assert.equal(submittedPrompts.at(-1)['4'].inputs.cfg, 5.5);

  // Use generated image as wallpaper, share globally, and verify chat deletion preserves gallery assets
  await core.action('mediaUseWallpaper', { id: finished.mediaIds[0], room: room.id, view: 'mobile' });
  await core.action('mediaShare', { id: finished.mediaIds[0], shared: true });
  assert.equal(core.state().media.find((m) => m.id === finished.mediaIds[0]).sharedGlobal, true);
  await core.action('deleteChat', { chat: chat.id });
  assert.ok(core.state().media.some((m) => m.id === finished.mediaIds[0]));
});

test('scans Stability Matrix Data folder, syncs workflows, reads Civitai metadata and serves comfy_list_models', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-sm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const smRoot = join(dir, 'StabilityMatrix');
  const smData = join(smRoot, 'Data');
  mkdirSync(join(smData, 'Workflows'), { recursive: true });
  mkdirSync(join(smData, 'Packages', 'ComfyUI', 'user', 'default', 'workflows'), { recursive: true });
  mkdirSync(join(smData, 'Models', 'Lora'), { recursive: true });
  mkdirSync(join(smData, 'Models', 'DiffusionModels'), { recursive: true });

  writeFileSync(
    join(smData, 'settings.json'),
    JSON.stringify({
      InstalledPackages: [
        {
          Id: 'pkg-1',
          DisplayName: 'ComfyUI',
          PackageName: 'ComfyUI',
          Version: { InstalledReleaseVersion: 'v0.47.0' },
          LibraryPath: 'Packages/ComfyUI',
          LaunchCommand: 'main.py --port 8189',
        },
      ],
    }),
  );
  writeFileSync(join(smData, 'Workflows', 'kroma_api.json'), JSON.stringify(apiWorkflow));
  writeFileSync(join(smData, 'Models', 'Lora', 'darkbrush.safetensors'), 'fake');
  writeFileSync(
    join(smData, 'Models', 'Lora', 'darkbrush.cm-info.json'),
    JSON.stringify({
      ModelName: 'Dark Brush Sketch',
      BaseModel: 'SDXL 1.0',
      TrainedWords: ['darkbrush style, muted ink', 'sketch lines'],
      PreferredWeight: 0.75,
      Tags: ['sketch', 'ink'],
    }),
  );
  writeFileSync(join(smData, 'Models', 'DiffusionModels', 'kroma.safetensors'), 'fake');

  let step = 0;
  const core = createCore(join(dir, 'bloom.db'), {
    directory: dir,
    fetcher: async (url, opts) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'sm-llm' }] });
      if (String(url).endsWith('/props') || String(url).endsWith('/api/ps')) return new Response(null, { status: 404 });
      const body = JSON.parse(opts.body);
      step++;
      if (step === 1) {
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_models',
                    type: 'function',
                    function: { name: 'comfy_list_models', arguments: JSON.stringify({ query: 'darkbrush' }) },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        });
      }
      const toolResult = JSON.parse(body.messages.at(-1).content);
      assert.equal(toolResult.count, 1);
      assert.equal(toolResult.models[0].displayName, 'Dark Brush Sketch');
      assert.deepEqual(toolResult.models[0].trainedWords, ['darkbrush style', 'muted ink', 'sketch lines']);
      assert.equal(toolResult.models[0].defaultWeight, 0.75);
      return Response.json({
        choices: [{ message: { content: 'Found Dark Brush Sketch (triggers: darkbrush style, muted ink).' }, finish_reason: 'stop' }],
      });
    },
  });
  t.after(() => core.close());

  // Configure via parent folder (auto-resolves nested Data/)
  const cfg = await core.action('smConfig', { path: smRoot });
  assert.equal(cfg.stabilityMatrix.packages[0].port, 8189);
  assert.equal(cfg.stabilityMatrix.models.length, 2);

  // Sync workflows from Stability Matrix
  const synced = await core.action('smSyncWorkflows', {});
  assert.equal(synced.count, 1);
  assert.equal(core.state().comfy.workflows[0].source, 'stability-matrix');

  // Verify AI can query Stability Matrix models & trigger words via comfy_list_models WITHOUT manually enabling comfyGrant (enabled by default!)
  const room = core.state().rooms[0];
  assert.equal(room.comfy.enabled, true);
  assert.equal(room.comfy.confirm, false);
  const chat = core.state().chats.find((c) => c.room === room.id);
  const conn = await core.action('connect', {
    name: 'LLM',
    provider: 'compatible',
    url: 'https://llm.invalid/v1',
    key: '',
  });
  await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Check my darkbrush LoRA trigger words.',
    profile: {
      connection: conn.connection,
      provider: 'compatible',
      model: 'sm-llm',
      context: 16384,
      reserve: 512,
      params: {},
    },
  });
  await waitFor(() => !core.state().jobs.some((j) => j.chat === chat.id && j.status === 'running'));
  assert.match(core.thread(chat.id).turns.at(-1).content, /Dark Brush Sketch/);
});

test('AI can send prompts to Media Studio, autonomously generate and auto-set/reset room wallpaper', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-comfy-wp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let step = 0;
  let pidSeq = 0;
  const core = createCore(join(dir, 'bloom.db'), {
    directory: dir,
    fetcher: async (url, opts) => {
      const u = String(url);
      if (u.includes('comfy.invalid')) {
        if (u.endsWith('/system_stats'))
          return Response.json({ system: { comfyui_version: '0.48.0' }, devices: [] });
        if (u.endsWith('/object_info')) return Response.json(sampleObjectInfo);
        if (u.endsWith('/prompt')) return Response.json({ prompt_id: 'wpid-' + ++pidSeq });
        if (u.includes('/history/wpid-')) {
          const pid = u.split('/history/')[1];
          return Response.json({
            [pid]: {
              status: { completed: true, status_str: 'success' },
              outputs: { '5': { images: [{ filename: 'bg.png', subfolder: '', type: 'output' }] } },
            },
          });
        }
        if (u.includes('/view?')) return new Response(tinyPng, { headers: { 'Content-Type': 'image/png' } });
        return Response.json({ ok: true });
      }
      if (u.endsWith('/models')) return Response.json({ data: [{ id: 'wp-llm' }] });
      if (u.endsWith('/props') || u.endsWith('/api/ps')) return new Response(null, { status: 404 });
      const body = JSON.parse(opts.body);
      step++;
      const wfId = core.state().comfy.workflows[0].id;
      if (step === 1) {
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
                      arguments: JSON.stringify({
                        workflowId: wfId,
                        values: { prompt: 'Autumn shrine courtyard' },
                        openStudio: true,
                      }),
                    },
                  },
                  {
                    id: 'call_gen_wp',
                    type: 'function',
                    function: {
                      name: 'comfy_generate',
                      arguments: JSON.stringify({
                        workflowId: wfId,
                        values: { prompt: 'Rainy neon alley wallpaper' },
                        setWallpaper: 'both',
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
      if (step === 2) {
        const results = body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
        assert.equal(results[0].sent, true);
        assert.equal(results[1].status, 'running');
        assert.equal(results[1].setWallpaper, 'both');
        return Response.json({
          choices: [{ message: { content: 'Sent your draft to Media Studio and generating your new wallpaper.' }, finish_reason: 'stop' }],
        });
      }
      if (step === 3) {
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_list_m',
                    type: 'function',
                    function: { name: 'comfy_list_media', arguments: '{}' },
                  },
                  {
                    id: 'call_reset_wp',
                    type: 'function',
                    function: { name: 'comfy_set_wallpaper', arguments: JSON.stringify({ reset: true, view: 'both' }) },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        });
      }
      const results = body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
      assert.equal(results[0].count, 1);
      assert.equal(results[1].reset, true);
      return Response.json({
        choices: [{ message: { content: 'Wallpaper reset to default.' }, finish_reason: 'stop' }],
      });
    },
  });
  t.after(() => core.close());

  await core.action('comfyConfig', { url: 'http://comfy.invalid:8189' });
  await core.action('comfyImport', { name: 'Wallpaper Flow', workflowJson: JSON.stringify(apiWorkflow) });
  const room = core.state().rooms[0];
  const chat = core.state().chats.find((c) => c.room === room.id);
  const conn = await core.action('connect', {
    name: 'LLM',
    provider: 'compatible',
    url: 'https://llm.invalid/v1',
    key: '',
  });
  const profile = {
    connection: conn.connection,
    provider: 'compatible',
    model: 'wp-llm',
    context: 16384,
    reserve: 512,
    params: {},
  };

  // Turn 1: AI sends draft to Media Studio AND generates + auto-sets both wallpapers (no manual grant needed!).
  await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Send a shrine draft to Media Studio and make me a neon alley wallpaper.',
    profile,
  });
  await waitFor(() => !core.state().jobs.some((j) => j.chat === chat.id && j.status === 'running'));
  await waitFor(() =>
    core.state().comfy.jobs.some((j) => j.status === 'done' && j.promptText === 'Rainy neon alley wallpaper'),
  );
  await core.action('comfyClearDraft', {room: room.id, id: 'older-draft'});
  const latest = core.state().comfy.studioDrafts[room.id];
  assert.equal(latest.promptText, 'Autumn shrine courtyard');
  await core.action('comfyClearDraft', {room: room.id, id: latest.id});
  assert.equal(core.state().comfy.studioDrafts[room.id], undefined);
  assert.ok(core.thread(chat.id).comfyJobs.some((j) => j.status === 'studio_draft'));
  assert.equal(core.state().wallpapers.filter((w) => w.room === room.id).length, 2);

  // Turn 2: AI lists Gallery media and resets wallpaper back to default.
  await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Reset my wallpaper.',
    profile,
  });
  await waitFor(() => !core.state().jobs.some((j) => j.chat === chat.id && j.status === 'running'));
  assert.equal(core.state().wallpapers.filter((w) => w.room === room.id).length, 0);
});

test('compiles ComfyUI V3 COMFY_DYNAMICCOMBO_V3 & socketless widgets, resolves shorthand options, and surfaces node_errors', async (t) => {
  const v3ObjectInfo = {
    TextGenerate: {
      input: {
        required: {
          clip: ['CLIP'],
          prompt: ['STRING', { multiline: true }],
          max_length: ['INT', { default: 512, min: 1, max: 4096 }],
          sampling_mode: [
            'COMFY_DYNAMICCOMBO_V3',
            {
              options: [
                {
                  key: 'on',
                  inputs: {
                    required: {
                      temperature: ['FLOAT', { default: 0.7, min: 0, max: 2 }],
                      seed: ['INT', { default: 0, min: 0, max: 2147483647 }],
                    },
                    optional: {
                      presence_penalty: ['FLOAT', { default: 0 }],
                    },
                  },
                },
                { key: 'off', inputs: { required: {} } },
              ],
            },
          ],
        },
        optional: {
          thinking: ['BOOLEAN', { default: false }],
          use_default_template: ['BOOLEAN', { default: true }],
          mtp: ['COMBO', { default: 'auto', options: ['auto', 'off', '2'] }],
        },
      },
    },
    ResolutionSelector: {
      input: {
        required: {
          aspect_ratio: ['COMBO', { options: ['1:1 (Square)', '16:9 (Widescreen)', '9:16 (Portrait)'] }],
          megapixels: ['FLOAT', { default: 1.0, min: 0.5, max: 4.0 }],
        },
      },
    },
    SaveVideo: {
      input: {
        required: {
          video: ['VIDEO'],
          filename_prefix: ['STRING', { default: 'video/Out' }],
          format: [
            'COMFY_DYNAMICCOMBO_V3',
            {
              options: [
                {
                  key: 'auto',
                  inputs: {
                    required: {
                      codec: [
                        'COMFY_DYNAMICCOMBO_V3',
                        { options: [{ key: 'auto', inputs: { required: {} } }] },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
    ImageCompare: {
      input: {
        required: { compare_view: ['IMAGECOMPARE', { socketless: true }] },
        optional: { image_a: ['IMAGE'], image_b: ['IMAGE'] },
      },
    },
  };

  const v3Ui = {
    nodes: [
      {
        id: 16,
        type: 'TextGenerate',
        mode: 0,
        inputs: [{ name: 'prompt', type: 'STRING', link: null, widget: { name: 'prompt' } }],
        outputs: [],
        widgets_values: ['hello', 512, 'on', 0.7, 42, 0.1, true, true],
      },
      {
        id: 17,
        type: 'ResolutionSelector',
        mode: 0,
        inputs: [],
        outputs: [],
        widgets_values: ['1:1 (Square)', 1.0],
      },
      {
        id: 18,
        type: 'SaveVideo',
        mode: 0,
        inputs: [],
        outputs: [],
        widgets_values: ['video/Test', 'auto', 'auto'],
      },
      {
        id: 19,
        type: 'ImageCompare',
        mode: 0,
        inputs: [],
        outputs: [],
        widgets_values: [],
      },
    ],
    links: [],
  };

  const compiled = compileWorkflow(v3Ui, v3ObjectInfo);
  assert.equal(compiled.api['16'].inputs.sampling_mode, 'on');
  assert.equal(compiled.api['16'].inputs['sampling_mode.temperature'], 0.7);
  assert.equal(compiled.api['16'].inputs['sampling_mode.seed'], 42);
  assert.equal(compiled.api['16'].inputs['sampling_mode.presence_penalty'], 0.1);
  assert.equal(compiled.api['16'].inputs.thinking, true);
  assert.equal(compiled.api['16'].inputs.use_default_template, true);
  assert.equal(compiled.api['16'].inputs.mtp, undefined);
  assert.equal(compiled.api['18'].inputs.format, 'auto');
  assert.equal(compiled.api['18'].inputs['format.codec'], 'auto');
  assert.equal(compiled.api['19'].inputs.compare_view, '');

  const bindings = validateBindings(autoMapWorkflow(compiled, v3ObjectInfo), compiled.api, v3ObjectInfo);
  const { prompt } = applyWorkflowValues(
    compiled.api,
    bindings,
    { aspect_ratio: '16:9', seed: -1 },
    { '16.sampling_mode.temperature': 0.4 },
  );
  assert.equal(prompt['17'].inputs.aspect_ratio, '16:9 (Widescreen)');
  assert.equal(prompt['16'].inputs['sampling_mode.temperature'], 0.4);
  assert.ok(
    prompt['16'].inputs['sampling_mode.seed'] >= 0 && prompt['16'].inputs['sampling_mode.seed'] <= 2147483647,
  );

  // Verify comfy_generate immediately surfaces detailed ComfyUI node_errors in the tool response
  const dir = mkdtempSync(join(tmpdir(), 'bloom-comfy-err-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let step = 0;
  let seenToolErr = '';
  const core = createCore(join(dir, 'bloom.db'), {
    directory: dir,
    fetcher: async (url, opts) => {
      const u = String(url);
      if (u.includes('comfy.invalid')) {
        if (u.endsWith('/system_stats'))
          return Response.json({ system: { comfyui_version: '0.48.0' }, devices: [] });
        if (u.endsWith('/object_info')) return Response.json(sampleObjectInfo);
        if (u.endsWith('/prompt'))
          return new Response(
            JSON.stringify({
              error: { message: 'Prompt outputs failed validation' },
              node_errors: {
                '4': {
                  class_type: 'KSampler',
                  errors: [
                    {
                      message: 'Value not in list',
                      details: "sampler_name: 'bad_sampler' not in ['euler']",
                      extra_info: { input_name: 'sampler_name' },
                    },
                  ],
                },
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        return Response.json({ ok: true });
      }
      if (u.endsWith('/models')) return Response.json({ data: [{ id: 'err-llm' }] });
      if (u.endsWith('/props') || u.endsWith('/api/ps')) return new Response(null, { status: 404 });
      const body = JSON.parse(opts.body);
      step++;
      const wfId = core.state().comfy.workflows[0].id;
      if (step === 1) {
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_bad',
                    type: 'function',
                    function: {
                      name: 'comfy_generate',
                      arguments: JSON.stringify({ workflowId: wfId, values: { prompt: 'test' } }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        });
      }
      seenToolErr = JSON.parse(body.messages.at(-1).content).error || '';
      return Response.json({
        choices: [{ message: { content: 'ComfyUI rejected that sampler.' }, finish_reason: 'stop' }],
      });
    },
  });
  t.after(() => core.close());

  await core.action('comfyConfig', { url: 'http://comfy.invalid:8189' });
  await core.action('comfyImport', { name: 'Err Flow', workflowJson: JSON.stringify(apiWorkflow) });
  const room = core.state().rooms[0];
  const chat = core.state().chats.find((c) => c.room === room.id);
  const conn = await core.action('connect', {
    name: 'LLM',
    provider: 'compatible',
    url: 'https://llm.invalid/v1',
    key: '',
  });
  await core.action('generate', {
    chat: chat.id,
    leaf: core.thread(chat.id).chat.leaf,
    mode: 'send',
    text: 'Try generating.',
    profile: {
      connection: conn.connection,
      provider: 'compatible',
      model: 'err-llm',
      context: 16384,
      reserve: 512,
      params: {},
    },
  });
  await waitFor(() => !core.state().jobs.some((j) => j.chat === chat.id && j.status === 'running'));
  assert.equal(core.thread(chat.id).recentActions[0].status,'failed');
  assert.doesNotMatch(JSON.stringify(core.thread(chat.id).recentActions),/KSampler|sampler_name|Err Flow/);
  assert.match(seenToolErr, /KSampler \(#4\)\.sampler_name: Value not in list/);
});
