import assert from 'node:assert/strict';
import { posix } from 'node:path';

// Build synthetic paths at runtime. The release scan still rejects literal home paths.
const weightsPath = posix.join('/', 'Users', 'alice', 'secret.safetensors');

const mockObjectInfo = {
  CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }] } } },
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['real_model.safetensors']] } } },
  SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'Bloom' }] } } },
};

const mockWorkflow = {
  '1': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'Private prompt' } },
  '2': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'missing_model.safetensors' } },
  '3': { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: 'Bloom' } },
};

export function diagnosticsFetch(url, options) {
  const u = String(url);
  if (u.includes('comfy-diag.invalid')) {
    if (u.endsWith('/system_stats')) return Response.json({ system: { comfyui_version: '0.48.0' } });
    if (u.endsWith('/object_info')) return Response.json(mockObjectInfo);
    if (u.endsWith('/prompt')) {
      return new Response(
        JSON.stringify({
          error: {
            type: 'prompt_outputs_failed_validation',
            message: `Validation failed for ${weightsPath} sk-browser-secret-999`,
          },
          node_errors: {
            '2': {
              class_type: 'CheckpointLoaderSimple',
              errors: [
                {
                  type: 'value_not_in_list',
                  message: `Value not in list: ${weightsPath}`,
                  extra_info: {
                    input_name: 'ckpt_name',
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
    return Response.json({ ok: true });
  }

  if (u.endsWith('/models')) {
    const id = u.includes('127.0.0.1') ? 'local-diag' : 'remote-diag';
    return Response.json({ data: [{ id }] });
  }

  if (u.endsWith('/chat/completions')) {
    const body = JSON.parse(options.body || '{}');
    assert.equal(body.max_tokens, 450, 'diagnostic LLM request must cap max_tokens at 450');
    assert.equal(body.temperature, 0.2, 'diagnostic LLM request must send temperature 0.2');
    assert.equal(body.tools, undefined, 'diagnostic LLM request must not advertise tools');
    assert.equal(body.messages.length, 2, 'diagnostic LLM request must only send system + redacted report');
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes('sk-browser-secret-999'), false);
    assert.equal(serialized.includes(weightsPath), false);
    return Response.json({
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'The CheckpointLoaderSimple node rejected an unlisted checkpoint name. Select an installed checkpoint in Media Studio.',
          },
          finish_reason: 'stop',
        },
      ],
    });
  }

  return new Response('Unhandled URL: ' + u, { status: 404 });
}

export async function checkDiagnostics(p, core, shot, waitForPage) {
  await core.action('connect', {
    name: 'Local Llama',
    provider: 'compatible',
    url: 'http://127.0.0.1:18080/v1',
    key: '',
  });
  await core.action('connect', {
    name: 'Cloud API',
    provider: 'compatible',
    url: 'https://cloud-diag.invalid/v1',
    key: 'sk-browser-cloud-key',
  });
  await core.action('comfyConfig', { url: 'http://comfy-diag.invalid:8189' });
  const { workflow } = await core.action('comfyImport', {
    name: 'Broken Checkpoint Flow',
    workflowJson: JSON.stringify(mockWorkflow),
  });
  const room = core.state().rooms[0].id;
  const { job } = await core.action('comfyRun', {
    room,
    workflowId: workflow.id,
    values: { '1.text': 'SECRET_UI_PROMPT sk-browser-secret-999' },
  });

  // Wait for job to fail
  for (let i = 0; i < 60; i++) {
    const cur = (core.state().comfy?.jobs || []).find((j) => j.id === job.id);
    if (cur && cur.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 25));
  }

  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('https://127.0.0.1:3003/');
  await p.locator('.phone').waitFor();

  // Open Media Studio -> Queue -> verify default-off notice when tapping "Explain this failure"
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Media Studio', exact: true }).tap();
  await p.getByRole('button', { name: 'Queue', exact: true }).tap();
  await waitForPage('Queue');
  await p.getByRole('button', { name: 'Explain this failure' }).tap();
  await p.getByText(/Job diagnostics are off by default/i).waitFor();
  await shot('diagnostics-off-390');
  await p.getByRole('button', { name: 'Close app', exact: true }).tap();

  // Enable Settings -> Apps -> Job diagnostics
  await p.getByRole('button', { name: 'Settings', exact: true }).tap();
  await p.getByRole('button', { name: 'Apps', exact: true }).tap();
  await p.getByRole('button', { name: /Job diagnostics/i }).tap();
  const toggle = p.getByRole('switch', { name: 'Allow single-job diagnostics' });
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.tap();
  await p.waitForFunction(
    () => document.querySelector('[role="switch"][aria-label="Allow single-job diagnostics"]')?.getAttribute('aria-checked') === 'true',
  );
  await shot('diagnostics-settings-390');

  // Verify 320px phone width has zero horizontal overflow in Settings -> Apps -> Job diagnostics
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(150);
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
    false,
    'Settings -> Job diagnostics overflowed at 320px',
  );
  await p.setViewportSize({ width: 390, height: 844 });

  // Return to Media Studio -> Queue -> Explain this failure
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Media Studio', exact: true }).tap();
  await p.getByRole('button', { name: 'Queue', exact: true }).tap();
  await waitForPage('Queue');
  await p.getByRole('button', { name: 'Explain this failure' }).tap();

  const card = p.locator('.diagCard');
  await card.waitFor();
  await card.locator('.diagPreview').waitFor();
  const payloadText = await card.locator('.diagPreview').textContent();
  assert.ok(payloadText.includes('CheckpointLoaderSimple'));
  assert.ok(payloadText.includes('value_not_in_list'));
  assert.equal(payloadText.includes('sk-browser-secret-999'), false);
  assert.equal(payloadText.includes(weightsPath), false);
  assert.equal(payloadText.includes('SECRET_UI_PROMPT'), false);

  // Switch destination to Remote and verify Remote badge
  const select = card.locator('select');
  const remoteVal = await select.evaluate((el) => {
    const opt = [...el.options].find((o) => o.textContent.includes('Cloud API'));
    return opt ? opt.value : '';
  });
  assert.ok(remoteVal, 'Remote Cloud API option should be present');
  await select.selectOption(remoteVal);
  await card.locator('.diagBadge.remote').waitFor();
  await shot('diagnostics-preview-remote-390');

  // Check zero horizontal overflow at 320px and 1280px
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(150);
  assert.equal(
    await p.locator('.mediaStudio').evaluate((el) => el.scrollWidth > el.clientWidth + 1),
    false,
    'Diagnostic preview overflowed at 320px',
  );
  await shot('diagnostics-preview-320');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForTimeout(150);
  await shot('diagnostics-preview-desktop');
  await p.setViewportSize({ width: 390, height: 844 });

  // Send diagnostic once and verify inline explanation renders
  await card.getByRole('button', { name: 'Send diagnostic once' }).tap();
  await p.getByText(/Select an installed checkpoint in Media Studio/i).waitFor();
  await shot('diagnostics-explained-390');

  // Verify disclosure activity recorded in Settings -> Apps -> Job diagnostics
  await p.getByRole('button', { name: 'Close app', exact: true }).tap();
  await p.getByRole('button', { name: 'Settings', exact: true }).tap();
  if (!(await p.getByText('Disclosure activity').isVisible().catch(() => false))) {
    const appsBtn = p.getByRole('button', { name: 'Apps', exact: true });
    if (await appsBtn.isVisible().catch(() => false)) await appsBtn.tap();
    const diagBtn = p.getByRole('button', { name: /Job diagnostics/i });
    if (await diagBtn.isVisible().catch(() => false)) await diagBtn.tap();
  }
  await p.getByText(/Remote · ok/).waitFor();
  await shot('diagnostics-activity-390');
}
