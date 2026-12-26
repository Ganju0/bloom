import { createHash, randomUUID } from 'node:crypto';
import { isIPv4 } from 'node:net';

export const diagnosticsSchema = `
CREATE TABLE IF NOT EXISTS diagnostic_settings(
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0,
  revision TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS comfy_job_diagnostics_meta(
  job TEXT PRIMARY KEY REFERENCES comfy_jobs ON DELETE CASCADE,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS diagnostic_approvals(
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES comfy_jobs ON DELETE CASCADE,
  job_revision TEXT NOT NULL,
  settings_revision TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  destination_remote INTEGER NOT NULL,
  destination_label TEXT NOT NULL,
  destination_url TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  explanation TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS diagnostic_approvals_job ON diagnostic_approvals(job_id, status);
CREATE TABLE IF NOT EXISTS diagnostic_disclosures(
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  chat TEXT REFERENCES chats ON DELETE SET NULL,
  job_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  destination_label TEXT NOT NULL,
  destination_remote INTEGER NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS diagnostic_disclosures_recent ON diagnostic_disclosures(created_at DESC);
`;

export const DIAGNOSTIC_SYSTEM_PROMPT =
  'You are explaining one redacted Bloom Media Studio job failure report. ' +
  'Use only the structured JSON fields provided. Explain the most likely cause in plain language ' +
  'and list 2-3 concrete manual steps the owner can take in Media Studio (ComfyUI or AI Horde). ' +
  'Do not invent missing logs, paths, prompts, or node parameters.';

const STAGES = new Set([
  'submit',
  'upload_input',
  'validation',
  'execution',
  'download_output',
  'timeout',
  'interrupted',
  'unknown',
]);

const ERROR_REASONS = {
  value_not_in_list: 'A workflow input value is not among the options supported by the node.',
  missing_input: 'A required node input is missing.',
  type_mismatch: 'A node input received a value of an incompatible type.',
  value_out_of_range: 'A numeric node input is outside its allowed range.',
  invalid_prompt: 'The workflow graph failed validation.',
  node_not_found: 'A referenced node type is unavailable on the ComfyUI server.',
  out_of_memory: 'The server ran out of memory while executing the job.',
  file_not_found: 'A required model or asset file could not be found on the server.',
  value_error: 'A node rejected an invalid value during execution.',
  type_error: 'A node encountered a type error during execution.',
  runtime_error: 'A node encountered a runtime error during execution.',
  key_error: 'A node encountered a missing key during execution.',
  http_4xx: 'The ComfyUI server rejected the request with a client error.',
  http_5xx: 'The ComfyUI server returned a server error.',
  timeout: 'The job exceeded the execution time limit.',
  no_output: 'The job completed without producing an output artifact.',
  upload_failed: 'Uploading an input image to ComfyUI failed.',
  invalid_api_key: 'AI Horde rejected the API key.',
  kudos_upfront: 'AI Horde requires upfront kudos for the requested resolution, steps, or worker settings.',
  anon_forbidden: 'AI Horde restricted anonymous access for this option.',
  rate_limited: 'AI Horde rate limit or concurrency limit was reached.',
  maintenance_mode: 'AI Horde is temporarily in maintenance mode.',
  no_eligible_worker: 'No online AI Horde worker currently supports the requested model and settings.',
  horde_faulted: 'The AI Horde worker faulted while generating the image.',
  request_expired: 'The AI Horde generation request expired before completion.',
  download_failed: 'Downloading the generated image from AI Horde failed.',
  invalid_mime: 'The generated output failed image format validation.',
  network_error: 'A network error prevented contacting the image backend.',
  interrupted: 'The job was interrupted before completion.',
  unknown_error: 'An unrecognized error occurred during the job.',
};

const KNOWN_TYPES = new Set([
  'INT',
  'FLOAT',
  'STRING',
  'BOOLEAN',
  'BOOL',
  'IMAGE',
  'LATENT',
  'MODEL',
  'CLIP',
  'VAE',
  'CONDITIONING',
  'MASK',
  'COMBO',
  'CONTROL_NET',
  'CLIP_VISION',
  'STYLE_MODEL',
  'UPSCALE_MODEL',
  'GLIGEN',
  'SIGMAS',
  'SAMPLER',
  'NOISE',
  'GUIDER',
  'AUDIO',
  'VIDEO',
  'NUMBER',
  'ARRAY',
  'OBJECT',
  'NULL',
]);

