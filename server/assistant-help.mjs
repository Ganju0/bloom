const DEFAULT_CONFIG = {
  name: 'Bloom Assistant',
  instructions: 'Answer concisely and directly about Bloom settings, apps, and workflows.',
};

const ACTION_LABELS = {
  note: 'Saved room note',
  deleteNote: 'Deleted room note',
  generate: 'Sent chat request',
  stop: 'Stopped generation',
  edit: 'Edited message',
  newChat: 'Started new chat',
  connect: 'Added API connection',
  editConnection: 'Updated API connection',
  notesAccess: 'Updated Notes access',
  memoryProfile: 'Updated Memory settings',
  characterAccess: 'Updated character edit access',
  viewAccess: 'Updated Live view access',
  comfyGrant: 'Updated Media Studio access',
  comfyConfig: 'Updated Media Studio config',
  appPause: 'Toggled installed tool pause',
  appInstall: 'Installed tool entry',
  appRemove: 'Removed tool entry',
  eventRuleCreate: 'Created automated rule',
  eventRuleUpdate: 'Updated automated rule',
  eventRulePause: 'Toggled automated rule pause',
  eventRuleResetBudget: 'Reset rule budget',
  eventRuleDelete: 'Deleted automated rule',
  shareCanvas: 'Shared Canvas result',
  canvasResult: 'Offered Canvas result',
  canvasDismiss: 'Dismissed Canvas result',
  assistantConfig: 'Saved Ask preferences',
};

function labelForAction(type) {
  const key = String(type || '').trim();
  if (!key) return 'Session action';
  if (Object.hasOwn(ACTION_LABELS, key)) return ACTION_LABELS[key];
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
}

