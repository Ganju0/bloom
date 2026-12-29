import { discover } from './inference.mjs';
import { storedJson } from './database.mjs';

export function createCatalogRefresh({
  all, connections, refreshes, lastAutoRefresh, fetcher, mergeThinking, liveThinkingJson,
  transaction, run, saveCatalog, changed,
}) {
  return async function refreshCatalog(p) {
    const minAgeMs = Number.isFinite(Number(p.minAgeMs)) ? Math.max(0, Number(p.minAgeMs)) : 8000;
    const targetId = typeof p.id === 'string' && p.id ? p.id : '';
    const targets = targetId ? [{ id: targetId }] : all('SELECT id FROM connections ORDER BY rowid');
    let refreshed = 0;
    let anyChanged = false;
    for (const { id } of targets) {
      if (refreshes.has(id)) continue;
      const now = Date.now();
      if (minAgeMs > 0 && now - (lastAutoRefresh.get(id) || 0) < minAgeMs) continue;
      // An earlier server may have taken seconds to respond. Use the address
      // and key saved now, even if the owner edited a queued API in that time.
      const [c] = all('SELECT * ' + connections + ' WHERE id=?', id);
      if (!c) continue;
      lastAutoRefresh.set(id, now);
      const engine = c.provider;
      const request = discover(fetcher, c, true);
      refreshes.set(c.id, request);
      try {
        const { models, limits, capabilities, thinkingLevels, router, runtime } = await request;
        if (refreshes.get(c.id) !== request) continue;
        refreshed++;
        const available = new Set(models);
        const retain = (raw) =>
          router === 'llama-swap' && raw
            ? Object.fromEntries(Object.entries(storedJson(raw)).filter(([id]) => available.has(id)))
            : {};
        const nextLimits = { ...retain(c.limits), ...limits };
        const nextRuntime = { ...(engine === 'auto' ? retain(c.runtime) : {}), ...runtime };
        const nextThinking = mergeThinking(liveThinkingJson(c.id), thinkingLevels, available, true);
        const nextModelsJson = JSON.stringify(models);
        const nextLimitsJson = Object.keys(nextLimits).length ? JSON.stringify(nextLimits) : null;
        const nextCapsJson = Object.keys(capabilities || {}).length ? JSON.stringify(capabilities) : null;
        const nextRouter = router || null;
        const nextRuntimeJson = Object.keys(nextRuntime).length ? JSON.stringify(nextRuntime) : null;
        const nextThinkingJson = Object.keys(nextThinking).length ? JSON.stringify(nextThinking) : null;
        const same =
          c.models === nextModelsJson &&
          (c.limits || null) === nextLimitsJson &&
          (c.capabilities || null) === nextCapsJson &&
          (c.router || null) === nextRouter &&
          (c.runtime || null) === nextRuntimeJson &&
          (c.thinking || null) === nextThinkingJson;
        if (!same) {
          transaction(() => {
            run('UPDATE connections SET models=? WHERE id=?', nextModelsJson, c.id);
            saveCatalog(c.id, nextLimits, capabilities, router, nextRuntime, nextThinking);
          });
          anyChanged = true;
        }
      } catch {
        // Offline or transient endpoint error — keep existing catalog intact.
      } finally {
        if (refreshes.get(c.id) === request) refreshes.delete(c.id);
      }
    }
    if (anyChanged) changed('', 'sync');
    return { refreshed, changed: anyChanged };
  };
}
