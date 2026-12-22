import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { createCore } from '../server/core.mjs';
import { sanitizeErrorText } from '../server/sanitize-error.mjs';
import { sanitizeComfyError } from '../server/comfy.mjs';
import { sanitizeSwapError } from '../server/llamaswap.mjs';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

function makeCore(fetcher) {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-sec-'));
  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  return {
    core, dir,
    async cleanup() {
      await core.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('SEC-05: sanitizeErrorText, sanitizeComfyError, sanitizeSwapError strip paths, URLs, and tokens', () => {
  const raw =
    `failed loading ${posix.join('/', 'opt', 'private', 'model.gguf')} and ${posix.join('/', 'root', '.secret', 'key')} and ${'C:' + '\\' + 'Users' + '\\' + 'alice' + '\\' + 'secret.bin'} from https://internal.invalid/path?token=abc123 key sk-FAKE-SECRET-123456 Bearer tok_secret_99`;
  for (const out of [sanitizeErrorText(raw), sanitizeComfyError(raw), sanitizeSwapError(raw)]) {
    assert.ok(!out.includes('/opt/private'), out);
    assert.ok(!out.includes('/root/.secret'), out);
    assert.ok(!out.includes('alice'), out);
    assert.ok(!out.includes('internal.invalid'), out);
    assert.ok(!out.includes('sk-FAKE-SECRET'), out);
    assert.ok(!out.includes('tok_secret_99'), out);
    assert.ok(out.includes('[path]'), out);
    assert.ok(out.includes('[url]'), out);
    assert.ok(out.includes('[redacted]'), out);
  }
});

test('SEC-03: mediaUseWallpaper enforces room/shared ownership and raster magic bytes', async () => {
  const { core, dir, cleanup } = makeCore();
  try {
    const roomA = core.state().rooms[0].id;
    const added = await core.action('room', { name: 'Room B' });
    const roomB = added.room;

    // Upload valid PNG to Room A (private)
    const assetA = core.uploadMedia(roomA, 'a.png', PNG_1X1, 'image/png').id;

    // Room B cannot use private Room A media as wallpaper
    await assert.rejects(
      () => core.action('mediaUseWallpaper', { room: roomB, view: 'desktop', id: assetA }),
      /room or shared Gallery/i,
    );

    // Sharing makes it eligible for Room B
    await core.action('mediaShare', { id: assetA, shared: true });
    const ok = await core.action('mediaUseWallpaper', { room: roomB, view: 'desktop', id: assetA });
    assert.equal(ok.ok, true);

    const invalid = Buffer.from('not an image');
    assert.throws(() => core.uploadMedia(roomA, 'bad.png', invalid, 'image/png'), /unsupported media type/i);

    // Older Gallery files can also become invalid after a successful upload.
    const forgedId = core.uploadMedia(roomA, 'original.png', PNG_1X1, 'image/png').id;
    writeFileSync(join(dir, 'media', forgedId + '.png'), invalid);
    await assert.rejects(
      () => core.action('mediaUseWallpaper', { room: roomA, view: 'desktop', id: forgedId }),
      /valid image/i,
    );
  } finally {
    await cleanup();
  }
});

test('SEC-02: diagnostic approval is bound to exact endpoint URL and rejects remote-A -> remote-B swap before consuming', async () => {
  const sentTo = [];
  const fetcher = async (url) => {
    const u = String(url);
    if (u.includes('127.0.0.1:8188')) {
      if (u.endsWith('/system_stats') || u.endsWith('/queue')) {
        return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/object_info')) {
        return new Response(
          JSON.stringify({
            CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }] } } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ error: { type: 'prompt_outputs_failed_validation', message: 'Invalid' }, node_errors: {} }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    }
    sentTo.push(u);
    if (u.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'm1' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'Diagnosis text.' }, finish_reason: 'stop' }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const { core, cleanup } = makeCore(fetcher);
  try {
    const room = core.state().rooms[0].id;
    await core.action('diagnosticSettings', { enabled: true });

    const connRes = await core.action('connect', {
      name: 'Remote A',
      provider: 'compatible',
      url: 'https://remote-a.example/v1',
      key: 'k',
    });
    const connId = connRes?.id || core.state().connections[0].id;

    await core.action('comfyConfig', { url: 'http://127.0.0.1:8188' });
    const wf = (
      await core.action('comfyImport', {
        name: 'Test WF',
        workflowJson: JSON.stringify({
          '1': { class_type: 'CLIPTextEncode', inputs: { text: 'hello' } },
        }),
      })
    ).workflow;

    const runRes = await core.action('comfyRun', {
      room,
      workflowId: wf.id,
      values: {},
    });
    let job;
    for (let i = 0; i < 40; i++) {
      const jobs = core.state().comfy?.jobs || [];
      job = jobs.find((j) => j.id === runRes.job.id);
      if (job && (job.status === 'failed' || job.status === 'interrupted')) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(job && job.status === 'failed', 'expected failed comfy job');

    const prev = await core.action('diagnosticPreview', {
      room,
      jobId: job.id,
      connectionId: connId,
      modelId: 'm1',
    });
    sentTo.length = 0;

    // Mutate connection URL from remote-A to remote-B
    await core.action('editConnection', {
      id: connId,
      name: 'Remote A',
      provider: 'compatible',
      url: 'https://remote-b.example/v1',
      key: 'k',
    });

    await assert.rejects(
      () =>
        core.action('diagnosticExplain', {
          room,
          jobId: job.id,
          approvalId: prev.approvalId,
          connectionId: connId,
          modelId: 'm1',
        }),
      /endpoint URL changed/i,
    );
    assert.equal(sentTo.filter((u) => u.includes('/chat/completions')).length, 0);

    // Reverting back to remote-A succeeds because rejection did NOT consume the approval
    await core.action('editConnection', {
      id: connId,
      name: 'Remote A',
      provider: 'compatible',
      url: 'https://remote-a.example/v1',
      key: 'k',
    });
    const explained = await core.action('diagnosticExplain', {
      room,
      jobId: job.id,
      approvalId: prev.approvalId,
      connectionId: connId,
      modelId: 'm1',
    });
    assert.ok(explained.explanation);
    assert.ok(sentTo.some((u) => u.startsWith('https://remote-a.example/v1/chat/completions')));
  } finally {
    await cleanup();
  }
});
