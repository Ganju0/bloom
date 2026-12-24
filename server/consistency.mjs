import { randomUUID } from 'node:crypto';
import { visibleReply } from './transcript.mjs';

export const consistencySchema = `
CREATE TABLE IF NOT EXISTS consistency_trials (
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  leaf TEXT NOT NULL,
  context_id TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (chat, leaf, context_id, target_id)
);
`;

const MAX_REQUEST = 1000;
const MAX_PROPOSED = 4000;
const MAX_EXPLANATION = 800;

function stripThink(raw) {
  return String(raw || '').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
}

function extractJsonObject(raw) {
  const cleaned = stripThink(raw);
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : cleaned).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function buildSuggestionMessages({ card, chat, recentTurns, request, previousTrial, refinement, targetMember = null }) {
  const charName = targetMember?.name || card?.data?.name || card?.name || 'Character';
  const desc = String(card?.data?.description || card?.description || '').slice(0, 800);
  const personality = String(card?.data?.personality || card?.personality || '').slice(0, 600);
  const memberCtx = targetMember?.id ? chat.memberContext?.[targetMember.id] : null;
  const currentNote = String(memberCtx?.note ?? chat.note ?? '');
  const currentSystem = String(memberCtx?.system ?? chat.system ?? '');
  const currentDepth = Number.isInteger(memberCtx?.depth)
    ? memberCtx.depth
    : Number.isInteger(chat.depth)
      ? chat.depth
      : 4;

  const recentSnippet = (recentTurns || [])
    .slice(-6)
    .map((t) => {
      const body = t.role === 'user' ? String(t.content || '') : visibleReply(t.content || '');
      const speaker = t.role === 'user' ? chat.persona || 'User' : t.speakerName || charName;
      return `${speaker}: ${body.slice(0, 320)}`;
    })
    .join('\n');

  const system = [
    targetMember
      ? `You help a writer adjust ONE character (${charName}) in a group chat using ONE existing Bloom prompt control scoped only to ${charName} on this branch.`
      : 'You help a writer adjust a roleplay character in one ongoing chat using ONE existing Bloom prompt control.',
    'Choose either:',
    '- "note": Branch Author\'s note (inserted near the end of history at depth 0..100, best for tone, voice reminders, shifting trust/relationships, or scene-level habits).',
    '- "system": Branch Chat system prompt (inserted at the top of the prompt, best for broad standing instructions for this branch).',
    'Rules:',
    '1. Suggest ONE focused, inspectable adjustment that preserves the character\'s voice while reflecting the requested change.',
    '2. Preserve any existing text in the chosen control that does not conflict with the user\'s request.',
    '3. Respond ONLY with a single JSON object (no prose outside JSON):',
    '{"control":"note"|"system","text":"exact new text for that control","depth":2,"explanation":"1-2 short sentences explaining what will change in the prompt"}',
    '4. Only include integer "depth" (0..100) when control is "note".',
  ].join('\n');

  const userParts = [
    `Character: ${charName}`,
    desc ? `Card description (read-only): ${desc}` : '',
    personality ? `Card personality (read-only): ${personality}` : '',
    `Current branch Author's note (depth ${currentDepth}): ${currentNote || '(empty)'}`,
    `Current branch Chat system prompt: ${currentSystem || '(empty)'}`,
    recentSnippet ? `Recent exchange:\n${recentSnippet}` : '',
    `User request: ${request}`,
  ];

  if (previousTrial && refinement) {
    userParts.push(
      `Previous suggestion (${previousTrial.control === 'note' ? `Author's note, depth ${previousTrial.proposedDepth ?? currentDepth}` : 'Chat system prompt'}): ${previousTrial.proposedText}`,
      `User refinement: ${refinement}`,
    );
  }

  return [
    { role: 'system', content: system },
    { role: 'user', content: userParts.filter(Boolean).join('\n\n') },
  ];
}

