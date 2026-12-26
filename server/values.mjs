export const displayValuesSchema = `
CREATE TABLE IF NOT EXISTS display_values(
  turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE,
  document TEXT NOT NULL
);`;

export const VALUE_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
export const MAX_VALUE_TEXT = 200;
export const MAX_VALUES = 64;
export const MAX_VALUES_BYTES = 8192;
const MAX_SET = 16;

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
function ensure(value, message) {
  if (!value) throw Error(message);
  return value;
}
function errorWith(message, code, details = {}) {
  return Object.assign(Error(message), { code, details: { code, ...details } });
}
function shortKey(name) {
  const text = String(name);
  return text.length > 64 ? text.slice(0, 61) + '...' : text;
}
function fieldProblem(name, value) {
  if (!VALUE_NAME_RE.test(name)) {
    return {
      key: shortKey(name),
      problem: 'invalid_name',
      ...(name.length > 48 ? { length: name.length } : {}),
      limit: 48,
    };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { key: name, problem: 'not_finite', type: 'number' };
    return null;
  }
  if (typeof value !== 'string') {
    return {
      key: name,
      problem: 'invalid_type',
      type: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
    };
  }
  if (value.length > MAX_VALUE_TEXT) {
    return { key: name, problem: 'text_too_long', length: value.length, limit: MAX_VALUE_TEXT };
  }
  return null;
}
function describeProblem(problem) {
  if (problem.problem === 'text_too_long') {
    return `${problem.key} is ${problem.length} characters (max ${problem.limit})`;
  }
  if (problem.problem === 'invalid_name') {
    return `"${problem.key}" is not a valid name (starts with a letter; letters, digits, _ or -; max ${problem.limit} characters)`;
  }
  if (problem.problem === 'invalid_type') return `${problem.key} has type ${problem.type}`;
  if (problem.problem === 'not_finite') return `${problem.key} is not a finite number`;
  if (problem.problem === 'unknown_field') return `unknown field "${problem.key}"`;
  return `${problem.key}: ${problem.problem}`;
}

// Only names explicitly written into the decoration markup are delivered to that frame.
const BLOOM_ATTR = /<[a-zA-Z][^>]*\sdata-bloom\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
export function decorationBindings(html) {
  const names = new Set();
  if (typeof html !== 'string') return [];
  for (const match of html.matchAll(BLOOM_ATTR)) {
    const name = match[1] ?? match[2] ?? match[3] ?? '';
    if (VALUE_NAME_RE.test(name)) names.add(name);
  }
  return [...names];
}

export function viewBindings(scene) {
  const names = new Set();
  for (const block of scene?.blocks || []) {
    if (typeof block?.bind === 'string' && VALUE_NAME_RE.test(block.bind)) names.add(block.bind);
  }
  return [...names];
}

// Same conversion the native renderer uses. Authored content stays distinct.
export function resolveBlock(block, values = {}) {
  if (!block || typeof block.bind !== 'string' || !VALUE_NAME_RE.test(block.bind)) return null;
  const name = block.bind;
  const present = Object.hasOwn(values, name);
  const raw = present ? values[name] : undefined;
  if (block.type === 'text' || block.type === 'stat') {
    return present
      ? { name, display: String(raw), source: 'value', interactive: false }
      : { name, display: block.text, source: 'fallback', interactive: false };
  }
  if (block.type === 'meter') {
    const max = Number.isFinite(block.max) ? block.max : 0;
    if (present && typeof raw === 'number' && Number.isFinite(raw)) {
      const display = Math.max(0, Math.min(max, raw));
      return {
        name,
        display,
        source: 'value',
        interactive: false,
        ...(display !== raw ? { clamped: true, requested: raw } : {}),
      };
    }
    if (present) {
      return { name, display: block.value, source: 'fallback', interactive: false, reason: 'not-a-number' };
    }
    return { name, display: block.value, source: 'fallback', interactive: false };
  }
  return null;
}

export function bindingTargets(scene, decorationNames, values = {}) {
  /** @type {Array<{surface: string, name:string, interactive:boolean, display:unknown, source:string, block?:string, type?:string, reason?:string}>} */
  const targets = [];
  for (const name of new Set(Array.isArray(decorationNames) ? decorationNames : [])) {
    const present = Object.hasOwn(values, name);
    targets.push({
      surface: 'decoration',
      name,
      interactive: false,
      display: present ? values[name] : null,
      source: present ? 'value' : 'fallback',
    });
  }
  for (const block of scene?.blocks || []) {
    const resolved = resolveBlock(block, values);
    if (resolved) targets.push({ surface: 'view', block: block.id, type: block.type, ...resolved });
  }
  return targets;
}

