import { complete } from './inference.mjs';
import { awaitBase } from './swap-queue.mjs';
import { extractCanvasHtml, extractCanvasTitle } from './canvas.mjs';

const MAX_VAULT_HTML_BYTES = 512 * 1024;
const EDIT_SYSTEM = [
  'You are editing a single-file standalone HTML app for Bloom.',
  'Return ONLY the complete updated HTML document (starting with <!doctype html> or inside a single ```html fenced block).',
  'Preserve existing window.bloom.state, window.bloom.save, window.bloom.propose, window.bloom.proposeTask, window.bloom.proposeEvent, and bloom:reply/bloom:task/bloom:links listeners unless the user asks to change them.',
  'Fill 100% of the viewport edge-to-edge with no outer OS window chrome. Keep animations light (transform/opacity only).',
].join(' ');

function requireValue(ok, message) {
  if (!ok) throw Error(message);
}

function samplerValues(tuning) {
  const values = {};
  for (const [key, value] of Object.entries(tuning || {})) {
    if (typeof value === 'number' || (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))))
      values[key] = Number(value);
  }
  if (['on', 'off'].includes(tuning?.thinking))
    values.chat_template_kwargs = { enable_thinking: tuning.thinking === 'on' };
  if (['low', 'medium', 'high'].includes(tuning?.reasoning_effort))
    values.reasoning_effort = tuning.reasoning_effort;
  return values;
}

