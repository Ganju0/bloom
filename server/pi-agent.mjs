import { randomUUID } from 'node:crypto';
import { awaitBase } from './swap-queue.mjs';
import { extractCanvasHtml, extractCanvasTitle } from './canvas.mjs';
import { PI_SDK_VERSION, isPiSdkAvailable, runPiAgentTurn } from './pi-adapter.mjs';

const MAX_VAULT_HTML_BYTES = 512 * 1024;

export const PI_DEFAULT_PERSONA =
  "I'm Pi, your practical workspace assistant. Tell me what you want to do. I'll explain what I changed and flag anything I couldn't verify.";

const PI_SYSTEM_PROMPT = [
  PI_DEFAULT_PERSONA,
  'You operate strictly inside Bloom as an independent workspace assistant.',
  'Never assume access to any room chat history, character card, memory, filesystem, shell, or network.',
  'When the user attaches a saved HTML Vault item, use vault_inspect_app to inspect it and vault_propose_edit to stage a reviewed single-file HTML update. Never claim a change is applied until the owner explicitly applies the proposal.',
].join(' ');

export const piSchema = `
CREATE TABLE IF NOT EXISTS pi_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pi_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_events TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pi_messages_session ON pi_messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS pi_jobs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  status TEXT NOT NULL,
  model_label TEXT NOT NULL DEFAULT '',
  target_room TEXT,
  target_app_id TEXT,
  target_version INTEGER,
  error TEXT NOT NULL DEFAULT '',
  chars INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS pi_jobs_session ON pi_jobs(session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pi_proposals (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES pi_sessions ON DELETE CASCADE,
  job_id TEXT REFERENCES pi_jobs ON DELETE SET NULL,
  room TEXT NOT NULL,
  app_id TEXT NOT NULL,
  expected_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pi_proposals_session ON pi_proposals(session_id, created_at DESC);
`;

function check(ok, message) {
  if (!ok) throw Error(message);
}

function samplerValues(tuning) {
  const values = {};
  for (const [key, value] of Object.entries(tuning || {})) {
    if (typeof value === 'number' || (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))) {
      values[key] = Number(value);
    }
  }
  if (['on', 'off'].includes(tuning?.thinking)) {
    values.chat_template_kwargs = { enable_thinking: tuning.thinking === 'on' };
  }
  if (['low', 'medium', 'high'].includes(tuning?.reasoning_effort)) {
    values.reasoning_effort = tuning.reasoning_effort;
  }
  return values;
}

