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

async function llamaSwapRunning(fetcher, base, key) {
  const status = await fetchJson(fetcher, new URL('/running', base).href, key);
  if (!Array.isArray(status?.running)) return [];
  return status.running
    .filter((entry) => entry?.state === 'ready' && typeof entry.model === 'string' && entry.model)
    .map((entry) => entry.model);
}

async function upstreamLimit(fetcher, base, key, model) {
  const prefix = '/upstream/' + encodeURIComponent(model);
  const props = await fetchJson(fetcher, new URL(prefix + '/props', base).href, key);
  const fromProps = capacity(props?.default_generation_settings?.n_ctx);
  if (fromProps) return fromProps;
  const list = await fetchJson(fetcher, new URL(prefix + '/v1/models', base).href, key);
  if (Array.isArray(list?.data)) {
    const exact = list.data.find((entry) => entry?.id === model);
    const exactLimit = entryCapacity(exact);
    if (exactLimit) return exactLimit;
    const found = [...new Set(list.data.map(entryCapacity).filter(Boolean))];
    if (found.length === 1) return found[0];
  }
  const single = await fetchJson(fetcher, new URL(prefix + '/v1/model', base).href, key);
  return entryCapacity(single);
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
  if (!ready.includes(model)) return;
  return upstreamLimit(fetcher, base, connection.key, model);
}

async function runtimeLimits(fetcher, connection, ids, limits, llamaSwap = false) {
  const llama = !llamaSwap && connection.provider === 'llamacpp' && ids.length === 1;
  if (!ids.length || (!llamaSwap && !llama && connection.provider !== 'ollama')) return;
  const base = localUrl(connection.url);
  // Do not guess sibling routes outside a configured reverse proxy prefix.
  if (base.pathname !== '/v1') return;
  if (llamaSwap) {
    const ready = (await llamaSwapRunning(fetcher, base, connection.key)).filter((id) =>
      ids.includes(id),
    );
    await Promise.all(
      ready.slice(0, 8).map(async (id) => {
        const n = await upstreamLimit(fetcher, base, connection.key, id);
        if (n) limits.set(id, n);
      }),
    );
    return;
  }
  const status = await fetchJson(fetcher, new URL(llama ? '/props' : '/api/ps', base).href, connection.key);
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

export async function discover(fetcher, connection, allowEmpty = false) {
  const r = await fetcher(connection.url + '/models', {
    headers: auth(connection.key),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error('Model discovery failed (HTTP ' + r.status + '). Check the URL and API key.');
  const { data } = await r.json();
  if (!Array.isArray(data)) throw Error('Expected a list of models from /models.');
  const ids = new Set(),
    limits = new Map(),
    capabilities = new Map();
  let llamaSwap = false;
  for (const entry of data) {
    if (typeof entry?.id !== 'string' || !entry.id.trim()) continue;
    ids.add(entry.id);
    if (entry.owned_by === 'llama-swap' || entry.meta?.llamaswap) llamaSwap = true;
    const supported = entry.supported_parameters;
    if (
      Array.isArray(supported) &&
      supported.length <= 256 &&
      supported.every((key) => typeof key === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(key))
    ) {
      const first = capabilities.get(entry.id);
      capabilities.set(
        entry.id,
        first ? first.filter((key) => supported.includes(key)) : [...new Set(supported)],
      );
    }
    const n = entryCapacity(entry);
    if (n) limits.set(entry.id, Math.min(n, limits.get(entry.id) ?? n));
  }
  if (!ids.size && (data.length || !allowEmpty)) throw Error('No model IDs returned by /models.');
  const models = [...ids].sort();
  await runtimeLimits(fetcher, connection, models, limits, llamaSwap);
  return {
    models,
    limits: Object.fromEntries(limits),
    capabilities: Object.fromEntries(capabilities),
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
    if (params.tools && /tool|function/i.test(bodyText)) {
      delete params.tools;
      delete params.tool_choice;
      toolsRejected = true;
      response = await request();
      continue;
    }
    break;
  }
  if (!response.ok)
    throw Error(
      'Model returned HTTP ' + response.status + ': ' + (await response.text()).slice(0, 220),
    );
  const calls = new Map();
  let finishReason = null;
  function collectCalls(list) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const tc = list[i];
      if (!tc || typeof tc !== 'object') continue;
      const idx = Number.isInteger(tc.index) ? tc.index : i;
      const entry = calls.get(idx) || {
        id: tc.id || 'call_' + idx,
        type: tc.type || 'function',
        function: { name: '', arguments: '' },
      };
      if (tc.id) entry.id = tc.id;
      if (tc.type) entry.type = tc.type;
      if (typeof tc.function?.name === 'string') entry.function.name += tc.function.name;
      if (typeof tc.function?.arguments === 'string')
        entry.function.arguments += tc.function.arguments;
      calls.set(idx, entry);
    }
  }
  function consume(data) {
    signal.throwIfAborted();
    if (data.error) throw Error(data.error.message || 'Generation failed');
    const choice = data.choices?.[0],
      delta = choice?.delta || choice?.message;
    collectCalls(delta?.tool_calls);
    onChunk(
      delta?.content ?? choice?.text ?? '',
      delta?.reasoning_content ?? delta?.reasoning ?? '',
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
