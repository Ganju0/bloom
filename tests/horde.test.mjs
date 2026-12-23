import { fixture, call, tools, reply, results } from './app-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';
import {
  HORDE_ANON_KEY,
  assertSafeDownloadUrl,
  buildHordePayload,
  createHordeClient,
  detectImageMime,
  formatHordePrompt,
  hordeEndpoint,
  normalizeLoras,
  normalizePostProcessing,
  sanitizeHordeError,
  snap64,
} from '../server/horde.mjs';
import { promptTools } from '../server/prompt.mjs';

// Minimal valid 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Minimal valid RIFF/WEBP header bytes (>12 bytes)
const TINY_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d,
  0x01, 0x2a, 0x01, 0x00, 0x01, 0x00,
]);

async function waitUntil(fn, timeout = 3000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const val = fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw Error('Timed out waiting for condition.');
}

function makeMockHordeFetcher(handlers = {}) {
  const calls = [];
  const fetcher = async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    const headers = opts.headers || {};
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ method, url: u, headers, body });

    if (handlers.onRequest) {
      const custom = await handlers.onRequest({ method, url: u, headers, body, signal: opts.signal });
      if (custom) return custom;
    }

    if (u.endsWith('/status/heartbeat')) {
      return new Response('OK', { status: 200 });
    }
    if (u.endsWith('/find_user')) {
      const anon = headers.apikey === HORDE_ANON_KEY;
      return Response.json({
        id: anon ? 0 : 522132,
        username: anon ? 'Anonymous#0' : 'TestUser#522132',
        kudos: anon ? -50 : 12345.6,
        trusted: !anon,
        concurrency: anon ? 500 : 10,
        worker_count: anon ? 0 : 1,
      });
    }
    if (u.includes('/status/models')) {
      return Response.json([
        { name: 'Deliberate', count: 14, queued: 100, jobs: 2, eta: 9, performance: 45, type: 'image' },
        { name: 'Flux.1-Schnell fp8', count: 8, queued: 50, jobs: 1, eta: 15, performance: 30, type: 'image' },
      ]);
    }
    if (u.includes('/styles/image')) {
      return Response.json([
        {
          id: 'style-1',
          name: 'Cinematic Film',
          info: 'Film grain and dramatic lighting',
          prompt: '{p}, cinematic lighting ### {np}, blurry',
          models: ['Deliberate'],
          tags: ['cinematic', 'photo'],
          nsfw: false,
          use_count: 900,
          creator: 'db0#1',
        },
      ]);
    }
    if (u.endsWith('/generate/async') && method === 'POST') {
      return Response.json({ id: 'horde-req-1', kudos: 12 }, { status: 202 });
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
        kudos: 12,
        is_possible: true,
      });
    }
    if (u.includes('/generate/status/') && method === 'GET') {
      return Response.json({
        done: true,
        faulted: false,
        kudos: 12,
        generations: [
          {
            id: 'gen-1',
            img: 'https://r2.horde.invalid/out-1.png',
            seed: '424242',
            model: 'Deliberate',
            worker_id: 'w-1',
            worker_name: 'VolunteerWorker',
            censored: false,
            gen_metadata: [],
          },
        ],
      });
    }
    if (u.includes('/generate/status/') && method === 'DELETE') {
      return Response.json({ done: false, generations: [] });
    }
    if (u.startsWith('https://r2.horde.invalid/')) {
      return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response('Not found', { status: 404 });
  };
  return { fetcher, calls };
}

