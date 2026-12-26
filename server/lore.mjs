import { isPattern, patternMatcher } from './lore-pattern.mjs';
// Numeric extension values match SillyTavern's character book export.
export const secondaryRules = ['Match any', 'Not all match', 'Match none', 'Match all'];

export function entryRules(entry) {
  const ext = entry.extensions || {};
  return {
    before: ext.position === 0 || (ext.position == null && entry.position === 'before_char'),
    sensitive: !!(ext.case_sensitive ?? entry.case_sensitive),
    whole: !!(ext.match_whole_words ?? entry.whole_words),
    logic: Number.isInteger(ext.selectiveLogic) && secondaryRules[ext.selectiveLogic]
      ? ext.selectiveLogic : 0,
  };
}

const wordEnd = /[\p{L}\p{M}\p{N}_]$/u;
const wordStart = /^[\p{L}\p{M}\p{N}_]/u;
function contains(text, key, whole) {
  if (!whole) return text.includes(key);
  let index = text.indexOf(key);
  while (index !== -1) {
    const end = index + key.length;
    if (!wordEnd.test(text.slice(Math.max(0, index - 2), index)) &&
        !wordStart.test(text.slice(end, end + 2))) return true;
    index = text.indexOf(key, index + 1);
  }
  return false;
}

const keys = (list) => Array.isArray(list)
  ? list.filter((k) => typeof k === 'string' && k.trim())
  : [];

// Reuse the same roll in the browser's draft, server preview and actual send.
// Turn IDs differ on send, so seed it with dialogue text, never database IDs.
function hash(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

function match(entry, book, path, folded, extraText, prepare) {
  if (entry.constant) return { reason: 'always included' };
  const { sensitive, whole, logic } = entryRules(entry);
  const depth = entry.extensions?.scan_depth ?? book.scan_depth;
  const start = Math.max(0, path.length - (Number.isInteger(depth) && depth >= 0 ? depth : 5));
  const primaryKeys = keys(entry.keys);
  const extra = entry.selective ? keys(entry.secondary_keys) : [];
  const patterns = new Map();
  // Validate every active key before testing, including negative conditions.
  if (prepare) for (const key of [...primaryKeys, ...extra])
    if (isPattern(key)) patterns.set(key, prepare(key));
  const matches = key => {
    const test = patterns.get(key);
    if (test) {
      for (let i = path.length - 1; i >= start; i--) if (test(path[i].content)) return true;
      return !!extraText && test(extraText.raw);
    }
    const needle = sensitive ? key : key.toLowerCase();
    for (let i = path.length - 1; i >= start; i--) {
      if (!sensitive && !folded.has(i)) folded.set(i, path[i].content.toLowerCase());
      if (contains(sensitive ? path[i].content : folded.get(i), needle, whole)) return true;
    }
    return !!extraText && contains(sensitive ? extraText.raw : extraText.lower, needle, whole);
  };
  const primary = primaryKeys.find(matches);
  if (!primary) return {};
  let reason = 'matched “' + primary + '”';
  if (extra.length) {
    const hits = extra.filter(matches);
    const any = hits.length > 0;
    const all = hits.length === extra.length;
    if (![any, !all, !any, all][logic])
      return { skipped: secondaryRules[logic] + ' required for secondary keys (' +
        hits.length + '/' + extra.length + ' matched).' };
    reason += ' · ' + secondaryRules[logic] + (hits.length ? ' · ' + hits.join(', ') : '');
  }
  return { reason };
}

// Read only ancestors of this prompt. A trigger reply and the next user
// message together count as two. Context-only inserts and summaries do not age it.
function agesOnPath(timeline) {
  const ages = new Map();
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (!timeline[i].loreEvents) continue;
    for (const key of JSON.parse(timeline[i].loreEvents))
      if (!ages.has(key)) ages.set(key, timeline.length - i);
  }
  return ages;
}

function chooseGroups(candidates, claimed, seed, omissions) {
  const grouped = candidates.filter(c => c.groups.length);
  const weighted = new Set();
  for (const c of grouped)
    if (c.ext.group_weight != null) for (const name of c.groups) weighted.add(name);
  for (const c of grouped) {
    c.priority = c.sticky ? 2 : c.ext.group_override ? 1 : 0;
    c.weight = c.groups.some(g => weighted.has(g)) ? c.ext.group_weight ?? 100 : null;
    // Exponential races give each eligible entry weight / total weight.
    // A single rank also works for entries competing in multiple groups.
    c.rank = 0;
    if (!c.priority && c.weight != null) {
      const u = (hash(c.index + ':' + seed) + 1) / 4294967297;
      c.rank = c.weight ? -Math.log(u) / c.weight : Infinity;
    }
  }
  grouped.sort((a,b) => b.priority - a.priority || a.rank - b.rank);
  for (const c of grouped) {
    const taken = c.groups.find(g => claimed.has(g));
    if (taken || c.rank === Infinity) {
      c.rejected = true;
      const reason = taken ? 'group “' + taken + '” chose ' + claimed.get(taken) : 'group weight is zero';
      omissions.push(c.label + ' skipped · ' + reason + '.');
      continue;
    }
    for (const name of c.groups) claimed.set(name, c.label);
    c.reason += ' · group ' + c.groups.join(', ') + (c.priority ? ' · priority' :
      c.weight != null ? ' · weight ' + c.weight : ' · first match');
  }
}

