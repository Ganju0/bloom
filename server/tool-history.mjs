// @ts-check
import { createHash } from 'node:crypto';

export const fingerprint = text => createHash('sha256').update(text).digest('hex');

// Don't persist credentials, endpoints, or working paths in the lookup key.
export function destination(conn, profile, scope) {
  return fingerprint(JSON.stringify([conn.id, conn.url, conn.provider, profile.model, profile.preset, scope]));
}

export function replayReasoning(conn, profile, engine) {
  return (engine === 'vllm' || conn.router === 'llama-swap') &&
    profile.params?.chat_template_kwargs?.enable_thinking !== false &&
    profile.params?.reasoning_effort !== 'none';
}

export function contextLimit(conn, profile) {
  const limits = JSON.parse(conn.limits || '{}');
  const reported = Object.hasOwn(limits, profile.model) ? limits[profile.model] : undefined;
  return Math.min(profile.context || Infinity, reported || Infinity);
}

// Validate complete pairs. A revoked action invalidates the entire exchange
// since later calls can repeat data from earlier results.
export function toolExchange(messages, allowed) {
  if (messages.length < 3 || messages.at(-1)?.role !== 'assistant' || messages.at(-1).tool_calls) return;
  for (let i = 0; i < messages.length - 1; i++) {
    const assistant = messages[i];
    if (assistant.role !== 'assistant' || !assistant.tool_calls?.length) return;
    for (const call of assistant.tool_calls) {
      const result = messages[++i];
      if (!call.id || !allowed(call.function.name) || result?.role !== 'tool' || result.tool_call_id !== call.id) return;
    }
  }
  return messages;
}

// A stop can arrive between calls in one parallel batch. Keep only the
// returned prefix, never the arguments of an action that may still be running.
export function stoppedExchange(messages) {
  const completed = [];
  for (let i = 0; i < messages.length;) {
    const step = messages[i++];
    if (!step.tool_calls?.length) break;
    const results = [];
    for (const call of step.tool_calls) {
      const result = messages[i];
      if (result?.role !== 'tool' || !call.id || result.tool_call_id !== call.id) break;
      results.push(result);
      i++;
    }
    if (results.length) completed.push(
      { ...step, tool_calls: step.tool_calls.slice(0, results.length) }, ...results,
    );
    if (results.length !== step.tool_calls.length) break;
  }
  if (!completed.length) return;
  return [...completed, { role: 'assistant',
    content: '[Reply stopped. Only the preceding tool results were received. Check current state before resuming or repeating an action.]' }];
}

const cost = message => 6 + Math.ceil(JSON.stringify(message).length / 3);
const total = messages => messages.reduce((n, m) => n + cost(m), 0);

// Use the existing window selector. Once it reaches the latest Pi reply,
// leave space for that result before including more old, unpinned dialogue.
// A manual dialogue budget still applies to both visible and private input.
export function characterHistory(one, chat, conn, profile, tools, grants = {}) {
  const key = destination(conn, profile, chat);
  const enabled = new Set(tools?.map(t => t.function.name));
  const cache = new Map();
  function lookup(turn, text) {
    if (!turn || typeof text !== 'string') return;
    if (!cache.has(turn)) {
      const row = one('SELECT data FROM turn_replay WHERE turn=? AND destination=? AND fingerprint=?',
        turn, key, fingerprint(text));
      const saved = row && JSON.parse(row.data);
      // Older Pi-only records are plain message arrays. Extra permissions
      // belong to the specific exchange, not to every reply in this chat.
      const valid = saved?.grants && Object.entries(saved.grants).every(([name, revision]) =>
        revision && revision === grants[name]);
      cache.set(turn, Array.isArray(saved) ? saved : valid ? saved.messages : undefined);
    }
    return cache.get(turn);
  }
  function allowance(turn, text) {
    const saved = lookup(turn, text);
    if (!saved || !toolExchange(saved, name => enabled.has(name))) return 0;
    return Math.min(Math.floor(profile.context / 4), total(saved) + 256);
  }
  function encode(messages, piAllowed) {
    const required = {};
    let hasPi = false;
    const exchange = toolExchange(messages, name => {
      if (!enabled.has(name)) return false;
      if (name.startsWith('pi_')) {
        hasPi = true;
        return piAllowed(name);
      }
      // Scoped tools must still have the same grant, even if a narrower
      // selection would expose a tool with the same name. Never keep live
      // app selections or Canvas snapshots as durable Pi history.
      const family = name.split('_', 1)[0];
      if (Object.hasOwn(grants, family) && grants[family]) {
        required[family] = grants[family];
        return true;
      }
      return family === 'memory' || family === 'desktop' || family === 'view' || family === 'values';
    });
    if (!exchange || !hasPi) return;
    return JSON.stringify(Object.keys(required).length ? { grants: required, messages: exchange } : exchange);
  }
  return { key, lookup, allowance, encode };
}

function withoutReasoning(message) {
  if (!message.reasoning) return message;
  const copy = { ...message };
  delete copy.reasoning;
  return copy;
}

