import { setTimeout as sleep } from 'node:timers/promises';
import { llamaSwapBase, sanitizeSwapError } from './llamaswap.mjs';

function raceAbort(promise, signal) {
  if (!signal) return promise;
  const abortedError = () =>
    signal.reason instanceof Error
      ? signal.reason
      : Object.assign(new Error(String(signal.reason || 'Aborted')), { name: 'AbortError' });
  if (signal.aborted) return Promise.reject(abortedError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortedError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function request(fetcher, conn, path, signal) {
  return raceAbort(
    fetcher(llamaSwapBase(conn.url) + path, {
      headers: conn.key ? { Authorization: 'Bearer ' + conn.key } : {},
      redirect: 'error',
      signal,
    }),
    signal,
  );
}

async function running(fetcher, conn, signal) {
  const reqSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const res = await request(fetcher, conn, '/running', reqSignal);
  if (!res.ok) throw Error('llama-swap status returned HTTP ' + res.status);
  const data = await raceAbort(res.json(), reqSignal);
  if (!Array.isArray(data.running)) throw Error('Missing llama-swap status.');
  return new Map(data.running.map((m) => [m.model, m.state || 'ready']));
}

// Only reorder this submission. Earlier runs retain their job IDs and positions.
// Keep unrelated APIs in selection order, even for identically named models.
export async function orderQueue(fetcher, profiles, routers) {
  const states = new Map();
  await Promise.all([...routers].map(async ([id, conn]) => {
    try {
      states.set(id, await running(fetcher, conn, AbortSignal.timeout(4500)));
    } catch {
      // Recheck before loading. Discovery failure is not evidence of readiness.
    }
  }));
  const groups = new Map();
  for (const profile of profiles) {
    const { connection, model } = profile;
    const key = routers.has(connection) ? JSON.stringify([connection, model]) : profile;
    if (!groups.has(key)) groups.set(key, {
      ready: states.get(connection)?.get(model) === 'ready',
      items: [],
    });
    const { items } = groups.get(key);
    if (profile.preset) items.push(profile);
    else items.unshift(profile);
  }
  return [...groups.values()].sort((a, b) => Number(b.ready) - Number(a.ready)).flatMap(g => g.items);
}

// A warm-up GET can fail at the upstream root even though the process became
// ready. Check the router after it settles. Never retry a completion POST.
export async function awaitBase(fetcher, conn, model, signal, { poll = 500, timeout = 600000 } = {}) {
  if (!model || model === '.' || model === '..') throw Error('Invalid llama-swap model.');
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  let attempts = 0, statusErrors = 0, reason = '', settling = 0;
  try {
    while (true) {
      deadline.throwIfAborted();
      let state;
      try {
        state = (await running(fetcher, conn, deadline)).get(model);
        statusErrors = 0;
      } catch (err) {
        if (++statusErrors >= 3) throw err;
        await sleep(poll, undefined, { signal: deadline });
        continue;
      }
      if (state === 'ready') return;
      if (state === 'starting' || state === 'loading' || state === 'stopping' || settling > 0) {
        if (settling > 0) settling--;
        await sleep(poll, undefined, { signal: deadline });
        continue;
      }
      if (attempts >= 2) throw Error(reason || 'Process did not become ready.');
      attempts++;
      try {
        const res = await request(fetcher, conn, '/upstream/' + encodeURIComponent(model) + '/?_=' + Date.now(), deadline);
        if (res.ok) {
          await res.body?.cancel();
          reason = '';
        } else {
          reason = sanitizeSwapError(await raceAbort(res.text(), deadline)) || 'HTTP ' + res.status;
          if ([401, 403].includes(res.status)) attempts = 2;
        }
      } catch (err) {
        reason = sanitizeSwapError(err.message);
      }
      settling = 3;
    }
  } catch (err) {
    signal.throwIfAborted();
    const message = deadline.aborted ? 'Timed out waiting for readiness.' : sanitizeSwapError(err.message);
    throw Error('Could not load ' + model + '. ' + message + ' Check llama-swap logs.');
  }
}

// One owner per endpoint during tests or local inference. A chat offers all
// its remaining profiles for that endpoint, but holds just one at a time.
// This lets [A,B,C] and [A,C,B] share loads without coupling their histories.
export function createModelQueue() {
  const lanes = new Map();
  let sequence = 0;

  function dispatch(key, lane) {
    if (lane.active) return;
    if (!lane.waiters.length) {
      lanes.delete(key);
      return;
    }
    // Reuse the last preset first, then the same base. Once that model
    // is exhausted, the oldest submission picks the next one.
    let next, chosen, best = Infinity;
    for (const waiter of lane.waiters) {
      for (const entry of waiter.choices) {
        const { model, preset } = entry.resolved.profile;
        const rank = model !== lane.last?.model ? 3 :
          preset === lane.last.preset ? 0 : !preset ? 1 : 2;
        if (rank < best || (rank === best && waiter.order < next.order)) {
          next = waiter;
          chosen = entry;
          best = rank;
        }
      }
    }
    lane.waiters.splice(lane.waiters.indexOf(next), 1);
    next.signal.removeEventListener('abort', next.cancel);
    next.grant(chosen);
  }

  function acquire(choices, signal, order, shared = false) {
    const { conn } = choices[0].resolved;
    const key = conn.url;
    let lane = lanes.get(key);
    if (!lane) {
      lane = { active: 0, waiters: [] };
      lanes.set(key, lane);
    }
    const slot = {
      release() {
        if (--lane.active) return;
        // Let the finishing chat offer its next profile before choosing.
        if (lane.waiters.length) queueMicrotask(() => dispatch(key, lane));
        else lanes.delete(key);
      },
    };
    function grant(entry) {
      lane.active++;
      lane.shared = shared;
      lane.last = entry.resolved.profile;
      slot.entry = entry;
    }
    // Preserve concurrent ordinary requests to non-swapping APIs.
    if (!lane.waiters.length && (!lane.active || (lane.shared && shared))) {
      grant(choices[0]);
      return slot;
    }
    slot.ready = new Promise(resolve => {
      const waiter = {
        choices, signal, order,
        grant(entry) { grant(entry); resolve(); },
        cancel() {
          lane.waiters.splice(lane.waiters.indexOf(waiter), 1);
          resolve();
        },
      };
      lane.waiters.push(waiter);
      signal.addEventListener('abort', waiter.cancel, { once: true });
    });
    return slot;
  }
  return { acquire, ticket: () => ++sequence };
}