function ensure(ok, message) {
  if (!ok) throw Error(message);
  return ok;
}

function sha256(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('base64url');
}

function isPrivateIpv4(address) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function isRemoteEndpoint(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return true;
    if (host === 'localhost' || host === '::1' || host === '0.0.0.0' || host.endsWith('.local')) {
      return false;
    }
    if (isPrivateIpv4(host)) return false;
    return true;
  } catch {
    return true;
  }
}

function sanitizeNodeType(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z][A-Za-z0-9_ .-]{0,63}$/.test(trimmed)) return null;
  if (/(?:sk-|api[_-]?key|token|secret|bearer|password|http|@)/i.test(trimmed)) return null;
  return trimmed;
}

function sanitizeTypeToken(value) {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return KNOWN_TYPES.has(upper) ? upper : null;
}

/** @param {{errorType?: string, exceptionType?: string, message?: string, httpStatus?: number}} [info] */
export function classifyComfyErrorCode({ errorType, exceptionType, message, httpStatus } = {}) {
  const errType = String(errorType || '').toLowerCase();
  const excType = String(exceptionType || '').toLowerCase();
  const msg = String(message || '').toLowerCase();

  if (errType === 'value_not_in_list' || msg.includes('value not in list')) return 'value_not_in_list';
  if (errType === 'required_input_missing' || msg.includes('required input is missing')) return 'missing_input';
  if (errType === 'mismatched_input_type' || errType === 'invalid_input_type' || msg.includes('return type mismatch')) {
    return 'type_mismatch';
  }
  if (errType === 'value_smaller_than_min' || errType === 'value_bigger_than_max') return 'value_out_of_range';
  if (errType === 'node_not_found' || errType === 'missing_node_type') return 'node_not_found';
  if (errType === 'prompt_outputs_failed_validation' || errType === 'invalid_prompt') return 'invalid_prompt';

  if (excType.includes('outofmemory') || msg.includes('out of memory') || msg.includes('cuda oom')) {
    return 'out_of_memory';
  }
  if (excType === 'filenotfounderror') return 'file_not_found';
  if (excType === 'valueerror') return 'value_error';
  if (excType === 'typeerror') return 'type_error';
  if (excType === 'runtimeerror') return 'runtime_error';
  if (excType === 'keyerror') return 'key_error';

  if (msg.includes('timed out')) return 'timeout';
  if (msg.includes('without producing an image or video output')) return 'no_output';
  if (msg.includes('image upload failed')) return 'upload_failed';

  const status = Number(httpStatus);
  if (Number.isInteger(status) && status >= 400 && status < 500) return 'http_4xx';
  if (Number.isInteger(status) && status >= 500 && status < 600) return 'http_5xx';

  return 'unknown_error';
}

export function sanitizeFailureMeta(raw = {}) {
  const stage = STAGES.has(raw.stage) ? raw.stage : 'unknown';
  const errorCode = Object.hasOwn(ERROR_REASONS, raw.errorCode)
    ? raw.errorCode
    : classifyComfyErrorCode(raw);
  const nodeType = sanitizeNodeType(raw.nodeType);
  const expectedType = sanitizeTypeToken(raw.expectedType);
  const actualType = sanitizeTypeToken(raw.actualType);
  const httpStatus =
    Number.isInteger(raw.httpStatus) && raw.httpStatus >= 100 && raw.httpStatus <= 599
      ? raw.httpStatus
      : null;
  const retried = Boolean(raw.retried);
  return { stage, nodeType, errorCode, expectedType, actualType, httpStatus, retried };
}

