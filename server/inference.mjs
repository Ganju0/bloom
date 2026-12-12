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
export async function discover(fetcher, connection, allowEmpty = false) {
  const r = await fetcher(connection.url + '/models', {
    headers: auth(connection.key),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error('Model discovery failed (HTTP ' + r.status + '). Check the URL and API key.');
  const { data } = await r.json();
  if (!Array.isArray(data)) throw Error('Expected a list of models from /models.');
  const ids = data.map((m) => m?.id).filter((id) => typeof id === 'string' && id.trim());
  if (!ids.length && (data.length || !allowEmpty)) throw Error('No model IDs returned by /models.');
  return [...new Set(ids)].sort();
}

export async function complete(fetcher, connection, profile, messages, continuing, signal, onChunk) {
  const params = { ...profile.params, model: profile.model, stream: true };
  if (continuing) params.prompt = messages.map((m) => m.role + ': ' + m.content).join('\n\n');
  else params.messages = messages;
  const request = () =>
    fetcher(connection.url + (continuing ? '/completions' : '/chat/completions'), {
      method: 'POST',
      headers: auth(connection.key),
      body: JSON.stringify(params),
      signal,
    });
  params.stream_options = { include_usage: true };
  let response = await request();
  if (
    [400, 422].includes(response.status) &&
    /stream.options|include.usage/i.test(await response.clone().text())
  ) {
    delete params.stream_options;
    response = await request();
  }
  if (!response.ok)
    throw Error('Model returned HTTP ' + response.status + ': ' + (await response.text()).slice(0, 220));
  function consume(data) {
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
  let tail = '',
    finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      const lines = (tail + (value || '')).split(/\r?\n/);
      tail = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        if (data) finished = consume(JSON.parse(data)) || finished;
      }
      if (done) break;
    }
    if (!finished) throw Error('The model disconnected before finishing.');
  } finally {
    await reader.cancel().catch(() => {});
  }
}
