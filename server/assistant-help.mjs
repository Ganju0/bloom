import { themeLibrary } from './theme-library.mjs';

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
  assistantWelcome: 'Chose an assistant',
  assistantApplyProposal: 'Reviewed an Ask suggestion',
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

const ACCESS_HELP = {
  jumpTarget: { app: 'settings', label: 'Open Settings' },
  answer:
    'Use Settings → AI Access to change permissions for this character. Room notes lets it read, edit and create notes throughout this room. Shared Files grants the same access to shared .md and .txt files across rooms. Turn off a switch to revoke that access. Cancel individual HTML shares in Files or above the message box. Settings → Apps & Jobs pauses built-in tools across rooms.',
};

const THEMES_HELP = {
  apps: ['themes'],
  keys: ['theme', 'appearance', 'wallpaper', 'taskbar', 'palette', 'css', 'surface settings',
    'desktop settings', 'desktop style', 'desktop styling', 'saved desktop', 'style only', 'desktop history'],
  jumpTarget: { app: 'themes', label: 'Open Themes' },
  answer:
    'Open Themes from Recents or Apps, or use Settings → Theme → Open Themes. ' +
    `In Library, start with Glass, Matte, Paper or Terminal, or choose one of ${themeLibrary.length} designs. ` +
    'Use Customize for surface settings, the palette, Theme CSS and Wallpaper. ' +
    'Under Saved, use Desktop history to undo changes. In Saved desktops, choose Style only to keep your wallpaper and window layout.',
};