export function buildDiagnosticReport(job, meta = null, workflowKind = 'image') {
  const cleanMeta = meta ? sanitizeFailureMeta(meta) : null;
  const stage =
    cleanMeta?.stage ||
    (job.status === 'interrupted' ? 'interrupted' : 'unknown');
  const errorCode =
    cleanMeta?.errorCode ||
    (job.status === 'interrupted' ? 'interrupted' : 'unknown_error');
  const durationMs = Math.max(
    0,
    Math.round(Number(job.updated_at ?? job.updatedAt ?? 0) - Number(job.created_at ?? job.createdAt ?? 0)),
  );
  const report = {
    schema: 'bloom.job_diagnostic.v1',
    jobKind: job.backend === 'horde' ? 'horde_media' : 'comfy_media',
    workflowKind: workflowKind === 'video' ? 'video' : 'image',
    jobStatus: job.status === 'interrupted' ? 'interrupted' : 'failed',
    stage,
    nodeType: cleanMeta?.nodeType || null,
    errorCode,
    reason: ERROR_REASONS[errorCode] || ERROR_REASONS.unknown_error,
    expectedType: cleanMeta?.expectedType || null,
    actualType: cleanMeta?.actualType || null,
    timing: { durationMs },
    retryStatus: {
      attempted: 1,
      retried: Boolean(cleanMeta?.retried),
      cancelled: job.status === 'interrupted',
    },
  };
  if (cleanMeta?.httpStatus) report.httpStatus = cleanMeta.httpStatus;
  return report;
}

