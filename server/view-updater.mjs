// @ts-check
import { ensure } from './validation.mjs';
import { randomUUID as uid } from 'node:crypto';
import { saveMetrics } from './metrics.mjs';
import { awaitBase } from './swap-queue.mjs';
import { modelProvider, parameters } from './providers.mjs';
import { complete } from './inference.mjs';

// View refreshes never assemble dialogue, create a turn or take chat tool grants.
export function createViewUpdater({
  resolveModel, getChat, checkBranchVersion, views, checkConnection, transaction, run, modelQueue,
  live, changed, finishJob, shutdown, fetcher, probe, modelCatalog, installedApps,
}) {
  return function updateView(chat, input) {
    const {connection, model, provider} = input;
    const selection = {connection, model, provider, reserve: 1024};
    const {conn, profile, supported} = resolveModel(selection, 'view');
    ensure(!supported || supported.includes('tools'), 'Choose a model that supports tools.');
    function recheck() {
      const current = getChat(chat.id);
      checkBranchVersion(current, input);
      views.helperTarget(current, input);
      return checkConnection(conn, model);
    }
    checkBranchVersion(chat, input);
    const {messages, tools, commit} = views.helper(chat, input);
    const estimate = Math.ceil(JSON.stringify({messages, tools}).length / 3);
    const job = uid();
    transaction(() => {
      run("INSERT INTO jobs VALUES(?,?,NULL,'view',?,'running',NULL,?)", job, chat.id, model, Date.now());
      run('INSERT INTO job_models VALUES(?,?,NULL)', job, conn.id);
    });
    const controller = new AbortController();
    const {signal} = controller;
    const slot = modelQueue.acquire([{resolved:{conn, profile}}], signal, modelQueue.ticket(),
      conn.router !== 'llama-swap');
    const task = {controller, job, waitingForSlot: !!slot.ready, view: true, mode: 'helper', model: profile.model || '', startedAt: Date.now()};
    live.set(chat.id, task);
    changed(chat.id);
    task.done = (async () => {
      let started, usage;
      let error = 'Live view unchanged. Check the model and try again.';
      function finish(status, message = null) {
        saveMetrics(run, job, conn.name, null, usage, started ? Date.now()-started : 0, null, started ? estimate : null, null);
        finishJob(job, status, message, signal.reason === shutdown);
      }
      try {
        if (slot.ready) {
          await slot.ready;
          signal.throwIfAborted();
          task.waitingForSlot = false;
          changed(chat.id);
        }
        if (conn.router === 'llama-swap') {
          recheck();
          await awaitBase(fetcher, conn, model, signal);
          signal.throwIfAborted();
          await probe(conn.id, model);
          signal.throwIfAborted();
        }
        const current = recheck();
        const catalog = modelCatalog(current);
        const fields = catalog.capabilities?.[model];
        ensure(!fields || fields.includes('tools'), 'Tools unavailable.');
        const limit = JSON.parse(current.limits || '{}')[model];
        ensure(!limit || estimate + selection.reserve <= limit, 'Insufficient context.');
        const engine = modelProvider({...current, ...catalog}, model);
        const params = parameters(engine, {max_tokens:selection.reserve}, false, fields);
        started = Date.now();
        const result = await complete(fetcher, conn, {model, params}, messages, false, signal,
          (_, __, counts) => { if (counts) usage = counts; }, {tools, requireTools:true});
        signal.throwIfAborted();
        error = 'Live view unchanged. Expected one valid update for the selected control.';
        transaction(() => {
          recheck();
          commit(result);
          installedApps.recordRun('builtin-live-views');
          finish('done');
        });
      } catch {
        // Provider errors can echo the entire request. Keep them out of sync events.
        transaction(() => finish(signal.aborted ? (signal.reason === shutdown ? 'interrupted' : 'stopped') : 'failed',
          signal.aborted ? null : error));
      } finally {
        if (slot.entry) slot.release();
        live.delete(chat.id);
        changed(chat.id);
      }
    })();
    return {job};
  };
}