const HELP_TOPICS = [
  {
    keys: ['html file', 'html upload', 'uploaded html', 'share for next reply', 'uploaded to files', '.html', '.htm '],
    jumpTarget: { app: 'files', label: 'Open Files' },
    answer: 'Open Files and choose Upload for HTML. Select the file and choose Share for next reply. Send a message in that chat. A model with tools can read this version of the HTML source up to 1 MB. Cancel sharing above the message box or in Files. Install app makes a separate copy in Room apps.',
  },
  {
    keys: ['recents', 'home screen', 'where are my apps', 'find an app', 'app icons'],
    answer: 'On a phone, Home clears the view. Tap Recents to search or swipe across Workspace, Room apps and System tools. Scroll down for open windows. On a laptop, use Apps or Ctrl+K.',
  },
  {
    keys: ['chat layout', 'dock chat', 'dock the chat', 'chat window', 'move chat', 'move the chat', 'side by side', 'split chat', 'dialogue', 'compact chat', 'visual novel'],
    answer: 'Select the current mode at the top of chat. Choose Chat to read, Studio to test models or Dialogue for the latest reply over the room. On desktop, dock chat on either side, float it as a window or open two conversations side by side. In a full-screen Canvas or installed app, use the speech bubble to show Dialogue over the app.',
  },
  {
    keys: ['compare models', 'compare two models', 'test models', 'chat studio', 'model comparison', 'multiple models', 'compare replies', 'regenerat', 'regen count'],
    answer: 'Choose Studio at the top of chat, then Compare models. Check models or presets, confirm the lineup and send once. Chat and Dialogue still use one model. Regenerate adds a reply to the same prompt. Use Compare replies to read the alternatives and choose a reply to continue.',
  },
  {
    keys: ['draft', 'lost my message', 'preview reply', 'resume reply', 'return to branch'],
    answer: 'Look in Compare replies or Branches for the Draft label. Resume draft opens that reply on this device. Return to branch leaves your preview without selecting it. Text and the image attachment stay in this browser at this address. Use the same device to recover them.',
  },
  {
    keys: ['reaction', 'loop prompt', 'video loop'],
    answer: 'Open Media Studio → Gallery → Reactions. Choose a Gallery video and Use as reaction. Review or draft a loop prompt with Ask. Preview the muted loop, choose Idle, While replying or Reply contains, then Save to stage. Reactions belong to one room. Hide pauses playback without deleting a saved reaction. Reduced motion prevents autoplay. Ask receives no media. For a loop prompt, describe smooth motion returning to the starting pose without claiming to have seen the video.',
  },
  // "Access Themes" and "Themes shortcut" are navigation questions.
  { ...ACCESS_HELP, keys: ['permission', 'ai access', 'revoke'] },
  THEMES_HELP,
  {
    keys: ['shortcut', 'shortcuts', 'hotkey', 'keyboard', 'alt+k'],
    answer:
      'Press Ctrl+K or Command+K to find an app. Press Alt+K to toggle Ask. Escape closes the top popup. In desktop chat, Enter sends and Shift+Enter adds a line.',
  },
  { ...ACCESS_HELP, keys: ['access', 'memory', 'activity'] },
  {
    apps: ['models', 'llamaswap'],
    keys: ['connection', 'api', 'provider', 'model', 'sampler'],
    jumpTarget: { app: 'models', section: 'connections', label: 'Open Models & Connections' },
    answer:
      'Open Models → APIs to add or edit connections and refresh the model list. Select a model in Models to edit its sampler settings or presets. Use Settings → AI Access for character permissions.',
  },
  {
    apps: ['settings'],
    keys: ['setting', 'apps & jobs', 'chat defaults'],
    jumpTarget: { app: 'settings', label: 'Open Settings' },
    answer:
      'Open Settings → AI Access for character permissions, Apps & Jobs to manage tools and running jobs, Theme for device preferences and the Open Themes shortcut, or Chat defaults for message page size and instructions for all characters on this device.',
  },
  {
    apps: ['chats'],
    keys: ['branch', 'fork', 'new chat', 'chat history'],
    answer: 'Use Branches in the chat header to resume a path. Compare replies shows other answers to one prompt. Open Chats → Branches for the full tree, names and stars. Edits and context changes apply to the selected path.',
  },
  {
    apps: ['chat'],
    keys: ['context', 'inspect', 'token', 'trim', 'summary', 'budget'],
    answer:
      'Open Prompt inspector from the chat menu to preview messages, token estimates, the reply reserve, active lore and conditional rules. From a context warning, you can adjust the context budget or generate a branch summary.',
  },
  {
    apps: ['canvas'],
    keys: ['canvas', 'live view', 'view', 'html', 'game', 'shared value', 'display value'],
    answer:
      'Live view is a panel that updates with the conversation. Bloom places it automatically. Choices fill your draft. Named shared values can update bound panel blocks and decoration elements together without rewriting the layout or HTML. Canvas runs interactive HTML attached to a reply. Its saved state stays private until you share a result. Both can appear together. Desktop styling changes the background and adds visual effects behind windows.',
  },
  {
    apps: ['files', 'notes'],
    keys: ['file', 'files', 'note', 'notes', 'markdown', 'trash'],
    answer:
      'Room Notes stay inside the current room. Use Copy to Files or open Recents → Files for shared Markdown/text documents with history and Trash. For HTML, open the upload and choose Share for next reply. The model can read this version in this chat. Install app makes a separate copy in Room apps.',
  },
  {
    apps: ['rooms', 'lorebooks'],
    keys: ['lore', 'lorebook', 'world info', 'persona', 'character'],
    answer:
      'Open Lorebooks from Recents or Apps. Use Characters → Personas to set a default for new chats or apply a persona to the current branch. Character edits keep version history.',
  },
  {
    apps: ['media'],
    keys: ['studio', 'gallery', 'comfy', 'horde'],
    answer: 'Open Media Studio to create images and review the Queue or Gallery. Choose a provider in Studio. Settings → AI Access controls whether the character can request media.',
  },
  {
    apps: ['pi', 'agents'],
    keys: ['pi agent', 'agents', 'codex', 'antigravity'],
    answer: 'Open Agents for Codex or Antigravity sessions. Pi Agent has its own conversations and host access. Ask has no shell or access to agent sessions.',
  },
  {
    apps: ['plan'],
    keys: ['project plan'],
    answer: 'Open Project Plan to browse goals, compare current progress with next steps or leave a comment on a topic.',
  },
  {
    apps: ['system', 'diagnostics'],
    keys: ['diagnostics', 'gpu'],
    answer: 'Open System for host readings. Diagnostics can record phone and laptop checks when available. Settings → Apps & Jobs lists active jobs.',
  },
];

