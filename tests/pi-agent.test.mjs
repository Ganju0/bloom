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

      if (!hasTools) {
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

    // Exact tool allowlist check: only vault_inspect_app & vault_propose_edit
    const toolNames = (sentBodies[0].tools || []).map((t) => t.function?.name).sort();
    assert.deepEqual(toolNames, ['vault_inspect_app', 'vault_propose_edit']);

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
