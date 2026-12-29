// Shared by Samplers and the server. Keys are Bloom settings, values are API fields.
// These profiles cover the OpenAI-compatible endpoints, not native provider APIs.
export const maxSeed = 2147483647;
const fields = (...names) => Object.fromEntries(names.map((name) => [name, name]));
// These are wire values. Some templates (including Qwen 4) reject max but accept xhigh.
export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export function normalizeThinkingLevels(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(
    list
      .filter((v) => typeof v === 'string')
      .map((v) => v.trim().toLowerCase())
      .filter((v) => THINKING_LEVELS.includes(v)),
  );
  return THINKING_LEVELS.filter((level) => seen.has(level));
}
const base = fields('stop', 'temperature', 'top_p', 'max_tokens', 'presence_penalty');
const standard = { ...base, frequency_penalty: 'frequency_penalty' };
const constraints = { json_schema: 'response_format', logit_bias: 'logit_bias' };
const common = { ...standard, ...constraints, seed: 'seed' };
const sampling = fields('top_k', 'min_p');
const extended = { ...sampling, repeat_penalty: 'repetition_penalty' };
const template = { chat_template_kwargs: 'chat_template_kwargs' };
const budget = {
  reasoning_budget: 'reasoning_budget_tokens',
  reasoning_budget_message: 'reasoning_budget_message',
};
const dry = fields(
  'dry_multiplier',
  'dry_base',
  'dry_allowed_length',
  'dry_penalty_last_n',
  'xtc_probability',
  'xtc_threshold',
);
const adaptive = fields('adaptive_target', 'adaptive_decay');
const llamaExtras = fields(
  'repeat_last_n',
  'dynatemp_range',
  'dynatemp_exponent',
  'dry_sequence_breakers',
  'samplers',
  'grammar',
  'cache_prompt',
  'mirostat',
  'mirostat_tau',
  'mirostat_eta',
);
export const samplerOrder = [
  'penalties',
  'dry',
  'top_n_sigma',
  'top_k',
  'typ_p',
  'top_p',
  'min_p',
  'xtc',
  'temperature',
];
const local = {
  ...llamaExtras,
  ...common,
  ...sampling,
  ...template,
  ...dry,
  ...adaptive,
  repeat_penalty: 'repeat_penalty',
};

export const providers = {
  compatible: { name: 'OpenAI-compatible', fields: common },
  llamacpp: { name: 'llama.cpp', fields: { ...local, ...budget, nsigma: 'top_n_sigma' } },
  tabbyapi: {
    name: 'TabbyAPI',
    fields: {
      ...standard,
      ...constraints,
      ...extended,
      ...template,
      ...dry,
      ...budget,
      banned_strings: 'banned_strings',
    },
  },
  vllm: {
    name: 'vLLM',
    fields: {
      ...common,
      ...extended,
      ...template,
      chat_template: 'chat_template',
      reasoning_budget: 'thinking_token_budget',
    },
  },
  sglang: { name: 'SGLang', fields: { ...common, ...extended, ...template } },
  koboldcpp: {
    name: 'KoboldCpp',
    fields: {
      ...base,
      ...sampling,
      ...dry,
      ...adaptive,
      ...template,
      seed: 'seed',
      nsigma: 'nsigma',
      repeat_penalty: 'rep_pen',
      reasoning_budget: 'thinking_budget_tokens',
      banned_strings: 'banned_strings',
    },
  },
  ollama: { name: 'Ollama', fields: { ...common, chat_template_kwargs: 'reasoning_effort' } },
  openrouter: {
    name: 'OpenRouter',
    fields: {
      ...common,
      ...extended,
      chat_template_kwargs: 'reasoning',
      reasoning_budget: 'reasoning',
      reasoning_effort: 'reasoning',
      route_order: 'provider',
      allow_fallbacks: 'provider',
    },
  },
  openai: {
    name: 'OpenAI',
    fields: { ...common, reasoning_effort: 'reasoning_effort', max_tokens: 'max_completion_tokens' },
  },
  custom: {
    name: 'Custom (all controls)',
    fields: {
      ...local,
      ...fields('chat_template', 'nsigma', 'reasoning_budget', 'reasoning_budget_message', 'banned_strings'),
    },
  },
};

// Auto is a connection preference, never a wire protocol. An unknown model
// starts with the conservative compatible profile, including on a cold swap.
export function modelProvider(connection, model) {
  if (connection.provider !== 'auto') return connection.provider ?? 'custom';
  const engines = connection.engines;
  if (engines && Object.hasOwn(engines, model)) return engines[model];
  if (!connection.router) {
    if (connection.url === 'https://api.openai.com/v1') return 'openai';
    if (connection.url === 'https://openrouter.ai/api/v1') return 'openrouter';
  }
  return 'compatible';
}

export function provider(id) {
  if (typeof id !== 'string' || !Object.hasOwn(providers, id))
    throw Error('Choose a supported provider.');
  return providers[id];
}

/**
 * Return the display name for a provider ID or raw source label without throwing.
 * @param {string | null | undefined} id
 * @param {string} [fallback]
 */
