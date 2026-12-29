import { randomUUID } from 'node:crypto';
import { webAppGuide } from './app-authoring.mjs';
import vm from 'node:vm';
import * as esbuild from 'esbuild';
import { complete } from './inference.mjs';
import { THINKING_LEVELS } from './providers.mjs';
import { awaitBase } from './swap-queue.mjs';
import { changedBundleFiles, extractCanvasHtml, extractCanvasTitle } from './canvas.mjs';

function bridgeUses(source) {
  const hooks = new Set();
  for (const [,name] of source.matchAll(/\bbloom\s*\??\.\s*(state|save|propose|proposeTask|proposeEvent|expose|exposed|action|links|reply)\b/g))
    hooks.add('bloom.'+name);
  for (const [,action] of source.matchAll(/\bbloom\s*\??\.\s*action\s*(?:\?\.)?\(\s*['"`]([a-zA-Z][\w-]{0,39})['"`]/g))
    hooks.add('action '+action);
  for (const [,name] of source.matchAll(/['"]bloom:(reply|task|links|selection-cleared)['"]/g))
    hooks.add('bloom:'+name);
  if (/\bdata-bloom-choice\b/.test(source)) hooks.add('data-bloom-choice');
  return hooks;
}

export function validateHtmlCandidate(candidateHtml, previousHtml = '', files = new Map(), previousFiles = new Map()) {
  const html = String(candidateHtml || '');
  const prev = String(previousHtml || '');
  const errors = [];
  const warnings = [];
  const bytes = Buffer.byteLength(html);
  const prevBytes = Buffer.byteLength(prev);
  const lines = html ? html.split(/\r?\n/).length : 0;
  const prevLines = prev ? prev.split(/\r?\n/).length : 0;

  if (!html.trim()) errors.push('HTML document is empty.');
  if (bytes > MAX_VAULT_HTML_BYTES) errors.push('HTML exceeds 512 KB limit.');
  if (!/<html[\s>]|<!doctype\s+html/i.test(html)) warnings.push('Missing <!doctype html> or <html> root tag.');

  // Single-pass O(n) HTML-aware tokenizer (handles comments, raw-text elements, and quote-aware attributes)
  const lower = html.toLowerCase();
  const RAW_SKIP_TAGS = new Set([
    'style', 'title', 'textarea', 'template', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext',
  ]);
  const MAX_SCRIPTS = 64;
  let scriptCount = 0;
  let pos = 0;

  function findCloseTag(tagName, from) {
    const needle = '</' + tagName;
    let cur = from;
    while (cur < html.length) {
      const c = lower.indexOf(needle, cur);
      if (c < 0) return null;
      let k = c + needle.length;
      while (k < html.length && /[\s\t\n\r\f]/.test(html[k])) k++;
      if (html[k] === '>') return { start: c, end: k };
      cur = c + needle.length;
    }
    return null;
  }

  function parseOpenTag(lt) {
    let i = lt + 1;
    while (i < html.length && /[a-z0-9:-]/i.test(html[i])) i++;
    const tagName = lower.slice(lt + 1, i);
    const attrs = new Map();
    while (i < html.length) {
      while (i < html.length && /[\s/]/.test(html[i])) i++;
      if (i >= html.length) return { tagName, attrs, end: -1 };
      if (html[i] === '>') return { tagName, attrs, end: i };
      const nameStart = i;
      while (i < html.length && !/[\s=/>]/.test(html[i])) i++;
      const attrName = lower.slice(nameStart, i);
      while (i < html.length && /\s/.test(html[i])) i++;
      let val = '';
      if (html[i] === '=') {
        i++;
        while (i < html.length && /\s/.test(html[i])) i++;
        if (html[i] === '"' || html[i] === "'") {
          const q = html[i++];
          const vStart = i;
          while (i < html.length && html[i] !== q) i++;
          val = html.slice(vStart, i);
          if (i < html.length && html[i] === q) i++;
        } else {
          const vStart = i;
          while (i < html.length && !/[\s>]/.test(html[i])) i++;
          val = html.slice(vStart, i);
        }
      }
      if (attrName && !attrs.has(attrName)) attrs.set(attrName, val);
    }
    return { tagName, attrs, end: -1 };
  }

  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) break;
    if (lower.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) break;
      pos = end + 3;
      continue;
    }
    const nextCh = html[lt + 1] || '';
    if (nextCh === '!' || nextCh === '?') {
      const end = html.indexOf('>', lt + 2);
      if (end < 0) break;
      pos = end + 1;
      continue;
    }
    if (nextCh === '/') {
      const end = html.indexOf('>', lt + 2);
      if (end < 0) break;
      pos = end + 1;
      continue;
    }
    if (!/[a-z]/i.test(nextCh)) {
      pos = lt + 1;
      continue;
    }

    const parsed = parseOpenTag(lt);
    if (parsed.end < 0) {
      if (parsed.tagName === 'script') errors.push('Unclosed <script> opening tag.');
      break;
    }
    pos = parsed.end + 1;

    if (RAW_SKIP_TAGS.has(parsed.tagName)) {
      if (parsed.tagName === 'plaintext') break;
      const close = findCloseTag(parsed.tagName, pos);
      if (!close) break;
      pos = close.end + 1;
      continue;
    }

    if (parsed.tagName === 'script') {
      const close = findCloseTag('script', pos);
      if (!close) {
        errors.push('Unclosed <script> tag (missing </script>).');
        break;
      }
      const body = html.slice(pos, close.start);
      pos = close.end + 1;

      if (parsed.attrs.has('src')) continue;
      const rawType = String(parsed.attrs.get('type') || '').trim().toLowerCase();
      const scriptType = rawType.split(';')[0].trim();
      if (scriptType && !['text/javascript', 'application/javascript', 'module'].includes(scriptType)) continue;
      if (!body.trim()) continue;
      if (scriptCount >= MAX_SCRIPTS) {
        warnings.push(`Stopped syntax checking after ${MAX_SCRIPTS} inline scripts.`);
        break;
      }
      scriptCount++;
      try {
        if (scriptType === 'module') {
          esbuild.transformSync(body, { loader: 'js', format: 'esm', sourcefile: `script-${scriptCount}.mjs` });
        } else {
          new vm.Script(body, { filename: `script-${scriptCount}.js` });
        }
      } catch (err) {
        const msg = err?.errors?.[0]?.text || (err instanceof Error ? err.message : String(err));
        errors.push(`Script #${scriptCount} syntax error: ${msg}`);
      }
    }
  }

  // Check the entire bundle, including controls moved between documents.
  const scripts=map=>[...map].filter(([path])=>/\.m?js$/i.test(path));
  let source=html;
  for (const [path,file] of scripts(files)) {
    const js=file.content.toString('utf8');
    source+='\n'+js;
    scriptCount++;
    try {
      if (path.endsWith('.mjs') || /<script\b[^>]*type=['"]module['"]/i.test(html))
        esbuild.transformSync(js,{loader:'js',format:'esm',sourcefile:path});
      else new vm.Script(js,{filename:path});
    } catch (err) {
      errors.push(path+' • '+(err?.errors?.[0]?.text || err.message).slice(0,200));
    }
  }
  const oldSource=prev+'\n'+scripts(previousFiles).map(([,f])=>f.content.toString('utf8')).join('\n');
  const nextUses=bridgeUses(source);
  const droppedHooks=[...bridgeUses(oldSource)].filter(name=>!nextUses.has(name));
  if (droppedHooks.length) {
    warnings.push(`Dropped bridge hook(s): ${droppedHooks.join(', ')}`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    scriptCount,
    prevLines,
    nextLines: lines,
    prevBytes,
    nextBytes: bytes,
    deltaBytes: bytes - prevBytes,
    droppedHooks,
  };
}

export function buildRepairSpecPrompt({ title, html, mode = 'edit', instruction, errorContext = '', constraints = [] }) {
  const cleanMode = mode === 'repair' ? 'repair' : 'edit';
  const cleanErr = String(errorContext || '').trim().slice(0, 4000);
  const cleanConstraints = (Array.isArray(constraints) ? constraints : [])
    .map((c) => String(c || '').trim().slice(0, 500))
    .filter(Boolean)
    .slice(0, 8);
  if (cleanMode === 'repair') {
    const parts = [
      `Repair Job Spec for "${title}"`,
      `Mode: isolated single-file HTML repair`,
      `Reported issue:\n${instruction}`,
    ];
    if (cleanErr) parts.push(`Observed error / runtime context:\n${cleanErr}`);
    if (cleanConstraints.length) parts.push(`Constraints:\n- ${cleanConstraints.join('\n- ')}`);
    parts.push(`Fix the root cause cleanly while preserving all working layout, state schema, and window.bloom hooks.`);
    parts.push(`Current HTML:\n\`\`\`html\n${html}\n\`\`\``);
    return parts.join('\n\n');
  }
  return `App title: ${title}\n\nRequested change:\n${instruction}\n\nCurrent HTML:\n\`\`\`html\n${html}\n\`\`\``;
}

const MAX_VAULT_HTML_BYTES = 512 * 1024;
const EDIT_SYSTEM = [
  'You are editing a single-file standalone HTML app for Bloom.', webAppGuide,
  'Return ONLY the complete updated HTML document (starting with <!doctype html> or inside a single ```html fenced block).',
  'Restore saved state on load. Pass objects directly to bloom.save and let Bloom serialize them. Keep existing save formats readable.',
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
  if (THINKING_LEVELS.includes(tuning?.reasoning_effort))
    values.reasoning_effort = tuning.reasoning_effort;
  return values;
}

export function vaultEdits({
  one,
  canvas,
  piAgent,
  transaction,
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
  function checkSource(job) {
    viewer.checkApp(job);
    const now=canvas.loadBundleFilesMap(job.appId);
    requireValue(now.size===job.original.size && !changedBundleFiles(job.original,now).length,
      'App files changed. Start a new edit.');
  }

  function cleanError(err) {
    const msg = err instanceof Error ? err.message : String(err || 'Edit failed.');
    if (/aborted|cancel/i.test(msg)) return 'Cancelled.';
    return msg.slice(0, 240);
  }

  function start(p) {
    viewer.checkApp(p);
    canvas.requireHtmlApp(p.appId);
    const instruction = String(p.instruction || '').trim();
    requireValue(instruction.length > 0 && instruction.length <= 8000, 'Describe what to change (up to 8,000 characters).');
    const prev = jobs.get(p.appId);
    requireValue(!prev || !['queued', 'running'].includes(prev.status), 'An edit is already running for this app.');

    const appRow = one(
      'SELECT id,room,title,description,html,version FROM vault_apps WHERE id=? AND room=? AND version=? AND deleted_at IS NULL',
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

    const mode = p.mode === 'repair' ? 'repair' : 'edit';
    const errorContext = String(p.errorContext || '').trim().slice(0, 4000);
    const constraints = Array.isArray(p.constraints) ? p.constraints.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 8) : [];
    const original = canvas.loadBundleFilesMap(p.appId);
    const userPrompt = original.size
      ? [mode==='repair'?'Repair this app.':'Edit this app.', instruction, errorContext, ...constraints].filter(Boolean).join('\n')
      : buildRepairSpecPrompt({ title: appRow.title, html: appRow.html, mode, instruction, errorContext, constraints });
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
      editId: randomUUID(), original, files:original, changedFiles:[], description:appRow.description,
      appId: p.appId,
      room: p.room,
      version: p.version,
      mode,
      errorContext,
      instruction,
      label,
      status: 'queued',
      validation: null,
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
        checkSource(job);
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
        if (original.size) {
          checkSource(job);
          const draft = await piAgent.draftEdit({
            room:job.room,appId:job.appId,version:job.version,goal:userPrompt,conn,profile,signal,
            onToolEvent:e=>{if (e.status==='running') job.step=e.tool},
          });
          job.files=draft.files;
          job.inputTokens=draft.inputTokens;
          job.outputTokens=draft.outputTokens;
          raw=draft.html;
        } else await complete(fetcher, conn, profile, messages, false, signal, (chunk, _thought, usage) => {
          if (typeof chunk === 'string') {
            raw += chunk;
            job.chars = raw.length;
          }
          if (Number.isSafeInteger(usage?.prompt_tokens)) job.inputTokens = usage.prompt_tokens;
          if (Number.isSafeInteger(usage?.completion_tokens)) job.outputTokens = usage.completion_tokens;
        });
        signal.throwIfAborted();
        checkSource(job);
        const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        const html = original.size ? raw : extractCanvasHtml(withoutThink);
        requireValue(html && html.trim().length > 0, 'Model reply did not contain a complete HTML document.');
        requireValue(Buffer.byteLength(html) <= MAX_VAULT_HTML_BYTES, 'Updated HTML exceeds the 512 KB app limit.');
        job.html = html;
        job.title = original.size ? appRow.title : extractCanvasTitle(html, appRow.title);
        job.changedFiles=changedBundleFiles(original,job.files);
        if (html!==appRow.html) job.changedFiles.unshift('index.html');
        requireValue(job.changedFiles.length,'The model did not change the source. Try a more specific request.');
        job.validation = validateHtmlCandidate(html, appRow.html,job.files,original);
        if (mode==='repair' && job.validation.droppedHooks.length) {
          job.validation.valid=false;
          job.validation.errors.push('This repair would remove existing app controls.');
        }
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

    return { status: job.status, label, editId: job.editId };
  }

  function status(p) {
    const job = jobs.get(p.appId);
    if (!job || job.room !== p.room || (p.version !== undefined && job.version !== p.version)) {
      return { status: 'idle' };
    }
    return {
      status: job.status, editId: job.editId, step: job.step, changedFiles: job.changedFiles,
      mode: job.mode || 'edit',
      errorContext: job.errorContext || '',
      validation: job.validation || null,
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

  function preview(p) {
    const job=jobs.get(p.appId);
    if (!job || job.status!=='done' || job.room!==p.room || job.version!==p.version ||
        job.editId!==p.editId || !job.validation?.valid) return null;
    try {checkSource(job)} catch {return null}
    return {room:job.room,html:job.html,files:job.files};
  }

  function apply(p) {
    const job=jobs.get(p.appId);
    requireValue(job && job.room===p.room && job.editId===p.editId && job.version===p.version &&
      job.status==='done' && job.validation?.valid, 'This edit changed or is not ready. Reopen the editor.');
    const app=transaction(()=>{
      checkSource(job);
      const saved=canvas.saveVaultApp({roomId:job.room,appId:job.appId,title:job.title,
        html:job.html,description:job.description,expectedVersion:job.version,note:job.instruction.slice(0,140)});
      for (const path of job.changedFiles) {
        if (path==='index.html') continue;
        const {mime,content}=job.files.get(path);
        canvas.putVaultAppFile(job.room,job.appId,{path,mime,content:content.toString('base64'),encoding:'base64'});
      }
      return saved;
    });
    jobs.delete(p.appId);
    changed();
    return {app};
  }

  function matches(job, p) {
    return job && job.room === p.room && (!p.editId || p.editId === job.editId) &&
      (p.version === undefined || p.version === job.version);
  }

  function stop(p) {
    const job = jobs.get(p.appId);
    if (matches(job, p) && ['queued', 'running'].includes(job.status)) {
      job.controller.abort();
    }
    return { stopped: true };
  }

  function clear(p) {
    const job = jobs.get(p.appId);
    if (matches(job, p) && !['queued', 'running'].includes(job.status)) {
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

  return { start, status, stop, clear, preview, apply, revokeInvalid, close };
}
