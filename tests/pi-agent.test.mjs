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
