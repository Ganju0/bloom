import { expand } from './cards.mjs';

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

export function prompt(card, chat, path, profile, mode, instruction, picture) {
  const user = chat.persona || 'You';
  const render = (s) => expand(s, card.name, user);
  const recent = path
    .slice(-5)
    .map((m) => m.content)
    .join('\n')
    .toLowerCase();
  const lore = (card.character_book?.entries || [])
    .filter(
      (e) =>
        e.enabled !== false &&
        (e.constant || e.keys?.some((k) => k && recent.includes(k.toLowerCase()))),
    )
    .map((e) => e.content);
  const system = [
    profile.system,
    'Play ' + card.name + '. The user is ' + user + '.',
    chat.personaBio && 'About ' + user + ': ' + chat.personaBio,
    card.system_prompt,
    card.description,
    card.personality,
    card.scenario,
    ...lore,
    card.mes_example,
    chat.system,
    'When asked for an interactive game or widget, provide a complete self-contained HTML document in a fenced html block. No external resources. Read saved game state from window.bloom.state and persist each move via window.bloom.save(JSON_serializable_object).',
  ]
    .filter(Boolean)
    .map(render)
    .join('\n\n');
  const after = [];
  if (card.post_history_instructions)
    after.push({ role: 'system', content: render(card.post_history_instructions) });
  if (profile.post) after.push({ role: 'system', content: render(profile.post) });
  if (mode === 'guided' || mode === 'correct')
    after.push({
      role: 'user',
      content:
        (mode === 'correct'
          ? 'Rewrite your previous reply. '
          : 'Answer my last message with this direction. ') + instruction,
    });
  // Character-based estimate until a provider exposes its tokenizer.
  let remaining =
    profile.context - profile.reserve - Math.ceil((system.length + JSON.stringify(after).length) / 3);
  const note = chat.note && render(chat.note);
  if (note) remaining -= Math.ceil(note.length / 3) + 6;
  const history = [];
  for (let i = path.length - 1; i >= 0; i--) {
    const m = path[i];
    const content =
      m.role === 'assistant'
        ? render(m.content).replace(/```html\s*\n[\s\S]*?```/gi, '[Interactive HTML canvas]') +
          (m.state ? '\nGame state: ' + m.state.slice(0, 3000) : '')
        : m.content;
    remaining -= Math.ceil(content.length / 3) + 6 + (m.picture ? 1024 : 0);
    if (remaining < 0) {
      if (!history.length || (mode === 'correct' && history.length === 1))
        throw Error('Increase context or reduce the reply limit.');
      break;
    }
    if (m.picture && mode !== 'continue') {
      const image = picture(m.id);
      const url = 'data:' + image.mime + ';base64,' + Buffer.from(image.bytes).toString('base64');
      history.unshift({
        role: m.role,
        content: [
          { type: 'text', text: content },
          { type: 'image_url', image_url: { url } },
        ],
      });
    } else history.unshift({ role: m.role, content });
  }
  if (note)
    history.splice(Math.max(0, history.length - (chat.depth ?? 4)), 0, {
      role: 'system',
      content: note,
    });
  return [{ role: 'system', content: system }, ...history, ...after];
}
export async function complete(fetcher, connection, profile, messages, continuing, signal, onChunk) {
  const params = { ...profile.params, model: profile.model, stream: true };
  if (continuing) {
    params.prompt = [
      ...messages.filter((m) => m.role === 'system'),
      ...messages.filter((m) => m.role !== 'system'),
    ]
      .map((m) => m.role + ': ' + m.content)
      .join('\n\n');
  } else params.messages = messages;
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
