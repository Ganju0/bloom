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

async function runtimeLimits(fetcher, connection, ids, limits) {
  const llama = connection.provider === 'llamacpp' && ids.length === 1;
  if (!ids.length || (!llama && connection.provider !== 'ollama')) return;
  const base = new URL(connection.url);
  // Do not guess sibling routes outside a configured reverse proxy prefix.
  if (base.pathname !== '/v1') return;
  try {
    const response = await fetcher(new URL(llama ? '/props' : '/api/ps', base).href, {
      headers: auth(connection.key),
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return;
    const status = await response.json();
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
  } catch {
    // The runtime route is optional. Keep any valid catalog limits.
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
  for (const entry of data) {
    if (typeof entry?.id !== 'string' || !entry.id.trim()) continue;
    ids.add(entry.id);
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
    const n =
      capacity(entry.n_ctx) ??
      capacity(entry.max_model_len) ??
      capacity(entry.context_length) ??
      capacity(entry.max_context_length) ??
      capacity(entry.context_window) ??
      capacity(entry.top_provider?.context_length);
    if (n) limits.set(entry.id, Math.min(n, limits.get(entry.id) ?? n));
  }
  if (!ids.size && (data.length || !allowEmpty)) throw Error('No model IDs returned by /models.');
  const models = [...ids].sort();
  await runtimeLimits(fetcher, connection, models, limits);
  return { models, limits: Object.fromEntries(limits), capabilities: Object.fromEntries(capabilities) };
}

// The preview and the first provider request use this exact shape. A server
// rejecting stream_options gets the existing retry without that one field.
export function completionBody(model, params, messages, continuing = false) {
  const body = { ...params, model, stream: true, stream_options: { include_usage: true } };
  if (continuing) body.prompt = messages.map((m) => m.role + ': ' + m.content).join('\n\n');
  else if (messages) body.messages = messages;
  return body;
}

export class StreamInterrupted extends Error {
  constructor() {
    super('The model disconnected before finishing.');
  }
}

// A transport can hang before headers, while reading, or during cancellation.
// Release Bloom immediately and ignore any later output from that request.
export async function complete(fetcher, connection, profile, messages, continuing, signal, onChunk) {
  signal.throwIfAborted();
  let cancel;
  const stopped = new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    await Promise.race([
      receive(fetcher, connection, profile, messages, continuing, signal, onChunk),
      stopped,
    ]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function receive(fetcher, connection, profile, messages, continuing, signal, onChunk) {
  const params = completionBody(profile.model, profile.params, messages, continuing);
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
  if (
    [400, 422].includes(response.status) &&
    /stream.options|include.usage/i.test(await response.clone().text())
  ) {
    delete params.stream_options;
    response = await request();
  }
  if (!response.ok)
    throw Error(
      'Model returned HTTP ' + response.status + ': ' + (await response.text()).slice(0, 220),
    );
  function consume(data) {
    signal.throwIfAborted();
    if (data.error) throw Error(data.error.message || 'Generation failed');
    const choice = data.choices?.[0],
      delta = choice?.delta || choice?.message;
    onChunk(
      delta?.content ?? choice?.text ?? '',
      delta?.reasoning_content ?? delta?.reasoning ?? '',
      data.usage,
      data.model,
    );
    return !!choice?.finish_reason;
  }
  if (response.headers.get('content-type')?.includes('application/json')) {
    consume(await response.json());
    return;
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
        if (data === '[DONE]') return;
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
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}