export function vaultEdits({
  one,
  viewer,
  modelQueue,
  resolveModel,
  checkConnection,
  fetcher,
  probe,
  changed,
  shutdown,
  recordCanvasRun,
}) {
  const jobs = new Map();

  function cleanError(err) {
    const msg = err instanceof Error ? err.message : String(err || 'Edit failed.');
    if (/aborted|cancel/i.test(msg)) return 'Cancelled.';
    return msg.slice(0, 240);
  }

  function start(p) {
    viewer.checkApp(p);
    const instruction = String(p.instruction || '').trim();
    requireValue(instruction.length > 0 && instruction.length <= 8000, 'Describe what to change (up to 8,000 characters).');
    const prev = jobs.get(p.appId);
    requireValue(!prev || !['queued', 'running'].includes(prev.status), 'An edit is already running for this app.');

    const appRow = one(
      'SELECT id,room,title,html,version FROM vault_apps WHERE id=? AND room=? AND version=? AND deleted_at IS NULL',
      p.appId,
      p.room,
      p.version,
    );
    requireValue(appRow, 'App changed or unavailable. Reopen it and try again.');

    const preset = p.preset ? one('SELECT * FROM custom_models WHERE id=?', p.preset) : null;
    if (p.preset) {
      requireValue(
        preset && preset.updated === p.updated && preset.connection === p.connection && preset.model === p.model,
        'Saved model changed. Choose it again.',
      );
    }

    const userPrompt =
      `App title: ${appRow.title}\n\nRequested change:\n${instruction}\n\nCurrent HTML:\n\`\`\`html\n${appRow.html}\n\`\`\``;
    const approxInput = Math.ceil((EDIT_SYSTEM.length + userPrompt.length) / 3) + 64;
    const requestedLimit = Number.isInteger(p.limit) && p.limit >= 256 ? Math.min(32768, p.limit) : 16384;

    const connRow = one('SELECT limits FROM connection_limits WHERE id=?', p.connection);
    const cap = connRow ? JSON.parse(connRow.limits || '{}')[p.model] : null;
    const limit = cap && cap > approxInput + 256 ? Math.min(requestedLimit, cap - approxInput - 64) : requestedLimit;
    requireValue(!cap || cap > approxInput + 256, 'This app is too large for the selected model context. Choose a larger-context model.');

    const resolved = resolveModel(
      {
        connection: p.connection,
        model: p.model,
        provider: p.provider,
        preset: p.preset,
        params: preset ? samplerValues(JSON.parse(preset.tuning)) : {},
        reserve: limit,
      },
      'task',
    );
    requireValue(resolved.conn.url === p.url, 'Connection changed. Choose the model again.');

    const { conn, profile } = resolved;
    const label = (preset?.name || p.model) + ' · ' + conn.name;
    const controller = new AbortController();
    const { signal } = controller;

    const job = {
      appId: p.appId,
      room: p.room,
      version: p.version,
      instruction,
      label,
      status: 'queued',
      chars: 0,
      html: '',
      title: appRow.title,
      error: '',
      inputTokens: null,
      outputTokens: null,
      created: Date.now(),
      controller,
    };
    jobs.set(p.appId, job);
    changed();

    const slot = modelQueue.acquire([{ resolved }], signal, modelQueue.ticket(), conn.router !== 'llama-swap');
    const messages = [
      { role: 'system', content: EDIT_SYSTEM },
      { role: 'user', content: userPrompt },
    ];

    job.done = (async () => {
      let raw = '';
      try {
        if (slot.ready) await slot.ready;
        signal.throwIfAborted();
        viewer.checkApp(p);
        checkConnection(conn, p.model);
        if (conn.router === 'llama-swap') {
          await awaitBase(fetcher, conn, p.model, signal);
          signal.throwIfAborted();
          viewer.checkApp(p);
          await probe(conn.id, p.model);
          signal.throwIfAborted();
        }
        job.status = 'running';
        changed();
        await complete(fetcher, conn, profile, messages, false, signal, (chunk, _thought, usage) => {
          if (typeof chunk === 'string') {
            raw += chunk;
            job.chars = raw.length;
          }
          if (Number.isSafeInteger(usage?.prompt_tokens)) job.inputTokens = usage.prompt_tokens;
          if (Number.isSafeInteger(usage?.completion_tokens)) job.outputTokens = usage.completion_tokens;
        });
        signal.throwIfAborted();
        viewer.checkApp(p);
        const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        const html = extractCanvasHtml(withoutThink);
        requireValue(html && html.trim().length > 0, 'Model reply did not contain a complete HTML document.');
        requireValue(Buffer.byteLength(html) <= MAX_VAULT_HTML_BYTES, 'Updated HTML exceeds the 512 KB app limit.');
        job.html = html;
        job.title = extractCanvasTitle(html, appRow.title);
        job.status = 'done';
        recordCanvasRun(Date.now());
      } catch (err) {
        if (signal.aborted) {
          job.status = 'cancelled';
          job.error = '';
        } else {
          job.status = 'failed';
          job.error = cleanError(err);
        }
      } finally {
        if (slot.entry) slot.release();
        changed();
      }
    })();

    return { status: job.status, label };
  }

  function status(p) {
    const job = jobs.get(p.appId);
    if (!job || job.room !== p.room || (p.version !== undefined && job.version !== p.version)) {
      return { status: 'idle' };
    }
    return {
      status: job.status,
      chars: job.chars,
      label: job.label,
      instruction: job.instruction,
      title: job.title,
      html: job.status === 'done' ? job.html : '',
      error: job.error,
      inputTokens: job.inputTokens,
      outputTokens: job.outputTokens,
      version: job.version,
    };
  }

  function stop(p) {
    const job = jobs.get(p.appId);
    if (job && job.room === p.room && ['queued', 'running'].includes(job.status)) {
      job.controller.abort();
    }
    return { stopped: true };
  }

  function clear(p) {
    const job = jobs.get(p.appId);
    if (job && job.room === p.room && !['queued', 'running'].includes(job.status)) {
      jobs.delete(p.appId);
    }
    return { ok: true };
  }

  function revokeInvalid() {
    for (const job of jobs.values()) {
      if (!['queued', 'running'].includes(job.status)) continue;
      try {
        viewer.checkApp({ appId: job.appId, room: job.room, version: job.version });
      } catch {
        job.controller.abort();
      }
    }
  }

  async function close() {
    const running = [...jobs.values()].filter((job) => ['queued', 'running'].includes(job.status));
    for (const job of running) job.controller.abort(shutdown);
    await Promise.all(running.map((job) => job.done));
  }

  return { start, status, stop, clear, revokeInvalid, close };
}
