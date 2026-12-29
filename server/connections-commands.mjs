// @ts-check
import { provider } from './providers.mjs';
import { randomUUID as uid } from 'node:crypto';
import { clean, ensure } from './validation.mjs';
import { endpoint, discover, probeThinkingLevels } from './inference.mjs';

export function connectionsCommands({
  fetcher, transaction, run, saveCatalog, one, connections, probes, bumpThinkingEpoch, refreshes,
  mergeThinking, liveThinkingJson, thinkingEpochs, saveThinking, all, publish,
}) {
  // Store the settings before contacting the API. A different address or key
  // may expose a completely different set of models under the same connection ID.
  function saveConnection(p, type) {
    const previous = type === 'editConnection'
      ? ensure(one('SELECT * ' + connections + ' WHERE id=?', p.id), 'Connection missing.')
      : null;
    const id = previous?.id ?? uid();
    const engine = p.provider ?? previous?.provider ?? 'compatible';
    if (engine !== 'auto') provider(engine);
    const name = clean(p.name, 100);
    const url = endpoint(p.url);
    const key = p.clearKey ? '' : (typeof p.key === 'string' && p.key) || previous?.key || '';
    const sameSource = previous && previous.url === url && previous.key === key;
    transaction(() => {
      if (previous) {
        run('UPDATE connections SET name=?, url=?, key=?, models=? WHERE id=?',
          name, url, key, sameSource ? previous.models : '[]', id);
        if (!sameSource || previous.provider !== engine)
          saveCatalog(id, {}, {}, sameSource ? undefined : null, {}, {});
      } else {
        run('INSERT INTO connections VALUES(?,?,?,?,?)', id, name, url, key, '[]');
      }
      run('INSERT OR REPLACE INTO connection_providers VALUES(?,?)', id, engine);
    });
    if (previous) bumpThinkingEpoch(id);
    return refreshCatalog({ id, chat: p.chat }, 'save');
  }

  function setProvider(p) {
    if (p.provider !== 'auto') provider(p.provider);
    const c = ensure(one('SELECT id,provider ' + connections + ' WHERE id=?', p.id), 'Connection missing.');
    refreshes.delete(c.id);
    if ((c.provider ?? 'custom') !== p.provider) {
      probes.delete(c.id);
      bumpThinkingEpoch(c.id);
      transaction(() => {
        run('INSERT OR REPLACE INTO connection_providers VALUES(?,?)', c.id, p.provider);
        saveCatalog(c.id, {}, {}, undefined, {}, {});
      });
    }
    return p.provider === 'auto' ? refreshCatalog(p, 'save') : publish(p);
  }

  async function refreshCatalog(p, type) {
    const c = ensure(one('SELECT * ' + connections + ' WHERE id=?', p.id), 'Connection missing.');
    // Only the newest discovery for this connection can replace its catalog.
    probes.delete(c.id);
    const request = discover(fetcher, c, true, type === 'save' ? 2500 : undefined);
    refreshes.set(c.id, request);
    try {
      let catalog;
      try {
        catalog = await request;
      } catch (error) {
        if (refreshes.get(c.id) !== request) return {};
        if (type !== 'save') throw error;
        const modelWarning = error?.status === 401 || error?.status === 403
          ? 'API access denied. Check the API key.'
          : 'Couldn’t load models. Check the address or refresh models when the server is ready.';
        return publish(p, { connection: c.id, provider: c.provider, modelCount: JSON.parse(c.models).length, modelWarning });
      }
      if (refreshes.get(c.id) !== request) return {};
      const { models, limits, capabilities, thinkingLevels, router, runtime } = catalog;
      transaction(() => {
        const available = new Set(models);
        const retain = (raw) => router === 'llama-swap' && raw
          ? Object.fromEntries(Object.entries(JSON.parse(raw)).filter(([id]) => available.has(id)))
          : {};
        const retained = c.provider === 'auto' ? retain(c.runtime) : {};
        const nextThinking = mergeThinking(liveThinkingJson(c.id), thinkingLevels, available, true);
        run('UPDATE connections SET models=? WHERE id=?', JSON.stringify(models), c.id);
        saveCatalog(c.id, { ...retain(c.limits), ...limits }, capabilities, router,
          { ...retained, ...runtime }, nextThinking);
      });
      return publish(p, {
        connection: c.id, model: models[0], provider: c.provider ?? 'custom', modelCount: models.length,
      });
    } finally {
      if (refreshes.get(c.id) === request) refreshes.delete(c.id);
    }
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
    connect: saveConnection,
    editConnection: saveConnection,
    refresh: refreshCatalog,
    provider: setProvider,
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
