import crypto from 'node:crypto';

export const eventRulesSchema = `
CREATE TABLE IF NOT EXISTS event_rules(
  id TEXT PRIMARY KEY,
  room TEXT,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  trigger TEXT NOT NULL,
  pattern TEXT NOT NULL,
  condition_json TEXT NOT NULL,
  effect TEXT NOT NULL,
  effect_json TEXT NOT NULL,
  cooldown_ms INTEGER NOT NULL,
  max_replies INTEGER NOT NULL,
  call_budget INTEGER NOT NULL,
  calls_used INTEGER NOT NULL,
  replies_used INTEGER NOT NULL,
  paused INTEGER NOT NULL,
  last_triggered_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS event_rules_room ON event_rules(room, paused);
CREATE TABLE IF NOT EXISTS event_rule_runs(
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES event_rules(id) ON DELETE CASCADE,
  room TEXT,
  chat TEXT,
  trigger_type TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT NOT NULL,
  model_calls INTEGER NOT NULL,
  output_json TEXT,
  at INTEGER NOT NULL,
  event_id TEXT
);
CREATE INDEX IF NOT EXISTS event_rule_runs_rule ON event_rule_runs(rule_id, at);
`;

const VALID_TRIGGERS = new Set(['phrase_match', 'timer', 'app_event']);
const VALID_EFFECTS = new Set(['add_note', 'queue_notice']);
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_BUDGET = 1000;
const MAX_RUNS_RETURNED = 100;

function ensure(value, message) {
  if (!value) throw new Error(message);
  return value;
}