test('Horde payload builder, validation, sanitization, and MIME detection', () => {
  assert.equal(hordeEndpoint(''), 'https://aihorde.net/api/v2');
  assert.equal(hordeEndpoint('https://aihorde.net/api/v2/'), 'https://aihorde.net/api/v2');
  assert.throws(() => hordeEndpoint('https://user:pass@aihorde.net/api/v2'));

  assert.equal(formatHordePrompt('a cat', 'blurry'), 'a cat ### blurry');
  assert.equal(formatHordePrompt('a cat ### injected', 'blurry'), 'a cat   injected ### blurry');
  assert.throws(() => formatHordePrompt('   '));

  assert.equal(snap64(500), 512);
  assert.equal(snap64(20), 64);
  assert.equal(snap64(5000), 3072);

  // LoRAs
  const loras = normalizeLoras([
    { name: '12345', model: 0.8, clip: 0.9, is_version: true, inject_trigger: 'any' },
  ]);
  assert.deepEqual(loras, [{ name: '12345', model: 0.8, clip: 0.9, is_version: true, inject_trigger: 'any' }]);
  assert.throws(() => normalizeLoras([{ name: 'not-numeric', is_version: true }]));
  assert.throws(() =>
    normalizeLoras([
      { name: 'a' },
      { name: 'b' },
      { name: 'c' },
      { name: 'd' },
      { name: 'e' },
      { name: 'f' },
    ]),
  );

  // Post-processing
  assert.deepEqual(normalizePostProcessing(['RealESRGAN_x4plus', 'GFPGAN', 'strip_background']), [
    'RealESRGAN_x4plus',
    'GFPGAN',
    'strip_background',
  ]);
  assert.throws(() => normalizePostProcessing(['RealESRGAN_x4plus', '4x_AnimeSharp']));
  assert.throws(() => normalizePostProcessing(['UnknownFilter']));

  // Build payload: scheduler overrides karras, aspectRatio snaps cleanly
  const { payload } = buildHordePayload({
    prompt: 'sunset over mountains',
    negative: 'lowres',
    aspectRatio: '16:9',
    model: 'Deliberate',
    style: 'Cinematic Film',
    scheduler: 'sgm_uniform',
    karras: true,
    steps: 30,
    cfg: 6.5,
    loras: [{ name: '67890', model: 0.7 }],
    postProcessing: ['RealESRGAN_x4plus', 'GFPGAN'],
  });
  assert.equal(payload.prompt, 'sunset over mountains ### lowres');
  assert.equal(payload.params.width, 1024);
  assert.equal(payload.params.height, 576);
  assert.equal(payload.params.scheduler, 'sgm_uniform');
  assert.equal('karras' in payload.params, false);
  assert.deepEqual(payload.models, ['Deliberate']);
  assert.equal(payload.style, 'Cinematic Film');
  assert.equal(payload.params.loras.length, 1);
  assert.deepEqual(payload.params.post_processing, ['RealESRGAN_x4plus', 'GFPGAN']);

  // Sanitization & MIME detection
  const redacted = sanitizeHordeError('Error with super-secret-key-999 and Bearer abc.def.ghi', 'super-secret-key-999');
  assert.equal(redacted.includes('super-secret-key-999'), false);
  assert.equal(redacted.includes('abc.def.ghi'), false);
  assert.equal(detectImageMime(TINY_PNG), 'image/png');
  assert.equal(detectImageMime(TINY_WEBP), 'image/webp');
  assert.equal(detectImageMime(Buffer.from('<html><script>alert(1)</script></html>')), null);
});