export function providerName(id, fallback = '') {
  if (typeof id !== 'string' || !id) return fallback;
  return Object.hasOwn(providers, id) ? providers[id].name : id;
}

/** @type {Record<string, readonly [number, number, number]>} */
export const samplerBounds = {
  temperature: [0, 2, 0.01],
  min_p: [0, 1, 0.01],
  top_p: [0, 1, 0.01],
  top_k: [0, 200, 1],
  nsigma: [0, 5, 0.05],
  adaptive_target: [0, 1, 0.01],
  adaptive_decay: [0, 1, 0.01],
  dynatemp_range: [0, 2, 0.01],
  dynatemp_exponent: [0, 5, 0.01],
  xtc_probability: [0, 1, 0.01],
  xtc_threshold: [0, 1, 0.01],
  max_tokens: [1, 65536, 1],
  seed: [0, maxSeed, 1],
  repeat_penalty: [0, 2, 0.01],
  repeat_last_n: [-1, 8192, 1],
  presence_penalty: [-2, 2, 0.01],
  frequency_penalty: [-2, 2, 0.01],
  dry_multiplier: [0, 5, 0.01],
  dry_base: [1, 4, 0.01],
  dry_allowed_length: [0, 32, 1],
  dry_penalty_last_n: [-1, 8192, 1],
  reasoning_budget: [-1, 32768, 1],
  mirostat_tau: [0.1, 10, 0.1],
  mirostat_eta: [0.01, 1, 0.01],
};

/**
 * @param {string} id
 * @param {string} key
 * @param {number} [fallback]
 * @returns {number}
 */
export function minimum(id, key, fallback = undefined) {
  if (id === 'tabbyapi' && ['frequency_penalty', 'presence_penalty'].includes(key)) return 0;
  if (key === 'repeat_penalty' && ['tabbyapi', 'vllm', 'sglang', 'openrouter'].includes(id))
    return 0.01;
  if (key === 'top_p' && ['vllm', 'sglang'].includes(id)) return 0.01;
  if (fallback !== undefined) return fallback;
  return Object.hasOwn(samplerBounds, key) ? samplerBounds[key][0] : -Infinity;
}

/**
 * @param {string} key
 * @param {number} [fallback]
 * @returns {number}
 */
export function maximum(key, fallback = undefined) {
  if (fallback !== undefined) return fallback;
  return Object.hasOwn(samplerBounds, key) ? samplerBounds[key][1] : Infinity;
}

/**
 * Clamp a numeric sampler value into its canonical [min, max] bounds (and integer step if applicable).
 * Returns undefined when the value is not a finite number.
 * @param {string} id
 * @param {string} key
 * @param {unknown} value
 * @returns {number | undefined}
 */
export function clampSamplerValue(id, key, value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  if (!Object.hasOwn(samplerBounds, key)) return num;
  const [baseMin, max, step] = samplerBounds[key];
  const min = id ? minimum(id, key, baseMin) : baseMin;
  const clamped = Math.min(max, Math.max(min, num));
  return step === 1 ? Math.round(clamped) : clamped;
}

const allSamplers = {
  ...local,
  ...fields('chat_template', 'nsigma', 'reasoning_budget', 'reasoning_budget_message', 'banned_strings', 'reasoning_effort'),
};

// Per-backend sampler filtering is disabled: keep provider-specific wire renames
// (e.g. OpenAI max_completion_tokens, KoboldCpp rep_pen, vLLM thinking_token_budget)
// while allowing any sampler the owner explicitly sets to pass through.
/** @param {string[]} [_supported] */
export function availableFields(id, _supported = undefined) {
  return { ...allSamplers, ...provider(id).fields };
}
function stringList(value, limit, chars) {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > limit ||
    !value.every((s) => typeof s === 'string' && s.length && s.length <= chars)
  )
    return;
  return [...new Set(value)];
}
/**
 * Parse and validate a JSON Schema string for `response_format`.
 * Returns the parsed schema object or null if unset/invalid.
 * @param {unknown} value
 */
export function parseJsonSchema(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 32768) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}
/**
 * Sanitize a token-ID -> bias map (up to 64 integer token IDs, finite bias in [-100, 100]).
 * @param {unknown} values
 * @returns {Record<string, number>}
 */