// Work only on copies. Never turn an omitted result into a success.
function fit(messages, budget, reasoning, protectLast = false) {
  const out = reasoning ? messages.slice() : messages.map(withoutReasoning);
  let tokens = total(out);
  if (tokens <= budget) return { messages: out, tokens, reduced: !reasoning && messages.some(m => m.reasoning) };
  const latest = out.findLastIndex(m => m.tool_calls);
  for (let i = 0; i < out.length && tokens > budget; i++) {
    const item = out[i];
    let smaller;
    if (item.reasoning) smaller = withoutReasoning(item);
    else if (i < latest && item.role === 'tool' && item.content.length > 160) {
      smaller = { ...item, content: '{"omitted":"Earlier tool output omitted to fit context. Check again if needed."}' };
    }
    if (smaller) {
      tokens -= cost(item) - cost(smaller);
      out[i] = smaller;
    }
  }
  // A rejected write can contain more source than the entire window. Keep
  // the actual receipt and call ID, replacing the large arguments as a unit.
  for (let i = 0; i < out.length && tokens > budget; i++) {
    const item = out[i];
    if (!item.tool_calls?.some(c => c.function.arguments.length > 2048)) continue;
    const tool_calls = item.tool_calls.map(call => call.function.arguments.length <= 2048 ? call : {
      ...call, function: { ...call.function, arguments: '{"omitted":"Previous arguments omitted for length."}' },
    });
    out[i] = { ...item, tool_calls };
    tokens -= cost(item) - cost(out[i]);
  }
  // A long earlier run may not fit even after shortening all its large
  // results. Drop whole old rounds before sacrificing the newest receipt.
  // Never remove a call or its result from the ongoing exchange.
  if (!protectLast) {
    let first = 0;
    for (let i = 1; i <= latest && tokens > budget; i++) {
      if (!out[i].tool_calls) continue;
      tokens -= total(out.slice(first, i));
      first = i;
    }
    if (first) out.splice(0, first);
    for (let i = 0; i < out.length && tokens > budget; i++) {
      if (out[i].role !== 'tool' || out[i].content.length <= 160) continue;
      const smaller = { ...out[i], content: '{"omitted":"Earlier tool output omitted to fit context. Check again if needed."}' };
      tokens += cost(smaller) - cost(out[i]);
      out[i] = smaller;
    }
  }
  return { messages: out, tokens, reduced: true };
}

// The ordinary branch/recap selector runs first. Only expand messages it
// retained. Recompute on every model pass so live tool results take priority.
export function fitHistory({ messages, start, lookup, tools, baseTokens, limit, reserve, reasoning, dialogue = Infinity }) {
  const budget = limit - Math.max(1, reserve || 0) - baseTokens;
  const current = fit(messages.slice(start), budget, true, true);
  const visible = messages.slice(0, start);
  const enabled = new Set(tools?.map(t => t.function.name));
  // Leave working room for another action even with automatic reply length.
  const headroom = Math.min(8192, Math.floor(limit * 0.1), Math.max(0, Math.floor((budget - current.tokens) / 4)));
  let spare = Math.min(dialogue, budget - current.tokens - headroom);
  let extra = 0, calls = 0, reduced = current.reduced;
  if (lookup && enabled.size) {
    for (let i = visible.length - 1; i >= 0; i--) {
      const item = visible[i];
      if (item.role !== 'assistant') continue;
      const saved = lookup(i, item);
      if (!saved || !toolExchange(saved, name => enabled.has(name))) continue;
      const original = Math.ceil(item.content.length / 3) + 6;
      const next = fit(saved, spare + original, reasoning);
      const delta = next.tokens - original;
      reduced ||= next.reduced;
      if (delta > spare) break;
      visible[i] = next.messages;
      calls += next.messages.filter(m => m.role === 'tool').length;
      extra += delta;
      spare -= delta;
    }
  }
  return {
    messages: visible.flat().concat(current.messages),
    fallbackMessages: calls ? messages.slice(0, start).concat(current.messages) : undefined,
    input: baseTokens + current.tokens + extra, extra, calls, reduced,
    overflow: current.tokens > budget,
  };
}

// Pi has its own transcript. Keep its instructions, current user input and
// working messages. If needed, drop old complete exchanges on the wire only.
export function fitPiHistory(messages, tools, historyLength, lookup, profile, reasoning) {
  const system = messages[0]?.role === 'system' ? 1 : 0;
  const start = system + historyLength + 1;
  const limit = profile.context;
  const reserve = profile.reserve || 0;
  const budget = limit - Math.max(1, reserve);
  const base = messages.slice(0, start);
  const fixed = Math.ceil(JSON.stringify(tools).length / 3) + 10;
  let baseTokens = total(base) + fixed;
  let skip = 0;
  // First give the active exchange a chance to shed superseded results.
  const current = fit(messages.slice(start), budget - baseTokens, true, true);
  while (baseTokens + current.tokens > budget && skip < historyLength) {
    do {
      baseTokens -= cost(base[system + skip++]);
    } while (skip < historyLength && base[system + skip].role !== 'user');
  }
  if (skip) messages = messages.slice(0, system).concat(messages.slice(system + skip));
  return fitHistory({
    messages, start: start - skip, baseTokens, limit, reserve, tools, reasoning,
    lookup: lookup && (i => lookup(i + skip - system)),
  });
}
