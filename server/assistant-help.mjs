const DEFAULT_CONFIG = {
  name: 'Bloom Assistant',
  instructions: 'Answer concisely and directly about Bloom settings, apps, and workflows.',
};

const HELP_TOPICS = [
  {
    keys: ['shortcut', 'shortcuts', 'hotkey', 'keyboard', 'alt+k'],
    answer:
      'Keyboard shortcuts: press Alt+K to open or close the Popup Assistant from any app, Escape to close dialogs or popups, and use the composer controls to send, stop, or inspect prompts.',
  },
  {
    keys: ['setting', 'settings', 'connection', 'api', 'provider', 'model', 'sampler'],
    answer:
      'Open Settings to configure API connections, discover models, tune samplers, manage app permissions, and adjust appearance. Changes stay scoped to your chosen connection, preset, or branch.',
  },
  {
    keys: ['context', 'inspect', 'token', 'trim', 'summary', 'budget'],
    answer:
      'Use Inspect from the chat menu to preview the exact messages, token count, reply reserve, active lore, and conditional rules before sending. From a context warning, you can adjust the context budget or generate a branch summary.',
  },
  {
    keys: ['permission', 'permissions', 'access', 'notes', 'memory', 'revoke', 'activity'],
    answer:
      'App and Notes access start off by default. Manage grants in Settings → Apps or the chat menu; every grant can be scoped (next reply, this chat, or all chats with a character) and revoked at any time.',
  },
  {
    keys: ['canvas', 'live view', 'view', 'html', 'game'],
    answer:
      'Sandboxed HTML Canvas saves stay private to their branch and never enter model prompts until you approve a result. Live Views are opt-in per chat and let tool-capable models patch an interactive scene.',
  },
  {
    keys: ['file', 'files', 'note', 'notes', 'markdown', 'trash'],
    answer:
      'Room Notes stay inside the current room. Use Copy to Files or open Home → Files for shared Markdown/text documents with revision history and Trash recovery.',
  },
  {
    keys: ['lore', 'lorebook', 'world info', 'persona', 'character'],
    answer:
      'Manage Lorebooks and Personas from Home or the chat menu. Default personas copy into new chats without altering older branches, and character edits keep version history.',
  },
];

export function normalizeAssistantConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const name = String(src.name ?? DEFAULT_CONFIG.name).trim().slice(0, 60) || DEFAULT_CONFIG.name;
  const instructions =
    String(src.instructions ?? DEFAULT_CONFIG.instructions)
      .trim()
      .slice(0, 600) || DEFAULT_CONFIG.instructions;
  return {
    name,
    instructions,
    operatorPrivileges: false,
  };
}

export function answerAssistantQuestion({
  question,
  activeApp = 'home',
  config = DEFAULT_CONFIG,
  settingsSummary = {},
  recentActions = [],
}) {
  const q = String(question ?? '').trim();
  if (!q) throw new Error('Ask a question first.');
  const lower = q.toLowerCase();
  const normalizedConfig = normalizeAssistantConfig(config);

  const wantsRecent =
    lower.includes('recent action') ||
    lower.includes('recent activity') ||
    lower.includes('what did i just do') ||
    lower.includes('history');

  if (wantsRecent) {
    const items = recentActions.slice(0, 8);
    const summary = items.length
      ? 'Recent Bloom actions (no chat text loaded): ' +
        items.map((a) => `${a.type}${a.scope ? ` (${a.scope})` : ''}`).join(', ') +
        '.'
      : 'No recent Bloom actions recorded yet in this session.';
    return {
      answer: summary,
      activeApp,
      conversationLoaded: false,
      operatorPrivileges: false,
      assistantName: normalizedConfig.name,
      instructions: normalizedConfig.instructions,
      recentActions: items,
    };
  }

  const matchedTopic = HELP_TOPICS.find((t) => t.keys.some((k) => lower.includes(k)));
  const connCount = Number(settingsSummary.connections ?? 0);
  const roomCount = Number(settingsSummary.rooms ?? 0);

  let answer;
  if (matchedTopic) {
    answer = matchedTopic.answer;
    if (lower.includes('setting') || lower.includes('connection') || lower.includes('model')) {
      answer += ` Currently configured: ${connCount} ${connCount === 1 ? 'connection' : 'connections'} across ${roomCount} ${roomCount === 1 ? 'room' : 'rooms'}.`;
    }
  } else {
    answer =
      `You are currently in ${activeApp || 'Bloom'}. ` +
      `I can help with Settings (${connCount} ${connCount === 1 ? 'connection' : 'connections'}), ` +
      `Prompt Inspector & context limits, permissions, Notes/Files, Canvas/Live Views, shortcuts (Alt+K), or recent actions — without loading your active character conversation.`;
  }

  return {
    answer,
    activeApp: String(activeApp || 'home'),
    conversationLoaded: false,
    operatorPrivileges: false,
    assistantName: normalizedConfig.name,
    instructions: normalizedConfig.instructions,
  };
}
