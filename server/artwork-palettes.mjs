import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';

function sample(bytes) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./artwork-worker.mjs', import.meta.url), { workerData: bytes, execArgv: [] });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => resolve(null));
  });
}

// Key by the actual artwork so edits, scope changes and undo need no invalidation.
export function artworkPalettes(decode = sample) {
  const cache = new Map();
  let running = 0;
  const queue = [];
  function read(bytes) {
    if (!bytes?.length || bytes.length > 32 * 1024 * 1024) return Promise.resolve(null);
    const key = createHash('sha256').update(bytes).digest('hex');
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    // A bulk import can defer extra work until the corresponding room is opened.
    if (queue.length >= 4) return Promise.resolve(null);
    const result = new Promise(resolve => {
      const start = () => {
        running++;
        decode(bytes).catch(() => null).then(resolve).finally(() => {
          running--;
          queue.shift()?.();
        });
      };
      if (running < 2) start();
      else queue.push(start);
    });
    cache.set(key, result);
    if (cache.size > 256) cache.delete(cache.keys().next().value);
    return result;
  }
  return read;
}