test('AI Horde end-to-end generation, secret redaction, presets, and img2img', async () => {
  let statusCalls = 0;
  let useBase64 = false;
  const { fetcher, calls } = makeMockHordeFetcher({
    onRequest: async ({ method, url }) => {
      if (url.includes('/generate/status/') && method === 'GET') {
        statusCalls++;
        if (useBase64) {
          return Response.json({
            done: true,
            faulted: false,
            kudos: 8,
            generations: [
              {
                id: 'gen-b64',
                img: TINY_WEBP.toString('base64'),
                seed: '999',
                model: 'Deliberate',
                worker_id: 'w-2',
                worker_name: 'Base64Worker',
                censored: false,
              },
            ],
          });
        }
      }
      return null;
    },
  });

  const core = createCore(':memory:', {
    fetcher,
    hordeOptions: { pollIntervalMs: 10, impossibleGraceMs: 60 },
  });
  try {
    const secret = 'my-super-secret-horde-key-12345';
    const room = core.state().rooms[0].id;

    // Connect with API key
    const cfgRes = await core.action('hordeConfig', { enabled: true, apiKey: secret, defaultModel: 'Deliberate' });
    assert.equal(cfgRes.config.enabled, true);
    assert.equal(cfgRes.config.hasKey, true);
    assert.equal(cfgRes.config.anonymous, false);
    assert.equal(cfgRes.config.activeBackend, 'horde');
    assert.equal(cfgRes.status.username, 'TestUser#522132');
    assert.equal(cfgRes.status.kudos, 12346);

    // Ensure raw API key NEVER leaks in state()
    const stateJson = JSON.stringify(core.state());
    assert.equal(stateJson.includes(secret), false);

    // Live models & styles
    const models = await core.hordeModels({ query: 'delib' });
    assert.equal(models.models.length, 1);
    assert.equal(models.models[0].name, 'Deliberate');
    const styles = await core.hordeStyles({ query: 'cinematic' });
    assert.equal(styles.styles.length, 1);
    assert.equal(styles.styles[0].name, 'Cinematic Film');

    // Save preset
    const { preset } = await core.action('hordePresetSave', {
      name: 'Fast Portrait',
      values: { model: 'Deliberate', width: 512, height: 768, steps: 20, cfg: 6 },
    });
    assert.equal(preset.name, 'Fast Portrait');
    assert.equal(core.state().comfy.horde.presets.length, 1);

    // Run text-to-image job via preset
    const { job } = await core.action('hordeRun', {
      room,
      preset: 'Fast Portrait',
      values: {
        prompt: 'a glowing lantern in rain',
        negative: 'blurry',
        loras: [{ name: '12345', model: 0.8 }],
        postProcessing: ['RealESRGAN_x4plus', 'GFPGAN'],
      },
    });
    assert.equal(job.backend, 'horde');

    const done = await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === job.id);
      return j && j.status === 'done' ? j : null;
    });
    assert.equal(done.mediaIds.length, 1);
    assert.equal(done.progress, 100);
    assert.equal(statusCalls, 1); // /status called ONCE after /check returned done
    const asset = core.state().media.find((m) => m.id === done.mediaIds[0]);
    assert.equal(asset.mime, 'image/png');
    assert.equal(asset.params.worker, 'VolunteerWorker');
    assert.equal(asset.params.seed, '424242');

    // Run img2img using the generated Gallery image + base64 WebP response
    useBase64 = true;
    const { job: img2imgJob } = await core.action('hordeRun', {
      room,
      values: {
        prompt: 'turn lantern into watercolor',
        sourceImage: 'media:' + asset.id,
        denoisingStrength: 0.6,
        r2: false,
      },
    });
    const done2 = await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === img2imgJob.id);
      return j && j.status === 'done' ? j : null;
    });
    assert.equal(done2.mediaIds.length, 1);
    const asyncSubmit = calls.filter((c) => c.url.endsWith('/generate/async')).at(-1);
    assert.equal(asyncSubmit.body.source_processing, 'img2img');
    assert.equal(asyncSubmit.body.source_image, TINY_PNG.toString('base64'));
    assert.equal(asyncSubmit.body.params.denoising_strength, 0.6);

    const asset2 = core.state().media.find((m) => m.id === done2.mediaIds[0]);
    assert.equal(asset2.mime, 'image/webp');

    // Delete preset
    await core.action('hordePresetDelete', { id: preset.id });
    assert.equal(core.state().comfy.horde.presets.length, 0);
  } finally {
    await core.close();
  }
});