export function unboundNames(scene, decorationNames, values = {}) {
  const bound = new Set([...(decorationNames || []), ...viewBindings(scene)]);
  return Object.keys(values || {}).filter((name) => !bound.has(name));
}

export function augmentViewRead(payload, document, staged = false) {
  if (!payload || typeof payload !== 'object' || payload.error) return payload;
  const values = record(document?.values) ? document.values : {};
  const out = {
    ...payload,
    valuesRevision: Number.isInteger(document?.revision) ? document.revision : 0,
    valuesStaged: !!staged,
  };
  if (payload.scene && typeof payload.scene === 'object') {
    const effective = {};
    for (const block of payload.scene.blocks || []) {
      const resolved = resolveBlock(block, values);
      if (resolved) effective[block.id] = resolved;
    }
    out.effective = effective;
  } else if (payload.block && typeof payload.block === 'object') {
    const resolved = resolveBlock(payload.block, values);
    if (resolved) out.effective = resolved;
  }
  return out;
}

function patchDocument(current, rawArgs) {
  const unchanged = { changed: false, currentRevision: current.revision };
  const args = record(rawArgs) ? rawArgs : null;
  if (!args) {
    throw errorWith('Supply a revision and a set of named values. Nothing changed.', 'invalid_arguments', unchanged);
  }
  const extra = Object.keys(args).filter((key) => key !== 'revision' && key !== 'set');
  if (extra.length) {
    const invalid = extra.map((key) => ({ key: shortKey(key), problem: 'unknown_field' }));
    throw errorWith(
      `Unknown field "${invalid[0].key}". Supply only revision and set. Nothing changed. Current revision ${current.revision}.`,
      'invalid_arguments',
      { ...unchanged, invalid },
    );
  }
  const rawRevision = args.revision;
  const revision = typeof rawRevision === 'number' ? rawRevision
    : typeof rawRevision === 'string' && rawRevision.trim() !== '' ? Number(rawRevision) : NaN;
  if (!Number.isInteger(revision) || revision !== current.revision) {
    throw errorWith(
      `Stale revision: current revision is ${current.revision}. Read the display values before changing them. Nothing changed.`,
      'stale_revision',
      {
        ...unchanged,
        ...(Number.isInteger(revision) ? { receivedRevision: revision } : {}),
      },
    );
  }
  if (!record(args.set)) {
    throw errorWith('Supply a set object of named values. Nothing changed.', 'invalid_arguments', unchanged);
  }
  const entries = Object.entries(args.set);
  if (entries.length < 1 || entries.length > MAX_SET) {
    throw errorWith(
      `Set between 1 and ${MAX_SET} values at a time (received ${entries.length}). Nothing changed. Current revision ${current.revision}.`,
      'invalid_arguments',
      { ...unchanged, count: entries.length, limit: MAX_SET },
    );
  }
  const invalid = [];
  const values = { ...current.values };
  for (const [name, value] of entries) {
    const problem = fieldProblem(name, value);
    if (problem) invalid.push(problem);
    else values[name] = value;
  }
  if (invalid.length) {
    const message =
      `${invalid.length} value${invalid.length === 1 ? '' : 's'} could not be set: ` +
      invalid.slice(0, 4).map(describeProblem).join('; ') +
      (invalid.length > 4 ? `; +${invalid.length - 4} more` : '') +
      `. Nothing changed. Current revision ${current.revision}.`;
    throw errorWith(message, 'invalid_values', { ...unchanged, invalid });
  }
  const names = Object.keys(values);
  if (names.length > MAX_VALUES) {
    throw errorWith(
      `Keep at most ${MAX_VALUES} display values (this would create ${names.length}). Nothing changed. Current revision ${current.revision}.`,
      'too_many_values',
      { ...unchanged, limit: MAX_VALUES, count: names.length },
    );
  }
  const bytes = Buffer.byteLength(JSON.stringify(values));
  if (bytes > MAX_VALUES_BYTES) {
    throw errorWith(
      `Keep display values under 8 KiB (this would be ${bytes} bytes). Nothing changed. Current revision ${current.revision}.`,
      'values_too_large',
      { ...unchanged, limit: MAX_VALUES_BYTES, bytes },
    );
  }
  return { revision: revision + 1, values };
}


const VISUAL_BINDING_RE = /^[a-zA-Z0-9_.-]{1,40}$/;