function clampInt(value, fallback, min, max, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}.`);
  }
  return n;
}

function cleanText(value, max, label, required = false) {
  const s = String(value ?? '').trim();
  if (required && !s) throw new Error(`${label} is required.`);
  if (s.length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return s;
}

function normalizeCondition(trigger, raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  if (trigger === 'phrase_match') {
    return {
      caseSensitive: Boolean(src.caseSensitive),
      minLength: clampInt(src.minLength, 0, 0, 10000, 'Minimum message length'),
    };
  }
  if (trigger === 'timer') {
    const dueAt = src.dueAt != null ? Number(src.dueAt) : null;
    const intervalMs = src.intervalMs != null ? Number(src.intervalMs) : null;
    if (dueAt !== null && (!Number.isFinite(dueAt) || dueAt < 0)) {
      throw new Error('Timer dueAt must be a valid timestamp.');
    }
    if (intervalMs !== null && (!Number.isFinite(intervalMs) || intervalMs < 1000 || intervalMs > 30 * 86400000)) {
      throw new Error('Timer intervalMs must be between 1000 ms and 30 days.');
    }
    ensure(dueAt !== null || intervalMs !== null, 'Timer rules require dueAt or intervalMs.');
    ensure(!(dueAt !== null && intervalMs !== null), 'Timer rules must specify either dueAt or intervalMs, not both.');
    return { dueAt, intervalMs };
  }
  // app_event
  return {
    appName: src.appName ? cleanText(src.appName, 80, 'App name') : null,
    key: src.key ? cleanText(src.key, 80, 'Condition key') : null,
    equals: src.equals !== undefined ? src.equals : undefined,
  };
}

function normalizeEffectConfig(effect, raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  if (effect === 'add_note') {
    return {
      title: cleanText(src.title || 'Rule note', 160, 'Note title', true),
      body: cleanText(src.body, 4000, 'Note body', true),
    };
  }
  return {
    notice: cleanText(src.notice, 600, 'Notice text', true),
  };
}

function buildDisclosure(row, condition, effectConfig) {
  let startsBy = '';
  if (row.trigger === 'phrase_match') {
    startsBy = `Phrase "${row.pattern}" in chat${condition.caseSensitive ? ' (case-sensitive)' : ''}`;
  } else if (row.trigger === 'timer') {
    startsBy = condition.intervalMs
      ? `Timer every ${Math.round(condition.intervalMs / 1000)}s (${row.pattern})`
      : `Timed reminder at ${new Date(condition.dueAt).toISOString()} (${row.pattern})`;
  } else {
    const appPart = condition.appName ? `${condition.appName}: ` : '';
    const condPart = condition.key ? ` when ${condition.key} == ${JSON.stringify(condition.equals)}` : '';
    startsBy = `App event ${appPart}${row.pattern}${condPart}`;
  }
  const canChange =
    row.effect === 'add_note'
      ? `Creates or updates room note "${effectConfig.title}"`
      : `Queues local owner notice "${effectConfig.notice.slice(0, 60)}"`;
  return {
    startsBy,
    leavesBloom: 'None — evaluated locally inside Bloom with zero model calls',
    canChange,
  };
}

function parseRuleRow(row) {
  const condition = JSON.parse(row.condition_json || '{}');
  const effectConfig = JSON.parse(row.effect_json || '{}');
  return {
    id: row.id,
    room: row.room ?? null,
    name: row.name,
    author: row.author,
    trigger: row.trigger,
    pattern: row.pattern,
    condition,
    effect: row.effect,
    effectConfig,
    cooldownMs: row.cooldown_ms,
    maxReplies: row.max_replies,
    callBudget: row.call_budget,
    callsUsed: row.calls_used,
    repliesUsed: row.replies_used,
    paused: Boolean(row.paused),
    lastTriggeredAt: row.last_triggered_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    disclosure: buildDisclosure(row, condition, effectConfig),
  };
}

function parseRunRow(row) {
  return {
    id: row.id,
    ruleId: row.rule_id,
    room: row.room ?? null,
    chat: row.chat ?? null,
    triggerType: row.trigger_type,
    status: row.status,
    reason: row.reason,
    modelCalls: row.model_calls,
    output: row.output_json ? JSON.parse(row.output_json) : null,
    at: row.at,
    eventId: row.event_id ?? null,
  };
}

export function createEventRules({ one, all, run, transaction, onAddNote }) {
  // Existing databases predate event IDs. Add the column before indexing it.
  transaction(() => {
    if (!one("SELECT 1 FROM pragma_table_info('event_rule_runs') WHERE name='event_id'"))
      run('ALTER TABLE event_rule_runs ADD COLUMN event_id TEXT');
    run("CREATE UNIQUE INDEX IF NOT EXISTS event_rule_runs_dedupe ON event_rule_runs(rule_id,event_id) WHERE event_id IS NOT NULL AND status='executed'");
  });

  function list(room = undefined) {
    const rows =
      room === undefined
        ? all('SELECT * FROM event_rules ORDER BY created_at DESC')
        : all('SELECT * FROM event_rules WHERE room IS NULL OR room=? ORDER BY created_at DESC', room);
    return rows.map(parseRuleRow);
  }

  function listRuns(ruleId = undefined, limit = MAX_RUNS_RETURNED) {
    const cap = Math.max(1, Math.min(MAX_RUNS_RETURNED, Number(limit) || MAX_RUNS_RETURNED));
    const rows = ruleId
      ? all('SELECT * FROM event_rule_runs WHERE rule_id=? ORDER BY at DESC LIMIT ?', ruleId, cap)
      : all('SELECT * FROM event_rule_runs ORDER BY at DESC LIMIT ?', cap);
    return rows.map(parseRunRow);
  }

  function get(id) {
    const row = one('SELECT * FROM event_rules WHERE id=?', id);
    return row ? parseRuleRow(row) : null;
  }

  function create(input = {}) {
    const name = cleanText(input.name, 120, 'Rule name', true);
    const author = cleanText(input.author || 'owner', 80, 'Rule author', true);
    const trigger = String(input.trigger || '');
    ensure(VALID_TRIGGERS.has(trigger), 'Unsupported trigger type. Use phrase_match, timer, or app_event.');
    const pattern = cleanText(input.pattern, 200, 'Trigger pattern', true);
    const effect = String(input.effect || '');
    ensure(VALID_EFFECTS.has(effect), 'Unsupported effect type. Use add_note or queue_notice.');
    const condition = normalizeCondition(trigger, input.condition);
    const effectConfig = normalizeEffectConfig(effect, input.effectConfig);
    const cooldownMs = clampInt(input.cooldownMs, 0, 0, MAX_COOLDOWN_MS, 'Cooldown');
    const maxReplies = clampInt(input.maxReplies, 5, 0, MAX_BUDGET, 'Max replies');
    const callBudget = clampInt(input.callBudget, 10, 0, MAX_BUDGET, 'Call budget');
    const room = input.room ? String(input.room) : null;
    ensure(!(trigger === 'timer' && effect === 'add_note' && !room), 'Timer add_note rules require a target room.');
    const paused = input.paused ? 1 : 0;
    const now = Date.now();
    const id = 'er_' + crypto.randomUUID().slice(0, 12);
    run(
      `INSERT INTO event_rules(
        id, room, name, author, trigger, pattern, condition_json, effect, effect_json,
        cooldown_ms, max_replies, call_budget, calls_used, replies_used, paused,
        last_triggered_at, created_at, updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,NULL,?,?)`,
      id,
      room,
      name,
      author,
      trigger,
      pattern,
      JSON.stringify(condition),
      effect,
      JSON.stringify(effectConfig),
      cooldownMs,
      maxReplies,
      callBudget,
      paused,
      now,
      now,
    );
    return get(id);
  }

  function update(id, patch = {}) {
    const existing = ensure(get(id), 'Event rule not found.');
    const name = patch.name !== undefined ? cleanText(patch.name, 120, 'Rule name', true) : existing.name;
    const trigger = patch.trigger !== undefined ? String(patch.trigger) : existing.trigger;
    ensure(VALID_TRIGGERS.has(trigger), 'Unsupported trigger type.');
    const pattern = patch.pattern !== undefined ? cleanText(patch.pattern, 200, 'Trigger pattern', true) : existing.pattern;
    const effect = patch.effect !== undefined ? String(patch.effect) : existing.effect;
    ensure(VALID_EFFECTS.has(effect), 'Unsupported effect type.');
    ensure(!(trigger === 'timer' && effect === 'add_note' && !existing.room), 'Timer add_note rules require a target room.');
    const condition =
      patch.condition !== undefined || patch.trigger !== undefined
        ? normalizeCondition(trigger, patch.condition ?? existing.condition)
        : existing.condition;
    const effectConfig =
      patch.effectConfig !== undefined || patch.effect !== undefined
        ? normalizeEffectConfig(effect, patch.effectConfig ?? existing.effectConfig)
        : existing.effectConfig;
    const cooldownMs =
      patch.cooldownMs !== undefined
        ? clampInt(patch.cooldownMs, existing.cooldownMs, 0, MAX_COOLDOWN_MS, 'Cooldown')
        : existing.cooldownMs;
    const maxReplies =
      patch.maxReplies !== undefined
        ? clampInt(patch.maxReplies, existing.maxReplies, 0, MAX_BUDGET, 'Max replies')
        : existing.maxReplies;
    const callBudget =
      patch.callBudget !== undefined
        ? clampInt(patch.callBudget, existing.callBudget, 0, MAX_BUDGET, 'Call budget')
        : existing.callBudget;
    const paused = patch.paused !== undefined ? (patch.paused ? 1 : 0) : existing.paused ? 1 : 0;
    const now = Date.now();
    run(
      `UPDATE event_rules
       SET name=?, trigger=?, pattern=?, condition_json=?, effect=?, effect_json=?,
           cooldown_ms=?, max_replies=?, call_budget=?, paused=?, updated_at=?
       WHERE id=?`,
      name,
      trigger,
      pattern,
      JSON.stringify(condition),
      effect,
      JSON.stringify(effectConfig),
      cooldownMs,
      maxReplies,
      callBudget,
      paused,
      now,
      id,
    );
    return get(id);
  }

  function setPaused(id, paused) {
    ensure(get(id), 'Event rule not found.');
    run('UPDATE event_rules SET paused=?, updated_at=? WHERE id=?', paused ? 1 : 0, Date.now(), id);
    return get(id);
  }

  function resetBudget(id) {
    ensure(get(id), 'Event rule not found.');
    run(
      'UPDATE event_rules SET calls_used=0, replies_used=0, last_triggered_at=NULL, updated_at=? WHERE id=?',
      Date.now(),
      id,
    );
    return get(id);
  }

  function remove(id) {
    const existing = ensure(get(id), 'Event rule not found.');
    run('DELETE FROM event_rules WHERE id=?', id);
    return { deleted: existing.id };
  }

  function matchesTrigger(rule, event) {
    if (rule.trigger !== event.trigger) return { hit: false, reason: 'Different trigger type' };
    if (rule.trigger === 'phrase_match') {
      const text = String(event.text ?? '');
      if (rule.condition.minLength && text.length < rule.condition.minLength) {
        return { hit: false, reason: `Message shorter than ${rule.condition.minLength} characters` };
      }
      const haystack = rule.condition.caseSensitive ? text : text.toLowerCase();
      const needle = rule.condition.caseSensitive ? rule.pattern : rule.pattern.toLowerCase();
      return haystack.includes(needle)
        ? { hit: true, reason: `Matched phrase "${rule.pattern}"` }
        : { hit: false, reason: `Phrase "${rule.pattern}" not present` };
    }
    if (rule.trigger === 'timer') {
      const now = Number(event.now ?? Date.now());
      if (rule.condition.intervalMs != null) {
        if (rule.lastTriggeredAt == null || now - rule.lastTriggeredAt >= rule.condition.intervalMs) {
          return { hit: true, reason: `Timer interval (${rule.condition.intervalMs} ms) elapsed` };
        }
        return { hit: false, reason: 'Timer interval not yet elapsed' };
      }
      if (rule.condition.dueAt != null) {
        if (rule.lastTriggeredAt != null) {
          return { hit: false, reason: 'One-shot timer already fired' };
        }
        return now >= rule.condition.dueAt
          ? { hit: true, reason: 'Timer due time reached' }
          : { hit: false, reason: 'Timer not yet due' };
      }
      return { hit: false, reason: 'Timer schedule unset' };
    }
    // app_event
    if (String(event.eventName ?? '') !== rule.pattern) {
      return { hit: false, reason: `Event name did not match "${rule.pattern}"` };
    }
    if (rule.condition.appName && String(event.appName ?? '') !== rule.condition.appName) {
      return { hit: false, reason: `App name did not match "${rule.condition.appName}"` };
    }
    if (rule.condition.key) {
      const payload = event.payload && typeof event.payload === 'object' ? event.payload : {};
      if (payload[rule.condition.key] !== rule.condition.equals) {
        return {
          hit: false,
          reason: `Payload ${rule.condition.key} did not equal ${JSON.stringify(rule.condition.equals)}`,
        };
      }
    }
    return { hit: true, reason: `Matched app event "${rule.pattern}"` };
  }

  function recordRun(rule, event, status, reason, output, at) {
    const runId = 'err_' + crypto.randomUUID().slice(0, 12);
    const eventId = event.eventId ? String(event.eventId).slice(0, 160) : null;
    run(
      `INSERT INTO event_rule_runs(id, rule_id, room, chat, trigger_type, status, reason, model_calls, output_json, at, event_id)
       VALUES(?,?,?,?,?,?,?,0,?,?,?)`,
      runId,
      rule.id,
      event.room ?? rule.room ?? null,
      event.chat ?? null,
      event.trigger,
      status,
      reason,
      output ? JSON.stringify(output) : null,
      at,
      eventId,
    );
    return {
      id: runId,
      ruleId: rule.id,
      ruleName: rule.name,
      status,
      reason,
      modelCalls: 0,
      output,
      at,
      eventId,
    };
  }

  function fire(event = {}, scheduledRule) {
    const trigger = String(event.trigger || '');
    ensure(VALID_TRIGGERS.has(trigger), 'Unsupported trigger type.');
    const now = Number(event.now ?? Date.now());
    const room = event.room ?? null;
    const candidates = scheduledRule ? [scheduledRule] : list(room ?? undefined).filter(
      (r) => r.trigger === trigger && (r.room === null || r.room === room),
    );
    const eventId = event.eventId ? String(event.eventId).slice(0, 160) : null;
    const matched = [];
    const skipped = [];

    for (const rule of candidates) {
      if (rule.paused) {
        skipped.push(recordRun(rule, event, 'skipped', 'Rule is paused', null, now));
        continue;
      }
      if (
        eventId &&
        one("SELECT 1 FROM event_rule_runs WHERE rule_id=? AND event_id=? AND status='executed'", rule.id, eventId)
      ) {
        skipped.push(recordRun(rule, event, 'skipped', 'Duplicate event already processed', null, now));
        continue;
      }
      const check = matchesTrigger(rule, { ...event, now });
      if (!check.hit) {
        skipped.push({
          ruleId: rule.id,
          ruleName: rule.name,
          status: 'not_matched',
          reason: check.reason,
          modelCalls: 0,
        });
        continue;
      }
      if (rule.cooldownMs > 0 && rule.lastTriggeredAt != null && now - rule.lastTriggeredAt < rule.cooldownMs) {
        const remainingMs = rule.cooldownMs - (now - rule.lastTriggeredAt);
        skipped.push(
          recordRun(rule, event, 'skipped', `Cooldown active (${remainingMs} ms remaining)`, null, now),
        );
        continue;
      }
      if (rule.callBudget > 0 && rule.callsUsed >= rule.callBudget) {
        skipped.push(
          recordRun(rule, event, 'skipped', `Call budget exhausted (${rule.callsUsed}/${rule.callBudget})`, null, now),
        );
        continue;
      }
      if (rule.effect === 'queue_notice' && rule.maxReplies > 0 && rule.repliesUsed >= rule.maxReplies) {
        skipped.push(
          recordRun(rule, event, 'skipped', `Reply limit reached (${rule.repliesUsed}/${rule.maxReplies})`, null, now),
        );
        continue;
      }

      let output = null;
      if (rule.effect === 'add_note') {
        const targetRoom = room ?? rule.room;
        if (!targetRoom) {
          skipped.push(recordRun(rule, event, 'skipped', 'No room available for add_note effect', null, now));
          continue;
        }
        const note = onAddNote({
          room: targetRoom,
          title: rule.effectConfig.title,
          body: rule.effectConfig.body,
        });
        output = { effect: 'add_note', noteId: note.id, title: note.title };
      } else {
        output = { effect: 'queue_notice', notice: rule.effectConfig.notice };
      }

      const nextCalls = rule.callsUsed + 1;
      const nextReplies = rule.effect === 'queue_notice' ? rule.repliesUsed + 1 : rule.repliesUsed;
      run(
        'UPDATE event_rules SET calls_used=?, replies_used=?, last_triggered_at=?, updated_at=? WHERE id=?',
        nextCalls,
        nextReplies,
        now,
        now,
        rule.id,
      );
      matched.push(recordRun(rule, event, 'executed', check.reason, output, now));
    }


    return { matched, skipped, modelCalls: 0 };
  }

  function tickTimers(now = Date.now()) {
    const ts = Number(now ?? Date.now());
    const timerRules = all("SELECT * FROM event_rules WHERE trigger='timer' AND paused=0 ORDER BY created_at DESC").map(
      parseRuleRow,
    );
    const matched = [];
    const skipped = [];
    for (const rule of timerRules) {
      // A scheduled tick belongs to one rule. Avoid repeatedly logging an
      // exhausted budget every 15 seconds until the owner resets it.
      if (rule.callBudget && rule.callsUsed >= rule.callBudget) continue;
      if (rule.effect === 'add_note' && !rule.room) continue;
      if (rule.effect === 'queue_notice' && rule.maxReplies && rule.repliesUsed >= rule.maxReplies) continue;
      if (rule.condition.intervalMs != null && ts - (rule.lastTriggeredAt ?? rule.createdAt) < rule.condition.intervalMs) continue;
      if (rule.lastTriggeredAt != null && ts - rule.lastTriggeredAt < rule.cooldownMs) continue;
      const check = matchesTrigger(rule, { trigger: 'timer', now: ts });
      if (!check.hit) continue;
      const slot =
        rule.condition.intervalMs != null
          ? `slot:${Math.floor(ts / rule.condition.intervalMs)}`
          : `due:${rule.condition.dueAt}`;
      const res = fire({
        trigger: 'timer',
        room: rule.room,
        now: ts,
        eventId: `timer:${rule.id}:${slot}`,
      }, rule);
      matched.push(...res.matched);
      skipped.push(...res.skipped);
    }
    return { matched, skipped, modelCalls: 0 };
  }

  return {
    list, listRuns, get, create, update, setPaused, resetBudget, remove,
    fire: event => transaction(() => fire(event)),
    onSend: event => fire(event), // Part of the chat commit in core.
    tickTimers: now => transaction(() => tickTimers(now)),
  };
}