export function parseSuggestionResponse(raw, chat, targetMember = null) {
  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('The model did not return a structured suggestion. Try rephrasing or another model.');
  }
  const control = parsed.control === 'system' ? 'system' : parsed.control === 'note' ? 'note' : null;
  if (!control) {
    throw new Error('Suggestion must target either "note" (Author\'s note) or "system" (Chat system prompt).');
  }
  const text = String(parsed.text ?? '').trim();
  if (!text) {
    throw new Error('Suggestion returned empty prompt text.');
  }
  if (text.length > MAX_PROPOSED) {
    throw new Error(`Suggested text exceeds ${MAX_PROPOSED} characters.`);
  }
  const memberCtx = targetMember?.id ? chat.memberContext?.[targetMember.id] : null;
  const baseNote = String(memberCtx?.note ?? chat.note ?? '');
  const baseSystem = String(memberCtx?.system ?? chat.system ?? '');
  const currentDepth = Number.isInteger(memberCtx?.depth)
    ? memberCtx.depth
    : Number.isInteger(chat.depth)
      ? chat.depth
      : 4;
  let proposedDepth = null;
  if (control === 'note') {
    const rawDepth = parsed.depth === undefined || parsed.depth === null ? currentDepth : Number(parsed.depth);
    proposedDepth = Number.isInteger(rawDepth) && rawDepth >= 0 && rawDepth <= 100 ? rawDepth : currentDepth;
  }
  const explanation = String(parsed.explanation || '').trim().slice(0, MAX_EXPLANATION) ||
    (control === 'note'
      ? `Updates the branch Author's note at depth ${proposedDepth}.`
      : 'Updates the branch Chat system prompt.');
  const prefix = targetMember?.name ? `${targetMember.name} · ` : '';
  const affectedParts = control === 'note'
    ? [`${prefix}Author’s note (depth ${proposedDepth})`]
    : [`${prefix}Chat instructions`];

  return {
    control,
    proposedText: text,
    proposedDepth,
    previousText: control === 'note' ? baseNote : baseSystem,
    previousDepth: currentDepth,
    explanation,
    affectedParts,
  };
}

export function overlayTrialOnChat(chat, trial, targetMemberId = '') {
  if (!trial) return chat;
  if (targetMemberId) {
    const prevMc = chat.memberContext && typeof chat.memberContext === 'object' ? chat.memberContext : {};
    const cur = prevMc[targetMemberId] || {};
    const nextEntry = {
      note: String(cur.note ?? chat.note ?? ''),
      system: String(cur.system ?? chat.system ?? ''),
      depth: Number.isInteger(cur.depth) ? cur.depth : (chat.depth ?? 4),
    };
    if (trial.control === 'note') {
      nextEntry.note = trial.proposedText;
      nextEntry.depth = Number.isInteger(trial.proposedDepth) ? trial.proposedDepth : nextEntry.depth;
    } else if (trial.control === 'system') {
      nextEntry.system = trial.proposedText;
    }
    return {
      ...chat,
      memberContext: {
        ...prevMc,
        [targetMemberId]: nextEntry,
      },
    };
  }
  if (trial.control === 'note') {
    return {
      ...chat,
      note: trial.proposedText,
      depth: Number.isInteger(trial.proposedDepth) ? trial.proposedDepth : (chat.depth ?? 4),
    };
  }
  if (trial.control === 'system') {
    return {
      ...chat,
      system: trial.proposedText,
    };
  }
  return chat;
}

export function normalizeRequestText(input, label = 'request') {
  const text = String(input ?? '').trim();
  if (!text) throw new Error(`Describe the ${label} in plain language.`);
  if (text.length > MAX_REQUEST) throw new Error(`Keep the ${label} under ${MAX_REQUEST} characters.`);
  return text;
}

export function createConsistencyStore({ one, all, run }) {
  function key(leaf, contextId, targetId = '') {
    return [String(leaf || ''), String(contextId || ''), String(targetId || '')];
  }

  function get(chatId, leaf, contextId, targetId = '') {
    const [l, c, t] = key(leaf, contextId, targetId);
    const row = one(
      'SELECT data FROM consistency_trials WHERE chat=? AND leaf=? AND context_id=? AND target_id=?',
      chatId,
      l,
      c,
      t,
    );
    if (!row) return null;
    try {
      return JSON.parse(row.data);
    } catch {
      return null;
    }
  }

  function listForBranch(chatId, leaf, contextId) {
    const [l, c] = key(leaf, contextId);
    const rows = all
      ? all(
          'SELECT target_id, data FROM consistency_trials WHERE chat=? AND leaf=? AND context_id=? ORDER BY updated DESC',
          chatId,
          l,
          c,
        )
      : [];
    const map = {};
    for (const row of rows) {
      if (!row.target_id) continue;
      try {
        map[row.target_id] = JSON.parse(row.data);
      } catch {}
    }
    return Object.keys(map).length ? map : null;
  }

  function save(chatId, leaf, contextId, trial, targetId = '') {
    const [l, c, t] = key(leaf, contextId, targetId);
    const now = Date.now();
    const record = {
      id: trial.id || randomUUID(),
      ...trial,
      at: now,
    };
    run(
      `INSERT INTO consistency_trials (chat, leaf, context_id, target_id, data, updated)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat, leaf, context_id, target_id) DO UPDATE SET data=excluded.data, updated=excluded.updated`,
      chatId,
      l,
      c,
      t,
      JSON.stringify(record),
      now,
    );
    return record;
  }

  function clear(chatId, leaf, contextId, targetId = '') {
    const [l, c, t] = key(leaf, contextId, targetId);
    run(
      'DELETE FROM consistency_trials WHERE chat=? AND leaf=? AND context_id=? AND target_id=?',
      chatId,
      l,
      c,
      t,
    );
  }

  return { get, listForBranch, save, clear };
}