test('AI Horde cancellation, faulted/impossible diagnostics, and anonymous fallback', async () => {
  let mode = 'stall';
  let deleteCalled = false;
  const { fetcher, calls } = makeMockHordeFetcher({
    onRequest: async ({ method, url }) => {
      if (url.includes('/generate/status/') && method === 'DELETE') {
        deleteCalled = true;
        return Response.json({ done: false, generations: [] });
      }
      if (url.endsWith('/generate/async') && mode === 'kudos_error') {
        return Response.json(
          { rc: 'KudosUpfront', message: 'Not enough kudos for key secret-leak-test' },
          { status: 403 },
        );
      }
      if (url.includes('/generate/check/')) {
        if (mode === 'stall') {
          return Response.json({
            finished: 0,
            processing: 0,
            waiting: 1,
            done: false,
            faulted: false,
            wait_time: 40,
            queue_position: 12,
            is_possible: true,
          });
        }
        if (mode === 'faulted') {
          return Response.json({ done: true, faulted: true, is_possible: true });
        }
        if (mode === 'impossible') {
          return Response.json({ done: false, faulted: false, is_possible: false, eligible_workers: 0 });
        }
      }
      return null;
    },
  });

  const core = createCore(':memory:', {
    fetcher,
    hordeOptions: { pollIntervalMs: 10, impossibleGraceMs: 35 },
  });
  try {
    const room = core.state().rooms[0].id;
    await core.action('hordeConfig', { enabled: true, apiKey: 'secret-leak-test' });

    // 1. Stop mid-poll calls DELETE /generate/status/{id}
    const { job: stopJob } = await core.action('hordeRun', { room, values: { prompt: 'cancel me' } });
    await waitUntil(() => core.state().comfy.jobs.find((j) => j.id === stopJob.id)?.promptId);
    await core.action('comfyStop', { id: stopJob.id });
    assert.equal(deleteCalled, true);
    assert.equal(core.state().comfy.jobs.find((j) => j.id === stopJob.id).status, 'stopped');

    // 2. Faulted job fails cleanly
    mode = 'faulted';
    const { job: faultJob } = await core.action('hordeRun', { room, values: { prompt: 'fault me' } });
    const failed1 = await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === faultJob.id);
      return j && j.status === 'failed' ? j : null;
    });
    assert.match(failed1.error, /faulted/i);

    // 3. Impossible job cancels & fails after grace
    mode = 'impossible';
    deleteCalled = false;
    const { job: impJob } = await core.action('hordeRun', { room, values: { prompt: 'impossible model' } });
    const failed2 = await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === impJob.id);
      return j && j.status === 'failed' ? j : null;
    });
    assert.equal(deleteCalled, true);
    assert.match(failed2.error, /worker/i);

    // 4. 403 KudosUpfront redacts secret key
    mode = 'kudos_error';
    const { job: kudosJob } = await core.action('hordeRun', { room, values: { prompt: 'huge image' } });
    const failed3 = await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === kudosJob.id);
      return j && j.status === 'failed' ? j : null;
    });
    assert.match(failed3.error, /kudos/i);
    assert.equal(failed3.error.includes('secret-leak-test'), false);

    // 5. Switch to anonymous mode
    const anonCfg = await core.action('hordeConfig', { enabled: true, clearKey: true });
    assert.equal(anonCfg.config.anonymous, true);
    assert.equal(anonCfg.config.hasKey, false);
    const lastFindUser = calls.filter((c) => c.url.endsWith('/find_user')).at(-1);
    assert.equal(lastFindUser.headers.apikey, HORDE_ANON_KEY);
  } finally {
    await core.close();
  }
});

test('AI Horde LLM tool declarations, chat approval gate, wallpaper, and studio draft', async () => {
  const { fetcher } = makeMockHordeFetcher();
  const core = createCore(':memory:', {
    fetcher,
    hordeOptions: { pollIntervalMs: 10, impossibleGraceMs: 60 },
  });
  try {
    const room = core.state().rooms[0].id;
    await core.action('hordeConfig', { enabled: true, clearKey: true });

    const before = core.state().rooms.find(r=>r.id===room).comfy;
    assert.equal(before.horde,false);
    assert.equal(before.active,false);
    const baseUrl = core.state().comfy.horde.baseUrl;
    await core.action('roomToolOptions',{room,horde:true,baseUrl});
    // Verify promptTools exposes Horde + shared Gallery/Wallpaper tools when Horde is ready & ComfyUI is not
    const roomState = core.state().rooms.find((r) => r.id === room);
    assert.equal(roomState.comfy.active, true);
    assert.equal(roomState.comfy.horde, true);
    assert.equal(roomState.comfy.comfyReady, false);

    const other = (await core.action('room',{name:'Other'})).room;
    assert.equal(core.state().rooms.find(r=>r.id===other).comfy.horde,false);
    assert.equal(promptTools(null,roomState.comfy,['tools'],null,null,null,{comfy:true}).tools,null);
    const pt = promptTools(null, roomState.comfy, ['tools']);
    const toolNames = pt.tools.map((t) => t.function.name);
    assert.ok(toolNames.includes('horde_list_models'));
    assert.ok(toolNames.includes('horde_list_styles'));
    assert.ok(toolNames.includes('horde_send_to_studio'));
    assert.ok(toolNames.includes('horde_generate'));
    assert.ok(toolNames.includes('comfy_list_media'));
    assert.ok(toolNames.includes('comfy_set_wallpaper'));
    assert.equal(toolNames.includes('comfy_import_workflow'), false);

    // When character editing review is active, setWallpaper is stripped from horde_generate
    const ptReview = promptTools(null, roomState.comfy, ['tools'], null, { enabled: true, images: false });
    const hg = ptReview.tools.find((t) => t.function.name === 'horde_generate');
    assert.equal('setWallpaper' in hg.function.parameters.properties, false);
    assert.equal(ptReview.tools.some((t) => t.function.name === 'comfy_set_wallpaper'), false);

    // Approval gate + wallpaper via hordeRun
    const { job: pending } = await core.action('hordeRun', {
      room,
      values: { prompt: 'starry sky' },
      awaitApproval: true,
      setWallpaper: 'both',
    });
    assert.equal(pending.status, 'awaiting_approval');
    assert.equal(pending.backend, 'horde');

    await core.action('comfyApprove', { id: pending.id });
    const done = await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === pending.id);
      return j && j.status === 'done' ? j : null;
    });
    assert.equal(done.mediaIds.length, 1);
    assert.ok(core.state().wallpapers.some((w) => w.room === room && w.view === 'desktop'));
    assert.ok(core.state().wallpapers.some((w) => w.room === room && w.view === 'mobile'));
  } finally {
    await core.close();
  }
});

