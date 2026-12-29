// @ts-check
import { createHash } from 'node:crypto';

export class RepetitionError extends Error {
  constructor(kind) {
    super(kind === 'tools'
      ? 'Stopped a tool loop. The same actions kept returning identical results. Check what ran before retrying.'
      : 'Stopped a repeating ' + kind + ' loop. Try regenerating or changing the prompt.');
  }
}

// Only inspect generated text. A match must span at least 2,048 characters
// and six exact cycles. Sample by character count, independent of SSE batches.
const stride = 128, maxPeriod = 2048, copies = 6;
function repeats(tail) {
  if (tail.length < 2048) return false;
  const anchor = tail.slice(-64);
  let end = tail.length - anchor.length;
  // A shorter match inside the passage can obscure its actual period.
  for (let n = 0; n < 6; n++) {
    end = tail.lastIndexOf(anchor, end - 1);
    const period = tail.length - anchor.length - end;
    if (end < 0 || period > maxPeriod) return false;
    const length = Math.max(period * copies, period === 1 ? 8192 : 2048);
    if (length > tail.length) return false;
    if (tail.slice(-length, -period) === tail.slice(period - length)) return true;
  }
  return false;
}

export function outputGuard() {
  let tail = '', pending = '';
  return fragment => {
    let at = 0;
    while (at < fragment.length) {
      const part = fragment.slice(at, at + stride - pending.length);
      at += part.length;
      pending += part;
      if (pending.length < stride) break;
      tail = (tail + pending).slice(-maxPeriod * copies);
      pending = '';
      if (repeats(tail)) return at;
    }
    return 0;
  };
}

export function guardOutput(onChunk) {
  const answer = outputGuard(), thinking = outputGuard();
  return (text, reasoning, usage, model) => {
    const stopAnswer = answer(text);
    const stopThinking = thinking(reasoning);
    onChunk(stopAnswer ? text.slice(0, stopAnswer) : text,
      stopThinking ? reasoning.slice(0, stopThinking) : reasoning, usage, model);
    if (stopAnswer || stopThinking) throw new RepetitionError(stopAnswer ? 'reply' : 'thinking');
  };
}

// Track only fingerprints in this run. Ignore provider call IDs, shell
// timings and spill paths. New parameters or changing results count as progress.
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function resultKey(name, result) {
  if (name === 'pi_bash' || name === 'bash') {
    const { wall_time_seconds, full_output_path, ...rest } = result || {};
    if (full_output_path && typeof rest.output === 'string')
      rest.output = rest.output.replaceAll(full_output_path, '[spill file]');
    return digest(rest);
  }
  return digest(result);
}

export function toolGuard() {
  const history = [];
  return {
    blocked(name, args) {
      if (history.length < 3) return false;
      const key = digest([name, args]);
      for (let period = 1; period <= 4 && period <= history.length; period++) {
        if (history.at(-period).key !== key) continue;
        const errors = history.slice(-period).every(item => item.failed);
        // Ten identical successful actions are legal, including in one batch.
        const length = errors ? 3 * period : Math.max(10, 3 * period);
        if (history.length < length) continue;
        let i = 1;
        for (; i <= length - period; i++) {
          const a = history.at(-i), b = history.at(-i - period);
          if (a.key !== b.key || a.result !== b.result || a.failed !== b.failed) break;
        }
        if (i > length - period) return true;
      }
      return false;
    },
    record(name, args, result, failed = false) {
      history.push({ key: digest([name, args]), result: resultKey(name, result), failed });
      if (history.length > 12) history.shift();
    },
  };
}