export function createDiagnosticsSystem({ one, all, run, transaction }) {
  function endpointFingerprint(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    try {
      const u = new URL(raw);
      return sha256(`${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`);
    } catch {
      return sha256(raw);
    }
  }
  function ensureSettingsRow() {
    let row = one('SELECT enabled, revision, updated_at FROM diagnostic_settings WHERE id=1');
    if (!row) {
      const now = Date.now();
      const rev = randomUUID();
      run('INSERT OR IGNORE INTO diagnostic_settings(id, enabled, revision, updated_at) VALUES(1, 0, ?, ?)', rev, now);
      row = one('SELECT enabled, revision, updated_at FROM diagnostic_settings WHERE id=1');
    }
    return {
      enabled: Boolean(row.enabled),
      revision: row.revision,
      updatedAt: row.updated_at,
    };
  }

  // Initialize default-off row on startup.
  ensureSettingsRow();

  function getSettings() {
    return ensureSettingsRow();
  }

  function setEnabled(enabled, expectedRevision) {
    return transaction(() => {
      const current = ensureSettingsRow();
      if (expectedRevision !== undefined && expectedRevision !== current.revision) {
        throw Error('Job diagnostic settings changed on another screen. Refresh and try again.');
      }
      const nextEnabled = enabled ? 1 : 0;
      const nextRev = randomUUID();
      const now = Date.now();
      run('UPDATE diagnostic_settings SET enabled=?, revision=?, updated_at=? WHERE id=1', nextEnabled, nextRev, now);
      // Any toggle invalidates previously previewed approvals.
      run("UPDATE diagnostic_approvals SET status='revoked' WHERE status='preview'");
      return { enabled: Boolean(nextEnabled), revision: nextRev, updatedAt: now };
    });
  }

  function recordFailureMeta(jobId, rawMeta) {
    if (!jobId) return;
    const clean = sanitizeFailureMeta(rawMeta);
    run(
      'INSERT OR REPLACE INTO comfy_job_diagnostics_meta(job, data) VALUES(?, ?)',
      jobId,
      JSON.stringify(clean),
    );
  }

  function getFailureMeta(jobId) {
    const row = one('SELECT data FROM comfy_job_diagnostics_meta WHERE job=?', jobId);
    if (!row) return null;
    try {
      return JSON.parse(row.data);
    } catch {
      return null;
    }
  }

  function computeJobRevision(job, meta) {
    return sha256([job.id, job.room, job.status, job.updated_at, meta || null]);
  }

  function destinationLabelFor(connection, modelId) {
    const connName = String(connection.name || connection.provider || 'API').trim().slice(0, 60);
    const modelName = String(modelId || '').trim().slice(0, 80);
    return `${connName} · ${modelName}`;
  }

  function preview({ room, jobId, connection, modelId }) {
    const settings = ensureSettingsRow();
    ensure(settings.enabled, 'Job diagnostics are off. Enable them in Settings → Apps first.');
    const job = ensure(one('SELECT * FROM comfy_jobs WHERE id=?', jobId), 'Job not found.');
    ensure(job.room === room, 'This job belongs to another room.');
    ensure(
      job.status === 'failed' || job.status === 'interrupted',
      'Only failed or interrupted jobs can be explained.',
    );
    ensure(connection && connection.id && connection.url, 'Choose a configured model connection first.');
    const cleanModel = String(modelId || '').trim();
    ensure(cleanModel, 'Choose a model to receive this diagnostic.');

    const wf = one('SELECT kind FROM comfy_workflows WHERE id=?', job.workflow_id);
    const meta = getFailureMeta(job.id);
    const report = buildDiagnosticReport(job, meta, wf?.kind || 'image');
    const jobRevision = computeJobRevision(job, meta);
    const remote = isRemoteEndpoint(connection.url);
    const destUrl = endpointFingerprint(connection.url);
    const destLabel = destinationLabelFor(connection, cleanModel);
    const approvalId = randomUUID();
    const now = Date.now();
    const expiresAt = now + 15 * 60 * 1000;
    const payloadJson = JSON.stringify(report);

    run(
      `INSERT INTO diagnostic_approvals(
        id, room, job_id, job_revision, settings_revision, connection_id, model_id,
        destination_remote, destination_label, destination_url, payload_json, status, explanation, created_at, expires_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'preview',NULL,?,?)`,
      approvalId,
      room,
      job.id,
      jobRevision,
      settings.revision,
      connection.id,
      cleanModel,
      remote ? 1 : 0,
      destLabel,
      destUrl,
      payloadJson,
      now,
      expiresAt,
    );

    return {
      approvalId,
      jobId: job.id,
      jobRevision,
      settingsRevision: settings.revision,
      expiresAt,
      destination: {
        connectionId: connection.id,
        connectionName: connection.name || connection.provider || 'API',
        modelId: cleanModel,
        remote,
        label: destLabel,
      },
      report,
      systemPrompt: DIAGNOSTIC_SYSTEM_PROMPT,
    };
  }

  function claimApproval({ approvalId, room, jobId, connectionId, modelId, connectionUrl }) {
    return transaction(() => {
      const settings = ensureSettingsRow();
      ensure(settings.enabled, 'Job diagnostics were turned off. Re-enable and preview again.');

      const approval = ensure(
        one('SELECT * FROM diagnostic_approvals WHERE id=?', approvalId),
        'Diagnostic approval not found. Preview the failure again.',
      );
      ensure(approval.room === room, 'This diagnostic approval belongs to another room.');
      ensure(approval.job_id === jobId, 'This diagnostic approval does not match the selected job.');
      ensure(approval.status === 'preview', 'This diagnostic approval has already been used or revoked.');
      ensure(approval.expires_at >= Date.now(), 'This diagnostic preview expired. Preview again.');
      ensure(
        approval.settings_revision === settings.revision,
        'Job diagnostics settings changed after preview. Preview again.',
      );
      ensure(
        approval.connection_id === connectionId && approval.model_id === modelId,
        'Destination model or provider changed. Preview again before sending.',
      );
      if (connectionUrl !== undefined) {
        ensure(
          isRemoteEndpoint(connectionUrl) === Boolean(approval.destination_remote),
          'The connection endpoint changed between local and remote. Preview again.',
        );
        if (approval.destination_url) {
          ensure(
            endpointFingerprint(connectionUrl) === approval.destination_url,
            'The connection endpoint URL changed after preview. Preview again before sending.',
          );
        }
      }

      const job = ensure(one('SELECT * FROM comfy_jobs WHERE id=?', jobId), 'Job not found.');
      ensure(job.room === room, 'This job belongs to another room.');
      ensure(
        job.status === 'failed' || job.status === 'interrupted',
        'This job is no longer in a failed state.',
      );
      const meta = getFailureMeta(job.id);
      const currentRev = computeJobRevision(job, meta);
      ensure(
        currentRev === approval.job_revision,
        'This job changed after preview. Preview the failure again.',
      );

      const updated = run(
        "UPDATE diagnostic_approvals SET status='used' WHERE id=? AND status='preview'",
        approvalId,
      );
      ensure(updated.changes === 1, 'This diagnostic approval was already consumed.');

      return {
        approvalId: approval.id,
        room: approval.room,
        jobId: job.id,
        chat: job.chat || null,
        turn: job.turn || null,
        workflowName: job.workflow_name,
        connectionId: approval.connection_id,
        modelId: approval.model_id,
        destinationRemote: Boolean(approval.destination_remote),
        destinationLabel: approval.destination_label,
        report: JSON.parse(approval.payload_json),
        payloadJson: approval.payload_json,
      };
    });
  }

  function recordDisclosure({
    approvalId,
    room,
    chat = null,
    turn = null,
    jobId,
    workflowName,
    destinationLabel,
    destinationRemote,
    status,
    summary,
    payloadJson,
    explanation = null,
  }) {
    const id = randomUUID();
    const now = Date.now();
    const payloadHash = sha256(payloadJson || '');
    transaction(() => {
      if (approvalId && explanation !== null) {
        run('UPDATE diagnostic_approvals SET explanation=? WHERE id=?', String(explanation).slice(0, 4000), approvalId);
      } else if (approvalId && status === 'failed') {
        run("UPDATE diagnostic_approvals SET status='failed' WHERE id=?", approvalId);
      }
      run(
        `INSERT INTO diagnostic_disclosures(
          id, room, chat, job_id, workflow_name, destination_label, destination_remote,
          status, summary, payload_hash, created_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        room,
        chat || null,
        jobId,
        String(workflowName || 'Workflow').slice(0, 120),
        String(destinationLabel || '').slice(0, 160),
        destinationRemote ? 1 : 0,
        status,
        String(summary || '').slice(0, 200),
        payloadHash,
        now,
      );
      if (chat && one('SELECT 1 FROM chats WHERE id=?', chat)) {
        run(
          'INSERT INTO app_activity VALUES(?,?,?,?,?,?,?,?)',
          chat,
          jobId,
          turn || jobId,
          'job_diagnostic',
          status,
          String(summary || '').slice(0, 200),
          now,
          '[]',
        );
      }
    });
    return {
      id,
      room,
      chat: chat || null,
      jobId,
      workflowName,
      destinationLabel,
      destinationRemote: Boolean(destinationRemote),
      status,
      summary,
      payloadHash,
      createdAt: now,
    };
  }

  function listDisclosures(limit = 30, room = null) {
    const bounded = Math.max(1, Math.min(50, Number(limit) || 30));
    const rows = room
      ? all(
          'SELECT * FROM diagnostic_disclosures WHERE room=? ORDER BY created_at DESC, rowid DESC LIMIT ?',
          room,
          bounded,
        )
      : all(
          'SELECT * FROM diagnostic_disclosures ORDER BY created_at DESC, rowid DESC LIMIT ?',
          bounded,
        );
    return rows.map(formatDisclosure);
  }
  function disclosuresByRoom() {
    const byRoom = new Map();
    for (const row of all(`SELECT * FROM (
      SELECT *, row_number() OVER (PARTITION BY room ORDER BY created_at DESC, rowid DESC) AS position
      FROM diagnostic_disclosures
    ) WHERE position<=30 ORDER BY room,position`)) {
      if (!byRoom.has(row.room)) byRoom.set(row.room, []);
      byRoom.get(row.room).push(formatDisclosure(row));
    }
    return byRoom;
  }
  function formatDisclosure(row) {
    return {
      id: row.id,
      room: row.room,
      chat: row.chat || null,
      jobId: row.job_id,
      workflowName: row.workflow_name,
      destinationLabel: row.destination_label,
      destinationRemote: Boolean(row.destination_remote),
      status: row.status,
      summary: row.summary,
      payloadHash: row.payload_hash,
      createdAt: row.created_at,
    };
  }

  return {
    getSettings,
    setEnabled,
    recordFailureMeta,
    getFailureMeta,
    preview,
    claimApproval,
    recordDisclosure,
    listDisclosures,
    disclosuresByRoom,
  };
}