export function createPiAgent({
  one,
  all,
  run,
  transaction,
  canvas,
  installedApps,
  builtinCanvasId,
  modelQueue,
  resolveModel,
  checkConnection,
  fetcher,
  probe,
  changed,
  shutdown,
}) {
  const activeRuns = new Map(); // sessionId -> { jobId, controller, target, done }

  // Honest startup recovery: never replay interrupted jobs silently, and revoke their pending proposals
  const bootNow = Date.now();
  run(
    `UPDATE pi_proposals
     SET status = 'revoked', updated_at = ?
     WHERE status = 'pending'
       AND job_id IN (SELECT id FROM pi_jobs WHERE status IN ('queued', 'running'))`,
    bootNow,
  );
  run(
    `UPDATE pi_jobs
     SET status = 'interrupted',
         error = 'Interrupted by server restart. Nothing was applied.',
         finished_at = ?
     WHERE status IN ('queued', 'running')`,
    bootNow,
  );

  function cleanError(err) {
    const msg = err instanceof Error ? err.message : String(err || 'Pi Agent run failed.');
    if (/aborted|cancel/i.test(msg)) return 'Cancelled.';
    return msg.slice(0, 240);
  }

  function ensureCanvasActive() {
    check(!installedApps.isPaused(builtinCanvasId), 'Canvas is paused in Settings → Apps. Resume it before inspecting or editing saved apps.');
  }

  function validateTarget(target) {
    if (!target) return null;
    ensureCanvasActive();
    const room = String(target.room || '').trim();
    const appId = String(target.appId || '').trim();
    const version = Number(target.version);
    check(room && appId && Number.isInteger(version) && version >= 1, 'Invalid Vault item selection.');
    check(!one('SELECT 1 FROM room_trash WHERE room=?', room), 'Selected room is in Trash.');
    const appRow = one(
      'SELECT id, room, title, html, version, state FROM vault_apps WHERE id=? AND room=? AND deleted_at IS NULL',
      appId,
      room,
    );
    check(appRow, 'Selected Vault app was not found in that room.');
    check(appRow.version === version, 'Selected Vault app changed to a newer version. Re-attach it before running.');
    return appRow;
  }

  function ensureSession(sessionId) {
    const row = one('SELECT * FROM pi_sessions WHERE id=?', sessionId);
    check(row, 'Pi session not found.');
    return row;
  }

  function createSession(title = '') {
    const now = Date.now();
    const id = randomUUID();
    const cleanTitle = String(title || '').trim().slice(0, 80) || 'New Pi Session';
    run('INSERT INTO pi_sessions(id,title,created_at,updated_at) VALUES(?,?,?,?)', id, cleanTitle, now, now);
    changed();
    return { id, title: cleanTitle, createdAt: now, updatedAt: now };
  }

  function deleteSession(sessionId) {
    const live = activeRuns.get(sessionId);
    if (live) live.controller.abort();
    run('DELETE FROM pi_sessions WHERE id=?', sessionId);
    changed();
    return { deleted: true };
  }

  function state() {
    let sessions = all('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM pi_sessions ORDER BY updated_at DESC, rowid DESC');
    if (!sessions.length) {
      const first = createSession('Workspace Session');
      sessions = [first];
    }
    const messagesBySession = {};
    for (const m of all(
      'SELECT id, session_id AS sessionId, role, content, tool_events AS toolEvents, created_at AS createdAt FROM pi_messages ORDER BY created_at ASC, rowid ASC',
    )) {
      (messagesBySession[m.sessionId] ||= []).push({
        id: m.id,
        role: m.role,
        content: m.content,
        toolEvents: m.toolEvents ? JSON.parse(m.toolEvents) : [],
        createdAt: m.createdAt,
      });
    }
    const jobsBySession = {};
    for (const j of all(
      `SELECT id, session_id AS sessionId, status, model_label AS label,
              target_room AS targetRoom, target_app_id AS targetAppId, target_version AS targetVersion,
              error, chars, input_tokens AS inputTokens, output_tokens AS outputTokens,
              created_at AS createdAt, finished_at AS finishedAt
       FROM pi_jobs ORDER BY created_at DESC, rowid DESC`,
    )) {
      if (!jobsBySession[j.sessionId]) jobsBySession[j.sessionId] = j;
    }
    const proposals = all(
      `SELECT p.id, p.session_id AS sessionId, p.job_id AS jobId, p.room, p.app_id AS appId,
              p.expected_version AS expectedVersion, p.title, p.summary, p.status,
              length(p.html) AS chars, p.created_at AS createdAt, p.updated_at AS updatedAt,
              a.version AS currentVersion, a.deleted_at AS deletedAt
       FROM pi_proposals p
       LEFT JOIN vault_apps a ON a.id = p.app_id AND a.room = p.room
       ORDER BY p.created_at DESC, p.rowid DESC`,
    ).map((p) => ({
      ...p,
      stale: p.status === 'pending' && (p.deletedAt != null || p.currentVersion !== p.expectedVersion),
    }));

    return {
      sdkAvailable: isPiSdkAvailable(),
      sdkVersion: PI_SDK_VERSION,
      persona: PI_DEFAULT_PERSONA,
      sessions: sessions.map((s) => ({
        ...s,
        messages: messagesBySession[s.id] || [],
        latestJob: jobsBySession[s.id] || null,
      })),
      proposals,
    };
  }

  function send(p) {
    check(isPiSdkAvailable(), 'Pi SDK runtime is unavailable on this server.');
    const session = p.sessionId ? ensureSession(p.sessionId) : createSession();
    const promptText = String(p.text || '').trim();
    check(promptText.length > 0 && promptText.length <= 12000, 'Enter a message for Pi (up to 12,000 characters).');
    check(!activeRuns.has(session.id), 'Pi is already working in this session. Wait or click Stop.');

    const target = p.target ? validateTarget(p.target) : null;

    const preset = p.preset ? one('SELECT * FROM custom_models WHERE id=?', p.preset) : null;
    if (p.preset) {
      check(
        preset && preset.updated === p.updated && preset.connection === p.connection && preset.model === p.model,
        'Saved model changed. Choose it again.',
      );
    }

    const limit = Number.isInteger(p.limit) && p.limit >= 256 ? Math.min(32768, p.limit) : 8192;
    const resolved = resolveModel(
      {
        connection: p.connection,
        model: p.model,
        provider: p.provider,
        preset: p.preset,
        params: preset ? samplerValues(JSON.parse(preset.tuning)) : (p.tuning && typeof p.tuning === 'object' ? samplerValues(p.tuning) : {}),
        reserve: limit,
      },
      'task',
    );
    if (p.url) check(resolved.conn.url === p.url, 'Connection changed. Choose the model again.');

    const { conn, profile } = resolved;
    const label = (preset?.name || p.model) + ' · ' + conn.name;
    const now = Date.now();
    const userMsgId = randomUUID();
    const jobId = randomUUID();

    // Load prior messages in this Pi session ONLY (never room chat, card instructions, or memories)
    const history = all(
      'SELECT role, content, created_at AS createdAt FROM pi_messages WHERE session_id=? ORDER BY created_at ASC, rowid ASC',
      session.id,
    );

    transaction(() => {
      run(
        'INSERT INTO pi_messages(id,session_id,role,content,tool_events,created_at) VALUES(?,?,?,?,NULL,?)',
        userMsgId,
        session.id,
        'user',
        promptText,
        now,
      );
      if (session.title === 'New Pi Session' || session.title === 'Workspace Session') {
        const autoTitle = promptText.replace(/\s+/g, ' ').slice(0, 48);
        run('UPDATE pi_sessions SET title=?, updated_at=? WHERE id=?', autoTitle || session.title, now, session.id);
      } else {
        run('UPDATE pi_sessions SET updated_at=? WHERE id=?', now, session.id);
      }
      run(
        `INSERT INTO pi_jobs(id,session_id,status,model_label,target_room,target_app_id,target_version,error,chars,created_at)
         VALUES(?,?,'queued',?,?,?,?,'',0,?)`,
        jobId,
        session.id,
        label,
        target ? target.room : null,
        target ? target.id : null,
        target ? target.version : null,
        now,
      );
    });
    changed();

    const controller = new AbortController();
    const { signal } = controller;
    let slot;
    try {
      slot = modelQueue.acquire([{ resolved }], signal, modelQueue.ticket(), conn.router !== 'llama-swap');
    } catch (err) {
      const msg = cleanError(err);
      transaction(() => {
        run("UPDATE pi_jobs SET status='failed', error=?, finished_at=? WHERE id=?", msg, Date.now(), jobId);
        run('DELETE FROM pi_messages WHERE id=?', userMsgId);
      });
      changed();
      throw err;
    }

    const targetSpec = target ? { room: target.room, appId: target.id, version: target.version } : null;
    const tools = [];
    if (targetSpec) {
      tools.push(
        {
          name: 'vault_inspect_app',
          label: 'Inspect attached Vault app',
          description: 'Read the HTML source, title, and version of the user-attached Vault app snapshot.',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
          execute: async () => {
            signal.throwIfAborted();
            const fresh = validateTarget(targetSpec);
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    appId: fresh.id,
                    room: fresh.room,
                    title: fresh.title,
                    version: fresh.version,
                    bytes: Buffer.byteLength(fresh.html || ''),
                    html: fresh.html,
                  }),
                },
              ],
              details: { appId: fresh.id, version: fresh.version },
            };
          },
        },
        {
          name: 'vault_propose_edit',
          label: 'Propose Vault app update',
          description:
            'Stage a reviewed single-file HTML update proposal for the attached Vault app. The owner must explicitly review and apply it.',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Updated app title (optional).' },
              summary: { type: 'string', description: 'Concise explanation of what was changed.' },
              html: { type: 'string', description: 'Complete standalone HTML document.' },
            },
            required: ['summary', 'html'],
            additionalProperties: false,
          },
          execute: async (_callId, params) => {
            signal.throwIfAborted();
            const fresh = validateTarget(targetSpec);
            const rawHtml = String(params?.html || '').trim();
            const html = extractCanvasHtml(rawHtml) || (rawHtml.includes('<html') || rawHtml.toLowerCase().includes('<!doctype') ? rawHtml : '');
            check(html && html.trim().length > 0, 'Proposal did not contain a complete HTML document.');
            check(Buffer.byteLength(html) <= MAX_VAULT_HTML_BYTES, 'Proposed HTML exceeds the 512 KB app limit.');
            const title = String(params?.title || '').trim().slice(0, 80) || extractCanvasTitle(html, fresh.title);
            const summary = String(params?.summary || '').trim().slice(0, 300) || 'Proposed HTML update';
            const proposalId = randomUUID();
            const ts = Date.now();
            run(
              `INSERT INTO pi_proposals(id,session_id,job_id,room,app_id,expected_version,title,html,summary,status,created_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)`,
              proposalId,
              session.id,
              jobId,
              fresh.room,
              fresh.id,
              fresh.version,
              title,
              html,
              summary,
              ts,
              ts,
            );
            changed();
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    proposalId,
                    status: 'pending_owner_review',
                    appId: fresh.id,
                    expectedVersion: fresh.version,
                    nextVersion: fresh.version + 1,
                    title,
                    bytes: Buffer.byteLength(html),
                  }),
                },
              ],
              details: { proposalId, expectedVersion: fresh.version },
            };
          },
        },
      );
    }

    const userPromptForAgent = target
      ? `[Attached Vault app: "${target.title}" (room: ${target.room}, appId: ${target.id}, version: v${target.version})]\n\n${promptText}`
      : promptText;

    const entry = { jobId, controller, target: targetSpec, done: null };
    activeRuns.set(session.id, entry);

    entry.done = (async () => {
      try {
        if (slot.ready) await slot.ready;
        signal.throwIfAborted();
        if (targetSpec) validateTarget(targetSpec);
        checkConnection(conn, p.model);
        if (conn.router === 'llama-swap') {
          await awaitBase(fetcher, conn, p.model, signal);
          signal.throwIfAborted();
          if (targetSpec) validateTarget(targetSpec);
          await probe(conn.id, p.model);
          signal.throwIfAborted();
        }
        run("UPDATE pi_jobs SET status='running' WHERE id=?", jobId);
        changed();

        const result = await runPiAgentTurn({
          systemPrompt: PI_SYSTEM_PROMPT,
          history,
          prompt: userPromptForAgent,
          tools,
          fetcher,
          conn,
          profile,
          signal,
          onText: (_chunk, full) => {
            run('UPDATE pi_jobs SET chars=? WHERE id=?', full.length, jobId);
          },
          onUsage: ({ inputTokens, outputTokens }) => {
            run('UPDATE pi_jobs SET input_tokens=?, output_tokens=? WHERE id=?', inputTokens, outputTokens, jobId);
          },
        });

        signal.throwIfAborted();
        if (targetSpec) validateTarget(targetSpec);

        const doneAt = Date.now();
        transaction(() => {
          run(
            'INSERT INTO pi_messages(id,session_id,role,content,tool_events,created_at) VALUES(?,?,?,?,?,?)',
            randomUUID(),
            session.id,
            'assistant',
            result.text || 'Done.',
            result.toolLog.length ? JSON.stringify(result.toolLog) : null,
            doneAt,
          );
          run(
            `UPDATE pi_jobs SET status='done', chars=?, input_tokens=?, output_tokens=?, finished_at=? WHERE id=?`,
            (result.text || '').length,
            result.inputTokens,
            result.outputTokens,
            doneAt,
            jobId,
          );
          run('UPDATE pi_sessions SET updated_at=? WHERE id=?', doneAt, session.id);
        });
      } catch (err) {
        const finishedAt = Date.now();
        if (signal.aborted) {
          // Revoke any proposal created during a cancelled run so late work cannot apply
          run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", finishedAt, jobId);
          run("UPDATE pi_jobs SET status='cancelled', error='Cancelled.', finished_at=? WHERE id=?", finishedAt, jobId);
        } else {
          run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", finishedAt, jobId);
          run(
            "UPDATE pi_jobs SET status='failed', error=?, finished_at=? WHERE id=?",
            cleanError(err),
            finishedAt,
            jobId,
          );
        }
      } finally {
        if (slot.entry) slot.release();
        activeRuns.delete(session.id);
        changed();
      }
    })();

    return { sessionId: session.id, jobId, status: 'queued', label };
  }

  function stop(sessionId) {
    const live = activeRuns.get(sessionId);
    if (live) {
      live.controller.abort();
      run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE job_id=? AND status='pending'", Date.now(), live.jobId);
      changed();
    }
    return { stopped: true };
  }

  function applyProposal(proposalId) {
    ensureCanvasActive();
    const prop = one('SELECT * FROM pi_proposals WHERE id=?', proposalId);
    check(prop, 'Proposal not found.');
    check(prop.status === 'pending', `Proposal cannot be applied (status: ${prop.status}).`);
    check(!activeRuns.has(prop.session_id), 'Wait for the active Pi run to finish (or stop it) before applying this proposal.');
    check(!one('SELECT 1 FROM room_trash WHERE room=?', prop.room), 'This room is in Trash. Restore it before applying.');
    const appRow = one('SELECT id, room, version, description, deleted_at FROM vault_apps WHERE id=? AND room=?', prop.app_id, prop.room);
    if (!appRow || appRow.deleted_at || appRow.version !== prop.expected_version) {
      run("UPDATE pi_proposals SET status='stale', updated_at=? WHERE id=?", Date.now(), prop.id);
      changed();
      throw Error('Target Vault app changed since this proposal was created. Nothing was applied.');
    }
    const updated = transaction(() => {
      const app = canvas.saveVaultApp({
        roomId: prop.room,
        appId: prop.app_id,
        title: prop.title,
        description: appRow.description || '',
        html: prop.html,
        note: `Pi Agent: ${prop.summary}`.slice(0, 160),
        expectedVersion: prop.expected_version,
      });
      const now = Date.now();
      run("UPDATE pi_proposals SET status='applied', updated_at=? WHERE id=?", now, prop.id);
      run(
        "UPDATE pi_proposals SET status='stale', updated_at=? WHERE app_id=? AND room=? AND id!=? AND status='pending'",
        now,
        prop.app_id,
        prop.room,
        prop.id,
      );
      return app;
    });
    changed();
    return { applied: true, app: updated };
  }

  function discardProposal(proposalId) {
    const prop = one('SELECT id, status FROM pi_proposals WHERE id=?', proposalId);
    check(prop, 'Proposal not found.');
    if (prop.status === 'pending') {
      run("UPDATE pi_proposals SET status='discarded', updated_at=? WHERE id=?", Date.now(), prop.id);
      changed();
    }
    return { discarded: true };
  }

  function previewProposal(proposalId) {
    const prop = one('SELECT room, app_id, html, status FROM pi_proposals WHERE id=?', proposalId);
    if (!prop || !['pending', 'applied'].includes(prop.status)) return null;
    const appRow = one('SELECT state FROM vault_apps WHERE id=? AND room=?', prop.app_id, prop.room);
    return { room: prop.room, html: prop.html, state: appRow?.state ?? null };
  }

  function revokeInvalid() {
    const now = Date.now();
    run(
      `UPDATE pi_proposals SET status='stale', updated_at=?
       WHERE status='pending' AND room IN (SELECT room FROM room_trash)`,
      now,
    );
    for (const live of activeRuns.values()) {
      if (!live.target) continue;
      try {
        validateTarget(live.target);
      } catch {
        live.controller.abort();
      }
    }
    if (installedApps.isPaused(builtinCanvasId)) {
      run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE status='pending'", now);
    } else {
      for (const prop of all("SELECT id, room, app_id, expected_version FROM pi_proposals WHERE status='pending'")) {
        const appRow = one('SELECT version, deleted_at FROM vault_apps WHERE id=? AND room=?', prop.app_id, prop.room);
        if (!appRow || appRow.deleted_at || appRow.version !== prop.expected_version) {
          run("UPDATE pi_proposals SET status='stale', updated_at=? WHERE id=?", now, prop.id);
        }
      }
    }
  }

  async function close() {
    const runs = [...activeRuns.values()];
    for (const r of runs) r.controller.abort(shutdown);
    await Promise.all(runs.map((r) => r.done));
  }

  return {
    state,
    createSession,
    deleteSession,
    send,
    stop,
    applyProposal,
    discardProposal,
    previewProposal,
    revokeInvalid,
    close,
  };
}
