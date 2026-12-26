import { randomUUID as uid } from 'node:crypto';
import { parameters } from './providers.mjs';

export const extensionsSchema = `
CREATE TABLE IF NOT EXISTS chat_extensions (
  id TEXT PRIMARY KEY,
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  extension_id TEXT NOT NULL,
  version TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'off',
  anchor_turn TEXT,
  config TEXT NOT NULL,
  last_effect TEXT,
  updated INTEGER NOT NULL,
  UNIQUE(chat, extension_id)
);
CREATE INDEX IF NOT EXISTS chat_extensions_by_chat ON chat_extensions(chat);
`;

export const BUILTIN_EXTENSIONS = [
  {
    id: 'random-temperature',
    name: 'Randomized temperature',
    version: '1.0.0',
    parameter: 'temperature',
    description:
      'Draws one temperature inside your chosen range before each intended run and records the exact value in Prompt & settings.',
    defaults: { min: 0.6, max: 0.9, step: 0.05 },
  },
  {
    id: 'dialogue-example',
    name: 'Dialogue example',
    version: '1.0.0',
    parameter: 'dialogueExample',
    compareOnly: true,
    description:
      'Adds one approved user/character dialogue example to a single comparison variant and preserves the exact input for Inspect and restart.',
    defaults: { user: '', assistant: '' },
  },
];

const catalogById = new Map(BUILTIN_EXTENSIONS.map((e) => [e.id, e]));

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

export function normalizeExtensionConfig(extensionId, raw) {
  const meta = catalogById.get(extensionId);
  if (!meta) throw Error('Unknown chat extension.');
  if (extensionId === 'random-temperature') {
    const src = raw && typeof raw === 'object' ? raw : {};
    const min = Number(src.min ?? meta.defaults.min);
    const max = Number(src.max ?? meta.defaults.max);
    const step = Number(src.step ?? meta.defaults.step);
    if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step))
      throw Error('Temperature range values must be valid numbers.');
    if (min < 0 || max > 2 || min >= max)
      throw Error('Choose a temperature range between 0 and 2 where min is less than max.');
    if (step < 0.01 || step > 0.5)
      throw Error('Choose a temperature step between 0.01 and 0.5.');
    return { min: round4(min), max: round4(max), step: round4(step) };
  }
  if (extensionId === 'dialogue-example') {
    const src = raw && typeof raw === 'object' ? raw : {};
    for (const key of ['user', 'assistant']) {
      if (src[key] !== undefined && src[key] !== null && typeof src[key] !== 'string')
        throw Error('Dialogue example fields must be text.');
    }
    const user = typeof src.user === 'string' ? src.user.trim() : '';
    const assistant = typeof src.assistant === 'string' ? src.assistant.trim() : '';
    if (user.length > 4000 || assistant.length > 4000)
      throw Error('Dialogue example fields must be 4000 characters or fewer.');
    if (!user && !assistant)
      throw Error('Provide at least a user line or character reply for the dialogue example.');
    return { user, assistant };
  }
  return {};
}

export function drawInRange(min, max, step = 0.05, rng = Math.random) {
  const steps = Math.max(1, Math.floor((max - min + 1e-9) / step));
  const r = Math.min(0.999999999999, Math.max(0, Number(rng())));
  const idx = Math.floor(r * (steps + 1));
  return round4(Math.min(max, min + idx * step));
}

/**
 * Shared turn-preparation step across ordinary sends, regenerations, comparisons, and inspect.
 * Resolves approved extension changes on a copy of `profile`, validates final parameters,
 * rejects conflicting writes to the same parameter, and returns an auditable effect list.
 * Auxiliary modes (`title`, `summary`) and paused extensions bypass all mutations cleanly.
 */
