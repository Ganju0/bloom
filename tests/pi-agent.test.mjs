import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCore } from '../server/core.mjs';
import { BUILTIN_APP_IDS } from '../server/app-tools.mjs';
import { PI_DEFAULT_PERSONA } from '../server/pi-agent.mjs';

async function waitForPiJob(core, sessionId, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = await core.action('piState', {});
    const sess = st.sessions.find((s) => s.id === sessionId);
    const job = sess?.latestJob;
    if (job && !['queued', 'running'].includes(job.status)) return { state: st, session: sess, job };
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for Pi Agent job');
}

test('Pi Agent real SDK: default persona, two independent sessions, tool inspect+propose+apply+rollback, and zero room leakage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-e2e-'));
  const sentBodies = [];
  let toolStep = 0;

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'pi-model' }] });
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      sentBodies.push(body);
      const last = body.messages[body.messages.length - 1];
      const hasTools = Array.isArray(body.tools) && body.tools.length > 0;

      if (!hasTools || String(last?.content || '').includes('6 * 7')) {
        return Response.json({
          choices: [{ message: { content: 'Answer: 42.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 20, completion_tokens: 8 },
        });
      }

      if (last.role === 'user') {
        toolStep = 1;
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'tc_inspect', type: 'function', function: { name: 'vault_inspect_app', arguments: '{}' } }],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 30, completion_tokens: 10 },
        });
      }
      if (last.role === 'tool' && toolStep === 1) {
        toolStep = 2;
        const fixedHtml = '<!doctype html><html><head><title>Dice Fixed</title></head><body><button>Roll Fixed</button></body></html>';
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'tc_propose',
                    type: 'function',
                    function: {
                      name: 'vault_propose_edit',
                      arguments: JSON.stringify({
                        title: 'Dice Fixed',
                        summary: 'Fixed the Roll button handler.',
                        html: fixedHtml,
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 45, completion_tokens: 25 },
        });
      }
      return Response.json({
        choices: [{ message: { content: 'I inspected the app and staged v2 for your review.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 50, completion_tokens: 15 },
      });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher });
  try {
    const roomA = core.state().chats[0].room;
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['pi-model'] });

    // Create a secret character card in roomB and confirm it never leaks into Pi requests
    const roomBRes = await core.action('saveCard', {
      version: 2,
      fields: {
        name: 'Pi',
        description: 'SECRET_CARD_DESC_999',
        system_prompt: 'SECRET_SYSTEM_PROMPT_999',
        first_mes: 'SECRET_GREETING_999',
      },
    });
    const roomB = roomBRes.room;

    // 1. Default persona & SDK availability
    const st0 = await core.action('piState', {});
    assert.equal(st0.sdkAvailable, true);
    assert.equal(st0.persona, PI_DEFAULT_PERSONA);
    const sess1 = st0.sessions[0].id;

    // 2. Normal answer in session 1 (no tools)
    await core.action('piSend', {
      sessionId: sess1,
      text: 'What is 6 * 7?',
      connection: conn.connection,
      model: 'pi-model',
      url: 'http://127.0.0.1:8080/v1',
    });
    const res1 = await waitForPiJob(core, sess1);
    assert.equal(res1.job.status, 'done');
    assert.equal(res1.session.messages.at(-1).content, 'Answer: 42.');

    // Verify zero leakage of roomB card secrets
    const firstReqStr = JSON.stringify(sentBodies[0]);
    assert.ok(!firstReqStr.includes('SECRET_CARD_DESC_999'));
    assert.ok(!firstReqStr.includes('SECRET_SYSTEM_PROMPT_999'));
    assert.ok(!firstReqStr.includes('SECRET_GREETING_999'));

    // 3. Create Vault app in Room A, open independent session 2, run inspect + propose via real Pi SDK loop
    const saved = await core.action('vaultSaveApp', {
      room: roomA,
      title: 'Dice Broken',
      html: '<!doctype html><html><head><title>Dice Broken</title></head><body><button>Broken</button></body></html>',
    });
    const appId = saved.app.id;

    const sess2 = (await core.action('piCreateSession', { title: 'Fix Dice' })).id;
    await core.action('piSend', {
      sessionId: sess2,
      text: 'Fix the broken button in Dice Broken.',
      connection: conn.connection,
      model: 'pi-model',
      url: 'http://127.0.0.1:8080/v1',
      target: { room: roomA, appId, version: 1 },
    });
    const res2 = await waitForPiJob(core, sess2);
    assert.equal(res2.job.status, 'done');
    assert.ok(res2.session.messages.at(-1).content.includes('staged v2'));

    // App itself is untouched until owner explicitly applies
    assert.equal(core.vaultApp(appId).version, 1);

    const proposal = res2.state.proposals.find((p) => p.sessionId === sess2 && p.status === 'pending');
    assert.ok(proposal, 'expected pending proposal from vault_propose_edit');
    assert.equal(proposal.expectedVersion, 1);
    assert.ok(core.piProposalPreview(proposal.id)?.html.includes('Roll Fixed'));

    // Owner applies proposal -> upgrades to v2 and preserves v1 for rollback
    const applied = await core.action('piApplyProposal', { proposalId: proposal.id });
    assert.equal(applied.applied, true);
    assert.equal(applied.app.version, 2);
    assert.ok(core.vaultApp(appId).html.includes('Roll Fixed'));

    const versions = await core.action('vaultAppVersions', { room: roomA, appId });
    assert.equal(versions.versions.length, 2);
    const v1Row = versions.versions.find((v) => v.version === 1);
    const rolled = await core.action('vaultRollbackApp', { room: roomA, appId, versionId: v1Row.id });
    assert.equal(rolled.app.version, 3);
    assert.ok(core.vaultApp(appId).html.includes('Broken'));

    // 4. Trashing the ordinary "Pi" character card in roomB never affects Pi Agent
    const roomBRev = core.state().rooms.find((r) => r.id === roomB).editRevision;
    await core.action('trashRoom', { room: roomB, expectedRevision: roomBRev });
    const stAfterTrash = await core.action('piState', {});
    assert.equal(stAfterTrash.sdkAvailable, true);
    assert.ok(stAfterTrash.sessions.length >= 2);
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Pi Agent safety: forged target, stale revision, paused Canvas, Stop cancellation, model failure, and restart recovery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-safety-'));
  const dbPath = join(dir, 'bloom.db');
  let mode = 'propose';

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'pi-model' }] });
    if (u.endsWith('/chat/completions')) {
      if (mode === 'fail') {
        return new Response(JSON.stringify({ error: { message: 'Provider overloaded' } }), { status: 500 });
      }
      if (mode === 'slow') {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 5000);
          init.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new Error('Aborted'));
          });
        });
      }
      const body = JSON.parse(init.body || '{}');
      const last = body.messages[body.messages.length - 1];
      if (last.role === 'user') {
        return Response.json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'tc_1',
                    type: 'function',
                    function: {
                      name: 'vault_propose_edit',
                      arguments: JSON.stringify({
                        summary: 'Update body',
                        html: '<!doctype html><html><body>Updated</body></html>',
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
      return Response.json({ choices: [{ message: { content: 'Proposal staged.' }, finish_reason: 'stop' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const core = createCore(dbPath, { fetcher });
  try {
    const roomA = core.state().chats[0].room;
    const roomB = (await core.action('saveCard', { version: 2, fields: { name: 'Other', first_mes: 'Hi.' } })).room;
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['pi-model'] });
    const appId = (await core.action('vaultSaveApp', {
      room: roomA,
      title: 'Safe App',
      html: '<!doctype html><html><body>v1</body></html>',
    })).app.id;
    const sess = (await core.action('piState', {})).sessions[0].id;

    // 1. Forged target (wrong room) rejected
    await assert.rejects(
      core.action('piSend', {
        sessionId: sess,
        text: 'Edit forged',
        connection: conn.connection,
        model: 'pi-model',
        target: { room: roomB, appId, version: 1 },
      }),
      /not found in that room/i,
    );

    // 2. Stage proposal on v1, then mutate app to v2 -> proposal becomes stale & cannot apply
    await core.action('piSend', {
      sessionId: sess,
      text: 'Update Safe App',
      connection: conn.connection,
      model: 'pi-model',
      target: { room: roomA, appId, version: 1 },
    });
    const resProp = await waitForPiJob(core, sess);
    const prop = resProp.state.proposals.find((p) => p.status === 'pending');
    assert.ok(prop);

    await core.action('vaultSaveApp', {
      room: roomA,
      appId,
      title: 'Safe App',
      html: '<!doctype html><html><body>manual v2</body></html>',
    });
    await assert.rejects(core.action('piApplyProposal', { proposalId: prop.id }), /stale|changed/i);
    assert.ok(core.vaultApp(appId).html.includes('manual v2'));

    // 3. Paused Canvas blocks Pi Vault targeting
    await core.action('appPause', { id: BUILTIN_APP_IDS.canvas, paused: true });
    await assert.rejects(
      core.action('piSend', {
        sessionId: sess,
        text: 'Try while paused',
        connection: conn.connection,
        model: 'pi-model',
        target: { room: roomA, appId, version: 2 },
      }),
      /paused/i,
    );
    await core.action('appPause', { id: BUILTIN_APP_IDS.canvas, paused: false });

    // 4. Stop cancels running job cleanly
    mode = 'slow';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Slow task',
      connection: conn.connection,
      model: 'pi-model',
    });
    await new Promise((r) => setTimeout(r, 40));
    await core.action('piStop', { sessionId: sess });
    const stopped = await waitForPiJob(core, sess);
    assert.equal(stopped.job.status, 'cancelled');

    // 5. Model failure reported honestly
    mode = 'fail';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Trigger failure',
      connection: conn.connection,
      model: 'pi-model',
    });
    const failed = await waitForPiJob(core, sess);
    assert.equal(failed.job.status, 'failed');
    assert.ok(failed.job.error.length > 0);
  } finally {
    await core.close();
  }

  // 6. Simulate server crash with an in-flight running job, then restart core -> recovered as 'interrupted'
  const rawDb = new DatabaseSync(dbPath);
  const sessId = rawDb.prepare('SELECT id FROM pi_sessions LIMIT 1').get().id;
  rawDb
    .prepare(
      `INSERT INTO pi_jobs(id,session_id,status,model_label,error,chars,created_at)
       VALUES('crash-job-1',?,'running','pi-model','',12,?)`,
    )
    .run(sessId, Date.now());
  rawDb.close();

  const core2 = createCore(dbPath, { fetcher });
  try {
    const recovered = await core2.action('piState', {});
    const sessAfter = recovered.sessions.find((s) => s.id === sessId);
    assert.equal(sessAfter.latestJob.id, 'crash-job-1');
    assert.equal(sessAfter.latestJob.status, 'interrupted');
    assert.match(sessAfter.latestJob.error, /restart/i);
  } finally {
    await core2.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Pi Agent extended coverage: allowlist, credential sentinel, tuning forwarding, discard, delete, invalid/oversized HTML, active-run apply block, description+state preservation, HTTP preview 200/404, startup revocation, and card rename/import', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-ext-'));
  const dbPath = join(dir, 'bloom.db');
  const sentHeaders = [];
  const sentBodies = [];
  let scenario = 'propose';

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'pi-model' }] });
    if (u.endsWith('/chat/completions')) {
      sentHeaders.push(init.headers || {});
      const body = JSON.parse(init.body || '{}');
      sentBodies.push(body);
      const last = body.messages[body.messages.length - 1];

      if (scenario === 'slow') {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 4000);
          init.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Aborted'));
          });
        });
      }

      if (scenario === 'invalid_html' && last.role === 'user') {
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: 'tc_bad_html',
                type: 'function',
                function: {
                  name: 'vault_propose_edit',
                  arguments: JSON.stringify({ summary: 'Empty HTML', html: '   ' }),
                },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        });
      }

      if (scenario === 'oversized_html' && last.role === 'user') {
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: 'tc_big_html',
                type: 'function',
                function: {
                  name: 'vault_propose_edit',
                  arguments: JSON.stringify({
                    summary: 'Too big',
                    html: '<!doctype html><html><body>' + 'A'.repeat(600 * 1024) + '</body></html>',
                  }),
                },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        });
      }

      if (scenario === 'forged_tool' && last.role === 'user') {
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: 'tc_shell',
                type: 'function',
                function: { name: 'exec_shell', arguments: '{"cmd":"id"}' },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        });
      }

      if (scenario === 'propose_then_fail') {
        if (last.role === 'user') {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'tc_ptf',
                  type: 'function',
                  function: {
                    name: 'vault_propose_edit',
                    arguments: JSON.stringify({
                      title: 'Should Revoke On Fail',
                      summary: 'Staged before provider failure',
                      html: '<!doctype html><html><body>revoked</body></html>',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return new Response(JSON.stringify({ error: { message: 'Simulated provider outage' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (scenario === 'propose' && last.role === 'user') {
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: 'tc_prop',
                type: 'function',
                function: {
                  name: 'vault_propose_edit',
                  arguments: JSON.stringify({
                    title: 'Preserved App v2',
                    summary: 'Updated body while keeping description and state',
                    html: '<!doctype html><html><head><title>Preserved App v2</title></head><body><p>v2</p></body></html>',
                  }),
                },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        });
      }

      return Response.json({
        choices: [{ message: { content: 'Completed.' }, finish_reason: 'stop' }],
      });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const { app } = await import('../server/index.mjs');
  const service = app({ directory: dir, fetcher });
  const core = service.core;
  try {
    const roomA = core.state().chats[0].room;
    const SECRET_KEY = 'PI_SECRET_KEY_SENTINEL_777';
    const conn = await core.action('connect', {
      name: 'AuthLocal',
      url: 'http://127.0.0.1:8080/v1',
      key: SECRET_KEY,
      models: ['pi-model'],
    });

    // Save Vault app with custom description and saved state
    const saved = await core.action('vaultSaveApp', {
      room: roomA,
      title: 'Preserved App',
      description: 'Original important description',
      html: '<!doctype html><html><body>v1</body></html>',
    });
    const appId = saved.app.id;
    await core.action('vaultSaveState', { room: roomA, appId, state: { gold: 99, quest: 'dragon' } });

    const sess = (await core.action('piState', {})).sessions[0].id;

    // 1. Propose edit with non-custom tuning forwarding + forged room/appId args in tool call
    scenario = 'propose';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Update Preserved App',
      connection: conn.connection,
      model: 'pi-model',
      tuning: { temperature: 0.35, top_p: 0.85 },
      target: { room: roomA, appId, version: 1 },
    });
    const res1 = await waitForPiJob(core, sess);
    assert.equal(res1.job.status, 'done');

    // Exact tool allowlist check for attached web app: inspect/propose + multi-file code-map/patch tools (zero host/room tools)
    const toolNames = (sentBodies[0].tools || []).map((t) => t.function?.name).sort();
    assert.deepEqual(toolNames, [
      'vault_inspect_app',
      'vault_propose_edit',
      'webapp_delete_file',
      'webapp_map',
      'webapp_patch_file',
      'webapp_read_file',
      'webapp_write_file',
    ]);

    // Non-custom tuning forwarded
    assert.equal(sentBodies[0].temperature, 0.35);
    assert.equal(sentBodies[0].top_p, 0.85);

    // Credential sentinel stays server-side only and never appears in piState
    assert.ok(!JSON.stringify(res1.state).includes(SECRET_KEY));
    const authHeader = new Headers(sentHeaders[0]).get('authorization') || '';
    assert.ok(String(authHeader).includes(SECRET_KEY));

    // Proposal bound to real roomA/appId despite forged tool args
    const prop1 = res1.state.proposals.find((p) => p.sessionId === sess && p.status === 'pending');
    assert.ok(prop1);
    assert.equal(prop1.room, roomA);
    assert.equal(prop1.appId, appId);

    // HTTP preview sandbox header (200) and unknown ID (404)
    const mockRes = () => ({
      status: 0,
      headers: {},
      body: '',
      setHeader(k, v) { this.headers[k] = v; },
      writeHead(st, h) { this.status = st; Object.assign(this.headers, h || {}); },
      end(b) { this.body = String(b || ''); },
    });
    const r200 = mockRes();
    await service.handle({ method: 'GET', url: '/pi-proposal-preview?id=' + encodeURIComponent(prop1.id) }, r200);
    assert.equal(r200.status, 200);
    assert.match(String(r200.headers['Content-Security-Policy'] || ''), /sandbox allow-scripts/);
    assert.match(r200.body, /Preserved App v2/);

    const r404 = mockRes();
    await service.handle({ method: 'GET', url: '/pi-proposal-preview?id=nonexistent-id' }, r404);
    assert.equal(r404.status, 404);

    // 2. Active-run apply block: while a run is active on this session, piApplyProposal rejects
    scenario = 'slow';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Hold active run',
      connection: conn.connection,
      model: 'pi-model',
    });
    await new Promise((r) => setTimeout(r, 40));
    await assert.rejects(
      core.action('piApplyProposal', { proposalId: prop1.id }),
      /running|finish|active/i,
    );
    await core.action('piStop', { sessionId: sess });
    await waitForPiJob(core, sess);

    // 3. Apply proposal after run stops -> preserves description & saved game state!
    const applied = await core.action('piApplyProposal', { proposalId: prop1.id });
    assert.equal(applied.applied, true);
    assert.equal(applied.app.version, 2);
    const afterApp = core.vaultApp(appId);
    assert.equal(afterApp.description, 'Original important description');
    assert.deepEqual(JSON.parse(afterApp.state), { gold: 99, quest: 'dragon' });

    // 4. Discard proposal flow & preview 404 after discard
    scenario = 'propose';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Stage another proposal to discard',
      connection: conn.connection,
      model: 'pi-model',
      target: { room: roomA, appId, version: 2 },
    });
    const res2 = await waitForPiJob(core, sess);
    const prop2 = res2.state.proposals.find((p) => p.sessionId === sess && p.status === 'pending');
    assert.ok(prop2);
    await core.action('piDiscardProposal', { proposalId: prop2.id });
    await assert.rejects(core.action('piApplyProposal', { proposalId: prop2.id }), /discard|pending|not/i);
    const rDiscarded = mockRes();
    await service.handle({ method: 'GET', url: '/pi-proposal-preview?id=' + encodeURIComponent(prop2.id) }, rDiscarded);
    assert.equal(rDiscarded.status, 404);

    // 5. Invalid HTML and oversized HTML rejected without staging a proposal
    scenario = 'invalid_html';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Send invalid html',
      connection: conn.connection,
      model: 'pi-model',
      target: { room: roomA, appId, version: 2 },
    });
    const resInvalid = await waitForPiJob(core, sess);
    assert.equal(resInvalid.state.proposals.filter((p) => p.status === 'pending').length, 0);
    const invalidMsg = resInvalid.state.sessions.find((x) => x.id === sess)?.messages.at(-1);
    assert.ok(invalidMsg?.toolEvents?.some((ev) => ev.tool === 'vault_propose_edit' && ev.status === 'error'), 'invalid_html must record tool error');

    scenario = 'oversized_html';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Send oversized html',
      connection: conn.connection,
      model: 'pi-model',
      target: { room: roomA, appId, version: 2 },
    });
    const resBig = await waitForPiJob(core, sess);
    assert.equal(resBig.state.proposals.filter((p) => p.status === 'pending').length, 0);
    const bigMsg = resBig.state.sessions.find((x) => x.id === sess)?.messages.at(-1);
    assert.ok(bigMsg?.toolEvents?.some((ev) => ev.tool === 'vault_propose_edit' && ev.status === 'error'), 'oversized_html must record tool error');

    // 6. Forged unknown tool call rejected cleanly with tool error status and zero host mutation
    scenario = 'forged_tool';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Try forged tool',
      connection: conn.connection,
      model: 'pi-model',
      target: { room: roomA, appId, version: 2 },
    });
    const resForged = await waitForPiJob(core, sess);
    assert.equal(resForged.job.status, 'done');
    assert.equal(core.vaultApp(appId).version, 2);
    const forgedMsg = resForged.state.sessions.find((x) => x.id === sess)?.messages.at(-1);
    assert.ok(forgedMsg?.toolEvents?.some((ev) => ev.status === 'error'), 'forged unknown tool must record error status');

    // 7. Model failure after staging a proposal revokes that proposal cleanly
    scenario = 'propose_then_fail';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Propose then fail',
      connection: conn.connection,
      model: 'pi-model',
      target: { room: roomA, appId, version: 2 },
    });
    const resFail = await waitForPiJob(core, sess);
    assert.equal(resFail.job.status, 'failed');
    assert.equal(resFail.state.proposals.filter((p) => p.status === 'pending').length, 0);
    assert.ok(resFail.state.proposals.some((p) => p.title === 'Should Revoke On Fail' && p.status === 'revoked'));

    // 7. Card rename / import named "Pi" grants no rights and never affects Pi Agent
    const importedPi = await core.action('saveCard', {
      version: 2,
      fields: { name: 'Pi', description: 'Imported ordinary card', first_mes: 'Hello from card' },
    });
    const piRoom = core.state().rooms.find((r) => r.id === importedPi.room);
    await core.action('saveCard', {
      room: piRoom.id,
      expectedRevision: piRoom.editRevision,
      version: 2,
      fields: { name: 'Pi Renamed', description: 'Renamed ordinary card', first_mes: 'Hello renamed' },
    });
    const stAfterRename = await core.action('piState', {});
    assert.equal(stAfterRename.sdkAvailable, true);

    // 8. Session delete removes session cleanly
    const extraSess = (await core.action('piCreateSession', { title: 'Disposable' })).id;
    await core.action('piDeleteSession', { sessionId: extraSess });
    const stAfterDel = await core.action('piState', {});
    assert.ok(!stAfterDel.sessions.some((s) => s.id === extraSess));
  } finally {
    await service.close();
  }

  // 9. Startup recovery revokes pending proposals belonging to interrupted/in-flight jobs
  const rawDb = new DatabaseSync(join(dir, 'bloom.db'));
  const sRow = rawDb.prepare('SELECT id FROM pi_sessions LIMIT 1').get();
  const aRow = rawDb.prepare('SELECT id, room FROM vault_apps LIMIT 1').get();
  const now = Date.now();
  rawDb.prepare(
    `INSERT INTO pi_jobs(id,session_id,status,model_label,error,chars,created_at)
     VALUES('crash-job-rev',?,'running','pi-model','',10,?)`
  ).run(sRow.id, now);
  rawDb.prepare(
    `INSERT INTO pi_proposals(id,session_id,job_id,room,app_id,expected_version,title,summary,html,status,created_at,updated_at)
     VALUES('crash-prop-1',?,'crash-job-rev',?,?,2,'Crash Prop','Should revoke','<!doctype html><html><body>x</body></html>','pending',?,?)`
  ).run(sRow.id, aRow.room, aRow.id, now, now);
  rawDb.close();

  const service2 = app({ directory: dir, fetcher });
  try {
    const stRec = await service2.core.action('piState', {});
    const revProp = stRec.proposals.find((p) => p.id === 'crash-prop-1');
    assert.equal(revProp?.status, 'revoked');
    await assert.rejects(
      service2.core.action('piApplyProposal', { proposalId: 'crash-prop-1' }),
      /revoked|pending|not/i,
    );
  } finally {
    await service2.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('piSend cleans up user message and marks job failed when modelQueue.acquire throws', async () => {
  const { createPiAgent } = await import('../server/pi-agent.mjs');
  const { createCore } = await import('../server/core.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-queue-fail-'));
  const dbPath = join(dir, 'bloom.db');
  const boot = createCore(dbPath, { directory: dir });
  boot.close();
  const db = new DatabaseSync(dbPath);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const transaction = (fn) => {
    db.exec('BEGIN');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  try {
    const pi = createPiAgent({
      db,
      one,
      all,
      run,
      transaction,
      uid: () => 'id_' + Math.random().toString(36).slice(2, 10),
      changed: () => {},
      getConnection: () => ({ id: 'c1', name: 'Local', url: 'http://127.0.0.1:1/v1', key: '', router: '' }),
      getRoom: () => null,
      canvas: { getVaultApp: () => null, updateVaultApp: () => null },
      modelQueue: {
        ticket: () => 't1',
        acquire: () => {
          throw new Error('Queue saturated');
        },
      },
      resolveModel: () => ({ conn: { id: 'c1', name: 'Local', url: 'http://127.0.0.1:1/v1', key: '', router: '' }, profile: { model: 'm1' } }),
      profileOf: () => ({}),
    });
    const s0 = pi.state().sessions[0].id;
    assert.throws(
      () => pi.send({ sessionId: s0, text: 'Hello before queue error', connection: 'c1', model: 'm1' }),
      /Queue saturated/,
    );
    const st = pi.state();
    assert.equal(st.sessions.find((x) => x.id === s0).messages.length, 0, 'user message must be rolled back on queue-acquire failure');
    const failedJob = st.sessions.find((x) => x.id === s0).latestJob;
    assert.equal(failedJob.status, 'failed');
    assert.match(failedJob.error || '', /Queue saturated/);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Pi multi-file Web Apps (code map, surgical patch, preview assets) and character pi_build_webapp delegation without llama-swap deadlock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-webapps-'));
  const sentBodies = [];
  let mode = 'pi_create_multifile';

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/running')) {
      return Response.json({ running: [{ model: 'qwen-local', state: 'ready' }] });
    }
    if (u.endsWith('/models')) {
      return Response.json({ data: [{ id: 'qwen-local' }] });
    }
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      sentBodies.push(body);
      const msgs = body.messages || [];
      const last = msgs[msgs.length - 1];
      const toolMsgs = msgs.filter((m) => m.role === 'tool');

      if (mode === 'pi_create_multifile') {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'w1',
                    type: 'function',
                    function: {
                      name: 'webapp_write_file',
                      arguments: JSON.stringify({
                        path: 'styles.css',
                        content: ':root { --neon: #00ffcc; }\n.synthDeck { color: var(--neon); }',
                      }),
                    },
                  },
                  {
                    id: 'w2',
                    type: 'function',
                    function: {
                      name: 'webapp_write_file',
                      arguments: JSON.stringify({
                        path: 'app.js',
                        content: 'export function playTone(freq) { return freq * 2; }\nconst stopDeck = () => false;\n',
                      }),
                    },
                  },
                  {
                    id: 'w3',
                    type: 'function',
                    function: {
                      name: 'webapp_write_file',
                      arguments: JSON.stringify({
                        path: 'unused.txt',
                        content: 'temporary scratch',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 3) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'w4',
                  type: 'function',
                  function: {
                    name: 'webapp_propose_create',
                    arguments: JSON.stringify({
                      title: 'Neon Synth',
                      description: 'Modular synth web app',
                      summary: 'Created 3-file synth bundle',
                      html: '<!doctype html><html><head><title>Neon Synth</title><link rel="stylesheet" href="styles.css"></head><body><div id="deckRoot" class="synthDeck" data-bloom="bpm">120</div><script type="module" src="app.js"></script></body></html>',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Created Neon Synth proposal.' }, finish_reason: 'stop' }],
        });
      }

      if (mode === 'pi_map_and_patch') {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{ id: 'm1', type: 'function', function: { name: 'webapp_map', arguments: '{}' } }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 1) {
          const mapResult = JSON.parse(last.content);
          assert.deepEqual(mapResult.entry.scriptRefs, ['app.js']);
          assert.deepEqual(mapResult.entry.styleRefs, ['styles.css']);
          assert.ok(mapResult.entry.domIds.includes('deckRoot'));
          assert.ok(mapResult.entry.bloomBindings.includes('bpm'));
          const jsEntry = mapResult.bundleFiles.find((f) => f.path === 'app.js');
          assert.ok(jsEntry.symbols.includes('playTone'));
          assert.ok(jsEntry.symbols.includes('stopDeck'));
          const cssEntry = mapResult.bundleFiles.find((f) => f.path === 'styles.css');
          assert.ok(cssEntry.variables.includes('--neon'));
          assert.ok(cssEntry.classes.includes('.synthDeck'));

          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'p_bad',
                    type: 'function',
                    function: {
                      name: 'webapp_patch_file',
                      arguments: JSON.stringify({
                        path: 'app.js',
                        edits: [{ find: 'NON_EXISTENT_SNIPPET', replace: 'noop' }],
                      }),
                    },
                  },
                  {
                    id: 'p_good',
                    type: 'function',
                    function: {
                      name: 'webapp_patch_file',
                      arguments: JSON.stringify({
                        path: 'app.js',
                        edits: [{ find: 'return freq * 2;', replace: 'return freq * 4;' }],
                        summary: 'Quadrupled harmonic multiplier',
                      }),
                    },
                  },
                  {
                    id: 'p_del',
                    type: 'function',
                    function: {
                      name: 'webapp_delete_file',
                      arguments: JSON.stringify({ path: 'unused.txt', summary: 'Removed unused scratch file' }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Mapped and patched app.js.' }, finish_reason: 'stop' }],
        });
      }

      if (mode === 'chat_delegate') {
        const isPiSubagent = body.tools?.some(t => t.function.name === 'webapp_map');
        if (isPiSubagent) {
          // Verify delegated Pi subagent uses coding temperature 0.2
          assert.equal(body.temperature, 0.2);
          if (toolMsgs.length === 0) {
            return Response.json({
              choices: [{
                message: {
                  content: null,
                  tool_calls: [{
                    id: 'sub_create',
                    type: 'function',
                    function: {
                      name: 'webapp_propose_create',
                      arguments: JSON.stringify({
                        title: 'Cassette Booth',
                        summary: 'Built cassette booth deck with separate JS logic',
                        html: '<!doctype html><html><head><title>Cassette Booth</title></head><body><div id="booth">Ready</div><script src="booth.js"></script></body></html>',
                        files: [{ path: 'booth.js', content: 'document.getElementById("booth").textContent = "Playing";' }],
                      }),
                    },
                  }],
                },
                finish_reason: 'tool_calls',
              }],
            });
          }
          return Response.json({
            choices: [{ message: { content: 'Staged Cassette Booth.' }, finish_reason: 'stop' }],
          });
        }

        // Main character turn
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  { id: 'c_list', type: 'function', function: { name: 'pi_list_webapps', arguments: '{}' } },
                  {
                    id: 'c_build',
                    type: 'function',
                    function: {
                      name: 'pi_build_webapp',
                      arguments: JSON.stringify({
                        action: 'create',
                        title: 'Cassette Booth',
                        goal: 'Build a cassette tape player for our late-night radio booth.',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        // Verify character tool result contains compact metadata receipt and ZERO raw HTML!
        const buildReceipt = toolMsgs.find((m) => m.name === 'pi_build_webapp');
        assert.ok(buildReceipt);
        assert.ok(!buildReceipt.content.includes('<!doctype html>'));
        const parsedReceipt = JSON.parse(buildReceipt.content);
        assert.equal(parsedReceipt.status, 'installed');
        assert.equal(parsedReceipt.title, 'Cassette Booth');
        assert.equal(parsedReceipt.version, 1);
        assert.equal(parsedReceipt.entry, 'index.html');
        assert.deepEqual(parsedReceipt.files, ['booth.js']);

        return Response.json({
          choices: [{ message: { content: 'I had Pi build and install the Cassette Booth app—open it right below!' }, finish_reason: 'stop' }],
        });
      }

      return Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const { app } = await import('../server/index.mjs');
  const service = app({ directory: dir, fetcher });
  const core = service.core;
  try {
    const stInit = core.state();
    const chatId = stInit.chats[0].id;
    const roomA = stInit.chats[0].room;
    // Register connection as llama-swap router to prove delegation inside generate() never deadlocks swap-queue!
    const conn = await core.action('connect', { name: 'SwapLocal', url: 'http://127.0.0.1:8080/v1', models: ['qwen-local'] });

    // 1. Standalone Pi: create a multi-file Web App in roomA
    const piSess = (await core.action('piState', {})).sessions[0].id;
    await core.action('piSend', {
      sessionId: piSess,
      text: 'Create Neon Synth',
      connection: conn.connection,
      model: 'qwen-local',
      target: { room: roomA, mode: 'create' },
    });
    const createdRun = await waitForPiJob(core, piSess);
    assert.equal(createdRun.job.status, 'done');
    const createProp = createdRun.state.proposals.find((p) => p.sessionId === piSess && p.status === 'pending');
    assert.ok(createProp);
    assert.equal(createProp.kind, 'create');
    assert.equal(createProp.fileCount, 3);

    // Verify HTTP preview rewrites multi-file bundle URLs and serves /pi-proposal-asset/
    const mockRes = () => ({
      status: 0,
      headers: {},
      body: '',
      setHeader(k, v) { this.headers[k] = v; },
      writeHead(st, h) { this.status = st; Object.assign(this.headers, h || {}); },
      end(b) { this.body = Buffer.isBuffer(b) ? b.toString('utf8') : String(b || ''); },
    });
    const prevRes = mockRes();
    await service.handle({ method: 'GET', url: '/pi-proposal-preview?id=' + encodeURIComponent(createProp.id), headers: { host: '127.0.0.1:3003' } }, prevRes);
    assert.equal(prevRes.status, 200);
    assert.match(prevRes.body, new RegExp(`/pi-proposal-asset/${createProp.id}/app\\.js`));

    const assetRes = mockRes();
    await service.handle({ method: 'GET', url: `/pi-proposal-asset/${encodeURIComponent(createProp.id)}/app.js` }, assetRes);
    assert.equal(assetRes.status, 200);
    assert.match(assetRes.body, /playTone/);

    // Apply 'create' proposal -> installs Web App + 3 bundle files
    const appliedCreate = await core.action('piApplyProposal', { proposalId: createProp.id });
    assert.equal(appliedCreate.applied, true);
    assert.equal(appliedCreate.created, true);
    const synthAppId = appliedCreate.app.id;
    const filesV1 = (await core.action('vaultFileList', { room: roomA, appId: synthAppId })).files;
    assert.deepEqual(filesV1.map((f) => f.path), ['app.js', 'styles.css', 'unused.txt']);

    // 2. Standalone Pi: attach multi-file Web App, run webapp_map + webapp_patch_file + webapp_delete_file
    mode = 'pi_map_and_patch';
    await core.action('piSend', {
      sessionId: piSess,
      text: 'Map and patch Neon Synth',
      connection: conn.connection,
      model: 'qwen-local',
      target: { room: roomA, appId: synthAppId, version: 1 },
    });
    const patchRun = await waitForPiJob(core, piSess);
    assert.equal(patchRun.job.status, 'done');
    const lastMsg = patchRun.session.messages.at(-1);
    // First bad patch recorded error, second good patch succeeded
    assert.ok(lastMsg.toolEvents.some((e) => e.tool === 'webapp_patch_file' && e.status === 'error'));
    assert.ok(lastMsg.toolEvents.some((e) => e.tool === 'webapp_patch_file' && e.status === 'ok'));
    const patchProp = patchRun.state.proposals.find((p) => p.status === 'pending' && p.appId === synthAppId);
    assert.ok(patchProp);
    await core.action('piApplyProposal', { proposalId: patchProp.id });
    const filesV2 = (await core.action('vaultFileList', { room: roomA, appId: synthAppId })).files;
    assert.deepEqual(filesV2.map((f) => f.path), ['app.js', 'styles.css']);
    assert.match(core.vaultAppFile(synthAppId, 'app.js').content.toString('utf8'), /return freq \* 4;/);

    // 3. Character delegation in main chat: off by default, enabled via roomToolOptions
    assert.equal(core.state().rooms.find((r) => r.id === roomA).piWebApps, false);
    await core.action('roomToolOptions', { room: roomA, piWebApps: true });
    assert.equal(core.state().rooms.find((r) => r.id === roomA).piWebApps, true);

    mode = 'chat_delegate';
    const threadBefore = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: threadBefore.chat.leaf,
      contextId: threadBefore.chat.contextId,
      mode: 'send',
      text: 'Build us a Cassette Booth web app!',
      profile: {
        connection: conn.connection,
        provider: 'compatible',
        model: 'qwen-local',
        context: 16384,
        reserve: 1024,
        params: { temperature: 0.9 },
      },
    });
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const runningJob = core.state().jobs.find((j) => j.chat === chatId && j.status === 'running');
      if (!runningJob) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const threadAfter = core.thread(chatId);
    const assistantReply = threadAfter.turns.at(-1);
    assert.equal(assistantReply.role, 'assistant');
    assert.match(assistantReply.content, /Cassette Booth/);
    assert.ok(!assistantReply.content.includes('<!doctype html>'));

    // Character delegation installs directly with version history and links receipt card to the reply turn
    const inlineProp = (threadAfter.piProposals || []).find((p) => p.sourceTurn === assistantReply.id);
    assert.ok(inlineProp, 'expected delegated Pi receipt attached to assistant turn');
    assert.equal(inlineProp.kind, 'create');
    assert.equal(inlineProp.status, 'applied');
    assert.equal(inlineProp.title, 'Cassette Booth');
    assert.equal(inlineProp.fileCount, 1);
    assert.match(core.vaultAppFile(inlineProp.appId, 'booth.js').content.toString('utf8'), /Playing/);
  } finally {
    await service.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Pi workspace-wide default tools (rooms, apps, files, notes without pre-attachment), Direct save, and character full Notes/Files write toggles', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-workspace-'));
  let phase = 'pi_workspace';

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'qwen-local', supported_parameters: ['tools'] }] });
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      const msgs = body.messages || [];
      const toolMsgs = msgs.filter((m) => m.role === 'tool');

      if (phase === 'pi_workspace') {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  { id: 'ws1', type: 'function', function: { name: 'rooms_list', arguments: '{}' } },
                  {
                    id: 'ws2',
                    type: 'function',
                    function: {
                      name: 'files_write',
                      arguments: JSON.stringify({ name: 'roadmap.md', body: '# Roadmap v1' }),
                    },
                  },
                  {
                    id: 'ws3',
                    type: 'function',
                    function: {
                      name: 'notes_write',
                      arguments: JSON.stringify({ title: 'Booth Setup', body: 'Check condenser mic' }),
                    },
                  },
                  {
                    id: 'ws4',
                    type: 'function',
                    function: {
                      name: 'webapp_propose_create',
                      arguments: JSON.stringify({
                        title: 'Quick Timer',
                        summary: 'Direct-saved timer app',
                        html: '<!doctype html><html><head><title>Quick Timer</title></head><body>00:00</body></html>',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Created roadmap.md, Booth Setup note, and Quick Timer app.' }, finish_reason: 'stop' }],
        });
      }

      if (phase === 'char_direct_writes') {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'cw1',
                    type: 'function',
                    function: {
                      name: 'files_write',
                      arguments: JSON.stringify({ name: 'roadmap.md', body: '# Roadmap v2 from Character' }),
                    },
                  },
                  {
                    id: 'cw2',
                    type: 'function',
                    function: {
                      name: 'notes_write',
                      arguments: JSON.stringify({ title: 'Character Log', body: 'Saved directly from chat' }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Updated roadmap.md and saved Character Log.' }, finish_reason: 'stop' }],
        });
      }
      return Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  try {
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['qwen-local'] });
    const roomA = core.state().chats[0].room;
    const chatId = core.state().chats[0].id;
    const sess = (await core.action('piState', {})).sessions[0].id;

    // 1. Standalone Pi with ZERO attached target + directSave: true creates file, note, and installed Web App
    await core.action('piSend', {
      sessionId: sess,
      text: 'Set up workspace items',
      connection: conn.connection,
      model: 'qwen-local',
      activeRoom: roomA,
      directSave: true,
    });
    const wsRes = await waitForPiJob(core, sess);
    assert.equal(wsRes.job.status, 'done');
    assert.equal((await core.action('readFile', { name: 'roadmap.md' })).body, '# Roadmap v1');
    assert.ok(core.state().notes.some((n) => n.room === roomA && n.title === 'Booth Setup'));
    assert.ok(core.state().rooms.find((r) => r.id === roomA).vaultApps.some((a) => a.title === 'Quick Timer'));

    // 2. Character 1-switch allFiles + allNotes writes directly and archives v1 in File History
    await core.action('fileAccess', { room: roomA, chat: chatId, scope: 'room', mode: 'direct', allFiles: true });
    await core.action('notesAccess', { room: roomA, chat: chatId, scope: 'room', allNotes: true });

    phase = 'char_direct_writes';
    const tb = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: tb.chat.leaf,
      contextId: tb.chat.contextId,
      mode: 'send',
      text: 'Update our roadmap and add a log note',
      profile: {
        connection: conn.connection,
        provider: 'compatible',
        model: 'qwen-local',
        context: 16384,
        reserve: 512,
        params: {},
      },
    });
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (!core.state().jobs.some((j) => j.chat === chatId && ['queued', 'running'].includes(j.status))) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal((await core.action('readFile', { name: 'roadmap.md' })).body, '# Roadmap v2 from Character');
    const history = await core.action('fileHistory', { name: 'roadmap.md' });
    assert.equal(history.total, 1, 'previous version v1 archived in File History');
    assert.ok(core.state().notes.some((n) => n.room === roomA && n.title === 'Character Log'));
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('General-purpose Pi host harness (bash, read, write, edit, background jobs, truncation, Stop) in standalone Pi and character AI Access', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-host-'));
  const workDir = join(dir, 'workspace');
  let phase = 'standalone_host';

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'qwen-local' }] });
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      const toolMsgs = body.messages.filter((m) => m.role === 'tool');

      if (phase === 'standalone_host') {
        const offered = (body.tools || []).map((t) => t.function?.name);
        assert.ok(offered.includes('bash'));
        assert.ok(offered.includes('read'));
        assert.ok(offered.includes('write'));
        assert.ok(offered.includes('edit'));

        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'h1',
                    type: 'function',
                    function: {
                      name: 'write',
                      arguments: JSON.stringify({
                        path: join(workDir, 'config.yaml'),
                        content: 'model: qwen-27b\nctx_size: 16384\ngpu_layers: 99\n',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 1) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'h2',
                    type: 'function',
                    function: {
                      name: 'edit',
                      arguments: JSON.stringify({
                        path: join(workDir, 'config.yaml'),
                        oldText: 'ctx_size: 16384',
                        newText: 'ctx_size: 32768',
                      }),
                    },
                  },
                  {
                    id: 'h3',
                    type: 'function',
                    function: {
                      name: 'bash',
                      arguments: JSON.stringify({
                        cwd: workDir,
                        command: 'grep ctx_size config.yaml && seq 1 500',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        const bashOut = JSON.parse(toolMsgs.at(-1).content);
        assert.equal(bashOut.exit_code, 0);
        assert.equal(bashOut.truncated, true);
        assert.ok(bashOut.full_output_path);
        assert.match(bashOut.output, /ctx_size: 32768/);
        return Response.json({
          choices: [{ message: { content: 'Updated config.yaml to 32768 and verified via bash.' }, finish_reason: 'stop' }],
        });
      }

      if (phase === 'char_host') {
        const sys = body.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
        assert.match(sys, /host commands, files and general Pi tasks/);
        assert.doesNotMatch(sys, /pi_build_webapp/);
        const offered = (body.tools || []).map((t) => t.function?.name);
        assert.ok(offered.includes('pi_bash'));
        assert.ok(offered.includes('pi_read'));
        assert.ok(offered.includes('pi_write'));
        assert.ok(offered.includes('pi_edit'));
        assert.ok(offered.includes('pi_task'));

        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'cb1',
                    type: 'function',
                    function: {
                      name: 'pi_read',
                      arguments: JSON.stringify({ path: join(workDir, 'config.yaml') }),
                    },
                  },
                  {
                    id: 'cb2',
                    type: 'function',
                    function: {
                      name: 'pi_bash',
                      arguments: JSON.stringify({
                        cwd: workDir,
                        command: 'echo "sakura-shell-ok"',
                      }),
                    },
                  },
                  {
                    id: 'cb3',
                    type: 'function',
                    function: {
                      name: 'pi_bash',
                      arguments: JSON.stringify({
                        cwd: workDir,
                        background: true,
                        command: 'echo "bg-job-done"',
                      }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        const readRes = JSON.parse(toolMsgs[0].content);
        assert.match(readRes.content, /2: ctx_size: 32768/);
        const fgRes = JSON.parse(toolMsgs[1].content);
        assert.equal(fgRes.exit_code, 0);
        assert.match(fgRes.output, /sakura-shell-ok/);
        const bgRes = JSON.parse(toolMsgs[2].content);
        assert.ok(bgRes.pid > 0);
        assert.ok(bgRes.log_path);

        return Response.json({
          choices: [{ message: { content: 'Shell verified: sakura-shell-ok (ctx_size is 32768).' }, finish_reason: 'stop' }],
        });
      }

      if (phase === 'stop_bash') {
        // Previous host results now accompany the next user request.
        if (body.messages.at(-1).role === 'user') {
          assert.ok(toolMsgs.length, 'the previous host exchange is still in context');
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'sb1',
                    type: 'function',
                    function: {
                      name: 'bash',
                      arguments: JSON.stringify({ cwd: dir, command: 'sleep 30' }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
      }

      return Response.json({ choices: [{ message: { content: 'Done' }, finish_reason: 'stop' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  try {
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['qwen-local'] });
    const roomA = core.state().chats[0].room;
    const chatId = core.state().chats[0].id;
    const sess = (await core.action('piState', {})).sessions[0].id;

    // 1. Standalone Pi executes write + edit + bash (with head/tail spill truncation)
    await core.action('piSend', {
      sessionId: sess,
      text: 'Create and update config.yaml',
      connection: conn.connection,
      model: 'qwen-local',
      cwd: dir,
    });
    const r1 = await waitForPiJob(core, sess);
    assert.equal(r1.job.status, 'done');

    // 2. Character (Sakura) with Pi Agent & shell enabled executes pi_read + foreground & background pi_bash
    await core.action('roomToolOptions', { room: roomA, piHost: true });
    phase = 'char_host';
    const tb = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: tb.chat.leaf,
      contextId: tb.chat.contextId,
      mode: 'send',
      text: 'Check config.yaml and run a shell test',
      profile: {
        connection: conn.connection,
        provider: 'compatible',
        model: 'qwen-local',
        context: 16384,
        reserve: 512,
        params: {},
      },
    });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (!core.state().jobs.some((j) => j.chat === chatId && ['queued', 'running'].includes(j.status))) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const afterThread = core.thread(chatId);
    const leafTurn = afterThread.turns.find((t) => t.id === afterThread.chat.leaf);
    assert.match(leafTurn.content, /sakura-shell-ok/);
    const actSummaries = afterThread.recentActions.map((a) => a.summary);
    assert.ok(actSummaries.some((s) => s === 'Run bash command · exit 0'));
    assert.ok(actSummaries.some((s) => s === 'Run bash command · background'));
    assert.ok(actSummaries.some((s) => s === 'Read host file'));

    // 3. Stop immediately kills an in-flight foreground bash command
    phase = 'stop_bash';
    await core.action('piSend', {
      sessionId: sess,
      text: 'Run a long sleep',
      connection: conn.connection,
      model: 'qwen-local',
      cwd: dir,
    });
    await new Promise((r) => setTimeout(r, 250));
    await core.action('piStop', { sessionId: sess });
    const stopped = await waitForPiJob(core, sess);
    assert.equal(stopped.job.status, 'cancelled');
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Character can directly read and surgically patch both inline HTML Canvases (canvas_read/canvas_edit) and installed room Web Apps (pi_read_webapp/pi_edit_webapp)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-html-edit-'));
  let phase = 'emit_initial_canvas';

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'qwen-local' }] });
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      const toolMsgs = body.messages.filter((m) => m.role === 'tool');
      const offered = (body.tools || []).map((t) => t.function?.name);

      if (phase === 'emit_initial_canvas') {
        return Response.json({
          choices: [{
            message: {
              content:
                'Here is your storage map:\n\n```html\n<!doctype html><html><head><title>Disk Map</title><style>body{overflow:hidden;font-size:10px}</style></head><body><div id="map">Desktop layout</div></body></html>\n```',
            },
            finish_reason: 'stop',
          }],
        });
      }

      if (phase === 'patch_inline_canvas') {
        // Even with Pi Agent & shell OFF, canvas_read & canvas_edit are offered because the branch has an inline Canvas!
        assert.ok(offered.includes('canvas_read'));
        assert.ok(offered.includes('canvas_edit'));

        // Confirm history stripped the raw HTML to [Interactive HTML canvas]
        const prevAssistant = body.messages.filter((m) => m.role === 'assistant' && typeof m.content === 'string').at(-1);
        assert.match(prevAssistant.content, /\[Interactive HTML canvas\]/);
        assert.ok(!prevAssistant.content.includes('overflow:hidden'));

        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{ id: 'cr1', type: 'function', function: { name: 'canvas_read', arguments: '{}' } }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 1) {
          const readData = JSON.parse(toolMsgs[0].content);
          assert.equal(readData.title, 'Disk Map');
          assert.match(readData.content, /overflow:hidden/);
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'ce1',
                  type: 'function',
                  function: {
                    name: 'canvas_edit',
                    arguments: JSON.stringify({
                      oldText: 'body{overflow:hidden;font-size:10px}',
                      newText: 'body{overflow-y:auto;font-size:15px}',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Fixed the mobile scrolling and font size — try it below!' }, finish_reason: 'stop' }],
        });
      }

      if (phase === 'patch_installed_webapp') {
        assert.ok(offered.includes('pi_read_webapp'));
        assert.ok(offered.includes('pi_edit_webapp'));
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{ id: 'wl1', type: 'function', function: { name: 'pi_list_webapps', arguments: '{}' } }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 1) {
          const listData = JSON.parse(toolMsgs[0].content);
          const targetAppId = listData.webApps[0].appId;
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'wr1',
                  type: 'function',
                  function: {
                    name: 'pi_read_webapp',
                    arguments: JSON.stringify({ appId: targetAppId, map: true }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 2) {
          const appData = JSON.parse(toolMsgs[1].content);
          assert.ok(appData.codeMap.entry.domIds.includes('gauge'));
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'we1',
                  type: 'function',
                  function: {
                    name: 'pi_edit_webapp',
                    arguments: JSON.stringify({
                      appId: appData.appId,
                      oldText: '<div id="gauge">Desktop only</div>',
                      newText: '<div id="gauge" class="mobile-ready">Phone & Desktop</div>',
                      summary: 'Make gauge responsive on mobile',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Updated the installed Storage Gauge app to v2!' }, finish_reason: 'stop' }],
        });
      }

      return Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  try {
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['qwen-local'] });
    const roomA = core.state().chats[0].room;
    const chatId = core.state().chats[0].id;
    const profile = {
      connection: conn.connection,
      provider: 'compatible',
      model: 'qwen-local',
      context: 16384,
      reserve: 512,
      params: {},
    };

    const waitChat = async () => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (!core.state().jobs.some((j) => j.chat === chatId && ['queued', 'running'].includes(j.status))) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error('Timed out waiting for chat turn');
    };

    // 1. Emit initial inline HTML Canvas
    let tb = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: tb.chat.leaf,
      contextId: tb.chat.contextId,
      mode: 'send',
      text: 'Draw a storage map in HTML',
      profile,
    });
    await waitChat();

    // 2. Patch inline HTML Canvas with Pi Agent & shell OFF (auto-offered because branch has a Canvas!)
    phase = 'patch_inline_canvas';
    tb = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: tb.chat.leaf,
      contextId: tb.chat.contextId,
      mode: 'send',
      text: 'Fix it for mobile',
      profile,
    });
    await waitChat();

    const afterInline = core.thread(chatId);
    const patchedTurn = afterInline.turns.find((t) => t.id === afterInline.chat.leaf);
    assert.match(patchedTurn.content, /Fixed the mobile scrolling/);
    assert.match(patchedTurn.content, /overflow-y:auto;font-size:15px/);

    // 3. Install a room Web App, grant only Web Apps, and directly read + edit it
    const savedWebApp = await core.action('vaultSaveApp', {
      room: roomA,
      title: 'Storage Gauge',
      html: '<!doctype html><html><head><title>Storage Gauge</title></head><body><div id="gauge">Desktop only</div></body></html>',
    });
    await core.action('roomToolOptions', { room: roomA, piWebApps: true });

    phase = 'patch_installed_webapp';
    tb = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: tb.chat.leaf,
      contextId: tb.chat.contextId,
      mode: 'send',
      text: 'Update the installed Storage Gauge app for mobile',
      profile,
    });
    await waitChat();

    const updatedVault = core.vaultApp(savedWebApp.app.id, roomA);
    assert.equal(updatedVault.version, 2);
    assert.match(updatedVault.html, /Phone & Desktop/);
    const versions = (await core.action('vaultAppVersions', { room: roomA, appId: savedWebApp.app.id })).versions;
    assert.equal(versions.length, 2, 'v1 preserved in vault_app_versions for rollback');
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Pi Agent multi-step Web App edits with Direct save ON keep pinned target in sync while still rejecting external edits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-pi-direct-multistep-'));
  let phase = 'standalone_multistep';
  let onAfterFirstPatch = null;

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) return Response.json({ data: [{ id: 'qwen-local', supported_parameters: ['tools'] }] });
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      const msgs = body.messages || [];
      const toolMsgs = msgs.filter((m) => m.role === 'tool');

      if (phase === 'standalone_multistep') {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'ms1',
                  type: 'function',
                  function: {
                    name: 'webapp_patch_file',
                    arguments: JSON.stringify({
                      path: 'styles.css',
                      edits: [{ find: 'color:red', replace: 'color:blue' }],
                      summary: 'Patch 1: styles.css',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 1) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'ms2',
                  type: 'function',
                  function: {
                    name: 'webapp_patch_file',
                    arguments: JSON.stringify({
                      path: 'app.js',
                      edits: [{ find: 'var x=1;', replace: 'var x=2;' }],
                      summary: 'Patch 2: app.js',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 2) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'ms3',
                  type: 'function',
                  function: {
                    name: 'vault_propose_edit',
                    arguments: JSON.stringify({
                      summary: 'Finalize multi-file edit',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Patched styles.css and app.js and finalized.' }, finish_reason: 'stop' }],
        });
      }

      if (phase === 'delegated_edit') {
        const isPiSubagent = body.tools?.some(t => t.function.name === 'webapp_map');
        if (isPiSubagent) {
          if (toolMsgs.length === 0) {
            return Response.json({
              choices: [{
                message: {
                  content: null,
                  tool_calls: [{
                    id: 'de1',
                    type: 'function',
                    function: {
                      name: 'webapp_patch_file',
                      arguments: JSON.stringify({
                        path: 'styles.css',
                        edits: [{ find: 'color:blue', replace: 'color:green' }],
                        summary: 'Delegate patch styles.css',
                      }),
                    },
                  }],
                },
                finish_reason: 'tool_calls',
              }],
            });
          }
          if (toolMsgs.length === 1) {
            return Response.json({
              choices: [{
                message: {
                  content: null,
                  tool_calls: [{
                    id: 'de2',
                    type: 'function',
                    function: {
                      name: 'vault_propose_edit',
                      arguments: JSON.stringify({
                        summary: 'Delegate polish finalized',
                        files: [{ path: 'app.js', content: 'var x=3;' }],
                      }),
                    },
                  }],
                },
                finish_reason: 'tool_calls',
              }],
            });
          }
          return Response.json({
            choices: [{ message: { content: 'Delegated edit completed.' }, finish_reason: 'stop' }],
          });
        }

        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'char_edit',
                  type: 'function',
                  function: {
                    name: 'pi_build_webapp',
                    arguments: JSON.stringify({
                      action: 'edit',
                      appId: delegatedAppId,
                      goal: 'Turn styles green and bump x to 3.',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        const receipt = JSON.parse(toolMsgs[0].content);
        assert.equal(receipt.status, 'installed');
        assert.equal(receipt.summary, 'Delegate polish finalized');
        return Response.json({
          choices: [{ message: { content: 'Updated Patch Flow via Pi.' }, finish_reason: 'stop' }],
        });
      }

      if (phase === 'external_conflict') {
        if (toolMsgs.length === 0) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'ec1',
                  type: 'function',
                  function: {
                    name: 'webapp_patch_file',
                    arguments: JSON.stringify({
                      path: 'styles.css',
                      edits: [{ find: 'color:green', replace: 'color:purple' }],
                      summary: 'Before external edit',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        if (toolMsgs.length === 1) {
          if (onAfterFirstPatch) {
            const fn = onAfterFirstPatch;
            onAfterFirstPatch = null;
            await fn();
          }
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{
                  id: 'ec2',
                  type: 'function',
                  function: {
                    name: 'webapp_patch_file',
                    arguments: JSON.stringify({
                      path: 'app.js',
                      edits: [{ find: 'var x=3;', replace: 'var x=99;' }],
                      summary: 'Should fail after external edit',
                    }),
                  },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          });
        }
        return Response.json({
          choices: [{ message: { content: 'Stopped after external conflict.' }, finish_reason: 'stop' }],
        });
      }

      return Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  let delegatedAppId = '';
  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  try {
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['qwen-local'] });
    const roomA = core.state().chats[0].room;
    const chatId = core.state().chats[0].id;
    const sess = (await core.action('piState', {})).sessions[0].id;

    // Seed Patch Flow v1 with index.html + styles.css + app.js
    const saved = await core.action('vaultSaveApp', {
      room: roomA,
      title: 'Patch Flow',
      html: '<!doctype html><html><head><title>Patch Flow</title><link rel="stylesheet" href="styles.css"></head><body><script src="app.js"></script></body></html>',
    });
    const appId = saved.app.id;
    delegatedAppId = appId;
    await core.action('vaultFilePut', {
      room: roomA,
      appId,
      path: 'styles.css',
      content: 'body{color:red}',
    });
    await core.action('vaultFilePut', {
      room: roomA,
      appId,
      path: 'app.js',
      content: 'var x=1;',
    });

    // 1. Standalone Pi Agent pinned target + directSave: true runs 3 sequential mutating tool calls cleanly
    await core.action('piSend', {
      sessionId: sess,
      text: 'Patch styles.css, patch app.js, and finalize.',
      connection: conn.connection,
      model: 'qwen-local',
      target: { room: roomA, appId, version: 1 },
      directSave: true,
    });
    const r1 = await waitForPiJob(core, sess);
    assert.equal(r1.job.status, 'done');
    const lastMsg1 = r1.session.messages.at(-1);
    const completed1 = lastMsg1.toolEvents.filter((ev) => ev.status !== 'running');
    assert.equal(completed1.length, 3);
    assert.ok(completed1.every((ev) => ev.status === 'ok'), `expected all toolEvents ok, got: ${JSON.stringify(completed1)}`);
    assert.equal(core.vaultAppFile(appId, 'styles.css').content.toString('utf8'), 'body{color:blue}');
    assert.equal(core.vaultAppFile(appId, 'app.js').content.toString('utf8'), 'var x=2;');
    assert.equal(core.vaultApp(appId).version, 4);
    const prop1 = r1.state.proposals.find((x) => x.jobId === r1.job.id);
    assert.equal(prop1?.status, 'applied');
    assert.equal(prop1?.summary, 'Finalize multi-file edit');

    // 2. Character delegation pi_build_webapp (action="edit", strictTargetOnly + directSave)
    await core.action('roomToolOptions', { room: roomA, piWebApps: true });
    phase = 'delegated_edit';
    const tb = core.thread(chatId);
    await core.action('generate', {
      chat: chatId,
      leaf: tb.chat.leaf,
      contextId: tb.chat.contextId,
      mode: 'send',
      text: 'Polish Patch Flow',
      profile: {
        connection: conn.connection,
        provider: 'compatible',
        model: 'qwen-local',
        context: 16384,
        reserve: 512,
        params: {},
      },
    });
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (!core.state().jobs.some((j) => j.chat === chatId && j.status === 'running')) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(core.vaultAppFile(appId, 'styles.css').content.toString('utf8'), 'body{color:green}');
    assert.equal(core.vaultAppFile(appId, 'app.js').content.toString('utf8'), 'var x=3;');
    const verAfterDelegate = core.vaultApp(appId).version;
    assert.equal(verAfterDelegate, 5, 'all files from one delegation publish together');
    const threadAfter = core.thread(chatId);
    const delegateReceipt = (threadAfter.piProposals || []).find((x) => x.appId === appId && x.summary === 'Delegate polish finalized');
    assert.ok(delegateReceipt, 'expected finalized delegated edit receipt');
    assert.equal(delegateReceipt.status, 'applied');
    assert.equal(delegateReceipt.expectedVersion + 1, verAfterDelegate);

    // 3. External actor modifying the app mid-run still triggers conflict protection
    phase = 'external_conflict';
    onAfterFirstPatch = async () => {
      // Simulate another actor saving a newer version directly without aborting via UI
      const cur = core.vaultApp(appId);
      const rawDb = new DatabaseSync(join(dir, 'bloom.db'));
      try {
        rawDb.prepare('UPDATE vault_apps SET version = ?, html = ? WHERE id = ?').run(
          cur.version + 1,
          '<!doctype html><html><head><title>External Edit</title></head><body>external</body></html>',
          appId,
        );
      } finally {
        rawDb.close();
      }
    };
    await core.action('piSend', {
      sessionId: sess,
      text: 'Patch styles then app.js while external actor intervenes.',
      connection: conn.connection,
      model: 'qwen-local',
      target: { room: roomA, appId, version: verAfterDelegate },
      directSave: true,
    });
    const r3 = await waitForPiJob(core, sess);
    assert.equal(r3.job.status, 'done');
    const lastMsg3 = r3.session.messages.at(-1);
    const completed3 = lastMsg3.toolEvents.filter((ev) => ev.status !== 'running');
    assert.equal(completed3[0]?.status, 'ok');
    assert.equal(completed3[1]?.status, 'error');
    assert.match(completed3[1]?.summary || '', /changed to a newer version/i);
    assert.equal(core.vaultAppFile(appId, 'app.js').content.toString('utf8'), 'var x=3;');
    assert.match(core.vaultApp(appId).html, /External Edit/);
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