const HELP_TOPICS = [
  {
    keys: ['shortcut', 'shortcuts', 'hotkey', 'keyboard', 'alt+k'],
    answer:
      'Keyboard shortcuts: press Alt+K to open or close Ask from any app, Escape to close dialogs or popups, and use the composer controls to send, stop, or inspect prompts.',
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
    keys: ['canvas', 'live view', 'view', 'html', 'game', 'shared value', 'display value'],
    answer:
      'Live view is a panel that updates with the conversation. Bloom places it automatically. Choices fill your draft. Named shared values can update bound panel blocks and decoration elements together without rewriting the layout or HTML. Canvas runs interactive HTML attached to a reply. Its saved state stays private until you share a result. Both can appear together. Desktop styling changes the background and adds visual effects behind windows.',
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
  chatActivity = [],
  branchMeta = null,
}) {
  const q = String(question ?? '').trim();
  if (!q) throw new Error('Ask a question first.');
  const lower = q.toLowerCase();
  const normalizedConfig = normalizeAssistantConfig(config);
  const base = {
    mode: 'local_help',
    instructionsApplied: false,
    activeApp: String(activeApp || 'home'),
    conversationLoaded: false,
    operatorPrivileges: false,
    assistantName: normalizedConfig.name,
    instructions: normalizedConfig.instructions,
  };

  const wantsChatHistory =
    lower.includes('chat history') ||
    lower.includes('conversation history') ||
    lower.includes('message history') ||
    lower.includes('transcript') ||
    /\bhistory\b/.test(lower);

  if (wantsChatHistory && !lower.includes('recent action') && !lower.includes('recent activity')) {
    return {
      ...base,
      answer:
        'Local Ask never loads your conversation or chat history and makes no model calls. Open Chats or Inspect to review turns in a conversation, or ask for "recent actions" to see redacted app activity and session action types.',
    };
  }

  const wantsRecent =
    lower.includes('recent action') ||
    lower.includes('recent activity') ||
    lower.includes('what did i just do');

  if (wantsRecent) {
    const items = recentActions.slice(0, 8).map((a) => ({
      type: a.type,
      label: labelForAction(a.type),
      at: a.at,
    }));
    const activityItems = Array.isArray(chatActivity)
      ? chatActivity.slice(0, 8).map((a) => ({
          tool: a.tool,
          summary: a.summary,
          status: a.status,
          at: a.at,
        }))
      : [];
    const parts = [];
    if (activityItems.length) {
      parts.push(
        'Recent redacted activity in this chat: ' +
          activityItems.map((a) => `${a.summary} (${a.status})`).join(', ') +
          '.',
      );
    }
    if (items.length) {
      parts.push(
        'Recent session action types (no chat text loaded): ' +
          items.map((a) => a.label).join(', ') +
          '.',
      );
    }
    const summary = parts.length ? parts.join(' ') : 'No recent Bloom actions recorded yet in this session.';
    return {
      ...base,
      answer: summary,
      recentActions: items,
      chatActivity: activityItems,
    };
  }

  const wantsContextHelp =
    lower.includes('long chat') ||
    lower.includes('context warning') ||
    lower.includes('context limit') ||
    lower.includes('context budget') ||
    lower.includes('context window') ||
    lower.includes('sliding') ||
    lower.includes('too large') ||
    lower.includes('branch summary') ||
    lower.includes('note depth') ||
    lower.includes('token limit') ||
    lower.includes('trim') ||
    (lower.includes('warning') && (lower.includes('context') || lower.includes('chat') || lower.includes('token') || lower.includes('limit')));

  const matchedTopic = HELP_TOPICS.find((t) => t.keys.some((k) => lower.includes(k)));
  const connCount = Number(settingsSummary.connections ?? 0);
  const roomCount = Number(settingsSummary.rooms ?? 0);

  let answer;
  let jumpTarget;
  let proposals;

  if (wantsContextHelp) {
    answer =
      'Long-chat and context warnings appear when your branch approaches the model context limit or reply reserve. ' +
      'Use Inspect to check exact token usage, or approve a branch-scoped proposal below (nothing is applied automatically).';
    if (branchMeta?.chatId) {
      answer += ` Current branch metadata: ${branchMeta.turnCount} turns, ${branchMeta.summaryCount} ${branchMeta.summaryCount === 1 ? 'summary' : 'summaries'}.`;
      proposals = [
        {
          id: 'propose-summary',
          kind: 'open_summary',
          title: 'Open branch summary tool',
          description: 'Summarize older turns on this branch without changing sibling branches.',
          chat: branchMeta.chatId,
          leaf: branchMeta.leaf || null,
          autoApplied: false,
        },
        {
          id: 'propose-note-depth',
          kind: 'set_note_depth',
          title: 'Keep Author’s note close to generation (depth 2)',
          description: 'Sets this branch’s Author’s note depth to 2 so key reminders stay inside the active window.',
          chat: branchMeta.chatId,
          leaf: branchMeta.leaf || null,
          params: { depth: 2 },
          autoApplied: false,
        },
      ];
    }
    jumpTarget = { app: 'limits', section: 'context', label: 'Open Context Limits' };
  } else if (matchedTopic) {
    answer = matchedTopic.answer;
    if (lower.includes('setting') || lower.includes('connection') || lower.includes('model')) {
      answer += ` Currently configured: ${connCount} ${connCount === 1 ? 'connection' : 'connections'} across ${roomCount} ${roomCount === 1 ? 'room' : 'rooms'}.`;
      jumpTarget =
        lower.includes('connection') || lower.includes('model')
          ? { app: 'models', section: 'connections', label: 'Open Models & Connections' }
          : { app: 'settings', label: 'Open Settings' };
    }
  } else {
    answer =
      `Local keyword help (${activeApp || 'Bloom'}, no model calls): ` +
      `I can answer basic questions about Settings (${connCount} ${connCount === 1 ? 'connection' : 'connections'}), ` +
      `Prompt Inspector & context limits, permissions, Notes/Files, Canvas/Live Views, shortcuts (Alt+K), or recent actions — without loading your active conversation.`;
  }

  return {
    ...base,
    answer,
    ...(jumpTarget ? { jumpTarget } : {}),
    ...(proposals ? { proposals } : {}),
  };
}