export function sanitizeVisualSnapshot(raw = {}) {
  const surface = raw?.surface === 'decoration' ? 'decoration' : 'live-view';
  const clamp = (n, min, max) => {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.max(min, Math.min(max, Math.round(num)));
  };
  const cleanNames = (arr) =>
    Array.isArray(arr)
      ? [...new Set(arr.filter((x) => typeof x === 'string' && VISUAL_BINDING_RE.test(x)))].slice(0, 30)
      : [];
  const overflowX = raw?.overflowX === true;
  const overflowY = raw?.overflowY === true;
  const clippedCount = clamp(raw?.clippedCount, 0, 500);
  const hiddenBindings = cleanNames(raw?.hiddenBindings);
  const visibleBindings = cleanNames(raw?.visibleBindings);
  const hasIssues = overflowX || overflowY || clippedCount > 0 || hiddenBindings.length > 0;
  return {
    surface,
    viewport: {
      width: clamp(raw?.viewport?.width, 0, 10000),
      height: clamp(raw?.viewport?.height, 0, 10000),
    },
    overflowX,
    overflowY,
    clippedCount,
    hiddenBindings,
    visibleBindings,
    reducedMotion: raw?.reducedMotion === true,
    revision: clamp(raw?.revision, 0, 1000000),
    ...(raw?.valuesRevision !== undefined && Number.isFinite(Number(raw.valuesRevision))
      ? { valuesRevision: clamp(raw.valuesRevision, 0, 1000000) }
      : {}),
    hasIssues,
    reportedAt: Date.now(),
  };
}