export function prepareTurnRequest({
  profile,
  engine,
  supported,
  mode,
  activeExtensions = [],
  paused = false,
  precomputedEffects = null,
  previewOnly = false,
  rng = Math.random,
}) {
  const formatDialogueExample = (cfg) => {
    const lines = [];
    if (cfg.user) lines.push(`{{user}}: ${cfg.user}`);
    if (cfg.assistant) lines.push(`{{char}}: ${cfg.assistant}`);
    return lines.join('\n');
  };

  const auxiliary = mode === 'title' || mode === 'summary';
  if (auxiliary) {
    return { profile, extensionEffects: [], promptAdditions: {} };
  }

  if (paused) {
    return { profile, extensionEffects: [], promptAdditions: {} };
  }

  // resolveModel has already translated the settings into provider fields.
  // Restore the generic reasoning controls on our local copy for validation.
  function validate(nextParams) {
    if (engine === 'openrouter' && nextParams.reasoning) {
      const { effort, max_tokens, enabled } = nextParams.reasoning;
      nextParams.reasoning_effort = effort;
      nextParams.reasoning_budget = max_tokens;
      nextParams.chat_template_kwargs = { enable_thinking: enabled };
    } else if (engine === 'ollama' && nextParams.reasoning_effort === 'none') {
      nextParams.chat_template_kwargs = { enable_thinking: false };
    }
    return parameters(engine, nextParams, mode === 'continue', supported);
  }

  // Replaying an already-drawn run (e.g., staged comparison execution or Inspect)
  if (Array.isArray(precomputedEffects) && precomputedEffects.length > 0) {
    const nextParams = { ...(profile.params || {}) };
    const promptAdditions = {};
    const owners = new Map();
    for (const eff of precomputedEffects) {
      const effMeta = catalogById.get(eff.id);
      if (effMeta?.compareOnly && mode !== 'compare') {
        throw Error(`${effMeta.name} applies to comparison variants only.`);
      }
      if (owners.has(eff.field)) {
        throw Error(
          `Conflicting extensions for "${eff.field}": ${owners.get(eff.field)} and ${eff.name}. Disable one before running.`,
        );
      }
      owners.set(eff.field, eff.name);
      if (eff.field === 'temperature' && typeof eff.value === 'number') {
        nextParams.temperature = eff.value;
      }
      if (eff.field === 'dialogueExample' && typeof eff.value === 'string' && eff.value) {
        promptAdditions.dialogueExample = eff.value;
      }
    }
    const validated = validate(nextParams);
    return {
      profile: { ...profile, params: validated },
      extensionEffects: precomputedEffects,
      promptAdditions,
    };
  }

  if (paused || !Array.isArray(activeExtensions) || activeExtensions.length === 0) {
    return { profile, extensionEffects: [], promptAdditions: {} };
  }

  const nextParams = { ...(profile.params || {}) };
  const promptAdditions = {};
  const owners = new Map();
  const extensionEffects = [];

  for (const ext of activeExtensions) {
    const meta = catalogById.get(ext.id);
    if (!meta) continue;
    if (meta.compareOnly && (mode !== 'compare' || ext.scope !== 'compare')) {
      throw Error(`${meta.name} applies to comparison variants only.`);
    }
    const field = meta.parameter;
    if (owners.has(field)) {
      throw Error(
        `Conflicting extensions for "${field}": ${owners.get(field)} and ${meta.name}. Disable one before running.`,
      );
    }
    owners.set(field, meta.name);

    if (ext.id === 'random-temperature') {
      const cfg = normalizeExtensionConfig(ext.id, ext.config);
      const replaced = typeof nextParams.temperature === 'number' ? nextParams.temperature : null;
      const value = previewOnly ? null : drawInRange(cfg.min, cfg.max, cfg.step, rng);
      if (value !== null) nextParams.temperature = value;
      extensionEffects.push({
        id: meta.id,
        name: meta.name,
        version: meta.version,
        scope: ext.scope || 'branch',
        field: 'temperature',
        range: [cfg.min, cfg.max],
        step: cfg.step,
        value,
        replaced,
        reason:
          value !== null
            ? `Drew temperature ${value} from ${cfg.min}–${cfg.max}` +
              (replaced !== null ? ` (replaced ${replaced})` : '')
            : `Will draw temperature from ${cfg.min}–${cfg.max} (step ${cfg.step})` +
              (replaced !== null ? ` replacing ${replaced}` : ''),
      });
    } else if (ext.id === 'dialogue-example') {
      const cfg = normalizeExtensionConfig(ext.id, ext.config);
      const formatted = formatDialogueExample(cfg);
      promptAdditions.dialogueExample = formatted;
      extensionEffects.push({
        id: meta.id,
        name: meta.name,
        version: meta.version,
        scope: ext.scope || 'compare',
        field: 'dialogueExample',
        value: formatted,
        replaced: null,
        reason: `Added dialogue example (${formatted.length} chars)`,
      });
    }
  }

  const validated = previewOnly ? profile.params : validate(nextParams);

  return {
    profile: previewOnly ? profile : { ...profile, params: validated },
    extensionEffects,
    promptAdditions,
  };
}

