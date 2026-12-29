import { sanitizeErrorText } from './sanitize-error.mjs';
import { commandEngine } from './engines.mjs';
import { THINKING_LEVELS, modelProvider, normalizeThinkingLevels } from './providers.mjs';

export function endpoint(input) {
  const u = new URL(input.trim());
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
    throw Error('Enter an HTTP API base URL without credentials or query parameters.');
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  return u.origin + (path || '/v1');
}
function auth(key) {
  return { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) };
}
// Keep capacity per exact API model ID. A training window or output limit
// does not describe the context allocated to the running model.
function capacity(value) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function entryCapacity(entry) {
  return (
    capacity(entry?.n_ctx) ??
    capacity(entry?.meta?.n_ctx) ??
    capacity(entry?.max_model_len) ??
    capacity(entry?.context_length) ??
    capacity(entry?.max_context_length) ??
    capacity(entry?.context_window) ??
    capacity(entry?.parameters?.max_seq_len) ??
    capacity(entry?.top_provider?.context_length)
  );
}

async function fetchJson(fetcher, url, key, timeout = 2500) {
  try {
    const response = await fetcher(url, {
      headers: auth(key),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) return;
    return await response.json();
  } catch {
    return;
  }
}

function parameterList(value) {
  if (
    Array.isArray(value) &&
    value.length <= 256 &&
    value.every((key) => typeof key === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(key))
  )
    return [...new Set(value)];
}

export function restrictParameters(first, next) {
  if (!first || !next) return first ?? next;
  const allowed = new Set(next);
  return first.filter((key) => allowed.has(key));
}

async function llamaSwapRunning(fetcher, base, key) {
  const status = await fetchJson(fetcher, new URL('/running', base).href, key);
  const ready = new Map();
  if (!Array.isArray(status?.running)) return ready;
  for (const item of status.running) {
    const model = item?.model;
    if (
      item?.state !== 'ready' ||
      typeof model !== 'string' ||
      !model ||
      model === '.' ||
      model === '..'
    )
      continue;
    const engine = commandEngine(item.cmd);
    ready.set(model, ready.has(model) && ready.get(model) !== engine ? undefined : engine);
  }
  return ready;
}

function previousSupport(previous, model, engine) {
  const known = Object.hasOwn(previous, model) && previous[model];
  if (known && known.engine === engine) return known.supported;
}

async function upstreamInfo(fetcher, base, connection, model, engine) {
  const { key } = connection;
  const auto = connection.provider === 'auto';
  const prefix = '/upstream/' + encodeURIComponent(model);
  const catalog = () => fetchJson(fetcher, new URL(prefix + '/v1/models', base).href, key);
  const pending = auto ? catalog() : undefined;
  const props = await fetchJson(fetcher, new URL(prefix + '/props', base).href, key);
  let limit = capacity(props?.default_generation_settings?.n_ctx);
  if (limit && !auto) return { limit };
  let supported;
  const list = await (pending ?? catalog());
  if (Array.isArray(list?.data)) {
    const exact = list.data.filter((entry) => entry?.id === model);
    for (const entry of exact)
      supported = restrictParameters(supported, parameterList(entry.supported_parameters));
    const sizes = (exact.length ? exact : list.data).map(entryCapacity).filter(Boolean);
    if (sizes.length && (exact.length || new Set(sizes).size === 1))
      limit ??= sizes.reduce((a, b) => Math.min(a, b));
  }
  if (!limit) {
    const single = await fetchJson(fetcher, new URL(prefix + '/v1/model', base).href, key);
    limit = entryCapacity(single);
    if (single?.id === model)
      supported = restrictParameters(supported, parameterList(single.supported_parameters));
  }
  // A temporary catalog outage must not silently restore restricted tools.
  if (auto && !Array.isArray(list?.data) && !supported)
    supported = previousSupport(JSON.parse(connection.runtime || '{}'), model, engine);
  return { limit, ...(auto && { engine, supported }) };
}

function localUrl(input) {
  const u = new URL(input);
  if (u.hostname === '0.0.0.0' || u.hostname === '[::]' || u.hostname === '::') {
    u.hostname = '127.0.0.1';
  }
  return u;
}

// Query only models confirmed ready in llama-swap so we never trigger a swap.
export async function probeLlamaSwapModel(fetcher, connection, model) {
  const base = localUrl(connection.url);
  if (base.pathname !== '/v1') return;
  const ready = await llamaSwapRunning(fetcher, base, connection.key);
  if (!ready.has(model)) return;
  return upstreamInfo(fetcher, base, connection, model, ready.get(model));
}

function isLocalHost(host) {
  const h = (host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || h.startsWith('127.') || h.startsWith('10.') || h.startsWith('192.168.'))
    return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.internal') || h.endsWith('.invalid');
}

async function detectDirectLocalEngine(fetcher, base, key, ids, limits, runtime) {
  if (!isLocalHost(base.hostname)) return;
  const [props, tags, kobold, tabby] = await Promise.all([
    fetchJson(fetcher, new URL('/props', base).href, key),
    fetchJson(fetcher, new URL('/api/tags', base).href, key),
    fetchJson(fetcher, new URL('/api/v1/model', base).href, key),
    fetchJson(fetcher, new URL('/v1/model', base).href, key),
  ]);
  const found = [];
  if (props && typeof props === 'object' && props.default_generation_settings && 'n_ctx' in props.default_generation_settings)
    found.push('llamacpp');
  if (tags && Array.isArray(tags.models)) found.push('ollama');
  if (kobold && typeof kobold.result === 'string') found.push('koboldcpp');
  if (tabby && typeof tabby === 'object' && (tabby.parameters?.max_seq_len || tabby.exl2 || tabby.model_name))
    found.push('tabbyapi');
  // Fail closed if conflicting direct-engine signatures respond.
  if (found.length !== 1) return;
  const engine = found[0];
  for (const id of ids) runtime.set(id, { engine });
  if (engine === 'llamacpp' && ids.length === 1) {
    const n = capacity(props?.default_generation_settings?.n_ctx);
    if (n && (!props.model_alias || props.model_alias === ids[0])) limits.set(ids[0], n);
  } else if (engine === 'ollama') {
    const ps = await fetchJson(fetcher, new URL('/api/ps', base).href, key);
    if (Array.isArray(ps?.models)) {
      for (const entry of ps.models) {
        const n = capacity(entry?.context_length);
        const id = entry?.name ?? entry?.model;
        if (n && ids.includes(id)) limits.set(id, n);
      }
    }
  } else if (engine === 'tabbyapi') {
    const n = entryCapacity(tabby);
    if (n && ids.length === 1) limits.set(ids[0], n);
  }
}

async function runtimeLimits(fetcher, connection, ids, limits, runtime, llamaSwap = false) {
  const llama = !llamaSwap && connection.provider === 'llamacpp' && ids.length === 1;
  const autoDirect = !llamaSwap && connection.provider === 'auto';
  if (!ids.length || (!llamaSwap && !llama && !autoDirect && connection.provider !== 'ollama')) return;
  const base = localUrl(connection.url);
  // Do not guess sibling routes outside a configured reverse proxy prefix.
  if (base.pathname !== '/v1') return;
  if (autoDirect) {
    await detectDirectLocalEngine(fetcher, base, connection.key, ids, limits, runtime);
    return;
  }
  if (llamaSwap) {
    const ready = await llamaSwapRunning(fetcher, base, connection.key);
    const active = ids.filter((id) => ready.has(id));
    // The router already supplied all launchers. Bound extra metadata requests
    // when a host has many warm models, and probe the rest on selection.
    if (connection.provider === 'auto') {
      const previous = JSON.parse(connection.runtime || '{}');
      for (const id of active.slice(8)) {
        const engine = ready.get(id);
        runtime.set(id, { engine, supported: previousSupport(previous, id, engine) });
      }
    }
    await Promise.all(
      active.slice(0, 8).map(async (id) => {
        const { limit, ...info } = await upstreamInfo(fetcher, base, connection, id, ready.get(id));
        if (limit) limits.set(id, limit);
        if (connection.provider === 'auto') runtime.set(id, info);
      }),
    );
    return;
  }
  const status = await fetchJson(
    fetcher,
    new URL(llama ? '/props' : '/api/ps', base).href,
    connection.key,
  );
  if (!status) return;
  if (llama) {
    const n = capacity(status?.default_generation_settings?.n_ctx);
    if (n && (!status.model_alias || status.model_alias === ids[0])) limits.set(ids[0], n);
  } else if (Array.isArray(status?.models)) {
    for (const entry of status.models) {
      const n = capacity(entry?.context_length);
      const id = entry?.name ?? entry?.model;
      if (n && ids.includes(id)) limits.set(id, n);
    }
  }
}

// A supported parameter name does not establish which values a specific model accepts.
function entryThinkingLevels(entry) {
  return normalizeThinkingLevels(
    entry?.reasoning_efforts ||
      entry?.supported_reasoning_efforts ||
      entry?.thinking_levels ||
      entry?.capabilities?.reasoning_efforts ||
      entry?.capabilities?.thinking_levels,
  );
}

function parseLevelsFromError(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  // Unwrap JSON error message if possible, and unescape \" / \' so escaped JSON enums parse cleanly.
  let raw = text;
  try {
    const parsed = JSON.parse(text);
    const msg = parsed?.error?.message || parsed?.message || parsed?.detail;
    if (typeof msg === 'string' && msg.trim()) raw = msg;
  } catch {}
  const normalized = raw.replace(/\\(["'])/g, '$1');
  const lower = normalized.toLowerCase();
  if (!/(reasoning_effort|reasoning|effort|thinking)/.test(lower)) return [];
  if (/(reasoning_effort|reasoning)\s+is\s+not\s+supported/.test(lower)) return [];
  const listCue = /(one of|must be|expected|allowed values|valid values|supported values(?:\s+are)?)/i;
  if (
    /(unknown|unrecognized|unsupported|not supported|not allowed|extra_forbidden|invalid parameter)/.test(lower) &&
    !listCue.test(lower)
  ) {
    return [];
  }
  // If the error names both a rejected value and an allowed list, scan ONLY the allowed-list clause.
  const cueMatch = listCue.exec(lower);
  const scanTarget = cueMatch ? lower.slice(cueMatch.index) : lower;
  const rawFound = [];
  for (const token of THINKING_LEVELS) {
    if (new RegExp(`['"\\s,\\[(]${token}['"\\s,\\]).:;]`).test(' ' + scanTarget + ' ')) {
      rawFound.push(token);
    }
  }
  const found = normalizeThinkingLevels(rawFound);
  return found.length >= 2 ? found : [];
}

export async function probeThinkingLevels(fetcher, connection, model) {
  const checkedAt = Date.now();
  const providerId = modelProvider(connection, model);
  // 1. Zero-token check against /models metadata first.
  try {
    const r = await fetcher(connection.url + '/models', {
      headers: auth(connection.key),
      signal: AbortSignal.timeout(10000),
    });
    if (r.ok) {
      const { data } = await r.json();
      if (Array.isArray(data)) {
        const entry = data.find((e) => e?.id === model);
        if (entry) {
          const explicit = entryThinkingLevels(entry);
          if (explicit.length) {
            return { levels: explicit, source: 'discovered', checkedAt };
          }
        }
      }
    }
  } catch {
    // Fall through to active probe.
  }

  // 2. Bounded active probe against /chat/completions.
  const headers = { 'Content-Type': 'application/json', ...auth(connection.key) };
  const probeOne = async (level) => {
    const body = {
      model,
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      ...(providerId === 'openai' ? { max_completion_tokens: 1 } : { max_tokens: 1 }),
      ...(providerId === 'openrouter' ? { reasoning: { effort: level } } : { reasoning_effort: level }),
    };
    const r = await fetcher(connection.url + '/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await r.text().catch(() => '');
    return { ok: r.ok, status: r.status, text };
  };

  const isParamRejected = (text) =>
    /(unknown parameter|unrecognized|extra_forbidden|reasoning_effort.*not supported|reasoning.*not supported)/i.test(
      text || '',
    );

  try {
    const accepted = new Set();
    const mid = await probeOne('medium');
    if (mid.ok) {
      accepted.add('medium');
    } else {
      const fromErr = parseLevelsFromError(mid.text);
      if (fromErr.length) return { levels: fromErr, source: 'probed', checkedAt };
      if (isParamRejected(mid.text)) return { levels: [], source: 'fallback', checkedAt };
    }
    for (const candidate of THINKING_LEVELS) {
      if (candidate === 'medium' || accepted.has(candidate)) continue;
      try {
        const res = await probeOne(candidate);
        if (res.ok) accepted.add(candidate);
        else {
          const fromErr = parseLevelsFromError(res.text);
          if (fromErr.length) {
            for (const lvl of fromErr) accepted.add(lvl);
          }
        }
      } catch {
        // Ignore individual candidate timeout/failure.
      }
    }
    const levels = THINKING_LEVELS.filter((l) => accepted.has(l));
    return { levels, source: levels.length ? 'probed' : 'fallback', checkedAt };
  } catch {
    return { levels: [], source: 'fallback', checkedAt };
  }
}

export async function discover(fetcher, connection, allowEmpty = false, timeout = 15000) {
  const r = await fetcher(connection.url + '/models', {
    headers: auth(connection.key),
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok)
    throw Object.assign(Error('Model discovery failed (HTTP ' + r.status + '). Check the URL and API key.'), {status: r.status});
  const { data } = await r.json();
  if (!Array.isArray(data)) throw Error('Expected a list of models from /models.');
  const ids = new Set(),
    limits = new Map(),
    capabilities = new Map(),
    thinkingLevels = new Map();
  let llamaSwap = false;
  const now = Date.now();
  for (const entry of data) {
    if (typeof entry?.id !== 'string' || !entry.id.trim()) continue;
    ids.add(entry.id);
    if (entry.owned_by === 'llama-swap' || entry.meta?.llamaswap) llamaSwap = true;
    const supported = parameterList(entry.supported_parameters);
    if (supported)
      capabilities.set(entry.id, restrictParameters(capabilities.get(entry.id), supported));
    const levels = entryThinkingLevels(entry);
    if (levels.length) {
      thinkingLevels.set(entry.id, { levels, source: 'discovered', checkedAt: now });
    }
    const n = entryCapacity(entry);
    if (n) limits.set(entry.id, Math.min(n, limits.get(entry.id) ?? n));
  }
  if (!ids.size && (data.length || !allowEmpty)) throw Error('No model IDs returned by /models.');
  const models = [...ids].sort();
  const runtime = new Map();
  await runtimeLimits(fetcher, connection, models, limits, runtime, llamaSwap);
  return {
    models,
    limits: Object.fromEntries(limits),
    capabilities: Object.fromEntries(capabilities),
    thinkingLevels: Object.fromEntries(thinkingLevels),
    runtime: Object.fromEntries(runtime),
    router: llamaSwap ? 'llama-swap' : null,
  };
}

// The preview and the first provider request use this exact shape. A server
// rejecting stream_options gets the existing retry without that one field.
/** @param {object[] | null} [tools] */
export function completionBody(model, params, messages, continuing = false, tools = null) {
  const body = { ...params, model, stream: true, stream_options: { include_usage: true } };
  if (continuing) body.prompt = messages.map((m) => m.role + ': ' + m.content).join('\n\n');
  else if (messages) body.messages = messages;
  if (!continuing && Array.isArray(tools) && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  return body;
}

export class StreamInterrupted extends Error {
  constructor() {
    super('The model disconnected before finishing.');
  }
}

// A transport can hang before headers, while reading, or during cancellation.
// Release Bloom immediately and ignore any later output from that request.
export async function complete(
  fetcher,
  connection,
  profile,
  messages,
  continuing,
  signal,
  onChunk,
  options = {},
) {
  signal.throwIfAborted();
  let cancel;
  const stopped = new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([
      receive(fetcher, connection, profile, messages, continuing, signal, onChunk, options),
      stopped,
    ]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function receive(
  fetcher,
  connection,
  profile,
  messages,
  continuing,
  signal,
  onChunk,
  options = {},
) {
  const params = completionBody(profile.model, profile.params, messages, continuing, options.tools);
  let toolsRejected = false;
  const request = async () => {
    signal.throwIfAborted();
    const response = await fetcher(
      connection.url + (continuing ? '/completions' : '/chat/completions'),
      {
        method: 'POST',
        headers: auth(connection.key),
        body: JSON.stringify(params),
        signal,
      },
    );
    if (signal.aborted) {
      void response.body?.cancel().catch(() => {});
      signal.throwIfAborted();
    }
    return response;
  };
  let response = await request();
  for (let attempt = 0; attempt < 2 && [400, 422].includes(response.status); attempt++) {
    const bodyText = await response.clone().text();
    if (params.stream_options && /stream.options|include.usage/i.test(bodyText)) {
      delete params.stream_options;
      response = await request();
      continue;
    }
    if (/reasoning/i.test(bodyText) && params.messages?.some(m => m.reasoning)) {
      params.messages = params.messages.map(({ reasoning: _reasoning, ...message }) => message);
      response = await request();
      continue;
    }
    if (params.tools && !options.requireTools && /tool|function/i.test(bodyText)) {
      delete params.tools;
      delete params.tool_choice;
      if (options.fallbackMessages) params.messages = options.fallbackMessages;
      toolsRejected = true;
      response = await request();
      continue;
    }
    break;
  }
  if (!response.ok) {
    const detail = sanitizeErrorText(await response.text(), 220);
    throw Error('Model returned HTTP ' + response.status + (detail ? ': ' + detail : ''));
  }
  const calls = new Map();
  let finishReason = null;
  function collectCalls(list) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const tc = list[i];
      if (!tc || typeof tc !== 'object') continue;
      const idx = Number.isInteger(tc.index) ? tc.index : i;
      const entry = calls.get(idx) || {
        id: tc.id || 'call_' + globalThis.crypto.randomUUID(),
        type: tc.type || 'function',
        function: { name: '', arguments: '' },
      };
      if (tc.id) entry.id = tc.id;
      if (tc.type) entry.type = tc.type;
      if (typeof tc.function?.name === 'string') entry.function.name += tc.function.name;
      if (typeof tc.function?.arguments === 'string')
        entry.function.arguments += tc.function.arguments;
      // Some compatible providers return a native object in a complete
      // response. Keep the replayed assistant message in wire format.
      else if (tc.function?.arguments !== undefined && tc.function.arguments !== null)
        entry.function.arguments += JSON.stringify(tc.function.arguments);
      calls.set(idx, entry);
    }
  }
  const emit = options.guardOutput ? options.guardOutput(onChunk) : onChunk;
  function consume(data) {
    signal.throwIfAborted();
    if (data.error) throw Error(sanitizeErrorText(data.error.message, 260) || 'Generation failed');
    const choice = data.choices?.[0],
      delta = choice?.delta || choice?.message;
    collectCalls(delta?.tool_calls);
    // Some servers send an empty alias alongside the actual reasoning text.
    const reasoning = [delta?.reasoning_content, delta?.reasoning].find(
      (value) => typeof value === 'string' && value.length,
    );
    emit(
      delta?.content ?? choice?.text ?? '',
      reasoning ?? '',
      data.usage,
      data.model,
    );
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    return !!choice?.finish_reason;
  }
  const result = () => ({
    finishReason,
    toolCalls: [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => call)
      .filter((call) => call.function.name),
    toolsRejected,
  });
  if (response.headers.get('content-type')?.includes('application/json')) {
    consume(await response.json());
    return result();
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  let tail = '',
    finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        throw new StreamInterrupted();
      });
      const lines = (tail + (value || '')).split(/\r?\n/);
      tail = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return result();
        if (!data) continue;
        let chunk;
        try {
          chunk = JSON.parse(data);
        } catch (e) {
          // A dropped connection can leave the last SSE record half written.
          if (done) throw new StreamInterrupted();
          throw e;
        }
        finished = consume(chunk) || finished;
      }
      if (done) break;
    }
    if (!finished) throw new StreamInterrupted();
    return result();
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}