export function displayValues({ one, run, isPaused = () => false }) {
  const visualChecks = new Map();
  const vcKey = (chatId, leaf) => `${chatId}:${leaf || ''}`;

  function recordVisualCheck(chatId, leafOrRaw, maybeRaw) {
    if (!chatId) return null;
    const hasLeaf = typeof leafOrRaw === 'string' || leafOrRaw === null;
    const leaf = hasLeaf ? leafOrRaw : '';
    const raw = hasLeaf ? maybeRaw : leafOrRaw;
    const snap = sanitizeVisualSnapshot(raw);
    const key = vcKey(chatId, leaf);
    const entry = visualChecks.get(key) || {};
    entry[snap.surface === 'decoration' ? 'decoration' : 'liveView'] = snap;
    visualChecks.set(key, entry);
    return snap;
  }

  function getVisualCheck(chatId, leaf = '', currentViewRevision = null, currentValuesRevision = null) {
    if (!chatId) return null;
    const entry = visualChecks.get(vcKey(chatId, leaf));
    if (!entry) return null;
    const liveView =
      entry.liveView &&
      currentViewRevision !== null &&
      entry.liveView.revision === currentViewRevision &&
      (currentValuesRevision === null ||
        (entry.liveView.valuesRevision !== undefined &&
          entry.liveView.valuesRevision === currentValuesRevision))
        ? entry.liveView
        : null;
    const decoration =
      entry.decoration &&
      (currentValuesRevision === null || entry.decoration.revision === currentValuesRevision)
        ? entry.decoration
        : null;
    const surfaces = [liveView, decoration].filter(Boolean);
    if (!surfaces.length) return null;
    return {
      ...(liveView ? { liveView } : {}),
      ...(decoration ? { decoration } : {}),
      hasIssues: surfaces.some((s) => s.hasIssues),
    };
  }

  function clearVisualCheck(chatId, leaf = '') {
    if (chatId) visualChecks.delete(vcKey(chatId, leaf));
  }
  const empty = () => ({ revision: 0, values: {} });

  // Inherit the closest completed snapshot along the selected branch. A fork
  // starts from its parent and diverges once it writes its own snapshot.
  function current(chat, leaf = chat.leaf) {
    const row = one(`WITH RECURSIVE path(id,depth) AS (
      SELECT ?,0 UNION ALL SELECT t.parent,p.depth+1 FROM turns t JOIN path p ON t.id=p.id
      WHERE t.chat=? AND t.parent IS NOT NULL
    ) SELECT d.document AS document FROM display_values d JOIN path p ON d.turn=p.id
    ORDER BY p.depth LIMIT 1`, leaf, chat.id);
    if (!row) return empty();
    const document = JSON.parse(row.document);
    return {
      revision: Number.isInteger(document?.revision) ? document.revision : 0,
      values: record(document?.values) ? document.values : {},
    };
  }

  function session(chat, turn, base, signal, recordCall, context) {
    let document = base
      ? { revision: Number.isInteger(base.revision) ? base.revision : 0, values: { ...(base.values || {}) } }
      : null;
    let changed = false;
    const seen = new Map();
    const valid = () => !!document && !isPaused() && !signal.aborted;
    const readContext = () => {
      const bound = typeof context === 'function' ? context() : context || {};
      const decoration = Array.isArray(bound?.decoration) ? [...new Set(bound.decoration)] : [];
      const scene = bound?.scene && typeof bound.scene === 'object' ? bound.scene : null;
      const view = Array.isArray(bound?.view) ? [...new Set(bound.view)] : viewBindings(scene);
      return { decoration, view, scene, last: bound?.last || null };
    };
    function execute(call, args, offered) {
      const tool = call.function?.name || 'values_set';
      try {
        if (isPaused()) {
          throw errorWith('Shared display values are paused.', 'paused', {
            changed: false,
            currentRevision: document?.revision ?? 0,
          });
        }
        if (!valid() || !offered) {
          throw errorWith('Shared display values are unavailable for this call.', 'unavailable', {
            changed: false,
            currentRevision: document?.revision ?? 0,
          });
        }
        const signature = JSON.stringify([tool, args]);
        if (signature.length > 16000) {
          throw errorWith('Request too large. Nothing changed.', 'invalid_arguments', {
            changed: false,
            currentRevision: document?.revision ?? 0,
          });
        }
        if (call.id && seen.has(call.id)) {
          const prior = seen.get(call.id);
          ensure(prior.signature === signature, 'Conflicting tool call ID.');
          return prior.value;
        }
        let value;
        if (tool === 'values_read') {
          ensure(record(args) && Object.keys(args).length === 0, 'values_read takes no arguments.');
          const ctx = readContext();
          const targets = bindingTargets(ctx.scene, ctx.decoration, document.values);
          const unbound = unboundNames(ctx.scene, ctx.decoration, document.values);
          const invalid = targets
            .filter((target) => target.reason)
            .map((target) => ({
              name: target.name,
              ...(target.block ? { block: target.block } : {}),
              problem: target.reason,
            }));
          const curViewRev = Number.isInteger(ctx.scene?.revision) ? ctx.scene.revision : null;
          const vc = getVisualCheck(chat.id, chat.leaf || '', curViewRev, document.revision);
          value = {
            revision: document.revision,
            staged: changed,
            values: document.values,
            bindings: { decoration: ctx.decoration, view: ctx.view },
            targets,
            unbound,
            viewRevision: curViewRev,
            visibility: !vc ? 'unknown' : vc.hasIssues ? 'issues' : 'verified',
            ...(vc ? { visualCheck: vc } : {}),
            ...(invalid.length ? { invalid } : {}),
            ...(ctx.last ? { last: ctx.last } : {}),
          };
        } else {
          ensure(tool === 'values_set', 'Unknown values tool: ' + tool);
          document = patchDocument(document, args);
          changed = true;
          const names = Object.keys(args.set);
          const ctx = readContext();
          const targets = bindingTargets(ctx.scene, ctx.decoration, document.values)
            .filter((target) => names.includes(target.name));
          const unbound = names.filter((name) => !ctx.decoration.includes(name) && !ctx.view.includes(name));
          value = {
            ok: true,
            revision: document.revision,
            staged: true,
            appliesAfterReply: true,
            names,
            decoration: ctx.decoration.filter((name) => names.includes(name)),
            view: ctx.view.filter((name) => names.includes(name)),
            unbound,
            ...(unbound.length && {
              notice: 'No display uses the unbound names. Saving them alone changes no visible text. Bind them in a decoration or Live view first.',
            }),
            targets,
            visibility: 'unknown',
          };
        }
        recordCall({
          tool,
          status: 'ok',
          summary: tool === 'values_read' ? 'Read shared values' : 'Staged values revision ' + document.revision,
          at: Date.now(),
        });
        if (call.id) seen.set(call.id, { signature, value });
        return value;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code = error?.code || 'failed';
        recordCall({ tool, status: 'blocked', code, summary: 'Shared values rejected · ' + code, at: Date.now() });
        return {
          error: message,
          ...(error?.details || {
            code,
            changed: false,
            currentRevision: document?.revision ?? 0,
          }),
        };
      }
    }
    function commit() {
      if (!changed || !valid()) return false;
      run('INSERT OR REPLACE INTO display_values VALUES(?,?)', turn, JSON.stringify(document));
      return true;
    }
    return {
      valid,
      execute,
      commit,
      document: () => document,
      staged: () => changed,
    };
  }

  return { current, session, recordVisualCheck, getVisualCheck, clearVisualCheck };
}