test('AI Horde security hardening: SSRF, strict MIME, redaction, and sourceImage guards', async () => {
  // 1. SSRF URL guard rejects non-HTTPS, credentials, localhost, private/metadata IPs
  assert.equal(assertSafeDownloadUrl('https://r2.horde.invalid/img/abc.webp'), 'https://r2.horde.invalid/img/abc.webp');
  for (const bad of [
    'http://r2.horde.invalid/out.png',
    'https://user:pass@r2.horde.invalid/out.png',
    'https://localhost/secret',
    'https://127.0.0.1/secret',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/internal',
    'https://192.168.1.1/router',
    'https://172.16.0.1/priv',
    'https://[::1]/loopback',
    'https://[fe80::1]/link',
    'https://localhost./trailing-dot',
    'https://LOCALHOST./trailing-dot-upper',
    'https://[::127.0.0.1]/v4-compatible',
    'https://[::7f00:1]/v4-compatible-hex',
    'https://[::ffff:7f00:1]/v4-mapped',
    'https://[::ffff:0:127.0.0.1]/v4-translated',
    'https://[::ffff:0:7f00:1]/v4-translated-hex',
    'https://[64:ff9b::7f00:1]/nat64',
    'https://[ff02::1]/multicast',
    'https://[fd00::1]/ula',
    'https://[::]/unspecified',
    'file:///etc/passwd',
  ]) {
    assert.throws(() => assertSafeDownloadUrl(bad), /HTTPS|disallowed|invalid/i, `Expected rejection for ${bad}`);
  }

  // 2. Strict magic-byte MIME validation (no Content-Type or base64 hint spoofing)
  const fakeHtml = Buffer.from('<html><script>alert(1)</script></html>');
  const fakeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(detectImageMime(fakeHtml), null);
  assert.equal(detectImageMime(fakeSvg), null);

  let cancelAuthHeader = null;
  const client = createHordeClient({
    fetcher: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'DELETE') {
        cancelAuthHeader = init.headers?.apikey || null;
        return Response.json({ generations: [] });
      }
      if (u.endsWith('/generate/async')) {
        return Response.json(
          {
            id: 'req-warn',
            kudos: 3,
            message: 'echo short9 and "apikey":"secret-xyz-123"',
            warnings: [{ code: 'W1', message: 'key short9 leaked' }],
          },
          { status: 202 },
        );
      }
      if (u === 'https://r2.horde.invalid/spoof.png') {
        return new Response(fakeHtml, { headers: { 'content-type': 'image/png' } });
      }
      if (u === 'https://r2.horde.invalid/huge.png') {
        return new Response(TINY_PNG, { headers: { 'content-length': String(30 * 1024 * 1024) } });
      }
      return new Response('not found', { status: 404 });
    },
  });

  // Spoofed base64 HTML must be rejected
  await assert.rejects(
    () => client.downloadGeneration({ img: fakeHtml.toString('base64') }),
    /unsupported|invalid/i,
  );
  // Spoofed HTTP HTML with image/png Content-Type must be rejected
  await assert.rejects(
    () => client.downloadGeneration({ img: 'https://r2.horde.invalid/spoof.png' }),
    /unsupported|invalid/i,
  );
  // Oversized Content-Length rejected upfront
  await assert.rejects(
    () => client.downloadGeneration({ img: 'https://r2.horde.invalid/huge.png' }),
    /24 MB/i,
  );
  // SSRF URL rejected before fetch
  await assert.rejects(
    () => client.downloadGeneration({ img: 'https://169.254.169.254/latest/meta-data/' }),
    /disallowed/i,
  );

  // 3. Short-key & JSON-quoted apikey redaction + warning sanitization + cancel apikey header
  assert.equal(sanitizeHordeError('Bad key ab12 in {"apikey":"xy99zz"}', 'ab12').includes('ab12'), false);
  assert.equal(sanitizeHordeError('Bad key ab12 in {"apikey":"xy99zz"}', 'ab12').includes('xy99zz'), false);
  const sub = await client.submitGeneration('https://aihorde.net/api/v2', 'short9', { prompt: 'hi' });
  assert.equal(sub.message.includes('short9'), false);
  assert.equal(sub.message.includes('secret-xyz-123'), false);
  assert.equal(sub.warnings[0].message.includes('short9'), false);
  await client.cancelGeneration('https://aihorde.net/api/v2', 'req-warn', 'my-cancel-key');
  assert.equal(cancelAuthHeader, 'my-cancel-key');

  // 4. Server-side sourceImageBase64 stripping + synchronous cross-room & invalid data URI guards
  const { fetcher, calls } = makeMockHordeFetcher();
  const core = createCore(':memory:', {
    fetcher,
    hordeOptions: { pollIntervalMs: 10, impossibleGraceMs: 60 },
  });
  try {
    const roomA = core.state().rooms[0].id;
    const { room: roomBId } = await core.action('room', { name: 'Private Room' });
    await core.action('hordeConfig', { enabled: true, clearKey: true });

    // Upload image into Room B only (not sharedGlobal)
    const assetB = core.uploadMedia(roomBId, 'private.png', TINY_PNG, 'image/png');

    // Attempting to use Room B's private image from Room A must fail synchronously
    await assert.rejects(
      () => core.action('hordeRun', { room: roomA, values: { prompt: 'steal', sourceImage: 'media:' + assetB.id } }),
      /Share this image/i,
    );

    // Spoofed data URI (HTML disguised as data:image/png) must fail synchronously
    const fakeDataUri = 'data:image/png;base64,' + fakeHtml.toString('base64');
    await assert.rejects(
      () => core.action('hordeRun', { room: roomA, values: { prompt: 'spoof', sourceImage: fakeDataUri } }),
      /valid PNG, JPEG or WebP/i,
    );

    // Direct sourceImageBase64 in values must be stripped and never sent to AI Horde
    const { job } = await core.action('hordeRun', {
      room: roomA,
      values: { prompt: 'clean', sourceImageBase64: TINY_PNG.toString('base64') },
    });
    await waitUntil(() => {
      const j = core.state().comfy.jobs.find((x) => x.id === job.id);
      return j && j.status === 'done' ? j : null;
    });
    const lastAsync = calls.filter((c) => c.url.endsWith('/generate/async')).at(-1);
    assert.equal('source_image' in lastAsync.body, false);
  } finally {
    await core.close();
  }
});

