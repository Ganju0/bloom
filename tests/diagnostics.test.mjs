import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { createCore } from '../server/core.mjs';
import {
  buildDiagnosticReport,
  classifyComfyErrorCode,
  isRemoteEndpoint,
  sanitizeFailureMeta,
} from '../server/diagnostics.mjs';

// Build synthetic paths at runtime. The release scan still rejects literal home paths.
const macHome = posix.join('/', 'Users', 'alice');
const linuxHome = posix.join('/', 'home', 'alice');
const weightsPath = posix.join(macHome, 'secret.safetensors');
const modelPath = posix.join(macHome, 'secret_models', 'private.safetensors');
const otherPath = posix.join('/', 'Users', 'secret', 'path');

const apiWorkflow = {
  '1': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'Initial prompt' } },
  '2': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'missing_model.safetensors' } },
  '3': { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: 'Bloom' } },
};

const sampleObjectInfo = {
  CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }] } } },
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['real_model.safetensors']] } } },
  SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'Bloom' }] } } },
};

function makeCoreWithMocks(dir, { comfyFailMode = 'validation', remoteUrl = 'https://api.example.com/v1', localUrl = 'http://127.0.0.1:8080/v1' } = {}) {
  const llmCalls = [];
  let comfyAttempts = 0;

  const fetcher = async (url, init = {}) => {
    const href = String(url);
    const bodyText = typeof init.body === 'string' ? init.body : '';

    // Mock ComfyUI server
    if (href.startsWith('http://127.0.0.1:8188')) {
      if (href.endsWith('/system_stats')) {
        return new Response(JSON.stringify({ system: { os: 'linux' } }), { status: 200 });
      }
      if (href.endsWith('/object_info')) {
        return new Response(JSON.stringify(sampleObjectInfo), { status: 200 });
      }
      if (href.endsWith('/prompt') && init.method === 'POST') {
        comfyAttempts += 1;
        if (comfyFailMode === 'validation') {
          return new Response(
            JSON.stringify({
              error: {
                type: 'prompt_outputs_failed_validation',
                message: `Prompt outputs failed validation for ${modelPath} with key sk-secret-99999`,
              },
              node_errors: {
                '2': {
                  class_type: 'CheckpointLoaderSimple',
                  errors: [
                    {
                      type: 'value_not_in_list',
                      message: `Value not in list: ckpt_name: ${modelPath}`,
                      details: 'expected CHECKPOINT_NAME got STRING at https://private.internal/token=abc123',
                      extra_info: {
                        input_name: 'ckpt_name',
                        received_value: modelPath,
                        expected_type: 'COMBO',
                        actual_type: 'STRING',
                      },
                    },
                  ],
                },
              },
            }),
            { status: 400 },
          );
        }
        if (comfyFailMode === 'oom') {
          return new Response(JSON.stringify({ prompt_id: 'pid-oom-' + comfyAttempts }), { status: 200 });
        }
        if (comfyFailMode === 'unknown') {
          return new Response(
            `Internal trace: File "${linuxHome}/ComfyUI/main.py", line 42, sk-secret-trace-1111 https://internal.corp/secret`,
            { status: 500 },
          );
        }
      }
      if (href.includes('/history/pid-oom-')) {
        const pid = href.split('/history/')[1];
        return new Response(
          JSON.stringify({
            [pid]: {
              status: {
                status_str: 'error',
                messages: [
                  [
                    'execution_error',
                    {
                      node_type: 'KSampler',
                      exception_type: 'OutOfMemoryError',
                      exception_message: `CUDA out of memory while loading ${weightsPath} sk-secret-oom-777`,
                      traceback: ['Traceback (most recent call last):', `File "${macHome}/ComfyUI/execution.py"`],
                    },
                  ],
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }

    // Mock LLM endpoints (local & remote)
    if (href.startsWith(localUrl) || href.startsWith(remoteUrl)) {
      if (href.endsWith('/models')) {
        const models = href.startsWith(localUrl) ? [{ id: 'local-diag-model' }] : [{ id: 'remote-diag-model' }];
        return new Response(JSON.stringify({ data: models }), { status: 200 });
      }
      if (href.endsWith('/chat/completions')) {
        const payload = JSON.parse(bodyText || '{}');
        llmCalls.push({ url: href, headers: init.headers || {}, payload });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: `Mock diagnostic for ${payload.model}: check CheckpointLoaderSimple value_not_in_list.`,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    return new Response('Unhandled URL: ' + href, { status: 500 });
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher });
  return { core, llmCalls, getComfyAttempts: () => comfyAttempts };
}

async function waitForJobTerminal(core, jobId, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const job = (core.state().comfy?.jobs || []).find((j) => j.id === jobId);
    if (job && (job.status === 'failed' || job.status === 'done' || job.status === 'interrupted')) return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for ComfyUI job ' + jobId);
}

test('unit helpers classify endpoints, allowlist error codes, and strip secrets/paths/URLs', () => {
  assert.equal(isRemoteEndpoint('http://127.0.0.1:8080/v1'), false);
  assert.equal(isRemoteEndpoint('http://localhost:11434/v1'), false);
  assert.equal(isRemoteEndpoint('http://192.168.1.40:8080/v1'), false);
  assert.equal(isRemoteEndpoint('http://10.0.0.5:8080/v1'), false);
  assert.equal(isRemoteEndpoint('http://mybox.local:8080/v1'), false);
  assert.equal(isRemoteEndpoint('https://api.openai.com/v1'), true);
  assert.equal(isRemoteEndpoint('https://openrouter.ai/api/v1'), true);

  assert.equal(classifyComfyErrorCode({ errorType: 'value_not_in_list' }), 'value_not_in_list');
  assert.equal(classifyComfyErrorCode({ exceptionType: 'OutOfMemoryError' }), 'out_of_memory');
  assert.equal(classifyComfyErrorCode({ exceptionType: 'WeirdCustomException_sk-secret' }), 'unknown_error');

  const meta = sanitizeFailureMeta({
    stage: 'validation',
    nodeType: `CheckpointLoaderSimple ${otherPath}`,
    errorCode: 'value_not_in_list',
    expectedType: 'COMBO',
    actualType: 'STRING',
    httpStatus: 400,
    rawLeak: 'sk-secret-12345 https://evil.example/key=1',
  });
  // Node type with spaces/slashes is rejected by strict identifier allowlist
  assert.equal(meta.nodeType, null);
  assert.equal(meta.expectedType, 'COMBO');
  assert.equal(meta.actualType, 'STRING');
  assert.equal(meta.httpStatus, 400);
  assert.equal('rawLeak' in meta, false);

  const report = buildDiagnosticReport(
    {
      id: 'job-1',
      status: 'failed',
      workflowName: 'Portrait Gen',
      createdAt: 1000,
      updatedAt: 3500,
      retryCount: 1,
    },
    {
      stage: 'validation',
      nodeType: 'CheckpointLoaderSimple',
      errorCode: 'value_not_in_list',
      expectedType: 'COMBO',
      actualType: 'STRING',
      httpStatus: 400,
      retried: true,
    },
  );
  assert.deepEqual(Object.keys(report).sort(), [
    'actualType',
    'errorCode',
    'expectedType',
    'httpStatus',
    'jobKind',
    'jobStatus',
    'nodeType',
    'reason',
    'retryStatus',
    'schema',
    'stage',
    'timing',
    'workflowKind',
  ]);
  assert.equal(report.timing.durationMs, 2500);
  assert.deepEqual(report.retryStatus, { attempted: 1, retried: true, cancelled: false });
});

test('diagnostics default off, redact synthetic secrets/unrelated jobs, scope approvals, and persist disclosures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-diag-'));
  try {
    const { core, llmCalls, getComfyAttempts } = makeCoreWithMocks(dir, { comfyFailMode: 'validation' });
    const s0 = core.state();
    assert.equal(s0.diagnostics.enabled, false, 'diagnostics must default to off');
    assert.deepEqual(s0.diagnostics.disclosures, []);

    const roomA = s0.rooms[0].id;
    const roomBRes = await core.action('room', { name: 'Other Private Room' });
    const roomB = roomBRes.room;

    // Add local and remote connections
    const localConnRes = await core.action('connect', {
      name: 'Local Llama',
      url: 'http://127.0.0.1:8080/v1',
      key: 'sk-local-api-key-DO-NOT-LEAK',
      models: ['local-diag-model'],
    });
    const remoteConnRes = await core.action('connect', {
      name: 'Cloud API',
      url: 'https://api.example.com/v1',
      key: 'sk-remote-api-key-DO-NOT-LEAK',
      models: ['remote-diag-model'],
    });
    const conns = core.state().connections;
    const localConn = conns.find((c) => c.name === 'Local Llama');
    const remoteConn = conns.find((c) => c.name === 'Cloud API');

    // Configure ComfyUI and save workflow
    await core.action('comfyConfig', { url: 'http://127.0.0.1:8188' });
    const wfRes = await core.action('comfyImport', {
      name: 'Secret Portrait Workflow',
      workflowJson: JSON.stringify(apiWorkflow),
    });
    const wfId = wfRes.workflow.id;

    // Run a failed job in roomA with synthetic secrets in prompt
    const jobARes = await core.action('comfyRun', {
      room: roomA,
      workflowId: wfId,
      values: { '1.text': 'TOP_SECRET_PROMPT_ALPHA sk-prompt-secret-4444' },
    });
    const jobA = await waitForJobTerminal(core, jobARes.job.id);
    assert.equal(jobA.status, 'failed');

    // Run an unrelated failed job in roomB with different synthetic secrets
    const jobBRes = await core.action('comfyRun', {
      room: roomB,
      workflowId: wfId,
      values: { '1.text': 'UNRELATED_ROOM_B_SECRET_BETA' },
    });
    const jobB = await waitForJobTerminal(core, jobBRes.job.id);
    assert.equal(jobB.status, 'failed');

    const comfyAttemptsBeforeDiag = getComfyAttempts();

    // 1. Default-off rejects preview
    await assert.rejects(
      () => core.action('diagnosticPreview', { room: roomA, jobId: jobA.id, connectionId: localConn.id, modelId: 'local-diag-model' }),
      /are off/i,
    );

    // 2. Enable diagnostics
    const enabledRes = await core.action('diagnosticSettings', { enabled: true });
    assert.equal(enabledRes.diagnostics.enabled, true);

    // 3. Cross-room access rejected
    await assert.rejects(
      () => core.action('diagnosticPreview', { room: roomA, jobId: jobB.id, connectionId: localConn.id, modelId: 'local-diag-model' }),
      /belongs to another room/i,
    );

    // 4. Preview for local destination shows exact redacted payload + Local badge
    const localPreview = await core.action('diagnosticPreview', {
      room: roomA,
      jobId: jobA.id,
      connectionId: localConn.id,
      modelId: 'local-diag-model',
    });
    assert.equal(localPreview.destination.remote, false);
    assert.equal(localPreview.destination.connectionId, localConn.id);
    assert.equal(localPreview.destination.modelId, 'local-diag-model');
    assert.equal(localPreview.report.stage, 'validation');
    assert.equal(localPreview.report.nodeType, 'CheckpointLoaderSimple');
    assert.equal(localPreview.report.errorCode, 'value_not_in_list');
    assert.equal(localPreview.report.expectedType, 'COMBO');
    assert.equal(localPreview.report.actualType, 'STRING');

    // Verify synthetic secrets, paths, URLs, prompts, and unrelated job never enter preview
    const previewSerialized = JSON.stringify(localPreview);
    for (const forbidden of [
      'sk-secret-99999',
      'sk-local-api-key-DO-NOT-LEAK',
      'sk-remote-api-key-DO-NOT-LEAK',
      'sk-prompt-secret-4444',
      modelPath,
      'https://private.internal/token=abc123',
      'TOP_SECRET_PROMPT_ALPHA',
      'UNRELATED_ROOM_B_SECRET_BETA',
      jobB.id,
    ]) {
      assert.equal(previewSerialized.includes(forbidden), false, `Preview leaked forbidden token: ${forbidden}`);
    }

    // 5. Provider switch after preview is rejected
    await assert.rejects(
      () =>
        core.action('diagnosticExplain', {
          room: roomA,
          jobId: jobA.id,
          approvalId: localPreview.approvalId,
          connectionId: remoteConn.id,
          modelId: 'remote-diag-model',
        }),
      /Destination model or provider changed/i,
    );

    // 6. Cross-room explain with valid approvalId is rejected
    await assert.rejects(
      () =>
        core.action('diagnosticExplain', {
          room: roomB,
          jobId: jobA.id,
          approvalId: localPreview.approvalId,
          connectionId: localConn.id,
          modelId: 'local-diag-model',
        }),
      /belongs to another room/i,
    );

    // 7. Revoking diagnostics invalidates pending approval even after re-enabling
    await core.action('diagnosticSettings', { enabled: false });
    await core.action('diagnosticSettings', { enabled: true });
    await assert.rejects(
      () =>
        core.action('diagnosticExplain', {
          room: roomA,
          jobId: jobA.id,
          approvalId: localPreview.approvalId,
          connectionId: localConn.id,
          modelId: 'local-diag-model',
        }),
      /already been used or revoked|settings changed/i,
    );

    // 8. Fresh preview on Remote destination shows remote: true and sends exact payload once
    const remotePreview = await core.action('diagnosticPreview', {
      room: roomA,
      jobId: jobA.id,
      connectionId: remoteConn.id,
      modelId: 'remote-diag-model',
    });
    assert.equal(remotePreview.destination.remote, true);

    const explainRes = await core.action('diagnosticExplain', {
      room: roomA,
      jobId: jobA.id,
      approvalId: remotePreview.approvalId,
      connectionId: remoteConn.id,
      modelId: 'remote-diag-model',
    });
    assert.match(explainRes.explanation, /CheckpointLoaderSimple/);
    assert.equal(explainRes.disclosure.destinationRemote, true);
    assert.equal(explainRes.disclosure.status, 'ok');

    // Verify captured outgoing LLM request has NO tools, NO chat history, NO secrets, and matches preview report verbatim
    assert.equal(llmCalls.length, 1);
    const sent = llmCalls[0].payload;
    assert.equal(sent.tools, undefined, 'diagnostic call must not expose any tools');
    assert.equal(sent.messages.length, 2, 'diagnostic call must contain only system + single user report');
    assert.deepEqual(JSON.parse(sent.messages[1].content), remotePreview.report);
    const wireText = JSON.stringify(sent);
    for (const forbidden of [
      'sk-secret-99999',
      'sk-prompt-secret-4444',
      modelPath,
      'https://private.internal/token=abc123',
      'TOP_SECRET_PROMPT_ALPHA',
      'UNRELATED_ROOM_B_SECRET_BETA',
      'Other Private Room',
    ]) {
      assert.equal(wireText.includes(forbidden), false, `Outgoing provider request leaked: ${forbidden}`);
    }

    // Verify zero workflow edit or ComfyUI retry occurred
    assert.equal(getComfyAttempts(), comfyAttemptsBeforeDiag, 'diagnostic must not retry ComfyUI job');

    // 9. One-request-only: reusing the same approvalId is rejected
    await assert.rejects(
      () =>
        core.action('diagnosticExplain', {
          room: roomA,
          jobId: jobA.id,
          approvalId: remotePreview.approvalId,
          connectionId: remoteConn.id,
          modelId: 'remote-diag-model',
        }),
      /already been used or revoked/i,
    );

    // 10. Disconnecting the approved connection after preview is rejected
    const flipPreview = await core.action('diagnosticPreview', {
      room: roomA,
      jobId: jobA.id,
      connectionId: localConn.id,
      modelId: 'local-diag-model',
    });
    assert.equal(flipPreview.destination.remote, false);
    await core.action('disconnect', { id: localConn.id });
    await assert.rejects(
      () =>
        core.action('diagnosticExplain', {
          room: roomA,
          jobId: jobA.id,
          approvalId: flipPreview.approvalId,
          connectionId: localConn.id,
          modelId: 'local-diag-model',
        }),
      /no longer available/i,
    );

    // 11. Disclosure Activity persists across restart
    core.close();
    const reopened = createCore(join(dir, 'bloom.db'));
    const sAfter = reopened.state();
    assert.equal(sAfter.diagnostics.enabled, true);
    assert.equal(sAfter.diagnostics.disclosures.length, 1);
    assert.equal(sAfter.diagnostics.disclosures[0].jobId, jobA.id);
    assert.equal(sAfter.diagnostics.disclosures[0].destinationRemote, true);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('execution OOM and unknown errors map to bounded allowlisted reports without raw traces', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-diag-oom-'));
  try {
    const { core } = makeCoreWithMocks(dir, { comfyFailMode: 'oom' });
    const room = core.state().rooms[0].id;
    await core.action('connect', {
      name: 'Local',
      url: 'http://127.0.0.1:8080/v1',
      models: ['local-diag-model'],
    });
    const conn = core.state().connections.find((c) => c.name === 'Local');
    await core.action('comfyConfig', { url: 'http://127.0.0.1:8188' });
    const wf = (await core.action('comfyImport', { name: 'OOM Flow', workflowJson: JSON.stringify(apiWorkflow) })).workflow;
    await core.action('diagnosticSettings', { enabled: true });

    const jobRes = await core.action('comfyRun', { room, workflowId: wf.id, values: {} });
    const job = await waitForJobTerminal(core, jobRes.job.id);
    assert.equal(job.status, 'failed');

    const preview = await core.action('diagnosticPreview', {
      room,
      jobId: job.id,
      connectionId: conn.id,
      modelId: 'local-diag-model',
    });
    assert.equal(preview.report.stage, 'execution');
    assert.equal(preview.report.nodeType, 'KSampler');
    assert.equal(preview.report.errorCode, 'out_of_memory');
    assert.equal(JSON.stringify(preview).includes('sk-secret-oom-777'), false);
    assert.equal(JSON.stringify(preview).includes(`${macHome}/`), false);
    core.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const dir2 = mkdtempSync(join(tmpdir(), 'bloom-diag-unk-'));
  try {
    const { core } = makeCoreWithMocks(dir2, { comfyFailMode: 'unknown' });
    const room = core.state().rooms[0].id;
    await core.action('connect', {
      name: 'Local',
      url: 'http://127.0.0.1:8080/v1',
      models: ['local-diag-model'],
    });
    const conn = core.state().connections.find((c) => c.name === 'Local');
    await core.action('comfyConfig', { url: 'http://127.0.0.1:8188' });
    const wf = (await core.action('comfyImport', { name: 'Unknown Flow', workflowJson: JSON.stringify(apiWorkflow) })).workflow;
    await core.action('diagnosticSettings', { enabled: true });

    const jobRes = await core.action('comfyRun', { room, workflowId: wf.id, values: {} });
    const job = await waitForJobTerminal(core, jobRes.job.id);
    assert.equal(job.status, 'failed');

    const preview = await core.action('diagnosticPreview', {
      room,
      jobId: job.id,
      connectionId: conn.id,
      modelId: 'local-diag-model',
    });
    assert.equal(preview.report.stage, 'submit');
    assert.equal(preview.report.errorCode, 'http_5xx');
    assert.equal(preview.report.httpStatus, 500);
    assert.equal(JSON.stringify(preview).includes('sk-secret-trace-1111'), false);
    assert.equal(JSON.stringify(preview).includes('internal.corp'), false);
    assert.equal(JSON.stringify(preview).includes(`${linuxHome}/`), false);
    core.close();
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('diagnosticExplain sends max_tokens 450 and temperature 0.2, and disclosures scope per room before limit (F-09, F-10)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-diag-f09-f10-'));
  try {
    const { core, llmCalls } = makeCoreWithMocks(dir);
    const roomA = core.state().rooms[0].id;
    const roomB = (await core.action('room', { name: 'Room B Isolated' })).room;
    const chatA = core.state().chats.find((c) => c.room === roomA).id;

    await core.action('connect', {
      name: 'Local Llama',
      url: 'http://127.0.0.1:8080/v1',
      key: 'sk-local-secret-9999',
      models: ['local-diag-model'],
    });
    const conn = core.state().connections.find((c) => c.name === 'Local Llama');
    await core.action('comfyConfig', { url: 'http://127.0.0.1:8188' });
    const wfA = (await core.action('comfyImport', { name: 'RoomA Workflow', workflowJson: JSON.stringify(apiWorkflow) })).workflow;
    const wfB = (await core.action('comfyImport', { name: 'RoomB Workflow', workflowJson: JSON.stringify(apiWorkflow) })).workflow;

    await core.action('diagnosticSettings', { enabled: true, room: roomA });

    // Create 1 failed job in roomA and explain it
    const jobA = await waitForJobTerminal(
      core,
      (await core.action('comfyRun', { room: roomA, chat: chatA, workflowId: wfA.id, values: { '1.text': 'SECRET_A' } })).job.id,
    );
    const prevA = await core.action('diagnosticPreview', {
      room: roomA,
      jobId: jobA.id,
      connectionId: conn.id,
      modelId: 'local-diag-model',
    });
    await core.action('diagnosticExplain', {
      room: roomA,
      jobId: jobA.id,
      approvalId: prevA.approvalId,
      connectionId: conn.id,
      modelId: 'local-diag-model',
    });

    // F-09: Verify exact wire payload parameters, message count, no tools, and redaction
    assert.equal(llmCalls.length, 1);
    const req = llmCalls[0].payload;
    assert.equal(req.max_tokens, 450, 'diagnostic request must send max_tokens: 450');
    assert.equal(req.temperature, 0.2, 'diagnostic request must send temperature: 0.2');
    assert.equal(req.tools, undefined, 'diagnostic request must not send tools');
    assert.equal(req.messages.length, 2, 'diagnostic request must send system + report messages');
    assert.equal(req.messages[0].role, 'system');
    assert.equal(req.messages[1].role, 'user');
    const serialized = JSON.stringify(req);
    assert.equal(serialized.includes('sk-local-secret-9999'), false);
    assert.equal(serialized.includes('SECRET_A'), false);
    assert.equal(serialized.includes(`${linuxHome}/`), false);

    // F-10: Create 32 disclosures in roomB so roomB would crowd out roomA if LIMIT were applied globally
    const jobB = await waitForJobTerminal(
      core,
      (await core.action('comfyRun', { room: roomB, workflowId: wfB.id, values: { '1.text': 'SECRET_B' } })).job.id,
    );
    for (let i = 0; i < 32; i++) {
      const prevB = await core.action('diagnosticPreview', {
        room: roomB,
        jobId: jobB.id,
        connectionId: conn.id,
        modelId: 'local-diag-model',
      });
      await core.action('diagnosticExplain', {
        room: roomB,
        jobId: jobB.id,
        approvalId: prevB.approvalId,
        connectionId: conn.id,
        modelId: 'local-diag-model',
      });
    }

    // Room A settings and state must return only Room A's disclosure, not crowded out by Room B's 32
    const settingsA = await core.action('diagnosticSettings', { enabled: true, room: roomA });
    assert.equal(settingsA.diagnostics.disclosures.length, 1);
    assert.equal(settingsA.diagnostics.disclosures[0].room, roomA);
    assert.equal(settingsA.diagnostics.disclosures[0].workflowName, 'RoomA Workflow');

    const settingsB = await core.action('diagnosticSettings', { enabled: true, room: roomB });
    assert.equal(settingsB.diagnostics.disclosures.length, 30);
    assert.ok(settingsB.diagnostics.disclosures.every((d) => d.room === roomB));

    const st = core.state();
    const stateRoomA = st.rooms.find((r) => r.id === roomA);
    const stateRoomB = st.rooms.find((r) => r.id === roomB);
    assert.equal(stateRoomA.diagnosticDisclosures.length, 1);
    assert.equal(stateRoomA.diagnosticDisclosures[0].room, roomA);
    assert.equal(stateRoomB.diagnosticDisclosures.length, 30);
    assert.ok(stateRoomB.diagnosticDisclosures.every((d) => d.room === roomB));

    // Stale/deleted room selection must be rejected
    await assert.rejects(
      () => core.action('diagnosticSettings', { enabled: true, room: 'nonexistent-room-id' }),
      /not found/i,
    );

    // Activity in chatA includes the redacted job_diagnostic entry
    const threadA = core.thread(chatA);
    const diagActions = (threadA.recentActions || []).filter((a) => a.tool === 'job_diagnostic');
    assert.equal(diagActions.length, 1);
    assert.equal(diagActions[0].status, 'ok');
    assert.equal(JSON.stringify(diagActions[0]).includes('SECRET_A'), false);

    core.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