export function assistantGuide(question, activeApp) {
  const lower = question.toLowerCase();
  const topic = HELP_TOPICS.find(t => t.keys.some(key => lower.includes(key)))
    || HELP_TOPICS.find(t => t.apps?.includes(activeApp));
  return topic?.answer || 'Find apps in Recents on a phone or Apps on desktop. The chat menu has conversation settings. Alt+K opens Ask from any app.';
}

export function welcomeAssistant(choice) {
  if (!['anonymous', 'sakura'].includes(choice)) throw Error('Choose your assistant.');
  return normalizeAssistantConfig(choice === 'anonymous' ? DEFAULT_CONFIG : {
    name: 'Sakura',
    instructions: 'You are Sakura, a gentle guide to Bloom. Give short, warm answers and walk through one step at a time.',
  });
}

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
    // Existing saved preferences predate onboarding and must not be reset.
    welcomed: raw != null,
    operatorPrivileges: false,
  };
}

export function answerAssistantQuestion({
  question,
  activeApp = 'home',
  config = DEFAULT_CONFIG,
  settingsSummary = { connections: 0, rooms: 0 },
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
    /\bhistory\b/.test(lower.replace(/\b(?:desktop|themes?|wallpaper) history\b/g, ''));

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

  const matchedTopic = HELP_TOPICS.find((t) => t.keys.some((k) => lower.includes(k)))
    || (activeApp === 'themes' ? THEMES_HELP : undefined);
  const connCount = Number(settingsSummary.connections ?? 0);
  const roomCount = Number(settingsSummary.rooms ?? 0);

  let answer;
  let jumpTarget;
  let proposals;

  if (wantsContextHelp) {
    answer =
      'Long-chat and context warnings appear when your branch approaches the model context limit or reply reserve. ' +
      'Use Prompt inspector to check estimated token usage. You can review changes below before applying them.';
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
          contextId: branchMeta.contextId,
          autoApplied: false,
        },
        {
          id: 'propose-note-depth',
          kind: 'set_note_depth',
          title: 'Keep Author’s note close to generation (depth 2)',
          description: 'Sets this branch’s Author’s note depth to 2 so key reminders stay inside the active window.',
          chat: branchMeta.chatId,
          leaf: branchMeta.leaf || null,
          contextId: branchMeta.contextId,
          params: { depth: 2, ...(!branchMeta.leaf && { expectedDepth: branchMeta.initialDepth }) },
          autoApplied: false,
        },
      ];
    }
    jumpTarget = { app: 'limits', section: 'context', label: 'Open Context Limits' };
  } else if (matchedTopic) {
    answer = matchedTopic.answer;
    jumpTarget = matchedTopic.jumpTarget;
    if (jumpTarget?.app === 'models') {
      answer += ` Currently configured: ${connCount} ${connCount === 1 ? 'connection' : 'connections'} across ${roomCount} ${roomCount === 1 ? 'room' : 'rooms'}.`;
    }
  } else {
    answer =
      `Local keyword help (${activeApp || 'Bloom'}, no model calls): ` +
      `I can answer basic questions about Settings (${connCount} ${connCount === 1 ? 'connection' : 'connections'}), ` +
      `Themes, Prompt Inspector & context limits, permissions, Notes/Files, Canvas/Live Views, shortcuts (Alt+K), or recent actions — without loading your active conversation.`;
  }

  return {
    ...base,
    answer,
    ...(jumpTarget ? { jumpTarget } : {}),
    ...(proposals ? { proposals } : {}),
  };
}