test('a character can propose an external job only with a separate grant and approval',async t=>{
  const f=await fixture(t);
  const room=f.room;
  const baseUrl='https://horde.invalid/api/v2';
  await f.act('hordeConfig',{enabled:true,baseUrl,skipCheck:true,apiKey:'old-endpoint-only'});
  await f.act('comfyGrant',{room,enabled:false,confirm:false});
  const preview=async()=>!!(await f.act('inspect',f.prompt())).comfyEnabled;
  assert.equal(await preview(),false);
  await f.act('roomToolOptions',{room,baseUrl,horde:true});
  await f.restart();
  assert.equal(await preview(),true);
  f.script(body=>results(body).length ? reply : tools(call('horde_generate',{prompt:'a red ship'},'ship')));
  await f.send();
  await f.done();
  const offered=f.requests[0].tools.map(t=>t.function.name);
  assert.ok(offered.includes('horde_generate'));
  assert.ok(!offered.includes('comfy_generate'));
  const proposal=results(f.requests.at(-1))[0];
  assert.equal(proposal.status,'awaiting_approval',JSON.stringify(proposal));
  const id=proposal.jobId;
  const permission={id:'builtin-media-studio',paused:true};
  await f.act('appPause',permission);
  assert.equal(await preview(),false);
  await assert.rejects(f.act('comfyApprove',{id}),/paused/);
  await f.act('appPause',{...permission,paused:false});
  await f.act('roomToolOptions',{room,horde:false});
  await assert.rejects(f.act('comfyApprove',{id}),/off/);
  assert.equal(f.core().state().comfy.jobs.find(j=>j.id===id).status,'awaiting_approval');
  await f.act('roomToolOptions',{room,horde:true,baseUrl});
  await f.act('hordeConfig',{enabled:true,skipCheck:true,baseUrl:'https://other.invalid/api/v2'});
  assert.equal(await preview(),false);
  assert.equal(f.core().state().comfy.horde.hasKey,false);
  assert.equal(f.core().state().comfy.jobs.find(j=>j.id===id).status,'dismissed');
  await assert.rejects(f.act('roomToolOptions',{room,horde:true,baseUrl}),/changed/);
  await assert.rejects(f.act('comfyApprove',{id}),/off/);
});


