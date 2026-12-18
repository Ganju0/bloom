// Slash keys use a small regular language. Never pass imported text to RegExp.
// Compile to a graph, then visit a state at most once per input position.
export const isPattern = key => key.startsWith('/') && key.lastIndexOf('/') > 0;
const classes = { d: /\d/, s: /\s/, w: /\w/ };
const word = c => c != null && /\w/.test(c);
const fail = message => { throw Error('Pattern · ' + message); };

function compile(key, budget) {
  if (key.length > 256) fail('use at most 256 characters');
  const end = key.lastIndexOf('/');
  const flags = key.slice(end + 1);
  if (!/^(?:i?u?|ui)$/.test(flags)) fail('only i and u flags are supported');
  const fold = flags.includes('i') ? c => c.toLowerCase() : c => c;
  const chars = [...key.slice(1, end)];
  let i = 0;
  const peek = () => chars[i];
  const take = () => chars[i++] ?? fail('incomplete expression');
  const accept = c => peek() === c && !!take();

  function literal() {
    if (!accept('\\')) return fold(take());
    const c = take();
    const set = Object.hasOwn(classes, c.toLowerCase()) && classes[c.toLowerCase()];
    if (set) return x => set.test(x) === (c === c.toLowerCase());
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c === 'r') return '\r';
    if (/[a-z0-9]/i.test(c)) fail('unsupported escape or backreference');
    return fold(c);
  }
  const predicate = x => typeof x === 'string' ? c => fold(c) === x : x;
  function characterClass() {
    const invert = accept('^');
    const tests = [];
    while (!accept(']')) {
      const a = literal();
      if (peek() === '-' && chars[i+1] !== ']') {
        i++;
        const b = literal();
        if (typeof a !== 'string' || typeof b !== 'string' || a > b) fail('invalid range');
        tests.push(c => a <= fold(c) && fold(c) <= b);
      } else tests.push(predicate(a));
    }
    if (!tests.length) fail('empty character class');
    return c => {
      // Charge for each possible test as well as the state itself.
      budget.remaining -= tests.length;
      if (budget.remaining < 0) fail('scan limit reached, reduce scan depth or simplify keys');
      return tests.some(test => test(c)) !== invert;
    };
  }

  // Each parser returns a function linking its fragment to the following state.
  function atom() {
    if (accept('(')) {
      if (accept('?') && !accept(':')) fail('lookarounds and special groups are unsupported');
      const group = expression();
      if (!accept(')')) fail('missing )');
      return group;
    }
    if (accept('^')) return next => ({ assert: (prev) => prev == null, next });
    if (accept('$')) return next => ({ assert: (_, c) => c == null, next });
    if (peek() === '\\' && chars[i+1] === 'b') {
      i += 2;
      return next => ({ assert: (prev,c) => word(prev) !== word(c), next });
    }
    if ('*+?{}'.includes(peek())) fail('unexpected or unsupported quantifier');
    const test = accept('.') ? c => !/[\n\r\u2028\u2029]/.test(c)
      : accept('[') ? characterClass() : predicate(literal());
    return next => ({ test, next });
  }
  function sequence() {
    const parts = [];
    while (peek() && peek() !== '|' && peek() !== ')') {
      const part = atom();
      if (accept('?')) parts.push(next => ({ split: [part(next),next] }));
      else if (peek() === '*' || peek() === '+') {
        const optional = take() === '*';
        parts.push(next => {
          const loop = { split: [] };
          const start = part(loop);
          loop.split.push(start,next);
          return optional ? loop : start;
        });
      } else parts.push(part);
    }
    if (!parts.length) fail('empty expression');
    return next => parts.reduceRight((tail,part) => part(tail), next);
  }
  function expression() {
    const choices = [sequence()];
    while (accept('|')) choices.push(sequence());
    return choices.length === 1 ? choices[0] : next => ({ split: choices.map(part => part(next)) });
  }
  const start = expression()({ done: true });
  if (i !== chars.length) fail('unexpected )');
  return text => {
    let prev;
    let active = new Set(), next = new Set();
    function step(c) {
      active.add(start);
      for (const state of active) {
        if (--budget.remaining < 0) fail('scan limit reached, reduce scan depth or simplify keys');
        if (state.done) return true;
        if (state.split) for (const s of state.split) active.add(s);
        else if (state.assert) {
          if (state.assert(prev,c)) active.add(state.next);
        } else if (c != null && state.test(c)) next.add(state.next);
      }
      active.clear();
      const old = active;
      active = next;
      next = old;
      prev = c;
      return false;
    }
    for (const c of text) if (step(c)) return true;
    return step(undefined);
  };
}

// One budget per prompt across all books, keys and recursive passes.
export function patternMatcher() {
  const cache = new Map();
  const budget = { remaining: 1000000 };
  return key => {
    if (!cache.has(key)) {
      if (cache.size >= 512) fail('at most 512 different patterns per prompt');
      try {
        cache.set(key, compile(key, budget));
      } catch (error) {
        cache.set(key, error);
      }
    }
    const result = cache.get(key);
    if (result instanceof Error) throw result;
    return result;
  };
}

export function patternWarning(keys) {
  const prepare = patternMatcher();
  try {
    for (const key of keys) if (isPattern(key)) prepare(key);
  } catch (error) {
    return error.message;
  }
}