export function chatExtensions({ one, all, run }) {
  function list(chat, pathIds = null) {
    const rows = all('SELECT * FROM chat_extensions WHERE chat=?', chat.id);
    const byId = new Map(rows.map((r) => [r.extension_id, r]));
    const onBranch = pathIds instanceof Set ? pathIds : pathIds ? new Set(pathIds) : null;

    return BUILTIN_EXTENSIONS.map((meta) => {
      const row = byId.get(meta.id);
      const scope = row?.scope || 'off';
      /** @type {typeof meta.defaults | ReturnType<typeof normalizeExtensionConfig>} */
      let config = { ...meta.defaults };
      if (row?.config) {
        try {
          config = normalizeExtensionConfig(meta.id, JSON.parse(row.config));
        } catch {}
      }
      let lastEffect = null;
      if (row?.last_effect) {
        try {
          lastEffect = JSON.parse(row.last_effect);
        } catch {}
      }
      const anchorTurn = row?.anchor_turn || null;
      const active =
        !meta.compareOnly &&
        (scope === 'chat' ||
          (scope === 'branch' && (!anchorTurn || !onBranch || onBranch.has(anchorTurn))));
      return {
        id: meta.id,
        name: meta.name,
        version: meta.version,
        description: meta.description,
        parameter: meta.parameter,
        scope,
        active,
        anchorTurn,
        config,
        lastEffect,
        updated: row?.updated || null,
      };
    });
  }

  function activeForPath(chat, pathIds = null) {
    return list(chat, pathIds)
      .filter((e) => e.active)
      .map((e) => ({ id: e.id, scope: e.scope, config: e.config }));
  }

  function configure(chat, input) {
    const extensionId = String(input?.extensionId || '');
    const meta = catalogById.get(extensionId);
    if (!meta) throw Error('Unknown chat extension.');
    const scope = String(input?.scope || 'off');
    if (!['off', 'branch', 'chat'].includes(scope))
      throw Error('Choose Off, This branch, or This chat.');
    if (meta.compareOnly && scope !== 'off')
      throw Error(`${meta.name} applies to comparison variants only.`);
    const config =
      scope === 'off' && meta.compareOnly
        ? { user: '', assistant: '' }
        : normalizeExtensionConfig(extensionId, input?.config);
    const existing = one(
      'SELECT id, last_effect FROM chat_extensions WHERE chat=? AND extension_id=?',
      chat.id,
      extensionId,
    );
    const anchorTurn = scope === 'branch' ? chat.leaf || null : null;
    const now = Date.now();
    if (existing) {
      run(
        'UPDATE chat_extensions SET version=?, scope=?, anchor_turn=?, config=?, updated=? WHERE id=?',
        meta.version,
        scope,
        anchorTurn,
        JSON.stringify(config),
        now,
        existing.id,
      );
    } else {
      run(
        'INSERT INTO chat_extensions VALUES(?,?,?,?,?,?,?,?,?)',
        uid(),
        chat.id,
        extensionId,
        meta.version,
        scope,
        anchorTurn,
        JSON.stringify(config),
        null,
        now,
      );
    }
    return list(chat, chat.leaf ? [chat.leaf] : null);
  }

  function recordEffects(chatId, effects, job, mode) {
    if (!Array.isArray(effects) || !effects.length) return;
    const now = Date.now();
    for (const eff of effects) {
      if (!eff?.id || eff.value == null) continue;
      const payload = JSON.stringify({
        field: eff.field,
        value: eff.value,
        replaced: eff.replaced ?? null,
        range: eff.range || null,
        job: job || null,
        mode: mode || 'send',
        at: now,
      });
      const existing = one(
        'SELECT id FROM chat_extensions WHERE chat=? AND extension_id=?',
        chatId,
        eff.id,
      );
      if (existing) {
        run('UPDATE chat_extensions SET last_effect=?, updated=? WHERE id=?', payload, now, existing.id);
      } else {
        const meta = catalogById.get(eff.id);
        if (meta) {
          run(
            'INSERT INTO chat_extensions VALUES(?,?,?,?,?,?,?,?,?)',
            uid(),
            chatId,
            eff.id,
            meta.version,
            'off',
            null,
            JSON.stringify(meta.defaults),
            payload,
            now,
          );
        }
      }
    }
  }

  return { list, activeForPath, configure, recordEffects };
}