test('AI Horde endpoint protocol guard and friendly status errors', async () => {
  assert.equal(hordeEndpoint('http://127.0.0.1:3940/api/v2'), 'http://127.0.0.1:3940/api/v2');
  assert.equal(hordeEndpoint('http://localhost:3940/api/v2/'), 'http://localhost:3940/api/v2');
  assert.equal(hordeEndpoint('http://[::1]:3940/api/v2'), 'http://[::1]:3940/api/v2');
  assert.throws(
    () => hordeEndpoint('http://plain.example.invalid/api/v2'),
    /HTTPS/i,
  );

  const client = createHordeClient({
    fetcher: async (url) => {
      if (String(url).endsWith('/status/heartbeat')) {
        throw new TypeError('fetch failed while using key sk-secret-status-999');
      }
      return new Response('not found', { status: 404 });
    },
  });
  await assert.rejects(
    () => client.status('https://aihorde.net/api/v2', 'sk-secret-status-999'),
    (err) => {
      assert.match(err.message, /Could not reach AI Horde/);
      assert.equal(err.message.includes('fetch failed'), false);
      assert.equal(err.message.includes('sk-secret-status-999'), false);
      return true;
    },
  );

  // Alternate host forms rejected before fetch
  let fetched = 0;
  const guarded = createHordeClient({
    fetcher: async () => {
      fetched++;
      return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    },
  });
  for (const bad of [
    'https://localhost./x',
    'https://[::127.0.0.1]/x',
    'https://[::ffff:0:127.0.0.1]/x',
    'https://[64:ff9b::7f00:1]/x',
    'https://[ff02::1]/x',
  ]) {
    await assert.rejects(() => guarded.downloadGeneration({ img: bad }), /disallowed/i);
  }
  assert.equal(fetched, 0, 'Alternate private host forms must be rejected before fetch');
});

