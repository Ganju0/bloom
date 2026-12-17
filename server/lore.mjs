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
function roll(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return (h >>> 0) % 100;
}

function match(entry, book, path, folded, extraText) {
  if (entry.constant) return { reason: 'always included' };
  const { sensitive, whole, logic } = entryRules(entry);
  const depth = entry.extensions?.scan_depth ?? book.scan_depth;
  const start = Math.max(0, path.length - (Number.isInteger(depth) && depth >= 0 ? depth : 5));
  const matches = key => {
    const needle = sensitive ? key : key.toLowerCase();
    for (let i = path.length - 1; i >= start; i--) {
      if (!sensitive && !folded.has(i)) folded.set(i, path[i].content.toLowerCase());
      if (contains(sensitive ? path[i].content : folded.get(i), needle, whole)) return true;
    }
    return !!extraText && contains(sensitive ? extraText.raw : extraText.lower, needle, whole);
  };
  const primary = keys(entry.keys).find(matches);
  if (!primary) return {};
  let reason = 'matched “' + primary + '”';
  const extra = entry.selective ? keys(entry.secondary_keys) : [];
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

// Card books keep their established behavior. Standalone books can opt into
// bounded extra scans of accepted content. Untrusted keys are always literal.
export function activeLore(cardBook, books, path, omissions, render) {
  const slots = { before: [], after: [], noteTop: [], noteBottom: [], history: [] };
  const folded = new Map();
  const seed = roll(path.at(-1)?.content || '');
  for (const book of [cardBook, ...(books || [])]) {
    if (!Array.isArray(book?.entries)) continue;
    const standalone = book !== cardBook;
    const prefix = standalone ? 'Lore · ' + book.name : 'Lore';
    const pending = new Map();
    const groups = new Set();
    let budget = standalone && book.token_budget > 0 ? book.token_budget : Infinity;
    for (const [index, entry] of book.entries.entries()) {
      if (!entry || entry.enabled === false || !entry.content) continue;
      const order = Number.isFinite(entry.insertion_order) ? entry.insertion_order : index;
      pending.set(index, { index, entry, order });
    }
    const sorted = [...pending.values()].sort((a,b) => a.order - b.order);
    let extraText;
    for (let pass = 0; pass < 4; pass++) {
      const added = [];
      for (const { index, entry, order } of sorted) {
        if (!pending.has(index)) continue;
        const ext = standalone ? entry.extensions || {} : {};
        if ((pass && ext.exclude_recursion) || (!pass && ext.delay_until_recursion)) continue;
        const result = match(entry, book, path, folded, extraText);
        if (!result.reason) {
          pending.get(index).skipped = result.skipped;
          continue;
        }
        pending.delete(index);
        const label = standalone ? prefix + ' · ' + (entry.name || '#' + (index+1)) : prefix;
        const position = ext.position ?? (entryRules(entry).before ? 0 : 1);
        const slot = ['before','after','noteTop','noteBottom','history'][position];
        const text = render(entry.content);
        const cost = Math.ceil(text.length / 3) + (position === 4 ? 6 : 1);
        const group = String(ext.group || '').trim();
        let skip;
        if (!slot || !Object.hasOwn(slots,slot)) skip = 'unsupported placement';
        else if (group && groups.has(group)) skip = 'another entry in group “' + group + '” matched first';
        else if (ext.useProbability !== false && ext.probability != null &&
                 roll(seed + ':' + label + ':' + index) >= ext.probability)
          skip = 'probability ' + ext.probability + '%';
        else if (!ext.ignore_budget && cost > budget) skip = 'book token budget reached';
        if (skip) {
          omissions.push(label + ' skipped · ' + skip + '.');
          continue;
        }
        if (!ext.ignore_budget) budget -= cost;
        if (group) groups.add(group);
        const source = label + ' · ' + result.reason + (pass ? ' · linked entry' : '');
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
  return slots;
}
