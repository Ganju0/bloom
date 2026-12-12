// Shared by Samplers and the server. Keys are Bloom settings, values are API fields.
// These profiles cover the OpenAI-compatible endpoints, not native provider APIs.
const fields = (...names) => Object.fromEntries(names.map((name) => [name, name]));
const base = fields('temperature', 'top_p', 'max_tokens', 'presence_penalty');
const standard = { ...base, frequency_penalty: 'frequency_penalty' };
const common = { ...standard, seed: 'seed' };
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
const local = {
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
  tabbyapi: { name: 'TabbyAPI', fields: { ...standard, ...extended, ...template, ...dry, ...budget } },
  vllm: {
    name: 'vLLM',
    fields: { ...common, ...extended, ...template, reasoning_budget: 'thinking_token_budget' },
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
    },
  },
  openai: { name: 'OpenAI', fields: { ...common, max_tokens: 'max_completion_tokens' } },
  custom: {
    name: 'Custom (all controls)',
    fields: {
      ...local,
      ...fields('nsigma', 'reasoning_budget', 'reasoning_budget_message'),
    },
  },
};

export function provider(id) {
  if (typeof id !== 'string' || !Object.hasOwn(providers, id))
    throw Error('Choose a supported provider.');
  return providers[id];
}

export function minimum(id, key, fallback = -Infinity) {
  if (id === 'tabbyapi' && ['frequency_penalty', 'presence_penalty'].includes(key)) return 0;
  if (key === 'repeat_penalty' && ['tabbyapi', 'vllm', 'sglang', 'openrouter'].includes(id))
    return 0.01;
  if (key === 'top_p' && ['vllm', 'sglang'].includes(id)) return 0.01;
  return fallback;
}

export function parameters(id, values, continuing = false) {
  const result = {};
  const thinking = values.chat_template_kwargs?.enable_thinking;
  // OpenRouter maps two controls to one object. Resolve them together, once.
  if (id === 'openrouter' && !continuing) {
    const budget = values.reasoning_budget;
    if (thinking === false || budget === 0) result.reasoning = { enabled: false };
    else if (Number.isFinite(budget) && budget > 0) result.reasoning = { max_tokens: budget };
    else if (thinking === true) result.reasoning = { enabled: true };
  }
  for (const [key, field] of Object.entries(provider(id).fields)) {
    if (id === 'openrouter' && field === 'reasoning') continue;
    const value = values[key];
    if (key.startsWith('reasoning_budget') && (continuing || thinking === false)) continue;
    if (key === 'chat_template_kwargs') {
      if (continuing || typeof thinking !== 'boolean') continue;
      if (id === 'ollama') result[field] = thinking ? 'medium' : 'none';
      else result[field] = { enable_thinking: thinking };
    } else if (key === 'reasoning_budget_message') {
      if (typeof value === 'string' && value.trim()) result[field] = value;
    } else if (Number.isFinite(value) && value >= minimum(id, key)) {
      if (key === 'max_tokens' && continuing) result.max_tokens = value;
      else if (key === 'top_k' && id === 'sglang' && value === 0) result.top_k = -1;
      else result[field] = value;
    }
  }
  return result;
}