export function parseLogitBias(values) {
  if (!values || Array.isArray(values) || typeof values !== 'object') return {};
  const entries = [];
  for (const [key, raw] of Object.entries(values)) {
    if (entries.length >= 64) break;
    if (!/^\d{1,10}$/.test(key)) continue;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < -100 || num > 100) continue;
    entries.push([key, num]);
  }
  return Object.fromEntries(entries);
}
export function templateValues(values) {
  if (!values || Array.isArray(values) || typeof values !== 'object') return {};
  return Object.fromEntries(
    Object.entries(values)
      .slice(0, 32)
      .filter(
        ([key, value]) =>
          /^[a-z][a-z0-9_]{0,63}$/i.test(key) &&
          !/^(enable_thinking|messages|tools|constructor|prototype|api_key|authorization)$/i.test(
            key,
          ) &&
          (typeof value === 'boolean' ||
            Number.isFinite(value) ||
            (typeof value === 'string' && value.length <= 2048)),
      ),
  );
}
/** @param {string[]} [supported] */
export function parameters(id, values, continuing = false, supported = undefined) {
  const allowed = availableFields(id, supported);
  const rawEffort = typeof values.reasoning_effort === 'string'
    ? values.reasoning_effort.trim().toLowerCase()
    : '';
  const effort = THINKING_LEVELS.includes(rawEffort) ? rawEffort : undefined;
  const maxBudget = maximum('reasoning_budget');
  const hasBudget =
    Number.isFinite(values.reasoning_budget) &&
    Number.isInteger(values.reasoning_budget) &&
    values.reasoning_budget > 0 &&
    values.reasoning_budget <= maxBudget;
  const result = {};
  const thinking = allowed.chat_template_kwargs
    ? values.chat_template_kwargs?.enable_thinking
    : undefined;
  // OpenRouter maps two controls to one object. Resolve them together, once.
  if (id === 'openrouter') {
    const order = stringList(values.route_order, 16, 100);
    const fallbacks = values.allow_fallbacks;
    if (order || typeof fallbacks === 'boolean')
      result.provider = {
        ...(order && { order }),
        ...(typeof fallbacks === 'boolean' && { allow_fallbacks: fallbacks }),
      };
  }
  if (id === 'openrouter' && !continuing && allowed.reasoning_budget) {
    const budget = values.reasoning_budget;
    if (thinking === false || budget === 0) result.reasoning = { enabled: false };
    else if (hasBudget) result.reasoning = { max_tokens: budget };
    else if (effort) result.reasoning = { effort };
    else if (thinking === true) result.reasoning = { enabled: true };
  }
  for (const [key, field] of Object.entries(allowed)) {
    if (id === 'openrouter' && ['reasoning', 'provider'].includes(field)) continue;
    const value = values[key];
    if (key.startsWith('reasoning_budget') && (continuing || thinking === false)) continue;
    if (key === 'chat_template_kwargs') {
      if (continuing) continue;
      if (id === 'ollama') {
        if (thinking === false) result[field] = 'none';
        else if (effort && !hasBudget) result[field] = effort;
        else if (thinking === true && !hasBudget) result[field] = 'medium';
      } else {
        const kwargs = templateValues(values.template_values);
        if (typeof thinking === 'boolean') kwargs.enable_thinking = thinking;
        if (Object.keys(kwargs).length) result[field] = kwargs;
      }
    } else if (key === 'reasoning_effort') {
      // A stale preset can pair Off with a named effort. Native templates
      // reject that combination. Effort-only APIs still use the named value.
      if (thinking === false && provider(id).fields.chat_template_kwargs === 'chat_template_kwargs') continue;
      if (!continuing && effort && !hasBudget && id !== 'ollama') result[field] = effort;
    } else if (key === 'chat_template' || key === 'grammar') {
      if (
        (key === 'grammar' || !continuing) &&
        typeof value === 'string' &&
        value.trim() &&
        value.length <= 65536
      )
        result[field] = value;
    } else if (key === 'json_schema') {
      if (!continuing) {
        const schema = parseJsonSchema(value);
        if (schema) {
          result[field] = {
            type: 'json_schema',
            json_schema: { name: 'bloom_response', strict: true, schema },
          };
        }
      }
    } else if (key === 'logit_bias') {
      const bias = parseLogitBias(value);
      if (Object.keys(bias).length) result[field] = bias;
    } else if (key === 'cache_prompt') {
      if (typeof value === 'boolean') result[field] = value;
    } else if (
      key === 'stop' ||
      key === 'dry_sequence_breakers' ||
      key === 'samplers' ||
      key === 'banned_strings'
    ) {
      const limit = key === 'stop' ? 4 : key === 'banned_strings' ? 32 : 64;
      const chars = key === 'banned_strings' ? 256 : 512;
      const items = stringList(value, limit, chars);
      if (items && (key !== 'samplers' || items.every((s) => samplerOrder.includes(s))))
        result[field] = items;
    } else if (key === 'mirostat') {
      if ([0, 1, 2].includes(value)) result[field] = value;
    } else if (key === 'mirostat_tau' || key === 'mirostat_eta') {
      if (
        [1, 2].includes(result.mirostat) &&
        Number.isFinite(value) &&
        value >= minimum(id, key) &&
        value <= maximum(key)
      )
        result[field] = value;
    } else if (key === 'reasoning_budget_message') {
      if (typeof value === 'string' && value.trim()) result[field] = value;
    } else if (
      Number.isFinite(value) &&
      value >= minimum(id, key) &&
      value <= maximum(key) &&
      (!Object.hasOwn(samplerBounds, key) || samplerBounds[key][2] !== 1 || Number.isInteger(value))
    ) {
      if (key === 'max_tokens' && continuing) result.max_tokens = value;
      else if (key === 'top_k' && id === 'sglang' && value === 0) result.top_k = -1;
      else result[field] = value;
    }
  }
  return result;
}
