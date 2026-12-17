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

// Use the effective branch after exclusions, context edits and summaries.
// Imported patterns remain literal. Never execute a card's regular expressions.
export function cardLore(book, path, omissions) {
  const before = [], after = [];
  if (!Array.isArray(book?.entries)) return { before, after };
  const folded = new Map();
  let missed = 0;
  for (const [index, entry] of book.entries.entries()) {
    if (!entry || entry.enabled === false || !entry.content) continue;
    const { sensitive, whole, logic, before: first } = entryRules(entry);
    let source = 'Lore · always included';
    if (!entry.constant) {
      const depth = entry.extensions?.scan_depth ?? book.scan_depth;
      const count = Number.isInteger(depth) && depth >= 0 ? depth : 5;
      const start = Math.max(0, path.length - count);
      const matches = (key) => {
        const needle = sensitive ? key : key.toLowerCase();
        for (let i = path.length - 1; i >= start; i--) {
          if (!sensitive && !folded.has(i)) folded.set(i, path[i].content.toLowerCase());
          if (contains(sensitive ? path[i].content : folded.get(i), needle, whole)) return true;
        }
        return false;
      };
      const primary = keys(entry.keys).find(matches);
      if (!primary) {
        missed++;
        continue;
      }
      source = 'Lore · matched “' + primary + '”';
      const extra = entry.selective ? keys(entry.secondary_keys) : [];
      if (extra.length) {
        const hits = extra.filter(matches);
        const any = hits.length > 0;
        const all = hits.length === extra.length;
        if (![any, !all, !any, all][logic]) {
          omissions.push('Lore entry ' + (index + 1) + ' skipped · ' + secondaryRules[logic] +
            ' required for secondary keys (' + hits.length + '/' + extra.length + ' matched).');
          continue;
        }
        source += ' · ' + secondaryRules[logic] + (hits.length ? ' · ' + hits.join(', ') : '');
      }
    }
    const order = Number.isFinite(entry.insertion_order) ? entry.insertion_order : index;
    (first ? before : after).push({ order, source, text: entry.content });
  }
  if (missed)
    omissions.push('No keyword match in the scan range for ' + missed +
      ' lore ' + (missed === 1 ? 'entry.' : 'entries.'));
  const order = (a, b) => a.order - b.order;
  return { before: before.sort(order), after: after.sort(order) };
}