test('AI Horde wait retries transient check errors, cancels remote request on final failure, and keeps queued progress indeterminate', async () => {
  // 1. Transient check failure then success completes without DELETE.
  let transientChecks = 0;
  let transientDeletes = 0;
  const transientClient = createHordeClient({
    pollIntervalMs: 5,
    retryDelayMs: 2,
    checkAttempts: 3,
    fetcher: async (url, opts = {}) => {
      const u = String(url);
      const method = (opts.method || 'GET').toUpperCase();
      if (u.includes('/generate/check/')) {
        transientChecks++;
        if (transientChecks === 1) throw new TypeError('fetch failed');
        return Response.json({ done: true, faulted: false, is_possible: true });
      }
      if (u.includes('/generate/status/') && method === 'GET') {
        return Response.json({ done: true, generations: [{ id: 'gen-retry', seed: '1' }] });
      }
      if (method === 'DELETE') {
        transientDeletes++;
        return Response.json({ generations: [] });
      }
      return new Response('not found', { status: 404 });
    },
  });
  const result = await transientClient.waitForGeneration(
    'https://aihorde.net/api/v2',
    'req-retry',
    undefined,
    undefined,
    'key',
  );
  assert.equal(result.generations[0].id, 'gen-retry');
  assert.equal(transientChecks, 2);
  assert.equal(transientDeletes, 0);

  // 2. Persistent check failures try 3 times, send DELETE, then reject.
  let failingChecks = 0;
  let failingDeletes = 0;
  const failingClient = createHordeClient({
    pollIntervalMs: 5,
    retryDelayMs: 2,
    checkAttempts: 3,
    fetcher: async (url, opts = {}) => {
      const u = String(url);
      const method = (opts.method || 'GET').toUpperCase();
      if (u.includes('/generate/check/')) {
        failingChecks++;
        throw new TypeError('fetch failed');
      }
      if (u.includes('/generate/status/') && method === 'DELETE') {
        failingDeletes++;
        return Response.json({ generations: [] });
      }
      return new Response('not found', { status: 404 });
    },
  });
  await assert.rejects(
    () =>
      failingClient.waitForGeneration(
        'https://aihorde.net/api/v2',
        'req-fail',
        undefined,
        undefined,
        'key',
      ),
    /Could not reach AI Horde/,
  );
  assert.equal(failingChecks, 3);
  assert.equal(failingDeletes, 1);

  // 3. Queued progress stays indeterminate while stage text carries queue position.
  let queuedPolls = 0;
  const updates = [];
  const queuedClient = createHordeClient({
    pollIntervalMs: 5,
    retryDelayMs: 2,
    fetcher: async (url, opts = {}) => {
      const u = String(url);
      const method = (opts.method || 'GET').toUpperCase();
      if (u.includes('/generate/check/')) {
        queuedPolls++;
        if (queuedPolls === 1) {
          return Response.json({
            finished: 0,
            processing: 0,
            waiting: 1,
            done: false,
            faulted: false,
            wait_time: 40,
            queue_position: 12,
            is_possible: true,
          });
        }
        return Response.json({ done: true, faulted: false, is_possible: true });
      }
      if (u.includes('/generate/status/') && method === 'GET') {
        return Response.json({ done: true, generations: [{ id: 'gen-queued', seed: '2' }] });
      }
      return new Response('not found', { status: 404 });
    },
  });
  await queuedClient.waitForGeneration(
    'https://aihorde.net/api/v2',
    'req-queued',
    undefined,
    (p) => updates.push(p),
    'key',
  );
  assert.equal(updates.length, 1);
  assert.equal(updates[0].percent, null);
  assert.match(updates[0].stage, /Queue #12/);
});

test('AI Horde response size caps reject oversized JSON and base64 payloads', async () => {
  const bigJson = new Response(JSON.stringify({ models: 'x'.repeat(8 * 1024 * 1024 + 128) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const jsonClient = createHordeClient({
    fetcher: async () => bigJson,
  });
  await assert.rejects(() => jsonClient.listModels('https://aihorde.net/api/v2'), /8 MB/);

  let fetched = 0;
  const base64Client = createHordeClient({
    fetcher: async () => {
      fetched++;
      return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    },
  });
  const hugeBase64 = 'A'.repeat(Math.ceil((24 * 1024 * 1024 * 4) / 3) + 64);
  await assert.rejects(
    () => base64Client.downloadGeneration({ img: hugeBase64 }),
    /Base64 image payload exceeds 24 MB/i,
  );
  assert.equal(fetched, 0);

  // cancelGeneration uses the same limited reader and ignores oversized response bodies.
  const hugeDelete = new Response(
    JSON.stringify({ generations: [{ id: 'should-not-be-parsed' }], pad: 'a'.repeat(8 * 1024 * 1024 + 128) }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
  const cancelClient = createHordeClient({
    fetcher: async () => hugeDelete,
  });
  const cancelled = await cancelClient.cancelGeneration('https://aihorde.net/api/v2', 'req-huge', 'key');
  assert.deepEqual(cancelled, { ok: true, generations: [] });
});
