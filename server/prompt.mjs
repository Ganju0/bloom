import { effectivePath } from './context.mjs';
import { expand } from './cards.mjs';

// Retain original inputs only for this server session, separate from durable run statistics.
export function recentPrompts() {
  const limit = 8 * 1024 * 1024;
  const inputs = new Map();
  let size = 0;
  function drop(job) {
    size -= inputs.get(job).data.length;
    inputs.delete(job);
  }
  return {
    remember(job, turn, report) {
      const data = Buffer.from(JSON.stringify(report));
      if (data.length > limit) return;
      while (inputs.size >= 64 || size + data.length > limit) drop(inputs.keys().next().value);
      inputs.set(job, { turn, data });
      size += data.length;
    },
    get(job) {
      const entry = inputs.get(job);
      return entry ? JSON.parse(entry.data) : { unavailable: true };
    },
    forget(turn) {
      for (const [job, entry] of inputs) if (entry.turn === turn) drop(job);
    },
  };
}

// The report is also the source for the provider input. Keep images as references until send.
const content = (parts) => parts.map((part) => part.text).join('\n\n');
function message(role, parts, image) {
  const tokens = Math.ceil(content(parts).length / 3) + 6 + (image ? 1024 : 0);
  return { role, parts, tokens, image };
}

export function assemble(card, chat, path, profile, mode, instruction) {
  const { context, reserve, model } = profile || {};
  if (!Number.isSafeInteger(context) || context < 1 || !Number.isSafeInteger(reserve) || reserve < 1)
    throw Error('Invalid token budget.');
  const user = chat.persona || 'You';
  const render = (s) => expand(s, card.name, user);
  const omissions = [];
  path = effectivePath(path, chat.edits, mode, omissions);
  const parts = [];
  function add(source, text) {
    if (text) parts.push({ source, text: render(text) });
  }
  add('Global instructions', profile.pre);
  add('Model instructions', profile.system);
  add('Roles', 'Play ' + card.name + '. The user is ' + user + '.');
  add('Persona', chat.personaBio && 'About ' + user + ': ' + chat.personaBio);
  add('Character instructions', card.system_prompt);
  add('Description', card.description);
  add('Personality', card.personality);
  add('Scenario', card.scenario);
  const recent = path
    .slice(-5)
    .map((m) => m.content)
    .join('\n')
    .toLowerCase();
  let unmatched = 0;
  for (const entry of card.character_book?.entries || []) {
    if (entry.enabled === false) continue;
    if (entry.constant) {
      add('Lore · always included', entry.content);
      continue;
    }
    const key = entry.keys?.find((k) => k && recent.includes(k.toLowerCase()));
    if (key) add('Lore · matched “' + key + '”', entry.content);
    else unmatched++;
  }
  if (unmatched)
    omissions.push(
      'No keyword match in the last five messages for ' +
        unmatched +
        ' lore ' +
        (unmatched === 1 ? 'entry.' : 'entries.'),
    );
  add('Example dialogue', card.mes_example);
  add('Chat instructions', chat.system);
  add(
    'Canvas instructions',
    'When asked for an interactive game or widget, provide a complete self-contained HTML document in a fenced html block. No external resources. Read saved game state from window.bloom.state and persist each move via window.bloom.save(JSON_serializable_object).',
  );

  const system = message('system', parts);
  const after = [];
  if (card.post_history_instructions)
    after.push(
      message('system', [
        { source: 'Character post-history', text: render(card.post_history_instructions) },
      ]),
    );
  if (profile.post)
    after.push(message('system', [{ source: 'Global post-history', text: render(profile.post) }]));
  if (mode === 'guided' || mode === 'correct') {
    const correct = mode === 'correct';
    const prefix = correct
      ? 'Rewrite your previous reply. '
      : 'Answer my last message with this direction. ';
    after.push(
      message('user', [{ source: correct ? 'Correction' : 'Guidance', text: prefix + instruction }]),
    );
  }
  const note = chat.note && message('system', [{ source: 'Author’s note', text: render(chat.note) }]);
  let input = system.tokens + (note?.tokens ?? 0) + after.reduce((n, m) => n + m.tokens, 0);
  const history = [];
  // Keep the complete tail of an exchange even if an inserted message
  // follows the target. A correction also needs the preceding dialogue.
  const required = mode === 'correct' ? 2 : 1;
  let kept = 0;
  for (let i = path.length - 1; i >= 0; i--) {
    const turn = path[i];
    const text =
      turn.role === 'assistant' && !turn.replaced && !turn.position
        ? render(turn.content).replace(/```html\s*\n[\s\S]*?```/gi, '[Interactive HTML canvas]')
        : turn.content;
    const name = turn.role === 'assistant' ? card.name : user;
    const source = turn.position
      ? 'Inserted ' + turn.position + ' #' + turn.number
      : (mode === 'correct' && !kept ? 'Reply to rewrite' : name + ' · #' + turn.number) +
        (turn.replaced ? ' · replaced' : '');
    const image = turn.picture && mode !== 'continue' ? turn.id : undefined;
    const item = message(turn.role, [{ source, text }], image);
    if (input + item.tokens + reserve > context && kept >= required) {
      omissions.push(
        (turn.position ? source : turn.number > 1 ? 'Messages #1–' + turn.number : 'Message #1') +
          ' omitted to fit the context.',
      );
      break;
    }
    if (turn.picture && mode === 'continue')
      omissions.push('Image in message #' + turn.number + ' omitted for text continuation.');
    input += item.tokens;
    if (!turn.position) kept++;
    history.push({
      ...item,
      changed: turn.position || turn.replaced ? true : undefined,
      turn: turn.id === 'draft' ? undefined : turn.id,
    });
  }
  history.reverse();
  if (note) history.splice(Math.max(0, history.length - (chat.depth ?? 4)), 0, note);
  const messages = [system, ...history, ...after];
  // Raw continuation serializes all system instructions ahead of the dialogue.
  if (mode === 'continue')
    messages.sort((a, b) => Number(b.role === 'system') - Number(a.role === 'system'));
  return { mode, model, context, reserve, input, omissions, messages };
}

export function providerMessages(report, picture) {
  return report.messages.map(({ role, parts, image }) => {
    const text = content(parts);
    if (!image) return { role, content: text };
    const { mime, bytes } = picture(image);
    const url = 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
    return {
      role,
      content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url } },
      ],
    };
  });
}
