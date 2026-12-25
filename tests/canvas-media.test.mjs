import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../server/index.mjs';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYFgAAACkAKFiNS3oAAAAAElFTkSuQmCC',
  'base64',
);

function sse(chunks) {
  const body = chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

async function waitForJob(core, chatId) {
  for (let i = 0; i < 200; i++) {
    const running = core.state().jobs.some((j) => j.chat === chatId && j.status === 'running');
    if (!running) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('Job timed out.');
}

async function callGet(service, url, headers = {}, encrypted = true, method='GET') {
  const res = {
    status: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    writeHead(s, h) {
      this.status = s;
      Object.assign(this.headers, h);
    },
    end(b) {
      this.body = b;
    },
  };
  await service.handle({ method, url, headers, socket: { encrypted } }, res);
  return res;
}

test('canvas, vault-app, and wallpaper CSP allow Bloom media endpoints without allow-same-origin', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-canvas-media-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const service = app({ directory: dir, fetcher: async () => new Response('ok') });
  t.after(() => service.close());

  const room = service.core.state().rooms[0];
  const chat = service.core.state().chats.find((c) => c.room === room.id);
  const uploaded = service.core.uploadMedia(room.id, 'bg.png', TINY_PNG, 'image/png');
  const html = `<!doctype html><html><body><img src="/api/media?id=${uploaded.id}"></body></html>`;

  // Save a Vault app and an HTML wallpaper directly so we can inspect all three CSP endpoints.
  const saved = await service.core.action('vaultSaveApp', {
    room: room.id,
    title: 'VN Backdrop',
    html,
  });
  const vaultRes = await callGet(service, `/vault-app?id=${encodeURIComponent(saved.app.id)}&room=${encodeURIComponent(room.id)}`, {
    host: '192.168.1.42:3003',
  });
  assert.equal(vaultRes.status, 200);
  const csp = vaultRes.headers['Content-Security-Policy'];
  assert.match(csp, /^sandbox allow-scripts;/);
  assert.doesNotMatch(csp, /allow-same-origin/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /img-src [^;]*https:\/\/192\.168\.1\.42:3003\/api\/media/);
  assert.doesNotMatch(csp, /\/api\/(art|portrait|picture|background)|\/api\/media[ ;]/);
  const prefix = '/api/media/room/'+room.id+'/';
  assert.ok(csp.includes('https://192.168.1.42:3003'+prefix));
  assert.ok(vaultRes.body.includes(prefix+uploaded.id));
  const head = id => callGet(service,prefix+id,{},true,'HEAD');
  assert.equal((await head(uploaded.id)).status,200);
  const other = (await service.core.action('room',{name:'Other'})).room;
  const privateAsset = service.core.uploadMedia(other,'test.png',TINY_PNG,'image/png');
  assert.equal((await head(privateAsset.id)).status,404);
  await service.core.action('mediaShare',{id:privateAsset.id,shared:true});
  const shared = await head(privateAsset.id);
  assert.equal(shared.status,200);
  assert.equal(shared.headers['Cache-Control'],'no-store');
  await service.core.action('mediaShare',{id:privateAsset.id,shared:false});
  assert.equal((await head(privateAsset.id)).status,404);
  assert.match(csp, /media-src [^;]*https:\/\/192\.168\.1\.42:3003\/api\/media/);

  // Hostile Host headers with spaces/semicolons must never be interpolated into CSP.
  const hostile = await callGet(service, `/vault-app?id=${encodeURIComponent(saved.app.id)}&room=${encodeURIComponent(room.id)}`, {
    host: "evil.test; script-src 'unsafe-eval'",
  });
  assert.equal(hostile.status, 200);
  assert.doesNotMatch(hostile.headers['Content-Security-Policy'], /evil\.test|unsafe-eval/);

  assert.ok(chat.id);
});

test('comfy_list_media returns /api/media URLs and comfy_generate(wait: true) returns finished media URLs in the same turn', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-comfy-canvas-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let llmStep = 0;
  let workflowId = '';
  let capturedToolResults = [];
  const service = app({ directory: dir,
    fetcher: async (url, opts) => {
      const u = String(url);
      // Mock ComfyUI backend
      if (u.startsWith('http://comfy.invalid')) {
        if (u.endsWith('/system_stats')) return Response.json({ system: { comfyui_version: '0.3' } });
        if (u.endsWith('/object_info')) {
          return Response.json({
            CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }] } } },
            SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING'] } } },
          });
        }
        if (u.endsWith('/prompt')) return Response.json({ prompt_id: 'p-vn-1' });
        if (u.includes('/history/p-vn-1')) {
          return Response.json({
            'p-vn-1': {
              status: { completed: true, status_str: 'success' },
              outputs: {
                '2': { images: [{ filename: 'vn_bg.png', subfolder: '', type: 'output' }] },
              },
            },
          });
        }
        if (u.includes('/view?')) {
          return new Response(TINY_PNG, { headers: { 'Content-Type': 'image/png' } });
        }
        return Response.json({});
      }
      // Mock OpenAI-compatible LLM
      if (u.endsWith('/models')) return Response.json({ data: [{ id: 'vn-model' }] });
      if (u.endsWith('/props') || u.endsWith('/api/ps')) return new Response(null, { status: 404 });
      const body = JSON.parse(opts.body);
      llmStep++;
      if (llmStep === 1) {
        const sys = body.messages[0].content;
        assert.match(sys, /HTML Canvas apps/);
        assert.match(sys, /\/api\/media\?id=/);
        return sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_gen_wait',
                      type: 'function',
                      function: {
                        name: 'comfy_generate',
                        arguments: JSON.stringify({
                          workflowId,
                          values: { prompt: 'cherry blossom courtyard' },
                          wait: true,
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        ]);
      }
      if (llmStep === 2) {
        const toolMsg = body.messages.find((m) => m.role === 'tool' && m.tool_call_id === 'call_gen_wait');
        const parsed = JSON.parse(toolMsg.content);
        capturedToolResults.push(parsed);
        return sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_list_media',
                      type: 'function',
                      function: { name: 'comfy_list_media', arguments: '{}' },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        ]);
      }
      const listMsg = body.messages.find((m) => m.role === 'tool' && m.tool_call_id === 'call_list_media');
      const listed = JSON.parse(listMsg.content);
      capturedToolResults.push(listed);
      const imgUrl = capturedToolResults[0].media[0].url;
      return sse([
        {
          choices: [
            {
              delta: {
                content:
                  '```html\n<!doctype html><html><body><img id="bg" src="' + imgUrl + '"></body></html>\n```',
              },
              finish_reason: 'stop',
            },
          ],
        },
      ]);
    },
  });
  t.after(() => service.close());

  const { core } = service;
  const room = core.state().rooms[0];
  const chat = core.state().chats.find((c) => c.room === room.id);

  await core.action('comfyConfig', { url: 'http://comfy.invalid', enabled: true });
  const imported = await core.action('comfyImport', {
    name: 'VN Scene',
    workflowJson: JSON.stringify({
      '1': { class_type: 'CLIPTextEncode', inputs: { text: 'scene' } },
      '2': { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'VN' } },
    }),
  });
  workflowId = imported.workflow.id;
  await core.action('comfyGrant', { room: room.id, enabled: true, confirm: false });
  const conn = await core.action('connect', {
    name: 'Local',
    provider: 'compatible',
    url: 'https://vn-model.invalid/v1',
    key: '',
  });
  const profile = {
    connection: conn.connection,
    provider: 'compatible',
    model: 'vn-model',
    context: 16384,
    reserve: 512,
    params: { temperature: 0.7 },
  };

  await core.action('generate', { chat: chat.id, leaf: chat.leaf, text: 'Make a VN with a generated backdrop.', profile });
  await waitForJob(core, chat.id);

  // Verify comfy_generate(wait: true) returned status: 'done' + media[].url
  assert.equal(capturedToolResults.length, 2);
  const genRes = capturedToolResults[0];
  assert.equal(genRes.status, 'done');
  assert.equal(genRes.media.length, 1);
  assert.match(genRes.media[0].url, /^\/api\/media\?id=/);

  // Verify comfy_list_media returned the same url
  const listRes = capturedToolResults[1];
  assert.equal(listRes.media[0].url, genRes.media[0].url);

  // Verify /canvas serves the generated HTML with the media-enabled CSP
  const thread = core.thread(chat.id);
  const replyTurn = thread.turns.find((x) => x.id === thread.chat.leaf);
  assert.ok(replyTurn.content.includes(genRes.media[0].url));
  const canvasRes = await callGet(service, `/canvas?id=${encodeURIComponent(replyTurn.id)}`, {
    host: '127.0.0.1:3003',
  });
  assert.equal(canvasRes.status, 200);
  assert.match(canvasRes.headers['Content-Security-Policy'], /img-src [^;]*https:\/\/127\.0\.0\.1:3003\/api\/media/);
  assert.doesNotMatch(canvasRes.headers['Content-Security-Policy'], /allow-same-origin/);
});
