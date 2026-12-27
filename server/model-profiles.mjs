// @ts-check
import { ensure } from './validation.mjs';
import { modelProvider, parameters } from './providers.mjs';
import { fallbackContext, maxRegens } from './prompt.mjs';

// Resolve selections against the local catalog. Recheck the endpoint before sending.
export function modelProfiles({ one, connections, modelCatalog }) {
  function resolveModel(selection, mode) {
    ensure(selection && typeof selection.model === 'string', 'Choose an available model.');
    const continuing = mode === 'continue';
    const naming = mode === 'title';
    const auxiliary = naming || mode === 'summary';
    const conn = ensure(
      one('SELECT * ' + connections + ' WHERE id=?', selection.connection),
      'Choose a connection.',
    );
    const catalog = modelCatalog(conn);
    const engine = modelProvider({ ...conn, engines: catalog.engines }, selection.model);
    const legacy = selection.provider == null && (engine === 'custom' || engine === 'compatible');
    ensure(
      // A saved coding destination has no browser-shaped wire settings.
      // Translate the preset here using the current (possibly just probed) engine.
      mode === 'coding' || legacy || selection.provider === engine,
      'The API provider changed. Review the model settings before sending.',
    );
    const limits = JSON.parse(conn.limits || '{}');
    const reported = Object.hasOwn(limits, selection.model) ? limits[selection.model] : undefined;
    if (selection.autoContext === true) {
      ensure(
        selection.context === (reported ?? fallbackContext),
        'The context limit changed. Review the new budget before sending.',
      );
    }
    const capabilities = catalog.capabilities || {};
    const supported = Object.hasOwn(capabilities, selection.model)
      ? capabilities[selection.model]
      : undefined;
    const requested = selection.reserve ?? 0;
    ensure(Number.isSafeInteger(requested) && requested >= 0, 'Invalid token budget.');
    const reserve = naming
      ? Math.min(requested || 512, 512, Math.floor(selection.context / 4))
      : requested;
    const values = { ...selection.params };
    if (reserve > 0) values.max_tokens = reserve;
    else delete values.max_tokens;
    // A chat grammar or custom template can force a title or summary into the
    // wrong format. Leave the helper's own instructions in control.
    if (auxiliary) {
      for (const key of [
        'reasoning_budget_message',
        'template_values',
        'chat_template',
        'stop',
        'grammar',
        'json_schema',
        'logit_bias',
        'banned_strings',
      ])
        delete values[key];
    }
    const profile = {
      ...selection,
      reserve,
      contextSource:
        typeof selection.autoContext === 'boolean'
          ? selection.autoContext
            ? reported
              ? 'reported'
              : 'fallback'
            : 'manual'
          : undefined,
      params: parameters(engine, values, continuing, supported),
    };
    ensure(JSON.parse(conn.models).includes(profile.model), 'Select an available model.');
    return { conn, engine, profile, supported };
  }

  function regenCount(value = 1) {
    ensure(Number.isInteger(value) && value >= 1 && value <= maxRegens,
      'Choose a whole number of regens from 1 to ' + maxRegens + '.');
    return value;
  }

  function checkConnection(conn, model) {
    const current = one('SELECT * ' + connections + ' WHERE id=?', conn.id);
    ensure(current && current.url === conn.url && current.key === conn.key &&
      current.provider === conn.provider && JSON.parse(current.models).includes(model),
      'Connection changed before this request started.');
    return current;
  }

  function normalizePresetTuning(tuning) {
    const params = {};
    if (tuning?.params && typeof tuning.params === 'object') {
      Object.assign(params, tuning.params);
    }
    const skip = new Set([
      'context',
      'autoContext',
      'autoReply',
      'system',
      'authorNote',
      'thinking',
      'reserve',
      'params',
      'pre',
      'post',
    ]);
    const stringKeys = new Set([
      'reasoning_budget_message',
      'reasoning_effort',
      'grammar',
      'json_schema',
      'chat_template',
    ]);
    for (const [key, v] of Object.entries(tuning || {})) {
      if (skip.has(key) || v === '' || v == null) continue;
      if (key === 'cache_prompt' || key === 'allow_fallbacks') {
        params[key] = typeof v === 'boolean' ? v : v === 'on';
      } else if (typeof v === 'object') {
        if (Array.isArray(v) ? v.length : Object.keys(v).length) params[key] = v;
      } else if (stringKeys.has(key)) {
        params[key] = v;
      } else {
        const num = Number(v);
        if (Number.isFinite(num)) params[key] = num;
      }
    }
    if (tuning?.thinking === 'on' || tuning?.thinking === 'off') {
      params.chat_template_kwargs = { enable_thinking: tuning.thinking === 'on' };
    }
    let reserve = 0;
    if (Number.isSafeInteger(tuning?.reserve) && tuning.reserve >= 0) {
      reserve = tuning.reserve;
    } else if (tuning?.autoReply === true || tuning?.max_tokens === '' || tuning?.max_tokens == null) {
      reserve = 0;
    } else {
      const mt = Number(tuning.max_tokens);
      if (Number.isSafeInteger(mt) && mt >= 0) reserve = mt;
    }
    return {
      params,
      reserve,
      system: typeof tuning?.system === 'string' ? tuning.system : '',
      authorNote: typeof tuning?.authorNote === 'string' ? tuning.authorNote : '',
    };
  }

  function resolveGroupMemberProfile(member, fallbackSelection) {
    const ov = member?.modelOverride;
    if (!ov || !fallbackSelection) return { selection: fallbackSelection, fallback: false };
    if (ov.preset) {
      const custom = one('SELECT * FROM custom_models WHERE id=?', ov.preset);
      const conn = custom && one('SELECT * ' + connections + ' WHERE id=?', custom.connection);
      if (!custom || !conn || !JSON.parse(conn.models).includes(custom.model)) {
        return { selection: fallbackSelection, fallback: true };
      }
      let tuning = {};
      try {
        tuning = JSON.parse(custom.tuning || '{}') || {};
      } catch {}
      const limits = JSON.parse(conn.limits || '{}');
      const reported =
        Object.hasOwn(limits, custom.model) && Number.isSafeInteger(limits[custom.model]) && limits[custom.model] > 0
          ? limits[custom.model]
          : undefined;
      const autoContext = tuning.autoContext !== false;
      const manualCtx = Number(tuning.context);
      const context = autoContext
        ? (reported ?? fallbackContext)
        : Number.isSafeInteger(manualCtx) && manualCtx > 0
          ? manualCtx
          : (reported ?? fallbackContext);
      const contextSource = autoContext ? (reported ? 'reported' : 'fallback') : 'manual';
      const provider = modelProvider({ ...conn, engines: modelCatalog(conn).engines }, custom.model);
      const normalized = normalizePresetTuning(tuning);
      return {
        selection: {
          ...fallbackSelection,
          connection: custom.connection,
          provider,
          model: custom.model,
          preset: custom.id,
          autoContext,
          context,
          contextSource,
          reserve: normalized.reserve,
          system: normalized.system,
          authorNote: normalized.authorNote,
          params: normalized.params,
        },
        fallback: false,
      };
    }
    if (ov.connection && ov.model) {
      const conn = one('SELECT * ' + connections + ' WHERE id=?', ov.connection);
      if (!conn || !JSON.parse(conn.models).includes(ov.model)) {
        return { selection: fallbackSelection, fallback: true };
      }
      const limits = JSON.parse(conn.limits || '{}');
      const reported =
        Object.hasOwn(limits, ov.model) && Number.isSafeInteger(limits[ov.model]) && limits[ov.model] > 0
          ? limits[ov.model]
          : undefined;
      const provider = modelProvider({ ...conn, engines: modelCatalog(conn).engines }, ov.model);
      return {
        selection: {
          ...fallbackSelection,
          connection: conn.id,
          provider,
          model: ov.model,
          preset: undefined,
          autoContext: true,
          context: reported ?? fallbackContext,
          contextSource: reported ? 'reported' : 'fallback',
          reserve: 0,
          system: '',
          authorNote: '',
          params: {},
        },
        fallback: false,
      };
    }
    return { selection: fallbackSelection, fallback: false };
  }

  return { resolveModel, checkConnection, regenCount, resolveGroupMemberProfile };
}
