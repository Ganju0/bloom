// @ts-check
import { provider } from './providers.mjs';
import { randomUUID as uid } from 'node:crypto';
import { clean, ensure } from './validation.mjs';
import { endpoint, discover, probeThinkingLevels } from './inference.mjs';

export function connectionsCommands({
  fetcher, transaction, run, saveCatalog, one, connections, probes, bumpThinkingEpoch, refreshes,
  mergeThinking, liveThinkingJson, thinkingEpochs, saveThinking, all, publish,
}) {
  async function refreshCatalog(p, type) {
    let result = {};
    if (type === 'provider' && p.provider !== 'auto') {
      provider(p.provider);
      ensure(one('SELECT id FROM connections WHERE id=?', p.id), 'Connection missing.');
      const before =
        one('SELECT provider FROM connection_providers WHERE id=?', p.id)?.provider ?? 'custom';
      refreshes.delete(p.id);
      if (before !== p.provider) {
        probes.delete(p.id);
        bumpThinkingEpoch(p.id);
        transaction(() => {
          run('INSERT OR REPLACE INTO connection_providers VALUES(?,?)', p.id, p.provider);
          saveCatalog(p.id, {}, {}, undefined, {}, {});
        });
      }
    } else {
      const c = ensure(one('SELECT * ' + connections + ' WHERE id=?', p.id), 'Connection missing.');
      // Only the newest discovery for this connection can replace its catalog.
      const engine = type === 'provider' ? 'auto' : c.provider;
      probes.delete(c.id);
      if (type === 'provider') bumpThinkingEpoch(c.id);
      const request = discover(fetcher, { ...c, provider: engine }, true);
      refreshes.set(c.id, request);
      try {
        const { models, limits, capabilities, thinkingLevels, router, runtime } = await request;
        if (refreshes.get(c.id) !== request) return {};
        transaction(() => {
          if (type === 'provider')
            run('INSERT OR REPLACE INTO connection_providers VALUES(?,?)', c.id, engine);
          const available = new Set(models);
          const retain = (raw) => router === 'llama-swap' && raw
            ? Object.fromEntries(Object.entries(JSON.parse(raw)).filter(([id]) => available.has(id)))
            : {};
          const retained = engine === 'auto' ? retain(c.runtime) : {};
          const nextThinking = mergeThinking(liveThinkingJson(c.id), thinkingLevels, available, type !== 'provider');
          run('UPDATE connections SET models=? WHERE id=?', JSON.stringify(models), c.id);
          saveCatalog(c.id, { ...retain(c.limits), ...limits }, capabilities, router,
            { ...retained, ...runtime }, nextThinking);
        });
        result = {
          connection: c.id,
          model: models[0],
          provider: engine ?? 'custom',
          modelCount: models.length,
        };
      } finally {
        if (refreshes.get(c.id) === request) refreshes.delete(c.id);
      }
    }
    return publish(p, result);
  }

  function updateFavorites(p, type) {
    // An explicit unstar wins over an older device's one-time local import.
    const importing = type === 'importModelFavorites';
    const refs = importing ? p.refs : [p.ref];
    ensure(Array.isArray(refs) && refs.length <= 10000, 'Choose a model list.');
    ensure(importing || typeof p.starred === 'boolean', 'Choose a favorite state.');
    const known = new Set(all('SELECT id,models FROM connections').flatMap((c) =>
      JSON.parse(c.models).map((m) => c.id + ':' + m)));
    for (const { id } of all('SELECT id FROM custom_models')) known.add('custom:' + id);
    transaction(() => {
      for (const ref of new Set(refs)) {
        if (importing && !known.has(ref)) continue;
        ensure(known.has(ref), 'This model is no longer available.');
        if (importing) run('INSERT OR IGNORE INTO model_favorites VALUES(?,1)', ref);
        else run('INSERT OR REPLACE INTO model_favorites VALUES(?,?)', ref, Number(p.starred));
      }
    });
    return publish(p);
  }
  return {
    async connect(p) {
      let result = {};
      const engine = p.provider ?? 'compatible';
      if (engine !== 'auto') provider(engine);
      const c = { id: uid(), name: clean(p.name, 100), url: endpoint(p.url), key: p.key || '' };
      const { models, limits, capabilities, thinkingLevels, router, runtime } = await discover(fetcher, { ...c, provider: engine });
      transaction(() => {
        run(
          'INSERT INTO connections VALUES(?,?,?,?,?)',
          c.id,
          c.name,
          c.url,
          c.key,
          JSON.stringify(models),
        );
        run('INSERT INTO connection_providers VALUES(?,?)', c.id, engine);
        saveCatalog(c.id, limits, capabilities, router, runtime, thinkingLevels);
      });
      result = { connection: c.id, model: models[0], provider: engine, modelCount: models.length };
      return publish(p, result);
    },
    async editConnection(p) {
      let result = {};
      const existing = ensure(one('SELECT * ' + connections + ' WHERE id=?', p.id), 'Connection missing.');
      const engine = p.provider ?? existing.provider ?? 'compatible';
      if (engine !== 'auto') provider(engine);
      const nextName = clean(p.name, 100);
      const nextUrl = endpoint(p.url);
      const nextKey = p.clearKey ? '' : (typeof p.key === 'string' && p.key !== '' ? p.key : existing.key || '');
      const updated = { id: existing.id, name: nextName, url: nextUrl, key: nextKey, provider: engine };
      probes.delete(existing.id);
      bumpThinkingEpoch(existing.id);
      const request = discover(fetcher, updated, true);
      refreshes.set(existing.id, request);
      try {
        const { models, limits, capabilities, thinkingLevels, router, runtime } = await request;
        if (refreshes.get(existing.id) !== request) return {};
        const keepProbed = existing.url === updated.url && (existing.provider ?? 'compatible') === engine;
        const nextThinking = mergeThinking(liveThinkingJson(existing.id), thinkingLevels, new Set(models), keepProbed);
        transaction(() => {
          run(
            'UPDATE connections SET name=?, url=?, key=?, models=? WHERE id=?',
            updated.name,
            updated.url,
            updated.key,
            JSON.stringify(models),
            existing.id,
          );
          run('INSERT OR REPLACE INTO connection_providers VALUES(?,?)', existing.id, engine);
          saveCatalog(existing.id, limits, capabilities, router, runtime, nextThinking);
        });
        result = { connection: existing.id, model: models[0], provider: engine, modelCount: models.length };
      } finally {
        if (refreshes.get(existing.id) === request) refreshes.delete(existing.id);
      }
      return publish(p, result);
    },
    refresh: refreshCatalog,
    provider: refreshCatalog,
    async probeThinkingLevels(p) {
      let result = {};
      const c = ensure(one('SELECT * ' + connections + ' WHERE id=?', p.connection), 'Connection missing.');
      const modelId = clean(p.model, 240);
      const modelList = JSON.parse(c.models || '[]');
      ensure(modelList.includes(modelId), 'Model is not on this connection.');
      const epoch = thinkingEpochs.get(c.id) || 0;
      const probed = await probeThinkingLevels(fetcher, c, modelId);
      transaction(() => {
        if ((thinkingEpochs.get(c.id) || 0) !== epoch) return;
        const liveConn = one('SELECT * ' + connections + ' WHERE id=?', c.id);
        if (!liveConn || liveConn.url !== c.url || liveConn.provider !== c.provider) return;
        const liveModels = JSON.parse(liveConn.models || '[]');
        if (!liveModels.includes(modelId)) return;
        const fresh = liveThinkingJson(c.id);
        const current = fresh ? JSON.parse(fresh) : {};
        saveThinking(c.id, { ...current, [modelId]: probed });
      });
      result = { connection: c.id, model: modelId, ...probed };
      return publish(p, result);
    },
    disconnect(p) {
      probes.delete(p.id);
      refreshes.delete(p.id);
      bumpThinkingEpoch(p.id);
      run('DELETE FROM connections WHERE id=?', p.id);
      return publish(p);
    },
    modelFavorite: updateFavorites,
    importModelFavorites: updateFavorites,
    saveCustomModel(p) {
      let result = {};
      const name = clean(p.name, 100);
      ensure(p.connection && one('SELECT id FROM connections WHERE id=?', p.connection), 'Choose a valid API connection.');
      const baseModel = clean(p.model, 240);
      const tuningJson = JSON.stringify(p.tuning && typeof p.tuning === 'object' ? p.tuning : {});
      ensure(tuningJson.length <= 65536, 'Custom model settings are too large.');
      const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : uid();
      const previous = one('SELECT updated FROM custom_models WHERE id=?', id);
      ensure(!p.id || previous, 'This custom model was deleted on another device.');
      ensure(!previous || p.expectedUpdated === previous.updated,
        'This preset changed on another screen. Reopen it before saving.');
      const updated = Math.max(Date.now(), (previous?.updated ?? 0) + 1);
      run(
        `INSERT INTO custom_models(id,name,connection,model,tuning,updated) VALUES(?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,connection=excluded.connection,model=excluded.model,tuning=excluded.tuning,updated=excluded.updated`,
        id,
        name,
        p.connection,
        baseModel,
        tuningJson,
        updated,
      );
      result = {
        customModel: {
          id,
          name,
          connection: p.connection,
          model: baseModel,
          tuning: JSON.parse(tuningJson),
          updated,
        },
      };
      return publish(p, result);
    },
    deleteCustomModel(p) {
      let result = {};
      const previous = one('SELECT updated FROM custom_models WHERE id=?', p.id);
      ensure(!previous || previous.updated === p.expectedUpdated,
        'This preset changed on another screen. Reopen it before deleting.');
      const res = run('DELETE FROM custom_models WHERE id=?', p.id);
      ensure(res.changes > 0, 'Custom model not found.');
      run('DELETE FROM model_favorites WHERE ref=?', 'custom:' + p.id);
      result = { deleted: p.id };
      return publish(p, result);
    },
  };
}