export function activeLore(cardBook, books, path, omissions, render, timeline = path) {
  const slots = { before: [], after: [], noteTop: [], noteBottom: [], history: [] };
  const folded = new Map();
  const starts = [];
  const ages = agesOnPath(timeline);
  const prepare = patternMatcher();
  const seed = hash(path.at(-1)?.content || '');
  for (const book of [cardBook, ...(books || [])]) {
    if (!Array.isArray(book?.entries)) continue;
    const standalone = book !== cardBook;
    const prefix = standalone ? 'Lore · ' + book.name : 'Lore';
    const pending = new Map();
    const claimed = new Map();
    let budget = standalone && book.token_budget > 0 ? book.token_budget : Infinity;
    for (const [index, entry] of book.entries.entries()) {
      if (!entry || entry.enabled === false || !entry.content) continue;
      const order = Number.isFinite(entry.insertion_order) ? entry.insertion_order : index;
      pending.set(index, { index, entry, order });
    }
    const sorted = [...pending.values()].sort((a,b) => a.order - b.order);
    /** @type {{raw: string, lower: string} | undefined} */
    let extraText;
    for (let pass = 0; pass < 4; pass++) {
      const added = [], candidates = [];
      for (const { index, entry, order } of sorted) {
        if (!pending.has(index)) continue;
        const ext = standalone ? entry.extensions || {} : {};
        const label = standalone ? prefix + ' · ' + (entry.name || '#' + (index+1)) : prefix;
        const age = standalone ? ages.get(entry.timingKey) : undefined;
        const duration = ext.sticky || 0;
        const sticky = age <= duration;
        const cooldown = duration + (ext.cooldown || 0);
        if (timeline.length < ext.delay || (!sticky && age <= cooldown)) {
          const left = cooldown - age + 1;
          const wait = timeline.length < ext.delay ? 'delay until message ' + ext.delay
            : 'cooldown · ' + left + (left === 1 ? ' message left' : ' messages left');
          omissions.push(label + ' skipped · ' + wait + '.');
          pending.delete(index);
          continue;
        }
        if (!sticky && ((pass && ext.exclude_recursion) || (!pass && ext.delay_until_recursion))) continue;
        let result;
        try {
          result = sticky ? { reason: 'sticky · message ' + age + ' of ' + duration }
            : match(entry, book, path, folded, extraText, ext.bloom_patterns ? prepare : null);
        } catch (error) {
          if (!error.message.startsWith('Pattern · ')) throw error;
          omissions.push(label + ' skipped · ' + error.message + '.');
          pending.delete(index);
          continue;
        }
        if (!result.reason) {
          pending.get(index).skipped = result.skipped;
          continue;
        }
        pending.delete(index);
        const position = ext.position ?? (entryRules(entry).before ? 0 : 1);
        const slot = ['before','after','noteTop','noteBottom','history'][position];
        const text = render(entry.content);
        const cost = Math.ceil(text.length / 3) + (position === 4 ? 6 : 1);
        let skip;
        if (!slot || !Object.hasOwn(slots,slot)) skip = 'unsupported placement';
        else if (!sticky && ext.useProbability !== false && ext.probability != null &&
                 hash((seed % 100) + ':' + label + ':' + index) % 100 >= ext.probability)
          skip = 'probability ' + ext.probability + '%';
        else if (!ext.ignore_budget && cost > budget) skip = 'book token budget reached';
        if (skip) {
          omissions.push(label + ' skipped · ' + skip + '.');
          continue;
        }
        const groups = String(ext.group || '').split(',').map(g => g.trim()).filter(Boolean);
        candidates.push({entry, index, order, label, groups, ext, sticky, slot, text, cost, reason:result.reason, rejected:false});
      }
      chooseGroups(candidates, claimed, book.name + ':' + timeline.length + ':' + seed, omissions);
      for (const {entry, order, label, ext, sticky, slot, text, cost, reason, rejected} of candidates) {
        if (rejected) continue;
        if (!ext.ignore_budget && cost > budget) {
          omissions.push(label + ' skipped · book token budget reached.');
          continue;
        }
        if (!ext.ignore_budget) budget -= cost;
        if (standalone && !sticky && entry.timingKey) starts.push(entry.timingKey);
        const source = label + ' · ' + reason + (pass ? ' · linked entry' : '');
        slots[slot].push({ order, source, text, depth: ext.depth ?? 4,
          role: ['system','user','assistant'][ext.role] || 'system' });
        if (!ext.prevent_recursion) added.push(text);
      }
      if (!standalone || !book.recursive_scanning || !added.length || !pending.size) break;
      const raw = [extraText?.raw || '', ...added].join('\n');
      extraText = { raw, lower: raw.toLowerCase() };
    }
    let missed = 0;
    for (const {index, skipped} of pending.values()) {
      if (skipped) omissions.push(prefix + ' entry ' + (index + 1) + ' skipped · ' + skipped);
      else missed++;
    }
    if (missed) omissions.push((standalone ? book.name + ' · ' : '') +
      'No keyword match in the scan range for ' + missed + ' lore ' + (missed === 1 ? 'entry.' : 'entries.'));
  }
  for (const items of Object.values(slots)) items.sort((a,b) => a.order - b.order);
  return { ...slots, starts };
}
