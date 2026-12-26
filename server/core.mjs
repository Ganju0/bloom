import { vaultLinks } from './vault-links.mjs';
import { vaultTasks } from './vault-tasks.mjs';
import { vaultEdits, validateHtmlCandidate } from './vault-edit.mjs';
import { createPiAgent, piSchema } from './pi-agent.mjs';
import { applyTextPatch, defaultHostCwd, editHostFile, execHostBash, paginateTextLines, readHostFile, writeHostFile } from './pi-host-tools.mjs';
import { desktopSurfaces, mergeSurfaces } from './desktop-surfaces.mjs';
import { desktopAppearances, desktopAppearanceSchema, DESKTOP_PRESETS } from './desktop-appearance.mjs';
import { sanitizeErrorText } from './sanitize-error.mjs';
import { vaultChat } from './vault-chat.mjs';
import { appHistory } from './activity.mjs';
import { liveViews, viewSchema } from './views.mjs';
import { displayValues, displayValuesSchema, viewBindings, augmentViewRead } from './values.mjs';
import { canvasResults, canvasSchema, extractCanvasHtml, extractCanvasTitle, sanitizeDownloadFilename } from './canvas.mjs';
import { characterEdits, characterSchema } from './character-edits.mjs';
import { appAccess, accessSchema } from './app-access.mjs';
import { fileAccess, fileAccessSchema } from './file-access.mjs';
import { installedAppsStore, installedAppsSchema } from './installed-apps.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { createEventRules, eventRulesSchema } from './event-rules.mjs';
import { answerAssistantQuestion, normalizeAssistantConfig, welcomeAssistant } from './assistant-help.mjs';
import { createAssistant } from './assistant-model.mjs';
import { fileSchema, fileStore } from './files.mjs';
import { bookSchema, bookStore, normalizeBook } from './books.mjs';
import { awaitBase, orderQueue, createModelQueue } from './swap-queue.mjs';
import { comparisons, comparisonSchema, comparisonRounds } from './comparisons.mjs';
import { personaSchema, personaStore } from './personas.mjs';
import { validateEdits, validateContextRules, dialogue, summarySource, validSummaries } from './context.mjs';
import { createStage, stageSchema } from './stage.mjs';
import { createMediaSystem, mediaSchema } from './media.mjs';
import {
  createDiagnosticsSystem,
  diagnosticsSchema,
  DIAGNOSTIC_SYSTEM_PROMPT,
  isRemoteEndpoint,
} from './diagnostics.mjs';
import { createMemoryStore, memorySchema } from './memory.mjs';
import { trees, treeSchema, clampPageSize, MAX_MESSAGE_PAGE_SIZE } from './trees.mjs';
import { chatExtensions, extensionsSchema, prepareTurnRequest, normalizeExtensionConfig } from './extensions.mjs';
import { consistencySchema, createConsistencyStore, buildSuggestionMessages, parseSuggestionResponse, overlayTrialOnChat, normalizeRequestText } from './consistency.mjs';
import { groupSchema, createGroupStore, cardName, GROUP_TURN_ORDERS } from './groups.mjs';
import { planStorage } from './plan.mjs';
import { metricsSchema, modelStats, migrate, saveMetrics, mergeUsage } from './metrics.mjs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID as uid } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { availableFields, modelProvider, parameters, provider } from './providers.mjs';
import { writeCharx } from './charx.mjs';
import { parseCard, character, editedCard } from './cards.mjs';
import { complete, discover, endpoint, probeLlamaSwapModel, probeThinkingLevels, restrictParameters, StreamInterrupted } from './inference.mjs';
import {
  assemble,
  maxRegens,
  comparisonVariant,
  comparisonReport,
  promptTools,
  summaryPrompt,
  planSummaryChunks,
  MAX_SUMMARY_CHUNKS,
  titlePrompt,
  suggestedTitle,
  draftPrompt,
  promptEffort,
  fallbackContext,
  providerMessages,
  recentPrompts,
} from './prompt.mjs';

const ensure = (v, message) => {
  if (!v) throw Error(message);
  return v;
};
const clean = (s, max = 200000) =>
  ensure(typeof s === 'string' && s.trim().length && s.length <= max, 'Missing or oversized text.') &&
  s.trim();
const schema = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,card TEXT NOT NULL,image BLOB);
CREATE TABLE IF NOT EXISTS room_trash(room TEXT PRIMARY KEY REFERENCES rooms,token TEXT NOT NULL,at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS openbloom(room TEXT PRIMARY KEY REFERENCES rooms,source TEXT UNIQUE NOT NULL,style TEXT NOT NULL,desktop BLOB,mobile BLOB,live TEXT);
${personaSchema}
${bookSchema}
${fileSchema}
${accessSchema}
${fileAccessSchema}
CREATE TABLE IF NOT EXISTS persona_details(chat TEXT PRIMARY KEY REFERENCES chats,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS card_assets(room TEXT REFERENCES rooms, path TEXT, bytes BLOB, PRIMARY KEY(room,path));
CREATE TABLE IF NOT EXISTS versions(room TEXT REFERENCES rooms,at INTEGER,card TEXT);
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,room TEXT REFERENCES rooms,title TEXT,leaf TEXT,note TEXT DEFAULT '',persona TEXT DEFAULT 'You',updated INTEGER);
CREATE TABLE IF NOT EXISTS instructions(chat TEXT PRIMARY KEY REFERENCES chats,system TEXT,depth INTEGER);
CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,chat TEXT REFERENCES chats,parent TEXT REFERENCES turns,role TEXT,content TEXT,thought TEXT DEFAULT '',model TEXT DEFAULT '',stats TEXT,at INTEGER);
CREATE INDEX IF NOT EXISTS turns_chat ON turns(chat);
CREATE TABLE IF NOT EXISTS connections(id TEXT PRIMARY KEY,name TEXT,url TEXT,key TEXT,models TEXT);
CREATE TABLE IF NOT EXISTS connection_capabilities(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,capabilities TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_runtime(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,runtime TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_limits(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,limits TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_providers(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,provider TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_routers(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,router TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_thinking(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,thinking TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,chat TEXT REFERENCES chats,target TEXT REFERENCES turns,mode TEXT,model TEXT,status TEXT,error TEXT,at INTEGER);
CREATE INDEX IF NOT EXISTS jobs_chat ON jobs(chat,at);
CREATE TABLE IF NOT EXISTS pending_replies(job TEXT PRIMARY KEY REFERENCES jobs,restore TEXT REFERENCES turns);
${metricsSchema}
${treeSchema}
${extensionsSchema}
${eventRulesSchema}
CREATE TABLE IF NOT EXISTS assistant_settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS reply_recovery(chat TEXT PRIMARY KEY REFERENCES chats,job TEXT REFERENCES jobs,turn TEXT REFERENCES turns ON DELETE CASCADE,contextId TEXT);
CREATE INDEX IF NOT EXISTS turns_parent ON turns(parent);
CREATE TABLE IF NOT EXISTS continuation_forks(job TEXT PRIMARY KEY REFERENCES jobs, source TEXT REFERENCES turns, restore TEXT REFERENCES turns);
CREATE TABLE IF NOT EXISTS wallpapers(room TEXT REFERENCES rooms,view TEXT,revision TEXT,mime TEXT,bytes BLOB,PRIMARY KEY(room,view));
CREATE TABLE IF NOT EXISTS note_trash(token TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,title TEXT NOT NULL,body TEXT NOT NULL,at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS note_trash_room ON note_trash(room,at DESC);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,room TEXT REFERENCES rooms,title TEXT,body TEXT);
CREATE TABLE IF NOT EXISTS pictures(turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, mime TEXT, bytes BLOB);
CREATE TABLE IF NOT EXISTS games(turn TEXT PRIMARY KEY REFERENCES turns,state TEXT);
CREATE TABLE IF NOT EXISTS model_favorites(ref TEXT PRIMARY KEY, starred INTEGER NOT NULL);
${comparisonSchema}
CREATE TABLE IF NOT EXISTS job_models(job TEXT PRIMARY KEY REFERENCES jobs ON DELETE CASCADE, connection TEXT, preset TEXT);
CREATE TABLE IF NOT EXISTS custom_models(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  connection TEXT NOT NULL,
  model TEXT NOT NULL,
  tuning TEXT NOT NULL DEFAULT '{}',
  updated INTEGER NOT NULL
);
${memorySchema}
${consistencySchema}
${groupSchema}
${mediaSchema}
${stageSchema}
${characterSchema}
${canvasSchema}
${piSchema}
${viewSchema}
${displayValuesSchema}
${diagnosticsSchema}
${installedAppsSchema}
${desktopAppearanceSchema}
`;

export function createCore(file, { starters, fetcher = fetch, changed = () => {}, directory = null, hordeOptions = {} } = {}) {
  const db = new DatabaseSync(file);
  db.exec(schema);
  const plan = planStorage(db, changed);
  const prompts = recentPrompts();
  const one = (s, ...v) => db.prepare(s).get(...v);
  const all = (s, ...v) => db.prepare(s).all(...v);
  const run = (s, ...v) => db.prepare(s).run(...v);
  if (!all('PRAGMA table_info(vault_apps)').some((c) => c.name === 'chat_id')) {
    run('ALTER TABLE vault_apps ADD COLUMN chat_id TEXT REFERENCES chats ON DELETE SET NULL');
  }
  if (!all('PRAGMA table_info(consistency_trials)').some((c) => c.name === 'target_id')) {
    transaction(() => {
      run('ALTER TABLE consistency_trials RENAME TO consistency_trials_old');
      db.exec(consistencySchema);
      run(
        `INSERT INTO consistency_trials (chat, leaf, context_id, target_id, data, updated)
         SELECT chat, leaf, context_id, '', data, updated FROM consistency_trials_old`,
      );
      run('DROP TABLE consistency_trials_old');
    });
  }
  const gmCols = new Set(all('PRAGMA table_info(group_members)').map((c) => c.name));
  if (!gmCols.has('model_connection')) run('ALTER TABLE group_members ADD COLUMN model_connection TEXT');
  if (!gmCols.has('model_id')) run('ALTER TABLE group_members ADD COLUMN model_id TEXT');
  if (!gmCols.has('model_preset')) run('ALTER TABLE group_members ADD COLUMN model_preset TEXT');
  if (!all('PRAGMA table_info(vault_apps)').some((c) => c.name === 'branch_linked')) {
    run('ALTER TABLE vault_apps ADD COLUMN branch_linked INTEGER NOT NULL DEFAULT 0');
  }
  // Backfill room availability & per-room save separation for existing Vault apps
  run(`INSERT OR IGNORE INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at)
       SELECT id,room,1,chat_id,created_at,updated_at FROM vault_apps WHERE deleted_at IS NULL`);
  for (const row of all('SELECT id,room,state,updated_at FROM vault_apps WHERE state IS NOT NULL')) {
    run(
      `INSERT OR IGNORE INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at)
       VALUES(?,?,?,NULL,'Default',?,?)`,
      uid(),
      row.id,
      row.room,
      row.state,
      row.updated_at,
    );
  }
  const personas = personaStore({ one, all, run, parseImage });
  const installedApps = installedAppsStore({ one, all, run });
  const views = liveViews({ one, run, isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.view) });
  const history = appHistory({all,run});
  const access = appAccess({ one, all, run, isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.notes) });
  const files = fileStore(directory, { one, all, run });
  const fileToolsAccess = fileAccess({ one, all, run, files, isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.files) });
  const consistency = createConsistencyStore({ one, all, run });
  const groups = createGroupStore({ one, all, run });
  let filesRevision = uid();
  const books = bookStore({ one, all, run });
  const eventRules = createEventRules({
    one,
    all,
    run,
    transaction,
    onAddNote: ({ room, title, body }) => {
      const existing = one('SELECT * FROM notes WHERE room=? AND title=?', room, title);
      if (existing) {
        const nextBody = existing.body ? `${existing.body}\n${body}` : body;
        run('UPDATE notes SET body=? WHERE id=?', nextBody, existing.id);
        return one('SELECT * FROM notes WHERE id=?', existing.id);
      }
      const id = uid();
      run('INSERT INTO notes VALUES(?,?,?,?)', id, room, title, body);
      return one('SELECT * FROM notes WHERE id=?', id);
    },
  });
  const timerTick = setInterval(() => {
    try {
      const res = eventRules.tickTimers();
      if (res.matched.length) changed();
    } catch {}
  }, 15000);
  timerTick.unref?.();
  const recentActions = [];
  function recordRecentAction(type, scope = null) {
    if (type === 'assistantAsk' || type === 'inspect') return;
    recentActions.unshift({ type, scope, at: Date.now() });
    if (recentActions.length > 20) recentActions.length = 20;
  }
  function getAssistantConfig() {
    const row = one("SELECT value FROM assistant_settings WHERE key='popup_assistant_config'");
    try {
      return normalizeAssistantConfig(row ? JSON.parse(row.value) : null);
    } catch {
      return normalizeAssistantConfig(null);
    }
  }
  const withBooks = chat => ({ ...chat, lorebooks: books.active(chat) });
  const tests = comparisons({ one, all, run });
  const tree = trees({ one, all, run, tests });
  const extensions = chatExtensions({ one, all, run });
  const memory = createMemoryStore({ one, all, run });
  const diagnostics = createDiagnosticsSystem({ one, all, run, transaction });
  db.exec(`CREATE TABLE IF NOT EXISTS room_tool_options(
    room TEXT PRIMARY KEY REFERENCES rooms ON DELETE CASCADE,
    horde_base TEXT, unlimited INTEGER NOT NULL DEFAULT 0, pi_webapps INTEGER NOT NULL DEFAULT 0
  )`);
  if (!all('PRAGMA table_info(room_tool_options)').some((c) => c.name === 'pi_webapps')) {
    run('ALTER TABLE room_tool_options ADD COLUMN pi_webapps INTEGER NOT NULL DEFAULT 0');
  }
  const toolOptions = room => one('SELECT * FROM room_tool_options WHERE room=?', room);
  function studioGrant(room, grant=media.grant(room), options=toolOptions(room),
                       remote=media.getHordeConfig(), local=media.isComfyReady()) {
    const horde = remote.enabled && remote.baseUrl === options?.horde_base;
    return { ...grant, active: local || grant.explicit || horde,
      horde, hordeReady: remote.enabled, comfyReady: local && grant.enabled };
  }
  const stage = createStage({one,all,run});
  const media = createMediaSystem({
    one,
    all,
    run,
    transaction,
    directory,
    fetcher,
    changed,
    applyWallpaper: (room, view, mime, bytes) => {
      validateImage(mime, bytes);
      run(
        'INSERT OR REPLACE INTO wallpapers VALUES(?,?,?,?,?)',
        room,
        view,
        uid(),
        mime,
        bytes,
      );
    },
    onJobFailed: (jobId, meta) => diagnostics.recordFailureMeta(jobId, meta),
    isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.comfy),
    hordeOptions,
  });
  const edits=characterEdits({one,all,run,media,parseImage,validateImage,onPath,isPaused:()=>installedApps.isPaused(BUILTIN_APP_IDS.character)});
  // Connections saved before provider selection retain Bloom's original sampler fields.
  const connections =
    'FROM connections LEFT JOIN connection_providers USING(id) LEFT JOIN connection_limits USING(id) LEFT JOIN connection_capabilities USING(id) LEFT JOIN connection_routers USING(id) LEFT JOIN connection_runtime USING(id) LEFT JOIN connection_thinking USING(id)';
  // Keep router and upstream restrictions separate. Either can narrow support.
  // Commands, credentials and raw runtime responses never enter this view.
  function modelCatalog(connection) {
    const capabilities = new Map(Object.entries(JSON.parse(connection.capabilities || '{}')));
    const engines = new Map();
    if (connection.provider === 'auto') {
      for (const [id, info] of Object.entries(JSON.parse(connection.runtime || '{}'))) {
        if (info.engine) engines.set(id, info.engine);
        if (info.supported) {
          capabilities.set(id, restrictParameters(capabilities.get(id), info.supported));
        }
      }
    }
    return {
      ...(engines.size && { engines: Object.fromEntries(engines) }),
      ...(capabilities.size && { capabilities: Object.fromEntries(capabilities) }),
    };
  }
  function saveRuntime(id, runtime) {
    if (Object.keys(runtime).length)
      run('INSERT OR REPLACE INTO connection_runtime VALUES(?,?)', id, JSON.stringify(runtime));
    else run('DELETE FROM connection_runtime WHERE id=?', id);
  }
  function saveThinking(id, thinking) {
    if (!one('SELECT 1 FROM connections WHERE id=?', id)) return;
    if (thinking && Object.keys(thinking).length)
      run('INSERT OR REPLACE INTO connection_thinking VALUES(?,?)', id, JSON.stringify(thinking));
    else run('DELETE FROM connection_thinking WHERE id=?', id);
  }
  function liveThinkingJson(id) {
    return one('SELECT thinking FROM connection_thinking WHERE id=?', id)?.thinking || null;
  }
  function mergeThinking(existingJson, discovered = {}, availableModels = null, keepProbed = true) {
    const merged = {};
    if (keepProbed && existingJson) {
      try {
        for (const [m, info] of Object.entries(JSON.parse(existingJson))) {
          if (availableModels && !availableModels.has(m)) continue;
          if (info?.source === 'probed' || info?.source === 'fallback') merged[m] = info;
        }
      } catch {}
    }
    for (const [m, info] of Object.entries(discovered || {})) {
      if (availableModels && !availableModels.has(m)) continue;
      if (!merged[m] || merged[m].source !== 'probed') merged[m] = info;
    }
    return merged;
  }
  function saveCatalog(id, limits, capabilities, router, runtime = {}, thinking = undefined) {
    saveRuntime(id, runtime);
    if (Object.keys(capabilities).length)
      run(
        'INSERT OR REPLACE INTO connection_capabilities VALUES(?,?)',
        id,
        JSON.stringify(capabilities),
      );
    else run('DELETE FROM connection_capabilities WHERE id=?', id);
    if (Object.keys(limits).length)
      run('INSERT OR REPLACE INTO connection_limits VALUES(?,?)', id, JSON.stringify(limits));
    else run('DELETE FROM connection_limits WHERE id=?', id);
    if (router !== undefined) {
      if (router) run('INSERT OR REPLACE INTO connection_routers VALUES(?,?)', id, router);
      else run('DELETE FROM connection_routers WHERE id=?', id);
    }
    if (thinking !== undefined) saveThinking(id, thinking);
  }
  const refreshes = new Map();
  const thinkingEpochs = new Map();
  const bumpThinkingEpoch = (id) => thinkingEpochs.set(id, (thinkingEpochs.get(id) || 0) + 1);
  const lastAutoRefresh = new Map();
  const probes = new Map();
  // The readiness event, model selection and first token can arrive together.
  // Share one read and invalidate it if the API or its catalog changes.
  async function probe(id, model) {
    if (refreshes.has(id) || typeof model !== 'string' || !model) return {};
    const connection = one('SELECT * ' + connections + ' WHERE id=?', id);
    if (connection?.router !== 'llama-swap' || !JSON.parse(connection.models).includes(model))
      return {};
    const pending = probes.get(id) || new Map();
    if (pending.has(model)) return pending.get(model);
    probes.set(id, pending);
    const request = probeLlamaSwapModel(fetcher, connection, model)
      .then((info) => {
        if (!info || probes.get(id) !== pending) return {};
        const { limit, ...detected } = info;
        const current = one('SELECT limits,runtime ' + connections + ' WHERE id=?', id);
        if (!current) return {};
        const limits = JSON.parse(current.limits || '{}');
        const runtime = JSON.parse(current.runtime || '{}');
        const updateLimit = limit && limits[model] !== limit;
        const updateEngine =
          connection.provider === 'auto' &&
          JSON.stringify(Object.hasOwn(runtime, model) ? runtime[model] : {}) !==
            JSON.stringify(detected);
        if (updateLimit || updateEngine) {
          transaction(() => {
            if (updateLimit)
              run(
                'INSERT OR REPLACE INTO connection_limits VALUES(?,?)',
                id,
                JSON.stringify({ ...limits, [model]: limit }),
              );
            if (updateEngine) saveRuntime(id, { ...runtime, [model]: detected });
          });
          changed('');
        }
        return limit ? { limit } : {};
      })
      .finally(() => {
        pending.delete(model);
        if (!pending.size && probes.get(id) === pending) probes.delete(id);
      });
    pending.set(model, request);
    return request;
  }
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const live = new Map();
  const modelQueue = createModelQueue();
  const shutdown = new Error('Server shutting down.');
  async function cancel(tasks, reason) {
    for (const task of tasks) task.controller.abort(reason);
    await Promise.all(tasks.map((task) => task.done));
  }
  function getRoom(id) {
    const r = ensure(
      one(
        `SELECT id,card,image IS NOT NULL as art,hex(substr(image,1,8))='89504E470D0A1A0A' AS png FROM rooms WHERE id=?`,
        id,
      ),
      'Room not found.',
    );
    return { ...r, card: character(JSON.parse(r.card)) };
  }
  const baseline = (id) =>
    ensure(
      one(
        'SELECT c.*,i.system,i.depth,d.description AS personaBio FROM chats c LEFT JOIN instructions i ON i.chat=c.id LEFT JOIN persona_details d ON d.chat=c.id WHERE c.id=?',
        id,
      ),
      'Chat not found.',
    );
  const getChat = (id) => tree.context(baseline(id));
  const getTurn = (chat, id) =>
    ensure(
      one(
        'SELECT t.*,(SELECT data FROM lore_events WHERE turn=t.id) AS loreEvents,EXISTS(SELECT 1 FROM pictures WHERE turn=t.id) AS picture FROM turns t WHERE t.chat=? AND t.id=?',
        chat,
        id,
      ),
      'Message not found in this chat.',
    );
  const assistant = createAssistant({
    all, tree, getChat, getTurn, checkBranchVersion, requireActive, live, summaryPreview,
    transaction, changed, getAssistantConfig, resolveModel, checkConnection, modelQueue, fetcher, probe,
  });
  const viewer = vaultChat({db,one,run,getChat,getRoom,getTurn,tree,checkBranchVersion,history,installedApps});
  const desktopAppearance = desktopAppearances({ one, all, run, getRoom, getChat, ensure });
  const values = displayValues({
    one,
    run,
    isPaused: () =>
      installedApps.isPaused(BUILTIN_APP_IDS.view) || installedApps.isPaused(BUILTIN_APP_IDS.desktop),
  });
  // Only server-generated summaries from this branch's own turns enter prompts.
  function lastDisplayOutcome(chat, leaf = chat.leaf) {
    if (!chat?.id || !leaf) return null;
    const row = one(`WITH RECURSIVE path(id) AS (
      SELECT ? UNION ALL SELECT t.parent FROM turns t JOIN path p ON t.id=p.id
      WHERE t.chat=? AND t.parent IS NOT NULL
    ) SELECT tool,status,summary FROM app_activity
    WHERE chat=? AND turn IN (SELECT id FROM path)
      AND tool IN ('values_set','view_create','view_patch','desktop_update','desktop_config')
    ORDER BY at DESC,rowid DESC LIMIT 1`, leaf, chat.id, chat.id);
    return row ? { tool: row.tool, status: row.status, summary: row.summary } : null;
  }
  function valuesAccess(chat, leaf, scene) {
    const current = values.current(chat, leaf);
    const { decorationBindings } = desktopAppearance.promptAccess(chat);
    return {
      revision: current.revision,
      values: current.values,
      bindings: { decoration: decorationBindings || [], view: viewBindings(scene) },
      last: lastDisplayOutcome(chat, leaf),
    };
  }
  const recordCanvasRun = at => installedApps.recordRun(BUILTIN_APP_IDS.canvas, at);
  const links = vaultLinks({db,one,all,run,transaction,viewer,changed,recordCanvasRun});
  const tasks = vaultTasks({recordCanvasRun,db,one,all,run,transaction,viewer,modelQueue,resolveModel,checkConnection,fetcher,probe,changed,shutdown});
  const appEdits = vaultEdits({recordCanvasRun,one,viewer,modelQueue,resolveModel,checkConnection,fetcher,probe,changed,shutdown});
  const canvas=canvasResults({one,all,run,onPath,getTurn,tree,checkBranchVersion});
  const piAgent = createPiAgent({
    one,
    all,
    run,
    transaction,
    canvas,
    files,
    onFilesMutated: () => {
      filesRevision = uid();
      changed('', 'sync');
    },
    installedApps,
    builtinCanvasId: BUILTIN_APP_IDS.canvas,
    builtinFilesId: BUILTIN_APP_IDS.files,
    builtinNotesId: BUILTIN_APP_IDS.notes,
    modelQueue,
    resolveModel,
    checkConnection,
    fetcher,
    probe,
    changed,
    shutdown,
  });
  function pathTo(chat, id, scope) {
    const path = [],
      seen = new Set();
    while (id) {
      ensure(!seen.has(id), 'Invalid branch.');
      seen.add(id);
      const turn = getTurn(chat, id);
      const sp = turn.role === 'assistant' ? groups.getTurnSpeaker(turn.id) : null;
      const baseTurn = sp ? { ...turn, speakerId: sp.speakerId, speakerName: sp.speakerName } : turn;
      path.push(scope ? tree.resolve(scope, baseTurn) : baseTurn);
      id = turn.parent;
    }
    return path.reverse();
  }
  const select = (chat, id) => {
    run('UPDATE chats SET leaf=?,updated=? WHERE id=?', id, Date.now(), chat);
    tree.rememberDescendant(chat, id);
  };
  // Forking earlier in the active path inherits its current settings. A target
  // outside that path belongs to a different revision.
  function onPath(chat, target) {
    if (target === chat.leaf) return true;
    return !!one(
      `WITH RECURSIVE path(id) AS (
      SELECT ? UNION SELECT t.parent FROM turns t JOIN path p ON p.id=t.id WHERE t.chat=?
    ) SELECT 1 FROM path WHERE id=?`,
      chat.leaf,
      chat.id,
      target,
    );
  }
  function scopeFor(chat, target) {
    if (onPath(chat, target)) return chat;
    return tree.context({ ...baseline(chat.id), leaf: target });
  }
  function finishJob(job, status, error, restarted = false, viewSaved = false, valuesSaved = false) {
    access.finish(job);
    fileToolsAccess.finish(job);
    if (status !== 'done') fileToolsAccess.discardJob(job);
    history.finishViews(job,viewSaved,valuesSaved);
    edits.finish(job,status);
    const request = one('SELECT chat,mode,target FROM jobs WHERE id=?', job);
    let recovery = request.target;
    const fork = one(
      `SELECT j.chat,j.target,f.restore,t.content=s.content AS empty
      FROM continuation_forks f JOIN jobs j ON j.id=f.job
      JOIN turns t ON t.id=j.target JOIN turns s ON s.id=f.source WHERE f.job=?`,
      job,
    );
    if (fork) {
      run('DELETE FROM continuation_forks WHERE job=?', job);
      if (status !== 'done' && fork.empty) {
        recovery = null;
        select(fork.chat, fork.restore);
        run('UPDATE jobs SET target=NULL WHERE id=?', job);
        run('DELETE FROM games WHERE turn=?', fork.target);
        run('DELETE FROM turns WHERE id=?', fork.target);
      }
    }
    if (status !== 'done') {
      // Continue edits an existing turn. Only newly created placeholders can be removed.
      const reply = one(
        `SELECT j.chat,j.target,t.parent,t.content,p.restore FROM jobs j
         JOIN turns t ON t.id=j.target LEFT JOIN pending_replies p ON p.job=j.id
         WHERE j.id=? AND j.mode!='continue' AND t.role='assistant' AND t.parent IS NOT NULL`,
        job,
      );
      if (reply && !reply.content.trim()) {
        // Older installations have no restore record. The prompt is still available.
        select(reply.chat, reply.restore ?? reply.parent);
        run('UPDATE jobs SET target=NULL WHERE id=?', job);
        tree.moveLabel(reply.parent, reply.target, true);
        run('DELETE FROM turns WHERE id=?', reply.target);
        recovery = ['send', 'retry'].includes(request.mode) ? reply.parent : null;
      }
    }
    if (restarted) {
      if (request.mode === 'view') error = 'Server restarted. Live view unchanged.';
      else if (request.mode === 'summary' || request.mode === 'title')
        error = 'Server restarted before the suggestion finished.';
      else if (request.mode === 'continue') error = 'Server restarted during continuation.';
      else if (recovery === request.target) error = 'Server restarted. Partial output preserved.';
      else error = 'Server restarted before a reply was saved.';
    }
    if (recovery && (status === 'interrupted' || status === 'stopped')) {
      const current = getChat(request.chat);
      if (current.leaf === recovery)
        run(
          'INSERT OR REPLACE INTO reply_recovery VALUES(?,?,?,?)',
          request.chat,
          job,
          recovery,
          current.contextId,
        );
    }
    run('DELETE FROM pending_replies WHERE job=?', job);
    const safeError = error == null ? null : (sanitizeErrorText(error, 260) || 'Generation failed.');
    run('UPDATE jobs SET status=?,error=? WHERE id=?', status, safeError, job);
  }
  transaction(() => {
    migrate(all, run);
    tests.migrate();
    run("UPDATE comparison_sets SET status='interrupted' WHERE status='running'");
    for (const { id } of all("SELECT id FROM jobs WHERE status='running'"))
      finishJob(id, 'interrupted', null, true);
  });
  function append(chat, parent, role, content, model = '', source = parent, copyFrom) {
    const id = uid();
    run(
      'INSERT INTO turns(id,chat,parent,role,content,model,at) VALUES(?,?,?,?,?,?,?)',
      id,
      chat,
      parent,
      role,
      content,
      model,
      Date.now(),
    );
    tree.inheritThinking(chat,source,id);
    if (source) tree.inherit(id, source, parent, copyFrom);
    if (parent && source === parent && !copyFrom) tree.moveLabel(parent, id);
    select(chat, id);
    return id;
  }
  function copyTurn(chat, turn) {
    const id = append(chat.id, turn.parent, turn.role, turn.content, turn.model, chat.leaf, turn.id);
    const sp = groups.getTurnSpeaker(turn.id);
    if (sp) groups.setTurnSpeaker(id, sp.speakerId, sp.speakerName);
    run('UPDATE turns SET thought=?,stats=? WHERE id=?', turn.thought, turn.stats, id);
    run('INSERT INTO pictures SELECT ?,mime,bytes FROM pictures WHERE turn=?', id, turn.id);
    run('INSERT INTO live_views SELECT ?,document FROM live_views WHERE turn=?',id,turn.id);
    run('INSERT INTO view_updates SELECT ?,revision,document FROM view_updates WHERE turn=?',id,turn.id);
    run('INSERT INTO display_values SELECT ?,document FROM display_values WHERE turn=?',id,turn.id);
    run('INSERT INTO games(turn,state) SELECT ?,state FROM games WHERE turn=?', id, turn.id);
    canvas.copySaveHistory(turn.id, chat.id, id);
      canvas.copyBranchSavesForTurn(turn.id, chat.id, id);
    run('INSERT INTO lore_events SELECT ?,data FROM lore_events WHERE turn=?', id, turn.id);
    return id;
  }
  const picture = (id) => one('SELECT mime,bytes FROM pictures WHERE turn=?', id);
  function parseImage(data) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(data);
    ensure(match, 'Choose a JPEG, PNG or WebP image.');
    return validateImage(match[1],Buffer.from(match[2], 'base64'));
  }
  function validateImage(mime,bytes) {
    const valid = (mime==='image/png' && bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a') ||
      (mime==='image/jpeg' && bytes[0]===255 && bytes[1]===216 && bytes[2]===255) ||
      (mime==='image/webp' && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP');
    ensure(valid && bytes.length <= 8 * 1024 * 1024, 'Choose a valid image up to 8 MB.');
    return {mime,bytes};
  }
  function validateWallpaperAsset(room, mediaId) {
    const found = ensure(media.readMedia(mediaId), 'Image not found in Gallery.');
    ensure(
      found.asset.room === room || found.asset.sharedGlobal,
      'Choose an image from this room or shared Gallery.',
    );
    ensure(found.asset.kind === 'image', 'Wallpaper must be an image.');
    validateImage(found.asset.mime, found.bytes);
    return found;
  }
  function attach(id, data) {
    const { mime, bytes } = parseImage(data);
    run('INSERT INTO pictures VALUES (?,?,?)', id, mime, bytes);
  }
  function newChat(room, { title = 'New chat', blank = false } = {}) {
    const card = getRoom(room).card;
    const id = uid();
    const cleanTitle = String(title || 'New chat').trim().slice(0, 160) || 'New chat';
    run('INSERT INTO chats(id,room,title,updated) VALUES(?,?,?,?)', id, room, cleanTitle, Date.now());
    if (groups.isGroup(room)) {
      return { room, chat: id };
    }
    const leaf = blank ? null : append(id, null, 'assistant', card.first_mes || 'Hello, {{user}}.');
    const initial = personas.initial();
    if (initial) tree.setContext({ id, leaf }, initial);
    return { room, chat: id };
  }
  function addRoom({ card, image, attachments = [] }) {
    const id = uid();
    character(card);
    run('INSERT INTO rooms VALUES(?,?,?)', id, JSON.stringify(card), image);
    for (const [path, bytes] of attachments) run('INSERT INTO card_assets VALUES(?,?,?)', id, path, bytes);
    return newChat(id);
  }
  // Imports a linear transcript. An existing room is matched by id or card name.
  function importChat(p) {
    const messages = Array.isArray(p.messages) ? p.messages : [];
    ensure(messages.length > 0 && messages.length <= 10000, 'Import 1 to 10,000 messages.');
    let room = typeof p.room === 'string' ? p.room.trim() : '';
    if (room) {
      const saved = one('SELECT id FROM rooms WHERE id=?', room);
      if (saved) room = saved.id;
      else {
        const matches = all(
          "SELECT id FROM rooms WHERE coalesce(json_extract(card,'$.name'),json_extract(card,'$.data.name'))=? COLLATE NOCASE",
          room,
        );
        ensure(
          matches.length === 1,
          matches.length ? 'More than one room has that name. Use the room id.' : 'Room not found.',
        );
        room = matches[0].id;
      }
      requireActive(room);
    } else {
      const card = p.card && typeof p.card === 'object' ? p.card : null;
      ensure(card, 'Provide a room id or a character card.');
      character(card);
      room = uid();
      run('INSERT INTO rooms VALUES(?,?,?)', room, JSON.stringify(card), null);
    }
    const id = uid();
    const title =
      typeof p.title === 'string' && p.title.trim() ? p.title.trim().slice(0, 200) : 'Imported chat';
    run(
      'INSERT INTO chats(id,room,title,persona,note,updated) VALUES(?,?,?,?,?,?)',
      id,
      room,
      title,
      typeof p.persona === 'string' && p.persona.trim() ? p.persona.trim() : 'You',
      typeof p.note === 'string' ? p.note : '',
      Date.now(),
    );
    let parent = null;
    for (const message of messages) {
      ensure(
        message?.role === 'user' || message?.role === 'assistant',
        'Each message needs the role user or assistant.',
      );
      const turn = append(
        id,
        parent,
        message.role,
        clean(message.content),
        typeof message.model === 'string' ? message.model : '',
      );
      if (typeof message.thought === 'string' && message.thought.trim())
        run('UPDATE turns SET thought=? WHERE id=?', message.thought, turn);
      if (message.stats && typeof message.stats === 'object')
        run('UPDATE turns SET stats=? WHERE id=?', JSON.stringify(message.stats), turn);
      if (Number.isSafeInteger(message.at) && message.at > 0)
        run('UPDATE turns SET at=? WHERE id=?', message.at, turn);
      parent = turn;
    }
    if (typeof p.system === 'string' && p.system.trim())
      run(
        'INSERT INTO instructions VALUES(?,?,?)',
        id,
        p.system,
        Number.isInteger(p.depth) && p.depth >= 0 && p.depth <= 100 ? p.depth : 4,
      );
    return { room, chat: id, messages: messages.length };
  }
  if (!one('SELECT id FROM rooms LIMIT 1'))
    importProfiles(
      starters ?? JSON.parse(readFileSync(new URL('./starters.json', import.meta.url), 'utf8')),
    );
  // The source ID is stable across imports and local renames. Preserve local cards and chats.
  function importProfiles(entries) {
    const bytes = (value) => (value ? Buffer.from(value, 'base64') : null);
    return transaction(() => {
      let added = 0;
      for (const entry of entries) {
        if (one('SELECT room FROM openbloom WHERE source=?', entry.source)) continue;
        const image = bytes(entry.portrait);
        const existing =
          image &&
          one(
            'SELECT id FROM rooms WHERE image=? AND NOT EXISTS(SELECT 1 FROM openbloom WHERE room=rooms.id) ORDER BY rowid LIMIT 1',
            image,
          );
        const room = existing ? existing.id : addRoom({ card: entry.card, image }).room;
        const style = {
          ...entry.style,
          desktop: !!entry.desktop,
          mobile: !!entry.mobile,
          live: !!entry.live,
        };
        run(
          'INSERT INTO openbloom(room,source,style,desktop,mobile,live) VALUES(?,?,?,?,?,?)',
          room,
          entry.source,
          JSON.stringify(style),
          bytes(entry.desktop),
          bytes(entry.mobile),
          entry.live || null,
        );
        if (!existing) added++;
      }
      return added;
    });
  }
  function state() {
    const wallpapers=all("SELECT room,view,revision,mime='text/html' AS live FROM wallpapers");
    const launchers = new Map();
    for (const app of links.decorate(tasks.launchers())) {
      if (!launchers.has(app.room)) launchers.set(app.room, []);
      launchers.get(app.room).push(app);
    }
    const backgrounds=new Map();
    for (const {room,view,revision,live} of wallpapers) {
      if (!backgrounds.has(room)) backgrounds.set(room,{});
      // Image-only pickers show a Live label instead of requesting an HTML file as an image.
      backgrounds.get(room)[view]=live ? null : revision;
    }
    const memProfiles = memory.profiles();
    const comfyGrants = media.grants();
    const optionsByRoom = new Map(all('SELECT * FROM room_tool_options').map(x=>[x.room,x]));
    const remote = media.getHordeConfig();
    const comfyReady = media.isComfyReady();
    // Waiting batches have no inference job yet. Advertise a stoppable
    // handle without creating a fake generation in statistics or history.
    const waiting = [...live.values()].map(t => t.waiting).filter(Boolean);
    const desktopState = desktopAppearance.state();
    return {
      modelStats: all(modelStats),
      wallpapers,
      desktopAppearances: desktopState.desktopAppearances,
      appVisibility: desktopState.appVisibility,
      desktopConfigs: desktopAppearance.listConfigs(),
      scopedWallpapers: desktopState.scopedWallpapers,
      desktopDecorations: desktopState.desktopDecorations,
      desktopHistoryVersion: desktopState.desktopHistoryVersion,
      trashedRooms: all(`SELECT t.room AS id,t.token,t.at,
        coalesce(json_extract(r.card,'$.data.name'),json_extract(r.card,'$.name')) AS name,
        (SELECT count(*) FROM chats WHERE room=t.room) AS chats
        FROM room_trash t JOIN rooms r ON r.id=t.room ORDER BY t.at DESC,t.rowid DESC`),
      rooms: all(
        `SELECT rooms.id,openbloom.style,e.revision AS editRevision,g.revision AS grantRevision,g.selection
         FROM rooms LEFT JOIN openbloom ON rooms.id=openbloom.room
         LEFT JOIN room_edits e ON e.room=rooms.id
         LEFT JOIN app_grants g ON g.room=rooms.id AND g.app='character' AND g.chat IS NULL
         WHERE rooms.id NOT IN (SELECT room FROM room_trash)
         ORDER BY rooms.rowid`,
      ).map((r) => ({
        ...getRoom(r.id),
        vaultApps: launchers.get(r.id) || [],
        characterGrant: r.grantRevision ? {enabled:true,revision:r.grantRevision,images:r.selection==='images'} : null,
        editRevision: r.editRevision || 'initial',
        backgrounds: backgrounds.get(r.id) || {},
        noteGrants: access.grants(r.id),
        fileGrants: fileToolsAccess.grants(r.id),
        memory: memProfiles.get(r.id) || memory.profile(r.id),
        unlimitedTools: !!optionsByRoom.get(r.id)?.unlimited,
        piWebApps: !!optionsByRoom.get(r.id)?.pi_webapps,
        comfy: studioGrant(r.id, comfyGrants.get(r.id), optionsByRoom.get(r.id) ?? null, remote, comfyReady),
        diagnosticDisclosures: diagnostics.listDisclosures(30, r.id),
        original: r.style ? JSON.parse(r.style) : undefined,
        group: groups.infoForRoom(r.id) || undefined,
      })),
      comfy: {
        url: media.getConfig().url,
        workflows: media.listWorkflows(),
        jobs: media.listJobs(),
        studioDrafts: media.listStudioDrafts(),
        stabilityMatrix: media.getStabilityMatrix(),
        horde: {
          ...media.getHordeConfig(),
          presets: media.listHordePresets(),
        },
      },
      media: media.listMedia(),
      reactions: stage.list(),
      diagnostics: {
        ...diagnostics.getSettings(),
        disclosures: diagnostics.listDisclosures(30),
      },
      chats: all(`SELECT c.id,c.room,c.title,c.leaf,c.updated,v.id AS contextId,
        coalesce(json_extract(v.data,'$.persona'),c.persona) AS persona,
        coalesce(json_extract(v.data,'$.note'),c.note) AS note
        FROM chats c LEFT JOIN turn_context t ON t.turn=c.leaf LEFT JOIN context_versions v ON v.id=t.revision
        WHERE c.room NOT IN (SELECT room FROM room_trash)
        ORDER BY c.updated DESC,c.rowid DESC`),
      connections: all("SELECT id,name,url,models,provider,limits,capabilities,router,runtime,thinking,(key != '') AS hasKey " + connections).map(
        ({ limits, capabilities, router, runtime, thinking, ...c }) => ({
          ...modelCatalog({provider: c.provider, runtime, capabilities}),
          ...(router && { router }),
          ...c,
          ...(limits && { limits: JSON.parse(limits) }),
          ...(thinking && { thinkingLevels: JSON.parse(thinking) }),
          provider: c.provider ?? 'custom',
          hasKey: !!c.hasKey,
          models: JSON.parse(c.models),
        }),
      ),
      favoriteModels: all('SELECT ref FROM model_favorites WHERE starred=1 ORDER BY ref').map((r) => r.ref),
      customModels: all(
        'SELECT id,name,connection,model,tuning,updated FROM custom_models ORDER BY updated DESC, name COLLATE NOCASE',
      ).map((m) => ({
        id: m.id,
        name: m.name,
        connection: m.connection,
        model: m.model,
        tuning: JSON.parse(m.tuning || '{}'),
        updated: m.updated,
      })),
      jobs: waiting.concat(all(
        "SELECT j.*,m.connection,m.preset FROM jobs j LEFT JOIN job_models m ON m.job=j.id WHERE j.status='running' OR j.rowid IN (SELECT max(rowid) FROM jobs GROUP BY chat)",
      ).filter(job => !live.get(job.chat)?.waiting).map((job) => {
        const task = live.get(job.chat);
        if (task?.waitingForSlot) job.queue = { waiting: true, position: 1, total: 1 };
        if (task?.job === job.id && task.total > 1 && job.status === 'running')
          job.queue = { position: task.position, total: task.total };
        if (task?.job === job.id && task.progress && job.status === 'running')
          job.progress = task.progress;
        return job;
      })),
      personas: personas.list(),
      filesRevision,
      activeJobs: (() => {
        const roomNames = new Map(all('SELECT id,card FROM rooms').map((r) => { const c = JSON.parse(r.card); return [r.id, c.data?.name || c.name || 'Room']; }));
        const chatRows = new Map(all('SELECT id,room,title FROM chats').map((c) => [c.id, c]));
        const out = [];
        for (const [chatId, task] of live.entries()) {
          const ch = chatRows.get(chatId);
          const id = task.job || task.comparison || task.queueId || chatId;
          const kind = task.comparison
            ? 'compare'
            : task.mode === 'summary'
              ? 'summary'
              : task.mode === 'title'
                ? 'title'
                : task.mode === 'helper'
                  ? 'helper'
                  : 'chat';
          const status = task.waiting || task.waitingForSlot ? 'queued' : 'running';
          out.push({
            id,
            kind,
            status,
            label: task.label || (kind === 'compare' ? 'Model comparison' : kind === 'summary' ? 'Chat summary' : kind === 'helper' ? 'Live view helper' : ch?.title || 'Chat reply'),
            room: ch?.room || null,
            roomName: ch?.room ? roomNames.get(ch.room) || 'Room' : 'Room',
            chat: chatId,
            chatTitle: ch?.title || null,
            model: task.model || '',
            at: task.startedAt || Date.now(),
          });
        }
        out.push(...assistant.jobs());
        for (const cj of media.listJobs()) {
          if (!['queued', 'running', 'waiting', 'pending'].includes(cj.status)) continue;
          out.push({
            id: cj.id,
            kind: 'comfy',
            status: cj.status === 'running' ? 'running' : 'queued',
            label: cj.workflowName || (cj.source === 'horde' ? 'AI Horde image' : 'Media Studio job'),
            room: cj.room || null,
            roomName: cj.room ? roomNames.get(cj.room) || 'Room' : 'Studio',
            chat: cj.chat || null,
            chatTitle: cj.chat ? chatRows.get(cj.chat)?.title || null : null,
            model: cj.source === 'horde' ? 'AI Horde' : 'ComfyUI',
            at: cj.created || cj.at || Date.now(),
          });
        }
        for (const vt of tasks.listActive()) {
          out.push({
            id: vt.id,
            kind: 'vault',
            status: vt.status === 'running' ? 'running' : 'queued',
            label: vt.label || 'App model task',
            room: vt.room || null,
            roomName: vt.room ? roomNames.get(vt.room) || 'Room' : 'App',
            chat: null,
            chatTitle: null,
            model: vt.label || '',
            at: vt.at || Date.now(),
          });
        }
        return out.sort((a, b) => b.at - a.at);
      })(),
      installedApps: installedApps.list(),
      lorebooks: books.list(),
      trashedNotes: all('SELECT token,room,title,at FROM note_trash WHERE room NOT IN (SELECT room FROM room_trash) ORDER BY at DESC,rowid DESC'),
      notes: all('SELECT * FROM notes WHERE room NOT IN (SELECT room FROM room_trash) ORDER BY title'),
      eventRules: eventRules.list(),
      eventRuleRuns: eventRules.listRuns(),
      assistantConfig: getAssistantConfig(),
    };
  }
  function summaryPreview(chat) {
    return one(
      'SELECT s.job,s.text,j.model FROM summary_previews s JOIN jobs j ON j.id=s.job WHERE s.leaf=? AND s.contextId IS ?',
      chat.leaf,
      chat.contextId,
    );
  }
  function checkBranchVersion(chat, p) {
    ensure(
      p.leaf === chat.leaf && p.contextId === chat.contextId,
      'The branch changed. Review the selected messages again.',
    );
  }
  function thread(id, opts = {}) {
    const { leaf, compact = false, pageSize } =
      typeof opts === 'string' ? { leaf: opts }
      : typeof opts === 'boolean' ? { compact: opts }
      : opts;
    const base = baseline(id);
    if (leaf && leaf !== base.leaf && one('SELECT 1 FROM turns WHERE chat=? AND id=?', id, leaf))
      base.leaf = leaf;
    const chat = tree.context(base);
    const labels = tree.labels(chat.id);
    const groups = tests.list(id);
    const runs = tree.runs(id, { compact });
    const preview = summaryPreview(chat);
    const consistencyTrial = consistency.get(id, chat.leaf, chat.contextId);
    const consistencyTrials = consistency.listForBranch(id, chat.leaf, chat.contextId);
    const recovery = one(
      'SELECT job FROM reply_recovery WHERE chat=? AND turn=? AND contextId IS ?',
      id,
      chat.leaf,
      chat.contextId,
    );
    return {
      ...(recovery && { recovery: recovery.job }),
      chat: withBooks(chat),
      thinking: tree.thinking(chat),
      canvasVersion: canvas.version(chat),
      liveView: views.access(chat),
      displayValues: valuesAccess(chat, chat.leaf, views.access(chat).scene),
      characterEdits: edits.list(chat),
      fileProposals: fileToolsAccess.pendingProposals(id),
      piProposals: piAgent.proposalsForChat(id),
      appActivity: access.activity(id),
      recentActions: history.recent(id),
      ...(labels && { labels }),
      ...(preview && { summaryPreview: preview }),
      ...(consistencyTrial && { consistencyTrial }),
      ...(consistencyTrials && { consistencyTrials }),
      comparisons: groups,
      comparison: groups.find((g) => g.status === 'running') ?? groups.at(-1),
      runs,
      ...(compact && { pagedSettings: true, pagedBodies: true, pageSize: clampPageSize(pageSize) }),
      backups: tree.list(id),
      comfyJobs: media.jobsForChat(id),
      turns: (() => {
        if (!compact) return tree.transcript(chat);
        const keepIds = new Set();
        const targets = new Map(runs.map((r) => [r.id, r.target]));
        for (const g of groups) {
          if (g.parent) keepIds.add(g.parent);
          for (const c of g.candidates || []) {
            const target = c.turn || targets.get(c.job);
            if (target) keepIds.add(target);
          }
        }
        const activeLive = live.get(id);
        if (activeLive?.target) keepIds.add(activeLive.target);
        return tree.transcript(chat, { compact: true, pageSize, keepIds });
      })(),
      extensions: extensions.list(chat, pathTo(id, chat.leaf, chat).map((t) => t.id)),
    };
  }

  function resolveModel(selection, mode) {
    ensure(selection && typeof selection.model === 'string', 'Choose an available model.');
    const continuing = mode === 'continue';
    const naming = mode === 'title';
    const auxiliary = naming || mode === 'summary';
    const conn = ensure(
      one('SELECT * ' + connections + ' WHERE id=?', selection.connection),
      'Choose a connection.',
    );
    const catalog = modelCatalog(conn);
    const engine = modelProvider({ ...conn, engines: catalog.engines }, selection.model);
    const legacy = selection.provider == null && (engine === 'custom' || engine === 'compatible');
    ensure(
      legacy || selection.provider === engine,
      'The API provider changed. Review the model settings before sending.',
    );
    const limits = JSON.parse(conn.limits || '{}');
    const reported = Object.hasOwn(limits, selection.model) ? limits[selection.model] : undefined;
    if (selection.autoContext === true) {
      ensure(
        selection.context === (reported ?? fallbackContext),
        'The context limit changed. Review the new budget before sending.',
      );
    }
    const capabilities = catalog.capabilities || {};
    const supported = Object.hasOwn(capabilities, selection.model)
      ? capabilities[selection.model]
      : undefined;
    const requested = selection.reserve ?? 0;
    ensure(Number.isSafeInteger(requested) && requested >= 0, 'Invalid token budget.');
    const reserve = naming
      ? Math.min(requested || 512, 512, Math.floor(selection.context / 4))
      : requested;
    const values = { ...selection.params };
    if (reserve > 0) values.max_tokens = reserve;
    else delete values.max_tokens;
    // A chat grammar or custom template can force a title or summary into the
    // wrong format. Leave the helper's own instructions in control.
    if (auxiliary) {
      for (const key of [
        'reasoning_budget_message',
        'template_values',
        'chat_template',
        'stop',
        'grammar',
        'json_schema',
        'logit_bias',
        'banned_strings',
      ])
        delete values[key];
    }
    const profile = {
      ...selection,
      reserve,
      contextSource:
        typeof selection.autoContext === 'boolean'
          ? selection.autoContext
            ? reported
              ? 'reported'
              : 'fallback'
            : 'manual'
          : undefined,
      params: parameters(engine, values, continuing, supported),
    };
    ensure(JSON.parse(conn.models).includes(profile.model), 'Select an available model.');
    return { conn, engine, profile, supported };
  }

  function regenCount(value = 1) {
    ensure(Number.isInteger(value) && value >= 1 && value <= maxRegens,
      'Choose a whole number of regens from 1 to ' + maxRegens + '.');
    return value;
  }

  function checkConnection(conn, model) {
    const current = one('SELECT * ' + connections + ' WHERE id=?', conn.id);
    ensure(current && current.url === conn.url && current.key === conn.key &&
      current.provider === conn.provider && JSON.parse(current.models).includes(model),
      'Connection changed before this request started.');
    return current;
  }

  // Ordinary regens stay ordinary swipe alternatives. Snapshot the branch once
  // so an earlier run never becomes part of the next run's input.
  function normalizePresetTuning(tuning) {
    const params = {};
    if (tuning?.params && typeof tuning.params === 'object') {
      Object.assign(params, tuning.params);
    }
    const skip = new Set([
      'context',
      'autoContext',
      'autoReply',
      'system',
      'authorNote',
      'thinking',
      'reserve',
      'params',
      'pre',
      'post',
    ]);
    const stringKeys = new Set([
      'reasoning_budget_message',
      'reasoning_effort',
      'grammar',
      'json_schema',
      'chat_template',
    ]);
    for (const [key, v] of Object.entries(tuning || {})) {
      if (skip.has(key) || v === '' || v == null) continue;
      if (key === 'cache_prompt' || key === 'allow_fallbacks') {
        params[key] = typeof v === 'boolean' ? v : v === 'on';
      } else if (typeof v === 'object') {
        if (Array.isArray(v) ? v.length : Object.keys(v).length) params[key] = v;
      } else if (stringKeys.has(key)) {
        params[key] = v;
      } else {
        const num = Number(v);
        if (Number.isFinite(num)) params[key] = num;
      }
    }
    if (tuning?.thinking === 'on' || tuning?.thinking === 'off') {
      params.chat_template_kwargs = { enable_thinking: tuning.thinking === 'on' };
    }
    let reserve = 0;
    if (Number.isSafeInteger(tuning?.reserve) && tuning.reserve >= 0) {
      reserve = tuning.reserve;
    } else if (tuning?.autoReply === true || tuning?.max_tokens === '' || tuning?.max_tokens == null) {
      reserve = 0;
    } else {
      const mt = Number(tuning.max_tokens);
      if (Number.isSafeInteger(mt) && mt >= 0) reserve = mt;
    }
    return {
      params,
      reserve,
      system: typeof tuning?.system === 'string' ? tuning.system : '',
      authorNote: typeof tuning?.authorNote === 'string' ? tuning.authorNote : '',
    };
  }

  function resolveGroupMemberProfile(member, fallbackSelection) {
    const ov = member?.modelOverride;
    if (!ov || !fallbackSelection) return { selection: fallbackSelection, fallback: false };
    if (ov.preset) {
      const custom = one('SELECT * FROM custom_models WHERE id=?', ov.preset);
      const conn = custom && one('SELECT * ' + connections + ' WHERE id=?', custom.connection);
      if (!custom || !conn || !JSON.parse(conn.models).includes(custom.model)) {
        return { selection: fallbackSelection, fallback: true };
      }
      let tuning = {};
      try {
        tuning = JSON.parse(custom.tuning || '{}') || {};
      } catch {}
      const limits = JSON.parse(conn.limits || '{}');
      const reported =
        Object.hasOwn(limits, custom.model) && Number.isSafeInteger(limits[custom.model]) && limits[custom.model] > 0
          ? limits[custom.model]
          : undefined;
      const autoContext = tuning.autoContext !== false;
      const manualCtx = Number(tuning.context);
      const context = autoContext
        ? (reported ?? fallbackContext)
        : Number.isSafeInteger(manualCtx) && manualCtx > 0
          ? manualCtx
          : (reported ?? fallbackContext);
      const contextSource = autoContext ? (reported ? 'reported' : 'fallback') : 'manual';
      const provider = modelProvider({ ...conn, engines: modelCatalog(conn).engines }, custom.model);
      const normalized = normalizePresetTuning(tuning);
      return {
        selection: {
          ...fallbackSelection,
          connection: custom.connection,
          provider,
          model: custom.model,
          preset: custom.id,
          autoContext,
          context,
          contextSource,
          reserve: normalized.reserve,
          system: normalized.system,
          authorNote: normalized.authorNote,
          params: normalized.params,
        },
        fallback: false,
      };
    }
    if (ov.connection && ov.model) {
      const conn = one('SELECT * ' + connections + ' WHERE id=?', ov.connection);
      if (!conn || !JSON.parse(conn.models).includes(ov.model)) {
        return { selection: fallbackSelection, fallback: true };
      }
      const limits = JSON.parse(conn.limits || '{}');
      const reported =
        Object.hasOwn(limits, ov.model) && Number.isSafeInteger(limits[ov.model]) && limits[ov.model] > 0
          ? limits[ov.model]
          : undefined;
      const provider = modelProvider({ ...conn, engines: modelCatalog(conn).engines }, ov.model);
      return {
        selection: {
          ...fallbackSelection,
          connection: conn.id,
          provider,
          model: ov.model,
          preset: undefined,
          autoContext: true,
          context: reported ?? fallbackContext,
          contextSource: reported ? 'reported' : 'fallback',
          reserve: 0,
          system: '',
          authorNote: '',
          params: {},
        },
        fallback: false,
      };
    }
    return { selection: fallbackSelection, fallback: false };
  }

  function regenerate(chat, input, repeats) {
    checkBranchVersion(chat, input);
    const target = getTurn(chat.id, input.turn || chat.leaf);
    ensure(target.role === 'assistant' && target.parent && onPath(chat, target.id),
      'Choose an assistant reply on the selected branch.');
    const path = pathTo(chat.id, target.parent, chat);
    let groupContext = null;
    if (groups.isGroup(chat.room)) {
      const allMembers = groups.listMembers(chat.room, { includeInactive: true });
      const activeMembers = allMembers.filter((m) => m.active);
      ensure(activeMembers.length > 0, 'Add at least one active character to this group.');
      const prevSp = groups.getTurnSpeaker(target.id);
      let speaker = input.speakerId
        ? allMembers.find((m) => m.id === input.speakerId)
        : prevSp
          ? allMembers.find((m) => m.id === prevSp.speakerId)
          : null;
      if (!speaker && !input.speakerId && !prevSp) {
        const recentSpeakerIds = path
          .filter((t) => t.role === 'assistant')
          .map((t) => groups.getTurnSpeaker(t.id)?.speakerId)
          .filter(Boolean);
        speaker = groups.pickNextSpeaker(chat.room, recentSpeakerIds, activeMembers) || activeMembers[0];
      }
      ensure(speaker && speaker.active, 'That character is no longer active in this group.');
      groupContext = { speaker, members: allMembers };
    }
    const effectiveRegenProfile = resolveGroupMemberProfile(groupContext?.speaker, input.profile).selection;
    const resolved = resolveModel(effectiveRegenProfile, 'regen');
    const report = assemble(
      getRoom(chat.room).card,
      withBooks(chat),
      path,
      resolved.profile,
      'regen',
      undefined,
      null,
      null,
      0,
      null,
      null,
      null,
      null,
      groupContext,
    );
    ensure(report.input + Math.max(1, report.reserve) <= report.context,
      'Increase context or reduce the reply limit.');
    const plan = {
      resolved,
      scope: chat,
      parent: target.parent,
      source: chat.leaf,
      report,
      ...(groupContext?.speaker && { speaker: groupContext.speaker }),
    };
    const candidates = Array.from({ length: repeats }, () => ({}));
    const resume = target.id === chat.leaf ? null : chat.leaf;
    return runQueue(chat, [plan], { candidates, resume, repeats });
  }

  async function compare(chat, input) {
    checkBranchVersion(chat, input);
    const repeats = regenCount(input.repeats);
    ensure(input.comparison || input.turn || repeats === 1, 'Choose an existing test to regenerate.');
    const staging = !!input.stage;
    let { profiles } = input;
    const routers = new Map();
    if (!staging && Array.isArray(profiles)) {
      for (const id of new Set(profiles.map((p) => p?.connection))) {
        if (typeof id !== 'string') continue;
        const conn = one('SELECT * ' + connections + ' WHERE id=?', id);
        if (conn?.router === 'llama-swap') routers.set(id, conn);
      }
    }
    if (routers.size) {
      profiles = await orderQueue(fetcher, profiles, routers);
      chat = getChat(chat.id);
      ensure(!live.has(chat.id), 'Stop the current reply before changing this chat.');
      checkBranchVersion(chat, input);
    }
    const old = input.comparison
      ? tests.get(chat.id, input.comparison)
      : input.turn
        ? (() => {
            const target = getTurn(chat.id, input.turn);
            ensure(
              target.role === 'assistant' && target.parent && onPath(chat, target.id),
              'Choose an assistant reply on the current branch.',
            );
            const existing = one('SELECT id FROM comparison_sets WHERE chat=? AND parent=?', chat.id, target.parent);
            return existing ? tests.get(chat.id, existing.id) : null;
          })()
        : null;
    const promoting = !old && input.turn ? getTurn(chat.id, input.turn) : null;
    ensure(
      Array.isArray(profiles) && profiles.length >= (old || promoting ? 1 : 2),
      old || promoting ? 'Choose at least one model.' : 'Choose at least two models or presets.',
    );
    if (old) {
      ensure(onPath(chat, old.parent), 'Open this comparison branch before adding models.');
      if (input.comparison)
        ensure(input.count === old.candidates.length, 'The comparison changed. Review the new replies.');
    }
    const id = old?.id || uid();
    const seen = new Set();
    const candidates = old?.candidates ? [...old.candidates] : [];
    const resume =
      old && chat.leaf !== old.parent
        ? chat.leaf
        : promoting
          ? chat.leaf
          : null;
    const plans = transaction(() => {
      let parent = old?.parent || promoting?.parent;
      if (!parent) {
        const text = clean(input.text);
        parent = append(chat.id, chat.leaf, 'user', text);
        if (input.image) attach(parent, input.image);
        if (chat.title === 'New chat')
          run('UPDATE chats SET title=? WHERE id=?', text.slice(0, 46), chat.id);
        eventRules.onSend({
          trigger: 'phrase_match',
          room: chat.room,
          chat: chat.id,
          text,
          eventId: `send:${chat.id}:${parent}`,
        });
      }
      if (promoting) {
        const prevJob = one(
          `SELECT j.id, j.model, m.connection, m.preset, c.name AS server, cm.name AS presetName
           FROM jobs j
           LEFT JOIN job_models m ON m.job=j.id
           LEFT JOIN connections c ON c.id=m.connection
           LEFT JOIN custom_models cm ON cm.id=m.preset
           WHERE j.target=? ORDER BY j.rowid DESC LIMIT 1`,
          promoting.id,
        );
        candidates.push({
          name: prevJob?.presetName || prevJob?.model || promoting.model || 'Original reply',
          model: prevJob?.model || promoting.model || '',
          server: prevJob?.server || '',
          connection: prevJob?.connection || undefined,
          preset: prevJob?.preset || undefined,
          job: prevJob?.id || undefined,
          turn: promoting.id,
          round: 1,
          original: true,
        });
      }
      const scope = withBooks(tree.context({ ...baseline(chat.id), leaf: parent }));
      const path = old?.frozen ? null : pathTo(chat.id, parent, scope);
      const card = getRoom(chat.room).card;
      let frozen = old?.frozen;
      let groupContext = null;
      if (groups.isGroup(chat.room)) {
        const members = groups.listMembers(chat.room, { includeInactive: true });
        const activeMembers = members.filter((m) => m.active);
        const speakerId = frozen?.report?.speaker?.id ||
          (promoting && groups.getTurnSpeaker(promoting.id)?.speakerId) || input.speakerId;
        let speaker = speakerId
          ? activeMembers.find((m) => m.id === speakerId)
          : null;
        if (!speaker && !speakerId) {
          const histPath = path || pathTo(chat.id, parent, scope);
          const recentSpeakerIds = histPath
            .filter((t) => t.role === 'assistant')
            .map((t) => groups.getTurnSpeaker(t.id)?.speakerId)
            .filter(Boolean);
          speaker = groups.pickNextSpeaker(chat.room, recentSpeakerIds, activeMembers) || activeMembers[0];
        }
        ensure(speaker, 'Choose an active character for this comparison.');
        groupContext = { speaker, members };
      }
      const plans = profiles.map((selection) => {
        const resolved = resolveModel(selection, 'compare');
        const { conn, profile } = resolved;
        const variantId =
          typeof selection.variant === 'string' && selection.variant.trim()
            ? selection.variant.trim().slice(0, 64)
            : undefined;
        if (variantId) profile.variant = variantId;
        const key = JSON.stringify([conn.id, profile.model, profile.preset || null, variantId || null]);
        ensure(!seen.has(key), 'Choose different models or named presets.');
        seen.add(key);
        let name =
          typeof selection.label === 'string' && selection.label.trim()
            ? selection.label.trim().slice(0, 120)
            : profile.model;
        if (profile.preset) {
          const custom = one('SELECT * FROM custom_models WHERE id=?', profile.preset);
          ensure(
            custom &&
              custom.connection === conn.id &&
              custom.model === profile.model &&
              (selection.updated == null || custom.updated === selection.updated),
            'A preset changed. Review the comparison again.',
          );
          if (!selection.label) name = custom.name;
        }
        // Find the narrowest common window without holding a separate copy
        // of a long prompt (or a base64 attachment) for every queued model.
        if (!old?.frozen) {
          const report = assemble(card, scope, path, profile, 'compare', undefined,
            null, null, 0, null, null, null, null, groupContext);
          if (!frozen || report.trimmed > frozen.report.trimmed)
            frozen = {
              report,
              character: groupContext?.speaker.name || card.name,
              user: scope.persona || 'You',
              depth: scope.depth,
            };
        }
        const savedTuning =
          selection.tuning && typeof selection.tuning === 'object' ? selection.tuning : undefined;
        const priorMatch = !selection.extension
          ? candidates.find(
              (c) =>
                c.extension &&
                c.connection === resolved.conn.id &&
                c.model === resolved.profile.model &&
                (c.preset || null) === (resolved.profile.preset || null) &&
                (c.variant || null) === (variantId || null),
            )
          : null;
        const rawExt = selection.extension || priorMatch?.extension;
        const extension =
          rawExt && typeof rawExt === 'object' && typeof rawExt.id === 'string'
            ? {
                id: rawExt.id,
                config: normalizeExtensionConfig(rawExt.id, rawExt.config || rawExt),
              }
            : undefined;
        return { resolved, parent, scope, name, variantId, savedTuning, extension, speaker: groupContext?.speaker };
      });
      if (!staging) {
        // Starting a previously staged lane replaces its empty placeholder cleanly.
        const runningKeys = new Set(
          plans.map(({ resolved: { conn, profile }, variantId }) =>
            JSON.stringify([conn.id, profile.model, profile.preset || null, variantId || null]),
          ),
        );
        for (let i = candidates.length - 1; i >= 0; i--) {
          const c = candidates[i];
          if (!c.job && !c.turn && c.staged) {
            const k = JSON.stringify([c.connection || null, c.model || null, c.preset || null, c.variant || null]);
            if (runningKeys.has(k)) candidates.splice(i, 1);
          }
        }
      }
      if (!staging) ensure(!live.has(chat.id), 'Stop the current reply before changing this chat.');
      const rounds = staging ? [{ round: 1 }] : comparisonRounds(candidates, plans, repeats);
      const extPaused = installedApps.isPaused(BUILTIN_APP_IDS.extensions);
      for (const plan of plans) {
        const { conn, profile, engine, supported } = plan.resolved;
        let planAdditions = null;
        for (const round of rounds) {
          let extensionEffects;
          if (plan.extension && !extPaused && (!staging || plan.extension.id === 'dialogue-example')) {
            const prepped = prepareTurnRequest({
              profile,
              engine,
              supported,
              mode: 'compare',
              activeExtensions: [{ id: plan.extension.id, scope: 'compare', config: plan.extension.config }],
              paused: false,
            });
            if (prepped.extensionEffects.length) extensionEffects = prepped.extensionEffects;
            if (prepped.promptAdditions && Object.keys(prepped.promptAdditions).length) {
              planAdditions = prepped.promptAdditions;
            }
          }
          candidates.push({
            name: plan.name,
            model: profile.model,
            server: conn.name,
            connection: conn.id,
            preset: profile.preset,
            ...(plan.variantId ? { variant: plan.variantId } : {}),
            ...(plan.savedTuning ? { tuning: plan.savedTuning } : {}),
            ...(plan.extension ? { extension: plan.extension } : {}),
            ...(extensionEffects ? { extensionEffects } : {}),
            ...(staging ? { staged: true } : {}),
            ...round,
          });
        }
        plan.variant = comparisonVariant(frozen, plan.resolved.profile, planAdditions);
        plan.report = comparisonReport(frozen, plan.variant);
        ensure(plan.report.input + Math.max(1, plan.report.reserve) <= plan.report.context,
          plan.name + ' needs a larger context or smaller reply limit.');
      }
      tests.start(id, chat.id, parent, candidates, old?.frozen ? null : frozen);
      if (promoting) run('UPDATE comparison_sets SET kept=? WHERE id=?', promoting.id, id);
      if (staging) run("UPDATE comparison_sets SET status='done' WHERE id=?", id);
      return plans;
    });

    if (staging) {
      changed(chat.id);
      return { comparison: id };
    }
    return runQueue(chat, plans, { candidates, comparison: id, resume, repeats });
  }

  function runQueue(chat, plans, { candidates, comparison, resume, repeats }) {
    const total = plans.length * repeats;
    const offset = candidates.length - total;
    const task = { controller: new AbortController(), candidates, comparison, resume,
      total, offset, queueId: uid(), failedLoads: new Map(),
      model: plans[0]?.resolved?.profile?.model || '', startedAt: Date.now() };
    const { signal } = task.controller;
    const order = modelQueue.ticket();
    // Dispatch order may change across chats. Keep each run's original slot
    // for the model selector, history and the first successful reply.
    const pending = plans.map((plan, i) => ({ ...plan, start: offset + i * repeats }));
    live.set(chat.id, task);
    task.done = (async () => {
      let status = 'done';
      let dispatched = 0;
      try {
        while (pending.length && !signal.aborted) {
          const url = pending[0].resolved.conn.url;
          const choices = pending.filter(p => p.resolved.conn.url === url);
          const slot = modelQueue.acquire(choices, signal, order);
          if (slot.ready) {
            task.waiting = {
              chat: chat.id, id: task.queueId, mode: comparison ? 'compare' : 'regen',
              status: 'running', model: choices[0].resolved.profile.model, target: null, error: null,
              queue: { waiting: true, position: dispatched + 1, total },
            };
            changed(chat.id);
            await slot.ready;
            task.waiting = null;
            if (!slot.entry) break;
          }
          try {
            const plan = slot.entry;
            pending.splice(pending.indexOf(plan), 1);
            const { conn, profile } = plan.resolved;
            plan.base = JSON.stringify([conn.id, profile.model]);
            for (let i = 0; i < repeats && !signal.aborted; i++) {
              task.position = ++dispatched;
              task.index = plan.start + i;
              const candidate = candidates[task.index];
              if (task.failedLoads.has(plan.base)) {
                candidate.error = task.failedLoads.get(plan.base);
                continue;
              }
              try {
                checkConnection(conn, profile.model);
                await generate(plan.scope, { profile }, { plan, task });
              } catch (error) {
                candidate.error = error.message;
              }
            }
          } finally {
            slot.release();
          }
        }
        if (task.controller.signal.aborted)
          status = task.controller.signal.reason === shutdown ? 'interrupted' : 'stopped';
      } catch (error) {
        status = 'failed';
        candidates[task.index ?? offset].error = error.message;
      } finally {
        transaction(() => {
          if (!comparison) {
            if (resume) select(chat.id, resume);
            return;
          }
          const first = candidates.slice(offset)
            .filter((c) => c.job)
            .map((c) =>
              one(
                "SELECT target FROM jobs WHERE id=? AND status='done' AND target IS NOT NULL",
                c.job,
              ),
            )
            .find(Boolean);
          if (resume) select(chat.id, resume);
          else if (first) select(chat.id, first.target);
          if (!first && status === 'done') status = 'failed';
          run(
            'UPDATE comparison_sets SET status=?, candidates=? WHERE id=?',
            status,
            JSON.stringify(candidates),
            comparison,
          );
        });
        live.delete(chat.id);
        changed(chat.id, status);
      }
    })();
    return { chat: chat.id, comparison, job: task.job || task.queueId };
  }

  async function generate(chat, options, batch, canvasResult, vaultRequest) {
    const comparing = !!batch?.task.comparison;
    const mode = batch ? (comparing ? 'compare' : 'regen') : options.mode || 'send';
    const selection = options.profile;
    const continuing = mode === 'continue';
    const summarizing = mode === 'summary';
    const naming = mode === 'title';
    const auxiliary = summarizing || naming;
    ensure(
      batch || ['send', 'speak', 'regen', 'correct', 'guided', 'retry', 'continue', 'summary', 'title'].includes(mode),
      'Unknown action.',
    );
    const isGroupRoom = groups.isGroup(chat.room);
    let earlyGroupSpeaker = null;
    if (isGroupRoom && !batch && !auxiliary) {
      const allMembers = groups.listMembers(chat.room, { includeInactive: true });
      const activeMembers = allMembers.filter((m) => m.active);
      if (activeMembers.length > 0) {
        const refTurn =
          options.turn && ['regen', 'correct', 'guided', 'continue', 'retry'].includes(mode)
            ? one('SELECT id, role FROM turns WHERE chat=? AND id=?', chat.id, options.turn)
            : chat.leaf
              ? one('SELECT id, role FROM turns WHERE chat=? AND id=?', chat.id, chat.leaf)
              : null;
        if (options.speakerId) {
          const found = allMembers.find((m) => m.id === options.speakerId);
          if (found?.active) earlyGroupSpeaker = found;
        } else if (refTurn && ['regen', 'correct', 'guided', 'continue'].includes(mode)) {
          const prevSp = groups.getTurnSpeaker(refTurn.id);
          const found = prevSp && allMembers.find((m) => m.id === prevSp.speakerId);
          if (found?.active) earlyGroupSpeaker = found;
        } else if (mode === 'retry' && refTurn) {
          const sib = one(
            `SELECT id FROM turns WHERE chat=? AND parent=? AND role='assistant' ORDER BY rowid DESC LIMIT 1`,
            chat.id,
            refTurn.id,
          );
          const prevSp = sib && groups.getTurnSpeaker(sib.id);
          const found = prevSp && allMembers.find((m) => m.id === prevSp.speakerId);
          if (found?.active) earlyGroupSpeaker = found;
        }
        if (!earlyGroupSpeaker) earlyGroupSpeaker = activeMembers[0];
      }
    }
    const effectiveSelection =
      batch || auxiliary
        ? selection
        : resolveGroupMemberProfile(earlyGroupSpeaker, selection).selection;
    const resolved = batch?.plan.resolved ?? resolveModel(effectiveSelection, mode);
    const { conn, engine, supported } = resolved;
    const candidate = comparing ? batch.task.candidates[batch.task.index] : null;
    // Repeats share a plan, but never mutate the preset or a previous run.
    const baseProfile = candidate
      ? { ...resolved.profile, params: { ...resolved.profile.params } }
      : resolved.profile;
    if (candidate && availableFields(engine,supported).seed) baseProfile.params.seed = candidate.seed;
    const extPaused = installedApps.isPaused(BUILTIN_APP_IDS.extensions);
    const activeExts =
      !comparing && !auxiliary
        ? extensions.activeForPath(chat, pathTo(chat.id, chat.leaf, chat).map((t) => t.id))
        : [];
    const preparedTurn = prepareTurnRequest({
      profile: baseProfile,
      engine,
      supported,
      mode,
      activeExtensions: activeExts,
      paused: extPaused,
      precomputedEffects: candidate?.extensionEffects || null,
    });
    const profile = preparedTurn.profile;
    const extensionEffects = preparedTurn.extensionEffects;
    const appTools = !isGroupRoom && !batch && !auxiliary && !continuing && !canvasResult && !vaultRequest;
    const memProfile = appTools ? memory.profile(chat.room) : null;
    const comfyGrant = appTools ? studioGrant(chat.room) : null;
    const comfyActive = comfyGrant?.active;
    const notePermission = appTools ? access.grant(chat) : null;
    const filePermission = appTools ? fileToolsAccess.grant(chat) : null;
    const permission = appTools ? edits.grant(chat.room) : null;
    const characterPermission = permission && {...permission,base:edits.revision(chat.room)};
    // Regeneration inherits the parent, including when editing an older reply.
    const viewBase=appTools && ['regen','correct','guided'].includes(mode)
      ? getTurn(chat.id,options.turn || chat.leaf).parent
      : mode==='retry' ? options.turn : chat.leaf;
    let viewGrant=appTools ? views.access(chat,viewBase) : null;
    let valuesGrant=appTools ? valuesAccess(chat,viewBase,viewGrant?.scene) : null;
    const desktopGrant = appTools ? desktopAppearance.promptAccess(chat) : null;
    const piWebAppsGrant = appTools && toolOptions(chat.room)?.pi_webapps ? { enabled: true } : null;
    const before = batch?.task.resume || batch?.task.lastReply || chat.leaf;
    const branchHasCanvas = (leafId) =>
      Boolean(leafId && pathTo(chat.id, leafId, chat).some((t) => t.role === 'assistant' && Boolean(extractCanvasHtml(t.content))));
    let canvasGrant = appTools && branchHasCanvas(viewBase || before) ? { enabled: true } : null;
    if (canvasResult) ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
    let { view: viewForPrompt, character: characterForPrompt, notes: notesForPrompt, memory: memoryForPrompt, comfy: comfyForPrompt, files: filesForPrompt, desktop: desktopForPrompt, values: valuesForPrompt, piWebApps: piWebAppsForPrompt, canvas: canvasForPrompt, tools: activeTools } =
      promptTools(memProfile, comfyActive ? comfyGrant : null, supported, notePermission, characterPermission, viewGrant, installedApps.pausedBuiltins(), filePermission, desktopGrant, valuesGrant, piWebAppsGrant, canvasGrant);
    function prepare() {
      if (batch) {
        const { parent, report } = batch.plan;
        const messages = providerMessages(report, picture);
        const answer = append(chat.id, parent, 'assistant', '', profile.model, batch.plan.source ?? parent);
        if (batch.plan.speaker) groups.setTurnSpeaker(answer, batch.plan.speaker.id, batch.plan.speaker.name);
        if (batch.task.resume) select(chat.id, batch.task.resume);
        return { answer, id: parent, report, messages, prior: '', priorThought: '' };
      }
      if (auxiliary) {
        checkBranchVersion(chat, options);
        if (summarizing)
          ensure(!summaryPreview(chat), 'Review the existing summary before requesting another.');
        const path = pathTo(chat.id, before, chat);
        const rows = naming ? dialogue(path, chat).slice(-6) : summarySource(path, chat);
        ensure(
          rows.length,
          naming
            ? 'Send a text message before suggesting a title.'
            : 'This branch needs at least two eligible messages.',
        );
        if (naming) {
          const report = titlePrompt(rows, profile);
          ensure(
            Number.isSafeInteger(report.context) &&
              Number.isSafeInteger(report.reserve) &&
              report.reserve >= 0 &&
              (report.reserve ? report.input + report.reserve <= report.context : report.input < report.context),
            'The selected dialogue and reply exceed the context limit. Adjust the limits before trying again.',
          );
          return {
            answer: null,
            report,
            messages: providerMessages(report, picture),
            prior: '',
            priorThought: '',
          };
        }
        const plan = planSummaryChunks(rows, profile, MAX_SUMMARY_CHUNKS);
        ensure(
          plan.ok,
          plan.reason === 'too_many_chunks'
            ? `The selected dialogue needs more than ${MAX_SUMMARY_CHUNKS} summary chunks. Increase context or switch to a larger-context model.`
            : 'The selected dialogue and reply exceed the context limit. Adjust the limits before trying again.',
        );
        const firstReport = summaryPrompt(plan.chunks[0], profile);
        return {
          answer: null,
          report: firstReport,
          messages: providerMessages(firstReport, picture),
          summaryChunks: plan.chunked ? plan.chunks : null,
          prior: '',
          priorThought: '',
        };
      }
      const card = getRoom(chat.room).card;
      let id = options.turn || before;
      if (mode === 'send') {
        const text = canvasResult ? canvas.text(chat,canvasResult) : clean(options.text);
        ensure(
          before === options.leaf,
          'This conversation changed on another device. Review it before sending.',
        );
        let parentTurn = before;
        if (options.keepComparison?.comparison && options.keepComparison?.turn) {
          const group = tests.get(chat.id, options.keepComparison.comparison);
          const chosenTurn = options.keepComparison.turn;
          const validCandidate = group.candidates.some(
            (c) =>
              c.turn === chosenTurn ||
              (c.job && one('SELECT 1 FROM jobs WHERE id=? AND target=?', c.job, chosenTurn)),
          );
          const atComparison =
            group.parent === before ||
            group.candidates.some(
              (c) =>
                c.turn === before ||
                (c.job && one('SELECT 1 FROM jobs WHERE id=? AND target=?', c.job, before)),
            );
          if (validCandidate && atComparison && getTurn(chat.id, chosenTurn).parent === group.parent) {
            select(chat.id, chosenTurn);
            run('UPDATE comparison_sets SET kept=? WHERE id=?', chosenTurn, group.id);
            Object.assign(chat, getChat(chat.id));
            parentTurn = chosenTurn;
            if (appTools) {
              viewGrant = views.access(chat, chosenTurn);
              valuesGrant = valuesAccess(chat, chosenTurn, viewGrant?.scene);
              canvasGrant = branchHasCanvas(chosenTurn) ? { enabled: true } : null;
              ({
                view: viewForPrompt,
                character: characterForPrompt,
                notes: notesForPrompt,
                memory: memoryForPrompt,
                comfy: comfyForPrompt,
                files: filesForPrompt,
                desktop: desktopForPrompt,
                values: valuesForPrompt,
                piWebApps: piWebAppsForPrompt,
                canvas: canvasForPrompt,
                tools: activeTools,
              } = promptTools(
                memProfile,
                comfyActive ? comfyGrant : null,
                supported,
                notePermission,
                characterPermission,
                viewGrant, installedApps.pausedBuiltins(), filePermission, desktopGrant, valuesGrant, piWebAppsGrant, canvasGrant,
              ));
            }
          }
        }
        if (canvasResult) ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
        id = append(chat.id, parentTurn, 'user', text);
        if (canvasResult) canvas.claim(canvasResult.result,id);
        if (options.image) attach(id, options.image);
        if (chat.title === 'New chat')
          run('UPDATE chats SET title=? WHERE id=?', text.slice(0, 46), chat.id);
      }
      if (mode === 'speak') {
        ensure(isGroupRoom, 'Consecutive speaker turns require a group room.');
        ensure(
          before === options.leaf,
          'This conversation changed on another device. Review it before sending.',
        );
      }
      const target = id ? getTurn(chat.id, id) : null;
      if (mode === 'correct' || mode === 'guided') clean(options.instruction);
      if (mode === 'speak') {
        // Any turn (user, assistant, or empty group start) is valid for a chosen speaker to reply.
      } else if (mode === 'send' || mode === 'retry') {
        ensure(target && target.role === 'user', 'Choose a user message.');
      } else {
        ensure(
          target && target.role === 'assistant' && (continuing || target.parent),
          'Choose an assistant reply.',
        );
      }
      const base = ['regen', 'correct', 'guided'].includes(mode) ? target.parent : id;
      const scope = mode === 'send' || mode === 'speak' ? chat : scopeFor(chat, id);
      const path = base ? pathTo(chat.id, mode === 'correct' ? id : base, scope) : [];
      let groupContext = null;
      if (isGroupRoom) {
        const allMembers = groups.listMembers(chat.room, { includeInactive: true });
        const activeMembers = allMembers.filter((m) => m.active);
        ensure(activeMembers.length > 0, 'Add at least one active character to this group.');
        let speaker = null;
        if (options.speakerId) {
          speaker = allMembers.find((m) => m.id === options.speakerId);
          ensure(speaker && speaker.active, 'That character is no longer active in this group.');
        } else if (target && ['regen', 'correct', 'guided', 'continue'].includes(mode)) {
          const prevSp = groups.getTurnSpeaker(target.id);
          if (prevSp) {
            speaker = allMembers.find((m) => m.id === prevSp.speakerId);
            ensure(speaker && speaker.active, `${prevSp.speakerName} has left this group and cannot generate new replies.`);
          }
        } else if (mode === 'retry' && target) {
          const sibling = one(
            `SELECT id FROM turns WHERE chat=? AND parent=? AND role='assistant' ORDER BY rowid DESC LIMIT 1`,
            chat.id,
            target.id,
          );
          const prevSp = sibling && groups.getTurnSpeaker(sibling.id);
          if (prevSp) {
            const candidate = allMembers.find((m) => m.id === prevSp.speakerId);
            if (candidate?.active) speaker = candidate;
          }
        }
        if (!speaker) {
          const recentSpeakerIds = path
            .filter((t) => t.role === 'assistant')
            .map((t) => groups.getTurnSpeaker(t.id)?.speakerId)
            .filter(Boolean);
          speaker = groups.pickNextSpeaker(chat.room, recentSpeakerIds, activeMembers) || activeMembers[0];
        }
        groupContext = { speaker, members: allMembers };
      }
      const report = assemble(
        card,
        withBooks(scope),
        path,
        profile,
        mode === 'speak' ? 'send' : mode,
        options.instruction,
        memoryForPrompt,
        comfyForPrompt,
        0,
        notesForPrompt,
        characterForPrompt,
        viewForPrompt,
        filesForPrompt,
        groupContext,
        desktopForPrompt,
        valuesForPrompt,
        piWebAppsForPrompt,
        canvasForPrompt,
      );
      ensure(
        report.reserve ? report.input + report.reserve <= report.context : report.input < report.context,
        'Increase context or reduce the reply limit.',
      );
      const messages = providerMessages(report, picture);
      const fork = continuing && one('SELECT 1 FROM turns WHERE parent=? LIMIT 1', id);
      const answer = continuing
        ? fork
          ? copyTurn(scope, target)
          : id
        : append(chat.id, base, 'assistant', '', profile.model, (mode === 'send' || mode === 'speak') ? base : scope.leaf);
      if (groupContext?.speaker) {
        groups.setTurnSpeaker(answer, groupContext.speaker.id, groupContext.speaker.name);
      }
      if (continuing && !fork) {
        // The ID survives an in-place continuation. Invalidate any edit preview
        // built against the old text even when the branch cursor does not move.
        tree.setContext({ ...scope, leaf: id }, {});
        if (id !== before) select(chat.id, id);
      }
      return {
        answer,
        messages,
        report,
        fork: !!fork,
        id,
        prior: continuing ? path.at(-1).content : '',
        priorThought: continuing ? path.at(-1).thought : '',
        revised: continuing && !!scope.revisions?.[id],
      };
    }
    const info = transaction(() => {
      const prepared = prepare();
      run('DELETE FROM reply_recovery WHERE chat=?', chat.id);
      const { answer, fork, id } = prepared;
      const job = uid();
      run(
        "INSERT INTO jobs VALUES(?,?,?,?,?,'running',NULL,?)",
        job,
        chat.id,
        answer,
        mode,
        profile.model,
        Date.now(),
      );
      if (canvasResult) history.record(chat.id,job,id,'canvas_share','shared');
      if (prepared.report.notesEnabled) access.claim(notePermission,job);
      if (prepared.report.filesEnabled) fileToolsAccess.claim(filePermission,job);
      if (batch) batch.task.candidates[batch.task.index].job = job;
      if (comparing) {
        const { task } = batch;
        run('UPDATE comparison_sets SET candidates=? WHERE id=?', JSON.stringify(task.candidates), task.comparison);
        run('INSERT INTO comparison_inputs VALUES(?,?,?)', job, task.comparison,
          JSON.stringify(batch.plan.variant));
      }
      // Remember opaque IDs for routing and attribution, never endpoints or keys.
      run('INSERT INTO job_models VALUES(?,?,?)', job, conn.id, profile.preset ?? null);
      // Prompt snapshots belong to the comparison, separate from usage statistics.
      const { context, reserve, params } = profile;
      run(
        'INSERT INTO generation_settings VALUES(?,?)',
        job,
        JSON.stringify({
          provider: engine,
          ...(comparing && { comparison: batch.task.comparison, candidate: candidate.name, round: candidate.round }),
          context,
          contextSource: profile.contextSource,
          reserve,
          params,
          ...(extensionEffects.length ? { extensionEffects } : {}),
        }),
      );
      if (extensionEffects.length) {
        prepared.report.extensionEffects = extensionEffects;
        extensions.recordEffects(chat.id, extensionEffects, job, mode);
      }
      if (fork) run('INSERT INTO continuation_forks VALUES(?,?,?)', job, id, before);
      if (!continuing && !auxiliary)
        run('INSERT INTO pending_replies VALUES(?,?)', job, mode === 'send' ? id : before);
      saveMetrics(run, job, conn.name, null, null, 0, null, null, null);
      const share = vaultRequest ? viewer.grant(getChat(chat.id),vaultRequest,job) : undefined;
      if (vaultRequest) history.record(chat.id,job,id,'vault_send','shared');
      if (mode === 'send' && !canvasResult && !vaultRequest) {
        eventRules.onSend({
          trigger: 'phrase_match', room: chat.room, chat: chat.id,
          text: clean(options.text), eventId: `send:${chat.id}:${id}`,
        });
      }
      return { ...prepared, job, share };
    });
    const { answer, job, messages, prior } = info;
    const controller = batch?.task.controller ?? new AbortController();
    const task = batch?.task ?? { controller };
    const slot = batch ? null : modelQueue.acquire([{ resolved: { conn, profile } }],
      controller.signal, modelQueue.ticket(), conn.router !== 'llama-swap');
    if (vaultRequest) task.vaultWaiting = true;
    task.waitingForSlot = !!slot?.ready;
    task.job = job;
    task.model = profile.model || '';
    task.mode = mode;
    if (!task.startedAt) task.startedAt = Date.now();
    live.set(chat.id, task);
    if (!auxiliary && !comparing) { try { prompts.remember(job, answer, info.report); } catch {} }
    changed(chat.id);
    let suggestion;
    const done = (async () => {
      let started = Date.now();
      let text = '',
        thought = info.priorThought,
        usage,
        last = 0,
        status = 'done',
        error = null;
      const thoughtStart = thought.length;
      let firstMs = null,
        reported = null;
      function record() {
        const length = text.length + thought.length - thoughtStart;
        saveMetrics(
          run,
          job,
          conn.name,
          reported,
          usage,
          Date.now() - started,
          firstMs,
          length ? info.report.input : null,
          length ? Math.ceil(length / 3) : null,
        );
      }
      let continuedVersion;
      function checkpoint() {
        record();
        last = Date.now();
        if (auxiliary || (continuing && !text.trim())) return;
        const stats = JSON.stringify({
          usage,
          ms: last - started,
          params: profile.params,
          ...(modelRounds ? { timings: { providerMs, toolMs, rounds: modelRounds, calls: totalCalls } } : {}),
        });
        if (info.revised) {
          // Stream into a new version. The previous version may be shared by another path.
          if (!continuedVersion)
            continuedVersion = tree.revise(
              getChat(chat.id),
              getTurn(chat.id, answer),
              prior + text,
              thought,
              true,
            );
          else
            run(
              'UPDATE message_revisions SET content=?,thought=? WHERE id=?',
              prior + text,
              thought,
              continuedVersion,
            );
          run('UPDATE turns SET stats=? WHERE id=?', stats, answer);
          if (info.fork) run('DELETE FROM continuation_forks WHERE job=?', job);
        } else
          run(
            'UPDATE turns SET content=?,thought=?,stats=? WHERE id=?',
            prior + text,
            thought,
            stats,
            answer,
          );
      }
      // A burst can stop between rate-limited writes. Flush the trailing
      // checkpoint even if the model pauses without sending another token.
      let timer;
      function flush() {
        clearTimeout(timer);
        timer = undefined;
        if (controller.signal.aborted) return;
        transaction(checkpoint);
        if (!auxiliary) changed(chat.id, 'delta', { id: answer, job, content: prior + text, thought });
      }
      let probed = false;

      const conversation = [...messages];
      const apps = access.session(chat,job,answer,info.report.notesEnabled ? notePermission : null,controller.signal);
      const fileSession = fileToolsAccess.session(chat,job,answer,info.report.filesEnabled ? filePermission : null,controller.signal);
      const recordCall=entry=>{
        apps.log.push(entry);
        history.record(chat.id,job,answer,entry.tool,entry.status,entry);
      };
      const characterSession=edits.session(chat,job,answer,info.report.characterEnabled ? characterPermission : null,controller.signal,recordCall,info.report.messages);
      const viewSession=views.session(chat,answer,info.report.viewEnabled ? viewGrant : null,controller.signal,recordCall);
      const valuesSession=values.session(chat,answer,info.report.valuesEnabled ? valuesGrant : null,controller.signal,recordCall,
        ()=>({
          decoration: desktopAppearance.promptAccess(chat).decorationBindings || [],
          view: viewBindings(viewSession.scene()),
          scene: viewSession.scene(),
          last: lastDisplayOutcome(chat, chat.leaf),
        }));
      const memoryCalls = [];
      const comfyCalls = [];
      const stagedActions = [];
      const failedActions = [];
      let roundTools = activeTools;
      // Enabling mid-turn cannot extend this reply. Turning off takes effect immediately.
      let unlimited = !!toolOptions(chat.room)?.unlimited;
      const MAX_ROUNDS = 4, MAX_CALLS = 8;
      let rounds = 0, totalCalls = 0;
      let providerMs = 0, toolMs = 0, modelRounds = 0;
      let releaseNotesGrant = false;
      const sumUsage = mergeUsage;
      let committedUsage;
      try {
        if (slot?.ready) {
          await slot.ready;
          started = Date.now();
          task.waitingForSlot = false;
          controller.signal.throwIfAborted();
          checkConnection(conn, profile.model);
          changed(chat.id);
        }
        if ((batch || slot?.ready) && conn.router === 'llama-swap') {
          try {
            await awaitBase(fetcher, conn, profile.model, controller.signal);
          } catch (err) {
            if (batch) task.failedLoads.set(batch.plan.base, err.message);
            throw err;
          }
          controller.signal.throwIfAborted();
          await probe(conn.id, profile.model);
          controller.signal.throwIfAborted();
          // Recheck both the connection and the cold model's actual capabilities
          // before sending the frozen prompt. No inference retries after delivery.
          const current = checkConnection(conn, profile.model);
          const catalog = modelCatalog(current);
          const now = modelProvider({ ...current, ...catalog }, profile.model);
          const fields = new Set(Object.values(availableFields(now, catalog.capabilities?.[profile.model])));
          // A cold engine may expose a narrower sampler list after loading.
          if (candidate && fields.has('seed') !== Object.hasOwn(profile.params,'seed')) {
            if (fields.has('seed')) profile.params.seed = candidate.seed;
            else delete profile.params.seed;
            run("UPDATE generation_settings SET data=json_set(data,'$.params',json(?)) WHERE job=?",
              JSON.stringify(profile.params),job);
          }
          const limit = JSON.parse(current.limits || '{}')[profile.model];
          ensure((engine === 'compatible' || engine === now) &&
            !Object.keys(profile.params).some((key) => !fields.has(key)) &&
            (!limit || info.report.input + Math.max(1, profile.reserve) <= limit),
            'The loaded model has different limits or settings. Review them and run it again.');
        }
        if (summarizing && info.summaryChunks && info.summaryChunks.length > 1) {
          let running = '';
          const totalChunks = info.summaryChunks.length;
          const chunkBudget = profile.reserve ? profile.context - profile.reserve : profile.context - 1;
          for (let idx = 0; idx < totalChunks; idx++) {
            controller.signal.throwIfAborted();
            task.progress = { current: idx + 1, total: totalChunks };
            changed(chat.id);
            let carry = running;
            let chunkReport = summaryPrompt(info.summaryChunks[idx], profile, carry);
            if (carry && chunkReport.input > chunkBudget) {
              const allowedChars = Math.max(120, (chunkBudget - summaryPrompt(info.summaryChunks[idx], profile, '').input - 20) * 2.5);
              carry = carry.slice(-Math.floor(allowedChars)).trim();
              chunkReport = summaryPrompt(info.summaryChunks[idx], profile, carry);
            }
            ensure(
              chunkReport.input <= chunkBudget,
              'The running summary and next chunk exceed the context limit. Increase context before trying again.',
            );
            let chunkText = '';
            let roundUsage;
            await complete(
              fetcher,
              conn,
              profile,
              providerMessages(chunkReport, picture),
              false,
              controller.signal,
              (fragment, thinking, tokens, model) => {
                controller.signal.throwIfAborted();
                if (typeof model === 'string' && model.trim()) reported = model;
                if ((fragment || thinking) && firstMs === null) {
                  firstMs = Date.now() - started;
                }
                if (fragment) chunkText += fragment;
                thought += thinking;
                if (tokens) {
                  roundUsage = { ...roundUsage, ...tokens };
                  usage = sumUsage(committedUsage, roundUsage);
                }
              },
              { tools: null },
            );
            if (roundUsage) {
              committedUsage = sumUsage(committedUsage, roundUsage);
              usage = committedUsage;
            }
            controller.signal.throwIfAborted();
            ensure(chunkText.trim(), 'No visible answer returned. Check the reasoning and output limits.');
            running = chunkText.trim();
          }
          task.progress = null;
          text = running;
        } else {
          let stagedCanvasHtml = '';
          let stagedCanvasTurn = '';
          while (true) {
          if (info.report.viewEnabled && !viewSession.valid()) {
            ensure(!apps.log.some(entry=>entry.tool.startsWith('view_') && entry.status==='ok'),
              'Live view access changed. Send again to continue.');
            roundTools=roundTools?.filter(tool=>!tool.function.name.startsWith('view_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.valuesEnabled && !valuesSession.valid()) {
            ensure(!apps.log.some(entry=>entry.tool.startsWith('values_') && entry.status==='ok'),
              'Shared display values changed. Send again to continue.');
            roundTools=roundTools?.filter(tool=>!tool.function.name.startsWith('values_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.characterEnabled && !characterSession.valid()) {
            ensure(!apps.log.some(entry=>entry.tool.startsWith('character_') && entry.status==='ok'),
              'Character or access changed. Send again to continue.');
            roundTools=roundTools?.filter(tool=>!tool.function.name.startsWith('character_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.notesEnabled && !apps.valid()) {
            const notesSucceeded = apps.log.some(entry=>entry.tool.startsWith('notes_') && entry.status==='ok');
            ensure(!notesSucceeded,'Notes access changed. Send again to continue.');
            if (installedApps.isPaused(BUILTIN_APP_IDS.notes)) releaseNotesGrant = true;
            roundTools = roundTools?.filter(tool=>!tool.function.name.startsWith('notes_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.memoryEnabled && (installedApps.isPaused(BUILTIN_APP_IDS.memory) || !memory.profile(chat.room).enabled)) {
            roundTools = roundTools?.filter(tool=>!tool.function.name.startsWith('memory_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.desktopEnabled && installedApps.isPaused(BUILTIN_APP_IDS.desktop)) {
            roundTools = roundTools?.filter(tool=>!tool.function.name.startsWith('desktop_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.valuesEnabled && (installedApps.isPaused(BUILTIN_APP_IDS.desktop) || installedApps.isPaused(BUILTIN_APP_IDS.view))) {
            roundTools = roundTools?.filter(tool=>!tool.function.name.startsWith('values_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (info.report.piWebAppsEnabled && !toolOptions(chat.room)?.pi_webapps) {
            roundTools = roundTools?.filter(tool=>!tool.function.name.startsWith('pi_'));
            if (!roundTools?.length) roundTools=null;
          }
          if (installedApps.isPaused(BUILTIN_APP_IDS.canvas)) {
            roundTools = roundTools?.filter(
              (tool) => !['canvas_read', 'canvas_edit', 'pi_list_webapps', 'pi_read_webapp', 'pi_edit_webapp', 'pi_build_webapp'].includes(tool.function.name),
            );
            if (!roundTools?.length) roundTools=null;
          }
          if (unlimited && !toolOptions(chat.room)?.unlimited) unlimited=false;
          if (!unlimited && (rounds>=MAX_ROUNDS || totalCalls>=MAX_CALLS)) roundTools=null;
          if (info.report.comfyEnabled && roundTools) {
            const current = studioGrant(chat.room);
            const allowed = promptTools(null,current.active ? current : null, null, null, null, null,
              installedApps.pausedBuiltins()).tools;
            roundTools = roundTools.filter(({function:{name}}) =>
              !/^(comfy|horde)_/.test(name) || allowed?.some(t=>t.function.name===name));
            if (!roundTools?.length) roundTools=null;
          }
          if (conversation.length > messages.length) {
            const extra = conversation.slice(messages.length).reduce(
              (cost, item) => cost + 6 + Math.ceil(JSON.stringify(item).length / 3), 0);
            const input = info.report.input + extra - (roundTools ? 0 : info.report.toolTokens || 0);
            ensure(input + Math.max(1, profile.reserve) <= profile.context,
              'Tool results exceed the context window. Increase context or request fewer results.');
          }
          let roundText = '';
          let roundUsage;
          let needBreak = text.length > 0 && !text.endsWith('\n');
          if (vaultRequest) {
            viewer.checkApp(vaultRequest);
            task.vaultWaiting = false;
          }
          const providerStart = Date.now();
          const outcome = await complete(
            fetcher,
            conn,
            profile,
            conversation,
            continuing,
            controller.signal,
            (fragment, thinking, tokens, model) => {
              controller.signal.throwIfAborted();
              if (typeof model === 'string' && model.trim()) reported = model;
              if ((fragment || thinking) && firstMs === null) {
                firstMs = Date.now() - started;
                if (conn.router === 'llama-swap' && !probed) {
                  probed = true;
                  void probe(conn.id, profile.model).catch(() => {});
                }
              }
              if (fragment) {
                if (needBreak) {
                  text += '\n\n';
                  needBreak = false;
                }
                roundText += fragment;
                text += fragment;
              }
              thought += thinking;
              if (tokens) {
                roundUsage = { ...roundUsage, ...tokens };
                usage = sumUsage(committedUsage, roundUsage);
              }
              const remaining = 100 - (Date.now() - last);
              if (remaining <= 0) flush();
              else
                timer ??= setTimeout(() => {
                  try {
                    flush();
                  } catch (e) {
                    controller.abort(e);
                  }
                }, remaining);
            },
            { tools: roundTools },
          );
          providerMs += Date.now() - providerStart;
          modelRounds++;
          if (roundUsage) {
            committedUsage = sumUsage(committedUsage, roundUsage);
            usage = committedUsage;
          }
          controller.signal.throwIfAborted();
          if (outcome?.toolsRejected) {
            roundTools = null;
            info.report.omissions = [
              ...(info.report.omissions || []),
              'Model tools were not accepted by this provider and were omitted.',
            ];
            if (!auxiliary) prompts.remember(job, answer, { ...info.report, memoryCalls, comfyCalls, appCalls:apps.log });
          }
          const calls = roundTools && outcome?.toolCalls?.length ? outcome.toolCalls : [];
          if (!calls.length) break;
          rounds++;
          const callsAfterRound = totalCalls + calls.length;
          const roundsRemaining = Math.max(0, MAX_ROUNDS - rounds);
          const callsRemaining = Math.max(0, MAX_CALLS - callsAfterRound);
          const nextPassFinal = !unlimited && (roundsRemaining <= 0 || callsRemaining <= 0);
          const budget = unlimited
            ? { unlimited: true, toolsNextPass: true }
            : {
                roundsRemaining,
                callsRemaining,
                toolsNextPass: !nextPassFinal,
                ...(nextPassFinal
                  ? { warning: 'Next pass is final: no further tool calls will run in this reply.' }
                  : {}),
              };
          conversation.push({
            role: 'assistant',
            content: roundText || null,
            tool_calls: calls,
          });
          const notices = [];
          let mutatedMemory = false;
          const toolsStart = Date.now();
          for (const call of calls) {
            controller.signal.throwIfAborted();
            const fn = call.function?.name || '';
            let args = {};
            let parseError = '';
            try {
              args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
            } catch {
              parseError = 'Invalid JSON tool arguments.';
            }
            const isComfyTool = fn.startsWith('comfy_') || fn.startsWith('horde_');
            const isNotesTool = fn.startsWith('notes_');
            if (unlimited && !toolOptions(chat.room)?.unlimited) unlimited=false;
            totalCalls++;
            const overBudget = !unlimited && (totalCalls>MAX_CALLS || rounds>MAX_ROUNDS);
            const offered = !overBudget && roundTools.some(tool=>tool.function.name===fn);
            const liveProfile = memory.profile(chat.room);
            const liveComfy = isComfyTool ? studioGrant(chat.room) : null;
            let payload;
            let entryLog;
            const isCharacterTool=fn.startsWith('character_');
            const isViewTool=fn.startsWith('view_');
            const isDesktopTool=fn.startsWith('desktop_');
            const isValuesTool=fn.startsWith('values_');
            const isPiTool=fn.startsWith('pi_');
            const isCanvasTool=fn==='canvas_read' || fn==='canvas_edit';
            if (isValuesTool) {
              payload=valuesSession.execute(call,parseError ? null : args,offered);
            } else if (isViewTool) {
              payload=viewSession.execute(call,parseError ? null : args,offered);
              if (fn==='view_read' && payload && !payload.error) {
                payload=augmentViewRead(payload, valuesSession.document() || valuesGrant || values.current(chat, chat.leaf), valuesSession.staged());
              }
              if (payload.staged && info.report.desktopEnabled && !installedApps.isPaused(BUILTIN_APP_IDS.desktop)) {
                payload = { ...payload, target: 'Live view panel', decoration: 'unchanged by this call' };
              }
            } else if (isCharacterTool) {
              payload=characterSession.execute(call,parseError ? null : args,offered);
            } else if (isNotesTool) {
              payload=apps.execute(call,parseError ? null : args,offered);
              if (apps.log.at(-1)?.mutated) {
                mutatedMemory = true;
                installedApps.recordRun(BUILTIN_APP_IDS.notes);
              }
            } else if (fn.startsWith('files_')) {
              payload=await fileSession.execute(call,parseError ? null : args,offered);
              const lastFileLog = fileSession.log.at(-1);
              if (lastFileLog) {
                apps.log.push(lastFileLog);
                if (lastFileLog.mutated) {
                  filesRevision = uid();
                  mutatedMemory = true;
                  installedApps.recordRun(BUILTIN_APP_IDS.files);
                }
              }
            } else if (isDesktopTool) {
              if (parseError) {
                payload = { error: parseError };
                entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
              } else if (installedApps.isPaused(BUILTIN_APP_IDS.desktop)) {
                payload = { error: 'Desktop styling is paused.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (overBudget) {
                payload = { error: 'Tool call limit reached for this turn.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (!offered) {
                payload = { error: 'This action was not offered for this reply.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else {
                try {
                  const actorName = getRoom(chat.room).card.name || 'Assistant';
                  const meta = { actor: actorName, actorKind: 'ai', chatTurn: answer };
                  if (fn === 'desktop_read' && args.decoration != null) {
                    payload = desktopAppearance.decorationPage(chat, args.decoration, args.offset);
                    installedApps.recordRun(BUILTIN_APP_IDS.desktop);
                    entryLog = { tool: fn, status: 'ok', summary: 'Read decoration HTML', readDecoration: true, at: Date.now() };
                  } else if (fn === 'desktop_read') {
                    const st = desktopAppearance.state();
                    const { decorationScope, decorationBindings } = desktopAppearance.promptAccess(chat);
                    const galleryImages = media
                      .listRoomMedia(chat.room, 20)
                      .filter((a) => a.kind === 'image')
                      .map((a) => ({
                        id: a.id,
                        url: '/api/media?id=' + encodeURIComponent(a.id),
                        prompt: a.prompt || '',
                        createdAt: a.createdAt,
                      }));
                    payload = {
                      room: chat.room,
                      chat: chat.id,
                      presets: Object.keys(DESKTOP_PRESETS),
                      ...desktopAppearance.configNames(chat.room, args.configOffset),
                      ...(decorationScope && { activeDecoration: {
                        source: decorationScope,
                        boundNames: decorationBindings || [],
                        read: { name: 'desktop_read', arguments: { decoration: 'chat' } },
                        edit: 'This result is metadata only. Read the HTML, then call desktop_update with decorationRevision and decorationEdits. view_patch only changes the separate panel; values_set updates bound data-bloom elements without editing the HTML.',
                      } }),
                      appearance: {
                        room: st.desktopAppearances.rooms[chat.room]?.data || null,
                        chat: st.desktopAppearances.chats[chat.id]?.data || null,
                      },
                      wallpapers: {
                        room: all("SELECT view,revision,mime='text/html' AS live FROM wallpapers WHERE room=?", chat.room),
                        chat: st.scopedWallpapers.filter((w) => w.scopeType === 'chat' && w.scopeId === chat.id),
                      },
                      decorations: {
                        room: st.desktopDecorations.find((d) => d.scopeType === 'room' && d.scopeId === chat.room) || null,
                        chat: st.desktopDecorations.find((d) => d.scopeType === 'chat' && d.scopeId === chat.id) || null,
                      },
                      galleryImages,
                    };
                    installedApps.recordRun(BUILTIN_APP_IDS.desktop);
                    entryLog = { tool: fn, status: 'ok', summary: 'Read desktop settings', at: Date.now() };
                  } else if (fn === 'desktop_config') {
                    payload = transaction(() => {
                      ensure(!installedApps.isPaused(BUILTIN_APP_IDS.desktop), 'Desktop styling is paused.');
                      return desktopAppearance.characterConfig(chat, args, meta);
                    });
                    mutatedMemory = true;
                    installedApps.recordRun(BUILTIN_APP_IDS.desktop);
                    const summary = args.action === 'save' ? 'Save desktop' : 'Apply desktop';
                    entryLog = { tool: fn, status: 'ok', summary, at: Date.now() };
                  } else if (fn === 'desktop_update') {
                    const scope = args.scope === 'room' ? 'room' : 'chat';
                    const preset = typeof args.preset === 'string' && Object.hasOwn(DESKTOP_PRESETS, args.preset)
                      ? DESKTOP_PRESETS[args.preset]
                      : null;
                    const styleObj = args.style && typeof args.style === 'object' ? args.style : {};
                    const lookPatch = { ...(preset?.look || {}) };
                    const themePatch = { ...(preset?.theme || {}) };
                    for (const k of ['accent', 'autoTint', 'opacity', 'mobile', 'blur', 'bubble', 'frost', 'cards', 'font', 'size']) {
                      if (styleObj[k] !== undefined) lookPatch[k] = styleObj[k];
                    }
                    if (styleObj.accent !== undefined && styleObj.autoTint === undefined) lookPatch.autoTint = false;
                    for (const k of ['surface', 'popup', 'menuOpacity', 'popOpacity', 'menuBlur', 'popBlur']) {
                      if (styleObj[k] !== undefined) themePatch[k] = styleObj[k];
                    }
                    if (args.surfaceStyle !== undefined) {
                      const { target, reset, ...patch } = args.surfaceStyle || {};
                      ensure(desktopSurfaces.includes(target), 'Choose a desktop surface or app window.');
                      ensure(reset === undefined || typeof reset === 'boolean', 'Choose true or false for reset.');
                      const style = mergeSurfaces({ [target]: patch })[target];
                      ensure((reset === true && !Object.keys(patch).length) ||
                        (reset !== true && style && Object.keys(patch).every(k => patch[k] === style[k])),
                        'Choose a color, opacity from 82 to 100, blur from 0 to 42 or reset.');
                      themePatch.surfaces = { [target]: reset ? null : style };
                    }
                    let wallpaperSpec = null;
                    if (args.wallpaper && typeof args.wallpaper === 'object') {
                      const wp = args.wallpaper;
                      const display = ['desktop', 'mobile', 'both'].includes(wp.display) ? wp.display : 'both';
                      const views = display === 'both' ? ['desktop', 'mobile'] : [display];
                      if (wp.action === 'reset') {
                        wallpaperSpec = { views, mime: '', bytes: null };
                      } else if (wp.action === 'gallery') {
                        ensure(typeof wp.mediaId === 'string' && wp.mediaId.trim(), 'Provide a Gallery mediaId.');
                        const found = validateWallpaperAsset(chat.room, wp.mediaId.trim());
                        wallpaperSpec = { views, mime: found.asset.mime, bytes: found.bytes };
                      } else if (wp.action === 'html') {
                        const html = desktopAppearance.validateHtml(
                          wp.html,
                          desktopAppearance.MAX_HTML_WALLPAPER_BYTES,
                          'Wallpaper',
                        );
                        wallpaperSpec = { views, mime: 'text/html', bytes: Buffer.from(html, 'utf8') };
                      } else {
                        throw Error('Choose wallpaper action "gallery", "html", or "reset".');
                      }
                      const framePatch = {};
                      if (wp.fit !== undefined) framePatch.fit = wp.fit;
                      if (wp.x !== undefined) framePatch.x = wp.x;
                      if (wp.y !== undefined) framePatch.y = wp.y;
                      if (wp.zoom !== undefined) framePatch.zoom = wp.zoom;
                      if (Object.keys(framePatch).length && wp.action !== 'reset') {
                        lookPatch.frames = Object.fromEntries(views.map((v) => [v, framePatch]));
                      }
                    }
                    const hasDeco = args.decoration !== undefined || args.decorationEdits !== undefined;
                    const hasLook = Object.keys(lookPatch).length > 0;
                    const hasTheme = Object.keys(themePatch).length > 0;
                    ensure(hasLook || hasTheme || wallpaperSpec || hasDeco, 'Provide preset, style, wallpaper, or decoration.');
                    const actionKind =
                      wallpaperSpec && !hasLook && !hasTheme && !hasDeco
                        ? 'wallpaper'
                        : hasDeco && !hasLook && !hasTheme && !wallpaperSpec
                          ? 'decoration'
                          : 'style';
                    const fallbackSummary =
                      args.preset
                        ? `Applied ${args.preset} theme`
                        : wallpaperSpec
                          ? wallpaperSpec.bytes === null
                            ? 'Reset wallpaper'
                            : wallpaperSpec.mime === 'text/html'
                              ? 'Applied live HTML wallpaper'
                              : 'Applied Gallery wallpaper'
                          : args.decorationEdits !== undefined
                            ? 'Edited desktop decoration'
                          : hasDeco
                            ? !String(args.decoration || '').trim()
                              ? 'Cleared decoration'
                              : 'Added ambient decoration'
                            : 'Styled desktop';
                    const summary = args.summary || fallbackSummary;
                    const saved = transaction(() => {
                      ensure(!installedApps.isPaused(BUILTIN_APP_IDS.desktop), 'Desktop styling is paused.');
                      return desktopAppearance.applyComposite(
                        {
                          scope,
                          room: chat.room,
                          chat: chat.id,
                          ...(hasLook ? { look: lookPatch } : {}),
                          ...(hasTheme ? { theme: themePatch } : {}),
                          ...(wallpaperSpec ? { wallpaper: wallpaperSpec } : {}),
                          decoration: args.decoration,
                          decorationRevision: args.decorationRevision,
                          decorationEdits: args.decorationEdits,
                        },
                        { ...meta, action: actionKind, summary },
                      );
                    });
                    mutatedMemory = true;
                    installedApps.recordRun(BUILTIN_APP_IDS.desktop);
                    const receipt = hasDeco
                      ? !saved.decorationChanged ? 'Decoration unchanged'
                        : (saved.decorationRevision ? 'Edit ' : 'Clear ') + scope + ' decoration'
                      : 'Update desktop settings';
                    payload = { ok: true, scope, revision: saved.revision, historyId: saved.historyId,
                      summary: receipt, decorationChanged: !!saved.decorationChanged,
                      ...(hasDeco && { decorationRevision: saved.decorationRevision }) };
                    entryLog = { tool: fn, status: 'ok', summary: receipt, at: Date.now() };
                  } else {
                    payload = { error: 'Unknown desktop tool: ' + fn };
                    entryLog = { tool: fn, status: 'error', error: payload.error, at: Date.now() };
                  }
                } catch (toolError) {
                  const msg = toolError instanceof Error ? toolError.message : String(toolError);
                  payload = { error: msg };
                  entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
                }
              }
              if (entryLog) apps.log.push(entryLog);
            } else if (isCanvasTool) {
              if (parseError) {
                payload = { error: parseError };
                entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
              } else if (installedApps.isPaused(BUILTIN_APP_IDS.canvas)) {
                payload = { error: 'Web apps and Canvas are paused.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (overBudget) {
                payload = { error: 'Tool call limit reached for this turn.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (!offered) {
                payload = { error: 'This action was not offered for this reply.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else {
                try {
                  const branchTurns = pathTo(chat.id, info.id || before, chat);
                  const branchCanvases = [];
                  branchTurns.forEach((t, idx) => {
                    if (t.role !== 'assistant') return;
                    const h = extractCanvasHtml(t.content);
                    if (!h) return;
                    branchCanvases.push({
                      turnId: t.id,
                      messageIndex: idx + 1,
                      title: extractCanvasTitle(h) || 'Interactive HTML canvas',
                      html: h,
                      lines: h.split('\n').length,
                      bytes: Buffer.byteLength(h, 'utf8'),
                    });
                  });

                  const requestedTurnId = String(args.turnId || '').trim();
                  const useStaged =
                    Boolean(stagedCanvasHtml) && (!requestedTurnId || requestedTurnId === stagedCanvasTurn || requestedTurnId === 'staged');
                  const targetCanvas = useStaged
                    ? {
                        turnId: stagedCanvasTurn || 'staged',
                        title: extractCanvasTitle(stagedCanvasHtml) || 'Staged HTML canvas',
                        html: stagedCanvasHtml,
                      }
                    : requestedTurnId
                      ? branchCanvases.find((c) => c.turnId === requestedTurnId)
                      : branchCanvases.at(-1);

                  ensure(
                    targetCanvas,
                    requestedTurnId
                      ? `No inline HTML canvas found for turnId "${requestedTurnId}" on this chat branch.`
                      : 'No inline HTML canvas exists on this chat branch yet.',
                  );

                  if (fn === 'canvas_read') {
                    const page = paginateTextLines(targetCanvas.html, { offset: args.offset, limit: args.limit });
                    const linkedApp = one(
                      'SELECT id, title, version FROM vault_apps WHERE room=? AND source_turn=? AND deleted_at IS NULL',
                      chat.room,
                      targetCanvas.turnId,
                    );
                    payload = {
                      turnId: targetCanvas.turnId,
                      title: targetCanvas.title,
                      stagedInThisReply: useStaged,
                      ...(linkedApp ? { installedWebApp: { appId: linkedApp.id, title: linkedApp.title, version: linkedApp.version } } : {}),
                      canvases: branchCanvases.map(({ html: _h, ...meta }) => meta),
                      ...page,
                    };
                    entryLog = { tool: fn, status: 'ok', summary: `Read inline HTML canvas · ${targetCanvas.title}`, at: Date.now() };
                  } else if (fn === 'canvas_edit') {
                    const patched = applyTextPatch(targetCanvas.html, {
                      oldText: args.oldText,
                      newText: args.newText,
                      edits: args.edits,
                      label: targetCanvas.title || 'HTML canvas',
                    });
                    ensure(Buffer.byteLength(patched.content, 'utf8') <= 512 * 1024, 'Patched HTML canvas exceeds 512 KB limit.');
                    ensure(
                      Boolean(extractCanvasHtml(patched.content) || /<html[\s>]/i.test(patched.content)),
                      'Patched content is no longer a complete HTML document.',
                    );
                    stagedCanvasHtml = patched.content.trim();
                    stagedCanvasTurn = targetCanvas.turnId;
                    recordCanvasRun();
                    payload = {
                      status: 'staged_for_reply',
                      sourceTurnId: targetCanvas.turnId,
                      title: extractCanvasTitle(stagedCanvasHtml) || targetCanvas.title,
                      edits_applied: patched.edits_applied,
                      first_changed_line: patched.first_changed_line,
                      diff: patched.diff,
                      note: 'The updated interactive HTML canvas will be attached to your reply automatically — do not paste the full HTML block again.',
                    };
                    entryLog = { tool: fn, status: 'ok', summary: `Edited inline HTML canvas · ${targetCanvas.title}`, at: Date.now() };
                  }
                } catch (toolError) {
                  const msg = toolError instanceof Error ? toolError.message : String(toolError);
                  payload = { error: msg };
                  entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
                }
              }
              if (entryLog) apps.log.push(entryLog);
            } else if (isPiTool) {
              const isWebAppPiTool =
                fn === 'pi_list_webapps' || fn === 'pi_read_webapp' || fn === 'pi_edit_webapp' || fn === 'pi_build_webapp';
              if (parseError) {
                payload = { error: parseError };
                entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
              } else if (isWebAppPiTool && installedApps.isPaused(BUILTIN_APP_IDS.canvas)) {
                payload = { error: 'Web apps and Canvas are paused.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (!toolOptions(chat.room)?.pi_webapps) {
                payload = { error: 'Pi Agent & shell is turned off for this character.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (overBudget) {
                payload = { error: 'Tool call limit reached for this turn.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else if (!offered) {
                payload = { error: 'This action was not offered for this reply.' };
                entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
              } else {
                try {
                  if (fn === 'pi_bash') {
                    const res = await execHostBash({
                      command: args.command,
                      cwd: args.cwd || defaultHostCwd(),
                      defaultCwd: defaultHostCwd(),
                      timeoutSeconds: args.timeout,
                      background: Boolean(args.background),
                      signal: controller.signal,
                    });
                    payload = res;
                    entryLog = {
                      tool: fn,
                      status: 'ok',
                      background: Boolean(args.background),
                      exitCode: Number.isInteger(res.exit_code) ? res.exit_code : undefined,
                      at: Date.now(),
                    };
                  } else if (fn === 'pi_read') {
                    payload = await readHostFile({
                      path: args.path,
                      offset: args.offset,
                      limit: args.limit,
                      defaultCwd: defaultHostCwd(),
                    });
                    entryLog = { tool: fn, status: 'ok', at: Date.now() };
                  } else if (fn === 'pi_write') {
                    payload = await writeHostFile({
                      path: args.path,
                      content: args.content,
                      defaultCwd: defaultHostCwd(),
                    });
                    entryLog = { tool: fn, status: 'ok', at: Date.now() };
                  } else if (fn === 'pi_edit') {
                    payload = await editHostFile({
                      path: args.path,
                      oldText: args.oldText,
                      newText: args.newText,
                      edits: args.edits,
                      defaultCwd: defaultHostCwd(),
                    });
                    entryLog = { tool: fn, status: 'ok', at: Date.now() };
                  } else if (fn === 'pi_task') {
                    const roomCard = getRoom(chat.room).card;
                    payload = await piAgent.runTask({
                      room: chat.room,
                      roomName: roomCard.name || 'Room',
                      chatId: chat.id,
                      turnId: answer,
                      actorName: roomCard.name || 'Character',
                      goal: args.goal,
                      cwd: args.cwd || defaultHostCwd(),
                      conn,
                      baseProfile: profile,
                      signal: controller.signal,
                    });
                    entryLog = { tool: fn, status: 'ok', at: Date.now() };
                  } else if (fn === 'pi_list_webapps') {
                    const appsList = all(
                      `SELECT a.id, a.title, a.description, a.version, a.updated_at,
                              (SELECT COUNT(*) FROM vault_app_files f WHERE f.app_id = a.id) AS file_count
                       FROM vault_apps a
                       WHERE a.room = ? AND a.deleted_at IS NULL
                       ORDER BY a.updated_at DESC`,
                      chat.room,
                    ).map((r) => ({
                      appId: r.id,
                      title: r.title,
                      description: r.description || '',
                      version: r.version,
                      bundleFiles: Number(r.file_count || 0),
                      updatedAt: r.updated_at,
                    }));
                    payload = { count: appsList.length, webApps: appsList };
                    entryLog = { tool: fn, status: 'ok', summary: `${appsList.length} web app${appsList.length === 1 ? '' : 's'}`, at: Date.now() };
                  } else if (fn === 'pi_read_webapp') {
                    payload = piAgent.readRoomWebApp({
                      room: chat.room,
                      appId: args.appId,
                      file: args.file,
                      map: Boolean(args.map),
                      offset: args.offset,
                      limit: args.limit,
                    });
                    entryLog = { tool: fn, status: 'ok', summary: `Read web app · ${payload.title} (${payload.file})`, at: Date.now() };
                  } else if (fn === 'pi_edit_webapp') {
                    const roomCard = getRoom(chat.room).card;
                    const updatedApp = piAgent.editRoomWebApp({
                      room: chat.room,
                      chatId: chat.id,
                      turnId: answer,
                      actorName: roomCard.name || 'Character',
                      appId: args.appId,
                      file: args.file,
                      oldText: args.oldText,
                      newText: args.newText,
                      edits: args.edits,
                      content: args.content,
                      deleteFile: Boolean(args.deleteFile),
                      title: args.title,
                      summary: args.summary,
                    });
                    payload = updatedApp;
                    recordCanvasRun();
                    mutatedMemory = true;
                    entryLog = {
                      tool: fn,
                      status: 'saved',
                      summary: `Edited web app · ${updatedApp.title} (v${updatedApp.version})`,
                      at: Date.now(),
                    };
                  } else if (fn === 'pi_build_webapp') {
                    const roomCard = getRoom(chat.room).card;
                    const delegated = await piAgent.runDelegated({
                      room: chat.room,
                      roomName: roomCard.name || 'Room',
                      chatId: chat.id,
                      turnId: answer,
                      actorName: roomCard.name || 'Character',
                      action: args.action,
                      appId: args.appId,
                      title: args.title,
                      goal: args.goal,
                      conn,
                      baseProfile: profile,
                      signal: controller.signal,
                    });
                    payload = delegated;
                    recordCanvasRun();
                    if (delegated.status === 'installed') mutatedMemory = true;
                    entryLog = {
                      tool: fn,
                      status: delegated.status === 'installed' ? 'saved' : delegated.status === 'proposed' ? 'proposed' : 'ok',
                      summary:
                        delegated.status === 'installed'
                          ? `${delegated.kind === 'create' ? 'Installed web app' : 'Updated web app'} · ${delegated.title}`
                          : delegated.status === 'proposed'
                            ? `${delegated.kind === 'create' ? 'Proposed web app' : 'Proposed update'} · ${delegated.title}`
                            : 'Pi finished without saving a web app',
                      at: Date.now(),
                    };
                  } else {
                    payload = { error: 'Unknown Pi tool: ' + fn };
                    entryLog = { tool: fn, status: 'error', error: payload.error, at: Date.now() };
                  }
                } catch (toolError) {
                  if (controller.signal.aborted) controller.signal.throwIfAborted();
                  const msg = toolError instanceof Error ? toolError.message : String(toolError);
                  payload = { error: msg };
                  entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
                }
              }
              if (entryLog) apps.log.push(entryLog);
            } else if (parseError) {
              payload = { error: parseError };
              entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
            } else if (isComfyTool && installedApps.isPaused(BUILTIN_APP_IDS.comfy)) {
              payload = { error: 'Media Studio is paused.' };
              entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
            } else if (overBudget) {
              payload = {error:'Tool call limit reached for this turn.'};
              entryLog = {tool:fn,status:'blocked',error:payload.error,at:Date.now()};
            } else if (fn.startsWith('horde_') && !liveComfy.horde) {
              payload = {error:'AI Horde tools are off for this character.'};
              entryLog = {tool:fn,status:'blocked',error:payload.error,at:Date.now()};
            } else if (fn.startsWith('comfy_') && !liveComfy.enabled &&
                !(liveComfy.horde && ['comfy_list_media','comfy_set_wallpaper'].includes(fn))) {
              payload = { error: 'ComfyUI tools are turned off for this profile.' };
              entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
            } else if (!isComfyTool && installedApps.isPaused(BUILTIN_APP_IDS.memory)) {
              payload = { error: 'Character Memory is paused.' };
              entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
            } else if (!isComfyTool && !liveProfile.enabled) {
              payload = { error: 'Memory is turned off for this profile.' };
              entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
            } else if (!offered) {
              payload = { error: 'This action was not offered for this reply.' };
              entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };

            } else {
              try {
                if ((fn==='comfy_set_wallpaper' || ((fn==='comfy_generate' || fn==='horde_generate') && args?.setWallpaper)) &&
                    (permission || edits.grant(chat.room))) throw Error('Wallpaper requires character artwork review.');
                if (fn === 'comfy_list_workflows') {
                  const workflows = media.listWorkflows().map((w) => ({
                    id: w.id,
                    name: w.name,
                    kind: w.kind,
                    source: w.source,
                    notes: w.notes,
                    presets: w.presets.map((pr) => pr.name),
                    bindings: w.bindings.map((b) => ({
                      key: b.key,
                      label: b.label,
                      slot: b.slot,
                      type: b.type,
                      section: b.section,
                      default: b.default,
                      ...(b.options ? { options: b.options.slice(0, 30) } : {}),
                    })),
                  }));
                  payload = { configured: !!media.getConfig().url, count: workflows.length, workflows };
                  entryLog = { tool: fn, status: 'ok', summary: workflows.length + ' workflows', at: Date.now() };
                } else if (fn === 'comfy_inspect_workflow') {
                  const inspected = await media.inspectWorkflow(args.workflowId);
                  payload = {
                    id: inspected.id,
                    name: inspected.name,
                    kind: inspected.kind,
                    notes: inspected.notes,
                    bindings: inspected.bindings,
                    presets: inspected.presets,
                    nodes: inspected.nodes.slice(0, 120),
                  };
                  entryLog = {
                    tool: fn,
                    workflow: inspected.name,
                    status: 'ok',
                    summary: inspected.nodes.length + ' inputs',
                    at: Date.now(),
                  };
                } else if (fn === 'comfy_import_workflow') {
                  const imported = await media.importWorkflow({
                    name: args.name,
                    workflowJson: args.workflowJson,
                    bindings: args.bindings,
                    source: 'import',
                  });
                  mutatedMemory = true;
                  payload = {
                    imported: true,
                    workflowId: imported.id,
                    name: imported.name,
                    kind: imported.kind,
                    bindings: imported.bindings,
                  };
                  entryLog = {
                    tool: fn,
                    workflow: imported.name,
                    status: 'ok',
                    summary: imported.bindings.length + ' UI fields mapped',
                    at: Date.now(),
                  };
                } else if (fn === 'comfy_configure_ui') {
                  const updated = await media.configureWorkflow({
                    id: args.workflowId,
                    name: args.name,
                    bindings: args.bindings,
                    presets: args.presets,
                  });
                  mutatedMemory = true;
                  payload = {
                    configured: true,
                    workflowId: updated.id,
                    name: updated.name,
                    bindings: updated.bindings,
                    presets: updated.presets,
                  };
                  entryLog = {
                    tool: fn,
                    workflow: updated.name,
                    status: 'ok',
                    summary: updated.bindings.length + ' UI fields',
                    at: Date.now(),
                  };
                } else if (fn === 'comfy_list_models') {
                  const found = media.searchModels({
                    query: args.query,
                    category: args.category,
                    limit: 30,
                  });
                  payload = found;
                  entryLog = {
                    tool: fn,
                    status: 'ok',
                    summary: found.configured ? found.count + ' models' : 'Stability Matrix not configured',
                    at: Date.now(),
                  };
                } else if (fn === 'comfy_list_media') {
                  const items = media.listRoomMedia(chat.room, args.limit).map((a) => ({
                    id: a.id,
                    kind: a.kind,
                    url: '/api/media?id=' + encodeURIComponent(a.id),
                    prompt: a.prompt,
                    workflowName: a.workflowName,
                    createdAt: a.createdAt,
                  }));
                  payload = { count: items.length, media: items };
                  entryLog = { tool: fn, status: 'ok', summary: items.length + ' items', at: Date.now() };
                } else if (fn === 'comfy_send_to_studio') {
                  const draft = media.saveStudioDraft({
                    room: chat.room,
                    workflowId: args.workflowId,
                    values: args.values || {},
                    preset: args.preset,
                    chat: chat.id,
                    turn: answer,
                    openStudio: !!args.openStudio,
                  });
                  payload = {
                    sent: true,
                    draftId: draft.id,
                    workflow: draft.workflowName,
                    values: draft.values,
                  };
                  entryLog = {
                    tool: fn,
                    workflow: draft.workflowName,
                    status: 'ok',
                    summary: 'Sent to Media Studio',
                    prompt: draft.promptText,
                    at: Date.now(),
                  };
                } else if (fn === 'comfy_set_wallpaper') {
                  const viewArg = ['desktop', 'mobile', 'both'].includes(args.view) ? args.view : 'both';
                  const views = viewArg === 'both' ? ['desktop', 'mobile'] : [viewArg];
                  if (args.reset) {
                    transaction(() => {
                      for (const v of views) run('DELETE FROM wallpapers WHERE room=? AND view=?', chat.room, v);
                    });
                    mutatedMemory = true;
                    payload = { reset: true, views };
                    entryLog = { tool: fn, status: 'ok', summary: 'Reset wallpaper (' + viewArg + ')', at: Date.now() };
                  } else {
                    const targetId =
                      args.mediaId ||
                      media.listRoomMedia(chat.room, 20).find((a) => a.kind === 'image')?.id;
                    ensure(targetId, 'No image available in this room’s Gallery.');
                    const found = validateWallpaperAsset(chat.room, targetId);
                    transaction(() => {
                      for (const v of views) {
                        run(
                          'INSERT OR REPLACE INTO wallpapers VALUES(?,?,?,?,?)',
                          chat.room,
                          v,
                          uid(),
                          found.asset.mime,
                          found.bytes,
                        );
                      }
                    });
                    mutatedMemory = true;
                    payload = { applied: true, mediaId: targetId, views };
                    entryLog = {
                      tool: fn,
                      status: 'ok',
                      summary: 'Wallpaper set (' + viewArg + ')',
                      at: Date.now(),
                    };
                  }
                } else if (fn === 'comfy_generate') {
                  ensure(!installedApps.isPaused(BUILTIN_APP_IDS.comfy), 'Media Studio is paused.');
                  const wp = ['both', 'desktop', 'mobile'].includes(args.setWallpaper)
                    ? args.setWallpaper
                    : null;
                  const created = media.createJob({
                    room: chat.room,
                    workflowId: args.workflowId,
                    values: args.values || {},
                    preset: args.preset,
                    rawOverrides: args.rawOverrides || {},
                    chat: chat.id,
                    turn: answer,
                    awaitApproval: liveComfy.confirm,
                    setWallpaper: wp,
                  });
                  history.record(chat.id,job,answer,fn,'queued',{media:created.id});
                  let submitOutcome = null;
                  if (!liveComfy.confirm) {
                    submitOutcome = await media.awaitJobSubmission(created.id);
                  }
                  if (submitOutcome && !submitOutcome.ok) {
                    payload = {
                      error: submitOutcome.error,
                      jobId: created.id,
                      status: 'failed',
                      workflow: created.workflowName,
                    };
                    entryLog = {
                      tool: fn,
                      workflow: created.workflowName,
                      status: 'error',
                      error: submitOutcome.error,
                      prompt: created.promptText,
                      at: Date.now(),
                    };
                  } else if (args.wait && !liveComfy.confirm) {
                    const done = await media.awaitJobCompletion(created.id, controller.signal);
                    if (!done.ok) {
                      payload = {
                        error: done.error || 'Media generation did not complete.',
                        jobId: created.id,
                        ...(submitOutcome?.promptId ? { promptId: submitOutcome.promptId } : {}),
                        status: done.status,
                        workflow: created.workflowName,
                      };
                      entryLog = {
                        tool: fn,
                        workflow: created.workflowName,
                        status: 'error',
                        error: payload.error,
                        prompt: created.promptText,
                        at: Date.now(),
                      };
                    } else {
                      payload = {
                        jobId: created.id,
                        ...(submitOutcome?.promptId ? { promptId: submitOutcome.promptId } : {}),
                        status: 'done',
                        workflow: created.workflowName,
                        applied: created.values,
                        media: done.media,
                        ...(wp ? { setWallpaper: wp } : {}),
                      };
                      entryLog = {
                        tool: fn,
                        workflow: created.workflowName,
                        status: 'ok',
                        summary:
                          done.media.length +
                          (done.media.length === 1 ? ' item ready' : ' items ready') +
                          (wp ? ' · wallpaper' : ''),
                        prompt: created.promptText,
                        at: Date.now(),
                      };
                    }
                  } else {
                    payload = {
                      jobId: created.id,
                      ...(submitOutcome?.promptId ? { promptId: submitOutcome.promptId } : {}),
                      status: created.status,
                      workflow: created.workflowName,
                      applied: created.values,
                      ...(wp ? { setWallpaper: wp } : {}),
                    };
                    entryLog = {
                      tool: fn,
                      workflow: created.workflowName,
                      status: 'ok',
                      summary:
                        (created.status === 'awaiting_approval' ? 'Waiting for approval' : 'Queued') +
                        (wp ? ' · wallpaper' : ''),
                      prompt: created.promptText,
                      at: Date.now(),
                    };
                  }
                } else if (fn === 'horde_list_models') {
                  const found = await media.listHordeModels({
                    query: args.query,
                    limit: args.limit || 20,
                  });
                  payload = found;
                  entryLog = {
                    tool: fn,
                    status: 'ok',
                    summary: found.models.length + ' active models',
                    at: Date.now(),
                  };
                } else if (fn === 'horde_list_styles') {
                  const found = await media.listHordeStyles({
                    query: args.query,
                    limit: args.limit || 15,
                  });
                  payload = found;
                  entryLog = {
                    tool: fn,
                    status: 'ok',
                    summary: found.styles.length + ' styles',
                    at: Date.now(),
                  };
                } else if (fn === 'horde_send_to_studio') {
                  const { preset, openStudio, ...vals } = args || {};
                  const draft = media.saveHordeStudioDraft({
                    room: chat.room,
                    values: vals,
                    preset,
                    chat: chat.id,
                    turn: answer,
                    openStudio: !!openStudio,
                  });
                  payload = {
                    sent: true,
                    draftId: draft.id,
                    backend: 'horde',
                    model: draft.workflowName,
                    values: draft.values,
                  };
                  entryLog = {
                    tool: fn,
                    workflow: draft.workflowName,
                    status: 'ok',
                    summary: 'Sent AI Horde draft to Media Studio',
                    prompt: draft.promptText,
                    at: Date.now(),
                  };
                } else if (fn === 'horde_generate') {
                  const wp = ['both', 'desktop', 'mobile'].includes(args.setWallpaper)
                    ? args.setWallpaper
                    : null;
                  const { preset, setWallpaper: _sw, ...vals } = args || {};
                  const created = media.createHordeJob({
                    room: chat.room, values: vals, preset, chat: chat.id, turn: answer,
                    awaitApproval: true, setWallpaper: wp,
                  });
                  history.record(chat.id, job, answer, fn, 'queued', { media: created.id });
                  payload = { jobId: created.id, backend:'horde', status:created.status,
                    model:created.workflowName, applied:created.values, ...(wp ? {setWallpaper:wp} : {}) };
                  entryLog = {tool:fn,workflow:created.workflowName,status:'ok',summary:'Waiting for approval',
                    prompt:created.promptText, at:Date.now()};
                } else if (fn === 'memory_search') {
                  const query = typeof args.query === 'string' ? args.query : '';
                  const matches = memory.search(chat.room, query, {
                    limit: args.limit,
                    requireEnabled: true,
                  });
                  payload = {
                    count: matches.length,
                    memories: matches.map((m) => ({
                      id: m.id,
                      content: m.content,
                      source: m.sourceAvailable
                        ? m.sourceTitle || 'Added manually'
                        : 'Original chat deleted',
                      updatedAt: m.updatedAt,
                    })),
                  };
                  entryLog = {
                    tool: fn,
                    query,
                    status: 'ok',
                    results: matches.map((m) => ({
                      id: m.id,
                      content: m.content,
                      sourceTitle: m.sourceTitle,
                      sourceAvailable: m.sourceAvailable,
                    })),
                    at: Date.now(),
                  };
                } else if (fn === 'memory_save') {
                  const saved = transaction(() => {
                    ensure(!installedApps.isPaused(BUILTIN_APP_IDS.memory), 'Character Memory is paused.');
                    return memory.save(chat.room, {
                      content: args.content,
                      chatId: chat.id,
                      chatTitle: chat.title,
                      requireEnabled: true,
                    });
                  });
                  mutatedMemory = true;
                  payload = {
                    saved: true,
                    duplicate: saved.duplicate,
                    id: saved.entry.id,
                    content: saved.entry.content,
                  };
                  entryLog = {
                    tool: fn,
                    id: saved.entry.id,
                    content: saved.entry.content,
                    duplicate: saved.duplicate,
                    status: 'ok',
                    at: Date.now(),
                  };
                  if (liveProfile.notices && !saved.duplicate)
                    notices.push({
                      room: chat.room,
                      action: 'save',
                      id: saved.entry.id,
                      content: saved.entry.content,
                    });
                } else if (fn === 'memory_update') {
                  const updated = transaction(() => {
                    ensure(!installedApps.isPaused(BUILTIN_APP_IDS.memory), 'Character Memory is paused.');
                    return memory.update(chat.room, args.id, args.content, { requireEnabled: true });
                  });
                  mutatedMemory = true;
                  payload = { updated: true, id: updated.id, content: updated.content };
                  entryLog = {
                    tool: fn,
                    id: updated.id,
                    content: updated.content,
                    status: 'ok',
                    at: Date.now(),
                  };
                  if (liveProfile.notices)
                    notices.push({
                      room: chat.room,
                      action: 'update',
                      id: updated.id,
                      content: updated.content,
                    });
                } else if (fn === 'memory_delete') {
                  const removed = transaction(() => {
                    ensure(!installedApps.isPaused(BUILTIN_APP_IDS.memory), 'Character Memory is paused.');
                    return memory.remove(chat.room, args.id, { requireEnabled: true });
                  });
                  mutatedMemory = true;
                  payload = { deleted: true, id: removed.id };
                  entryLog = {
                    tool: fn,
                    id: removed.id,
                    status: 'ok',
                    at: Date.now(),
                  };
                  if (liveProfile.notices)
                    notices.push({ room: chat.room, action: 'delete', id: removed.id });
                } else {
                  payload = { error: 'Unknown tool: ' + fn };
                  entryLog = { tool: fn, status: 'error', error: payload.error, at: Date.now() };
                }
              } catch (toolError) {
                const msg = toolError instanceof Error ? toolError.message : String(toolError);
                payload = { error: msg };
                entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
              }
            }
            // A submitted Studio job already has a receipt linked to its own lifecycle.
            if (entryLog && !((fn==='comfy_generate' || fn==='horde_generate') && payload.jobId))
              history.record(chat.id,job,answer,fn,entryLog.status,entryLog);
            if (isComfyTool) comfyCalls.push(entryLog);
            else if (!isNotesTool && !isCharacterTool && !isViewTool && !isDesktopTool && !isValuesTool && !isPiTool && !isCanvasTool) memoryCalls.push(entryLog);
            if ((isViewTool || isDesktopTool || isValuesTool) && payload && typeof payload === 'object' && !Array.isArray(payload)) {
              payload = { ...payload, budget };
            }
            if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
              if (payload.staged) {
                stagedActions.push({ tool: fn, revision: Number.isInteger(payload.revision) ? payload.revision : null });
                if (stagedActions.length > 8) stagedActions.shift();
              }
              if (payload.error) {
                failedActions.push({ tool: fn, code: typeof payload.code === 'string' ? payload.code : 'blocked' });
                if (failedActions.length > 8) failedActions.shift();
              }
            }
            conversation.push({
              role: 'tool',
              tool_call_id: call.id,
              name: fn,
              content: JSON.stringify(payload),
            });
          }
          toolMs += Date.now() - toolsStart;
          if (nextPassFinal) {
            const parts = ['Tool budget reached for this reply; no further tool calls will run.'];
            if (stagedActions.length) {
              parts.push('Staged changes (saved only if the final answer succeeds): ' +
                stagedActions.slice(-4).map((a) => a.tool + (a.revision != null ? ' revision ' + a.revision : '')).join(', ') + '.');
            }
            if (failedActions.length) {
              parts.push('Rejected or blocked calls: ' +
                failedActions.slice(-4).map((a) => a.tool + ' (' + a.code + ')').join(', ') + '.');
            }
            parts.push('Write your final reply now; do not claim those actions succeeded unless they were saved.');
            conversation.push({ role: 'system', content: parts.join(' ') });
          }
          if (!auxiliary) prompts.remember(job, answer, { ...info.report, memoryCalls, comfyCalls, appCalls:apps.log });
          for (const notice of notices) changed(chat.id, 'memory', notice);
          if (mutatedMemory) changed('');
          changed(chat.id);
          }
          if (!auxiliary && stagedCanvasHtml) {
            controller.signal.throwIfAborted();
            if (!text.trim()) text = 'Updated the interactive HTML canvas.';
            if (!extractCanvasHtml(text)) {
              text = `${text.trim()}\n\n\`\`\`html\n${stagedCanvasHtml}\n\`\`\``;
            }
          }
        }
        controller.signal.throwIfAborted();
        ensure(text.trim(), 'No visible answer returned. Check the reasoning and output limits.');
        if (summarizing) clean(text);
        if (naming) suggestion = suggestedTitle(text);
      } catch (e) {
        const reason = controller.signal.reason;
        if (reason?.name === 'AbortError') status = 'stopped';
        else if (reason === shutdown || (e instanceof StreamInterrupted && firstMs !== null))
          status = 'interrupted';
        else status = 'failed';
        if (status !== 'stopped') error = e.message;
      } finally {
        clearTimeout(timer);
        transaction(() => {
          if (text.trim()) checkpoint();
          else record();
          if (summarizing && status === 'done')
            run(
              'INSERT INTO summary_previews VALUES(?,?,?,?)',
              before,
              chat.contextId,
              job,
              text.trim(),
            );
          if (batch && Number.isFinite(usage?.cost) && usage.cost >= 0) {
            batch.task.candidates[batch.task.index].cost = usage.cost;
            run("UPDATE generation_settings SET data=json_set(data,'$.cost',?) WHERE job=?", usage.cost, job);
          }
          if (status === 'done' && !auxiliary && !continuing && info.report.loreStarts?.length)
            run('INSERT INTO lore_events VALUES(?,?)', answer, JSON.stringify(info.report.loreStarts));
          const notesSucceeded = apps.log.some(entry => entry.tool.startsWith('notes_') && entry.status === 'ok');
          if (!notesSucceeded && (releaseNotesGrant || (info.report.notesEnabled && installedApps.isPaused(BUILTIN_APP_IDS.notes)))) {
            access.release(job);
          }
          const filesSucceeded = fileSession.log.some(entry => entry.tool.startsWith('files_') && ['ok','proposed','saved'].includes(entry.status));
          if (!filesSucceeded && (releaseNotesGrant || (info.report.filesEnabled && installedApps.isPaused(BUILTIN_APP_IDS.files)))) {
            fileToolsAccess.release(job);
          }
          const viewSaved = status==='done' && viewSession.commit();
          const valuesSaved = status==='done' && valuesSession.commit();
          if (status !== 'done' && answer) {
            run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE source_turn=? AND status='pending'", Date.now(), answer);
          }
          finishJob(job, status, error, controller.signal.reason === shutdown, viewSaved, valuesSaved);
          if (batch && !comparing && status === 'done') task.lastReply = answer;
        });
        if (!auxiliary && !text.trim() && (!continuing || info.fork)) prompts.forget(answer);
        if (status === 'done' && conn.router === 'llama-swap') {
          await probe(conn.id, profile.model).catch(() => {});
        }
        if (!batch) {
          live.delete(chat.id);
          // A finished helper request has no new chat reply to announce.
          changed(chat.id, auxiliary ? 'change' : status);
        }
      }
    })();
    if (batch) return done;
    task.done = done.finally(() => { if (slot.entry) slot.release(); });
    if (naming) {
      await task.done;
      return { job, chat: chat.id, suggestion };
    }
    if (vaultRequest) return info.share;
    return canvasResult ? {job} : { job, chat: chat.id };
  }

  // Separate from generate: never assemble a dialogue prompt, claim other
  // grants, create a turn or feed provider output back for another round.
  function updateView(chat, input) {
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
  }

  function requireActive(room) {
    ensure(!one('SELECT 1 FROM room_trash WHERE room=?', room), 'Restore this character from Trash first.');
  }

  function reviewedCanvas(p) {
    const chat = getChat(p.chat);
    ensure(chat.room === p.room, 'Canvas belongs to another room.');
    const turn = tree.resolve(scopeFor(chat, p.turn), getTurn(chat.id, p.turn));
    ensure(turn.role === 'assistant', 'Select an assistant canvas.');
    const html = extractCanvasHtml(turn.content);
    ensure(html, 'No HTML found in this canvas.');
    ensure(p.reviewedHtml === undefined || p.reviewedHtml === html, 'Canvas changed. Review it again.');
    return html;
  }

  async function action(type, p = {}) {
    if (type === 'assistantReview') return assistant.review(p);
    if (type === 'assistantAsk' && p.mode === 'model') return assistant.ask(p);
    if (type === 'vaultLinkRead') return links.read(p);
    if (type === 'vaultLinkShare') return links.share(p);
    if (type === 'vaultLinkUndo') return links.undo(p);
    if (type === 'vaultLinkClear') return links.clear(p);
    if (type === 'vaultTaskRun') return tasks.start(p);
    if (type === 'vaultTaskStop') return tasks.stop(p);
    if (type === 'vaultTaskResult') return tasks.result(p);
    if (type === 'vaultEditRun') return appEdits.start(p);
    if (type === 'vaultEditStatus') return appEdits.status(p);
    if (type === 'vaultEditStop') return appEdits.stop(p);
    if (type === 'vaultEditClear') return appEdits.clear(p);
    if (type === 'vaultReply') return viewer.snapshot(p);
    if (type === 'vaultRevoke') return viewer.revoke(p.ticket);
    if (type === 'vaultFollow') return transaction(() => viewer.follow(p));
    recordRecentAction(type, p?.room || p?.activeApp || null);
    if (type==='compareCard') return edits.compare(p);
    if (type === 'runPage') {
      ensure(Array.isArray(p.ids) && p.ids.length > 0 && p.ids.length <= 20 &&
        p.ids.every(id => typeof id === 'string' && id.length <= 100), 'Choose 1 to 20 generations.');
      const chat = getChat(p.chat);
      return tree.runs(chat.id, { ids: p.ids });
    }
    if (type === 'turnPage') {
      ensure(
        Array.isArray(p.ids) &&
          p.ids.length > 0 &&
          p.ids.length <= MAX_MESSAGE_PAGE_SIZE &&
          p.ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 100),
        `Choose 1 to ${MAX_MESSAGE_PAGE_SIZE} messages.`,
      );
      const base = getChat(p.chat);
      if (p.leaf && p.leaf !== base.leaf && one('SELECT 1 FROM turns WHERE chat=? AND id=?', base.id, p.leaf))
        base.leaf = p.leaf;
      const chat = tree.context(base);
      return tree.turnPage(chat, p.ids);
    }
    if (type === 'searchTurns') {
      ensure(typeof p.query === 'string' && p.query.trim().length > 0 && p.query.length <= 200, 'Enter a search term up to 200 characters.');
      const base = getChat(p.chat);
      if (p.leaf && p.leaf !== base.leaf && one('SELECT 1 FROM turns WHERE chat=? AND id=?', base.id, p.leaf))
        base.leaf = p.leaf;
      const chat = tree.context(base);
      return tree.searchTurns(chat, p.query);
    }
    if (type === 'trashRoom' || type === 'recoverRoom') {
      transaction(() => {
        ensure(typeof p.room === 'string' && one('SELECT 1 FROM rooms WHERE id=?', p.room), 'Unknown character.');
        if (type === 'recoverRoom') {
          ensure(typeof p.token === 'string' &&
            run('DELETE FROM room_trash WHERE room=? AND token=?', p.room, p.token).changes,
            'Trash changed. Reopen Trash.');
          return;
        }
        requireActive(p.room);
        ensure(p.expectedRevision === edits.revision(p.room), 'Character changed. Reopen the editor.');
        ensure(one('SELECT 1 FROM rooms WHERE id<>? AND id NOT IN (SELECT room FROM room_trash)', p.room),
          'Keep at least one active character.');
        ensure(!all('SELECT id FROM chats WHERE room=?', p.room).some(c => live.has(c.id)) &&
          !one("SELECT 1 FROM comfy_jobs WHERE room=? AND status IN ('awaiting_approval','queued','running')", p.room),
          'Finish or stop this character’s pending jobs first.');
        run('INSERT INTO room_trash VALUES(?,?,?)', p.room, uid(), Date.now());
      });
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed('', 'sync');
      return {};
    }
    // A second device may still have the old room or a chat open.
    if (typeof p.room === 'string' && type !== 'importChat') requireActive(p.room);
    if (typeof p.chat === 'string' && type !== 'stop') {
      const target = one('SELECT room FROM chats WHERE id=?', p.chat);
      if (target) requireActive(target.room);
    }
    if (type === 'refreshAll') {
      const minAgeMs = Number.isFinite(Number(p.minAgeMs)) ? Math.max(0, Number(p.minAgeMs)) : 8000;
      const targetId = typeof p.id === 'string' && p.id ? p.id : '';
      const rows = targetId
        ? all('SELECT * ' + connections + ' WHERE id=?', targetId)
        : all('SELECT * ' + connections);
      let refreshed = 0;
      let anyChanged = false;
      for (const c of rows) {
        if (refreshes.has(c.id)) continue;
        const now = Date.now();
        if (minAgeMs > 0 && now - (lastAutoRefresh.get(c.id) || 0) < minAgeMs) continue;
        lastAutoRefresh.set(c.id, now);
        const engine = c.provider;
        const request = discover(fetcher, { ...c, provider: engine }, true);
        refreshes.set(c.id, request);
        try {
          const { models, limits, capabilities, thinkingLevels, router, runtime } = await request;
          if (refreshes.get(c.id) !== request) continue;
          refreshed++;
          const available = new Set(models);
          const retain = (raw) =>
            router === 'llama-swap' && raw
              ? Object.fromEntries(Object.entries(JSON.parse(raw)).filter(([id]) => available.has(id)))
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
    }
    if (type==='characterAccess') {
      transaction(()=>edits.configure(p));
      changed('', 'sync');
      return {};
    }
    if (['reviewCharacterEdit','approveCharacterEdit','rejectCharacterEdit','undoCharacterEdit'].includes(type)) {
      const result=transaction(()=>edits.decide(getChat(p.chat),p.id,type));
      if(type!=='reviewCharacterEdit') changed('', 'sync');
      return result;
    }
    if (type === 'fileAccess') {
      const chat = getChat(p.chat);
      ensure(chat.room === p.room, 'Room mismatch.');
      const grants = await fileToolsAccess.update(chat, p);
      changed(chat.id);
      return { grants };
    }
    if (type === 'fileProposals') return { proposals: await fileToolsAccess.listProposals(getChat(p.chat)) };
    if (type === 'applyFileProposal') {
      const chat = getChat(p.chat);
      const res = await fileToolsAccess.applyProposal(chat, p.id);
      filesRevision = uid();
      changed(chat.id);
      return res;
    }
    if (type === 'rejectFileProposal') {
      const chat = getChat(p.chat);
      const res = fileToolsAccess.rejectProposal(chat, p.id);
      changed(chat.id);
      return res;
    }
    if (type === 'noteReceipt') return access.receipt(getChat(p.chat),p.receipt);
    if (type === 'notesAccess') {
      const chat=getChat(p.chat);
      ensure(p.room===chat.room,'Open the current character’s settings.');
      const grants=transaction(()=>access.update(chat,p));
      changed('', 'sync');
      return {grants};
    }
    if (files.handles(type)) {
      const result = await files.action(type, p);
      if (['saveFile','trashFile','restoreFile','deleteFile'].includes(type)) {
        filesRevision = uid();
        changed('', 'sync');
      }
      return result;
    }
    if (type === 'readLorebook') return books.read(p.id, p.format === 'world');
    if (type === 'importLorebook') return { book: normalizeBook(p.book, p.name) };
    if (type === 'saveLorebook' || type === 'deleteLorebook') {
      const result = transaction(() => type === 'saveLorebook' ? books.save(p) : books.remove(p));
      changed('', 'sync');
      return result;
    }
    if (type === 'plan-comment') return plan.write(p);
    if (type === 'probe') return probe(p.id, p.model);
    let result = {};
    if (type === 'connect') {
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
    } else if (type === 'editConnection') {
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
    } else if (type === 'provider' && p.provider !== 'auto') {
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
    } else if (type === 'refresh' || type === 'provider') {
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
    } else if (type === 'probeThinkingLevels') {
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
    } else if (type === 'disconnect') {
      probes.delete(p.id);
      refreshes.delete(p.id);
      bumpThinkingEpoch(p.id);
      run('DELETE FROM connections WHERE id=?', p.id);
    } else if (type === 'stop') {
      const allJobs = !Object.hasOwn(p, 'job');
      ensure(allJobs || (typeof p.job === 'string' && p.job.trim()), 'Choose a job to stop.');
      let stopped = 0;
      if (!allJobs && p.kind === 'comfy') {
        const res = await media.stopJob(p.job);
        stopped += res?.stopped || 0;
      } else if (!allJobs && p.kind === 'vault') {
        if (await tasks.stopById(p.job)) stopped += 1;
      } else {
        const matched = [...live.values()].filter((t) =>
          allJobs || t.job === p.job || t.queueId === p.job || t.comparison === p.job ||
          t.candidates?.some((c, i) => i >= t.offset && c.job === p.job),
        );
        const stoppingAsk = assistant.stop(p.job);
        await cancel(matched);
        stopped += matched.length + await stoppingAsk;
        if (allJobs) {
          const mres = await media.stopJob();
          stopped += mres?.stopped || 0;
          for (const vt of tasks.listActive()) {
            if (await tasks.stopById(vt.id)) stopped += 1;
          }
        } else if (!matched.length) {
          const stoppedVault = await tasks.stopById(p.job);
          if (stoppedVault) {
            stopped += 1;
          } else if (media.listJobs().some((j) => j.id === p.job)) {
            const mres = await media.stopJob(p.job);
            stopped += mres?.stopped || 0;
          }
        }
      }
      result = { stopped };
    } else if (type === 'import') result = transaction(() => addRoom(parseCard(p)));
    else if (type === 'importChat') result = transaction(() => importChat(p));
    else if (type === 'saveCard') {
      const old = p.room
        ? JSON.parse(
            ensure(one('SELECT card FROM rooms WHERE id=?', p.room), 'Unknown character.').card,
          )
        : undefined;
      const card = editedCard(old, p.fields, p.version);
      if (p.room) transaction(()=>edits.save(p.room,card,p));
      else result = transaction(() => {
        const created=addRoom({card,image:null});
        edits.save(created.room,null,p,true);
        return created;
      });
    } else if (type === 'groupCreate') {
      const name = clean(p.name, 120);
      const memberIds = Array.isArray(p.members) ? [...new Set(p.members.filter((x) => typeof x === 'string' && x.trim()))] : [];
      ensure(memberIds.length >= 2, 'Choose at least 2 characters for a group.');
      result = transaction(() => {
        const sourceRows = memberIds.map((rid) => {
          const row = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', rid), 'Unknown character.');
          ensure(!groups.isGroup(rid), 'Choose individual characters, not another group.');
          return row;
        });
        const groupId = uid();
        const groupCard = {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: { name, description: 'Group conversation', first_mes: '' },
        };
        run('INSERT INTO rooms VALUES(?,?,?)', groupId, JSON.stringify(groupCard), sourceRows[0].image || null);
        groups.createGroup(groupId);
        const createdMembers = sourceRows.map((sr) =>
          groups.addMember(groupId, {
            sourceRoomId: sr.id,
            card: sr.card,
            image: sr.image,
            arrivalChat: null,
            arrivalTurn: null,
            allowEarlierHistory: true,
          }),
        );
        const chatId = uid();
        const now = Date.now();
        run('INSERT INTO chats VALUES(?,?,?,?,?,?,?)', chatId, groupId, name, null, '', 'You', now);
        let firstGreeting = '';
        let greetingSpeaker = null;
        for (const m of createdMembers) {
          const gg = m.card?.data?.group_only_greetings;
          if (Array.isArray(gg) && gg.find((g) => typeof g === 'string' && g.trim())) {
            firstGreeting = gg.find((g) => typeof g === 'string' && g.trim());
            greetingSpeaker = m;
            break;
          }
        }
        if (firstGreeting && greetingSpeaker) {
          const tid = append(chatId, null, 'assistant', firstGreeting);
          groups.setTurnSpeaker(tid, greetingSpeaker.id, greetingSpeaker.name);
        }
        return { room: groupId, chat: chatId, members: createdMembers };
      });
    } else if (type === 'groupClone') {
      const sourceRoomId = clean(p.sourceRoom, 120);
      const sourceChatId = clean(p.sourceChat, 120);
      const opts = {
        conversation: p.options?.conversation !== false,
        memories: p.options?.memories !== false,
        appearance: p.options?.appearance !== false,
        apps: p.options?.conversation !== false && p.options?.apps !== false,
      };
      const extraIds = Array.isArray(p.extraMembers)
        ? [...new Set(p.extraMembers.filter((x) => typeof x === 'string' && x.trim() && x !== sourceRoomId))]
        : [];
      result = transaction(() => {
        const srcRoom = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', sourceRoomId), 'Unknown source room.');
        const srcChat = ensure(one('SELECT * FROM chats WHERE id=? AND room=?', sourceChatId, sourceRoomId), 'Unknown source chat.');
        const extraRows = extraIds.map((rid) => {
          const row = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', rid), 'Unknown character.');
          ensure(!groups.isGroup(rid), 'Choose individual characters, not another group.');
          return row;
        });
        const groupName = typeof p.name === 'string' && p.name.trim()
          ? clean(p.name, 120)
          : `${cardName(srcRoom.card)} (Group)`;
        const groupId = uid();
        const groupCard = {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: { name: groupName, description: 'Cloned group session', first_mes: '' },
        };
        run('INSERT INTO rooms VALUES(?,?,?)', groupId, JSON.stringify(groupCard), srcRoom.image || null);
        groups.createGroup(groupId, groups.isGroup(sourceRoomId) ? groups.getTurnOrder(sourceRoomId) : 'manual');

        const memberIdMap = new Map();
        const sourceMembers = groups.isGroup(sourceRoomId)
          ? groups.listMembers(sourceRoomId, { includeInactive: true })
          : [];
        let primaryFoundingMember = null;
        if (groups.isGroup(sourceRoomId)) {
          for (const m of sourceMembers) {
            const img = groups.getMemberImage(m.id);
            const cloned = groups.addMember(groupId, {
              sourceRoomId: m.sourceRoom,
              card: m.card,
              image: img,
              arrivalChat: null,
              arrivalTurn: null,
              allowEarlierHistory: m.allowEarlierHistory,
            modelOverride: m.modelOverride || null,
            });
            if (!m.active) run('UPDATE group_members SET active=0 WHERE id=?', cloned.id);
            memberIdMap.set(m.id, cloned);
            if (!primaryFoundingMember && m.active) primaryFoundingMember = cloned;
          }
        } else {
          primaryFoundingMember = groups.addMember(groupId, {
            sourceRoomId: srcRoom.id,
            card: srcRoom.card,
            image: srcRoom.image,
            arrivalChat: null,
            arrivalTurn: null,
            allowEarlierHistory: true,
          });
        }

        const newChatId = uid();
        const now = Date.now();
        let newLeaf = null;
        const cloneTitle = opts.conversation ? (srcChat.title || groupName) : groupName;
        const cloneNote = opts.conversation ? (srcChat.note || '') : '';
        const clonePersona = opts.conversation ? (srcChat.persona || 'You') : 'You';
        run('INSERT INTO chats VALUES(?,?,?,?,?,?,?)', newChatId, groupId, cloneTitle, null, cloneNote, clonePersona, now);

        if (opts.conversation) {
          const srcInstr = one('SELECT system,depth FROM instructions WHERE chat=?', sourceChatId);
          if (srcInstr) run('INSERT OR REPLACE INTO instructions VALUES(?,?,?)', newChatId, srcInstr.system, srcInstr.depth);
          const srcPersona = one('SELECT description FROM persona_details WHERE chat=?', sourceChatId);
          if (srcPersona) run('INSERT OR REPLACE INTO persona_details VALUES(?,?)', newChatId, srcPersona.description);
        }

        if (opts.conversation) {
          const turnMap = new Map();
          const revMap = new Map();
          const ctxMap = new Map();
          const mapId = (map, oldId) => {
            if (!oldId) return null;
            if (!map.has(oldId)) map.set(oldId, uid());
            return map.get(oldId);
          };

          const srcRevs = all('SELECT * FROM message_revisions WHERE chat=? ORDER BY rowid', sourceChatId);
          for (const r of srcRevs) {
            run(
              'INSERT INTO message_revisions VALUES(?,?,?,?,?,?)',
              mapId(revMap, r.id),
              newChatId,
              mapId(revMap, r.previous),
              r.content,
              r.thought,
              r.at,
            );
          }
          const srcTurns = all('SELECT * FROM turns WHERE chat=? ORDER BY rowid', sourceChatId);
          for (const t of srcTurns) mapId(turnMap, t.id);
          const sourceTurnIds = new Set(turnMap.keys());

          const srcCtxs = all('SELECT id,data FROM context_versions WHERE chat=? ORDER BY rowid', sourceChatId);
          for (const c of srcCtxs) {
            const parsed = JSON.parse(c.data || '{}');
            if (parsed.revisions) {
              parsed.revisions = Object.fromEntries(
                Object.entries(parsed.revisions).map(([tid, rid]) => [mapId(turnMap, tid), mapId(revMap, rid)]),
              );
            }
            if (parsed.edits) {
              parsed.edits = Object.fromEntries(
                Object.entries(parsed.edits).map(([tid, ed]) => [mapId(turnMap, tid), ed]),
              );
            }
            if (Array.isArray(parsed.summaries)) {
              parsed.summaries = parsed.summaries
                .map((s) => {
                  const ids = Array.isArray(s?.ids)
                    ? s.ids.filter((tid) => sourceTurnIds.has(tid)).map((tid) => turnMap.get(tid))
                    : [];
                  return ids.length ? { ...s, ids } : null;
                })
                .filter(Boolean);
            }
            if (parsed.memberContext && typeof parsed.memberContext === 'object') {
              const remapped = {};
              for (const [mid, val] of Object.entries(parsed.memberContext)) {
                const cloned = memberIdMap.get(mid);
                if (cloned) remapped[cloned.id] = val;
              }
              if (Object.keys(remapped).length) parsed.memberContext = remapped;
              else delete parsed.memberContext;
            }
            run('INSERT INTO context_versions VALUES(?,?,?)', mapId(ctxMap, c.id), newChatId, JSON.stringify(parsed));
          }
          for (const t of srcTurns) {
            const newTid = mapId(turnMap, t.id);
            run(
              'INSERT INTO turns(id,chat,parent,role,content,thought,model,stats,at) VALUES(?,?,?,?,?,?,?,?,?)',
              newTid,
              newChatId,
              mapId(turnMap, t.parent),
              t.role,
              t.content,
              t.thought,
              t.model,
              t.stats,
              t.at,
            );
            const tc = one('SELECT revision FROM turn_context WHERE turn=?', t.id);
            if (tc) run('INSERT INTO turn_context VALUES(?,?)', newTid, mapId(ctxMap, tc.revision));
            const pic = one('SELECT mime,bytes FROM pictures WHERE turn=?', t.id);
            if (pic) run('INSERT INTO pictures VALUES(?,?,?)', newTid, pic.mime, pic.bytes);
            const lbl = one('SELECT name,starred FROM branch_labels WHERE turn=?', t.id);
            if (lbl) run('INSERT INTO branch_labels VALUES(?,?,?)', newTid, lbl.name, lbl.starred);
            if (t.role === 'assistant') {
              const oldSp = groups.getTurnSpeaker(t.id);
              if (oldSp && memberIdMap.has(oldSp.speakerId)) {
                const cm = memberIdMap.get(oldSp.speakerId);
                groups.setTurnSpeaker(newTid, cm.id, oldSp.speakerName);
              } else if (primaryFoundingMember) {
                groups.setTurnSpeaker(newTid, primaryFoundingMember.id, primaryFoundingMember.name);
              }
            }
            if (opts.apps) {
              const gm = one('SELECT state FROM games WHERE turn=?', t.id);
              if (gm) run('INSERT INTO games VALUES(?,?)', newTid, gm.state);
              const lv = one('SELECT document FROM live_views WHERE turn=?', t.id);
              if (lv) run('INSERT INTO live_views VALUES(?,?)', newTid, lv.document);
              const dv = one('SELECT document FROM display_values WHERE turn=?', t.id);
              if (dv) run('INSERT INTO display_values VALUES(?,?)', newTid, dv.document);
              const csvRows = all('SELECT state,summary,kind,created_at FROM canvas_save_versions WHERE turn=? ORDER BY rowid', t.id);
              for (const sv of csvRows) {
                run('INSERT INTO canvas_save_versions(id,chat,turn,state,summary,kind,created_at) VALUES(?,?,?,?,?,?,?)', uid(), newChatId, newTid, sv.state, sv.summary, sv.kind, sv.created_at);
              }
              const ch = one('SELECT hidden_at FROM canvas_hidden WHERE turn=?', t.id);
              if (ch) run('INSERT INTO canvas_hidden(turn,chat,hidden_at) VALUES(?,?,?)', newTid, newChatId, ch.hidden_at);
            }
          }
          newLeaf = mapId(turnMap, srcChat.leaf);
          run('UPDATE chats SET leaf=? WHERE id=?', newLeaf, newChatId);
          // Preserve the join boundary and the timestamp fallback for other branches.
          for (const original of sourceMembers) {
            if (!original.arrivalChat && !original.arrivalTurn) continue;
            const arrival = original.arrivalChat === sourceChatId && sourceTurnIds.has(original.arrivalTurn)
              ? turnMap.get(original.arrivalTurn) : null;
            run('UPDATE group_members SET arrival_chat=?,arrival_turn=?,joined_at=? WHERE id=?',
              newChatId, arrival, original.joinedAt, memberIdMap.get(original.id).id);
          }
          for (const { turn, leaf } of all(
            'SELECT d.* FROM branch_descendants d JOIN turns t ON t.id=d.turn WHERE t.chat=?', sourceChatId,
          )) {
            if (turnMap.has(turn) && turnMap.has(leaf))
              run('INSERT INTO branch_descendants VALUES(?,?)', turnMap.get(turn), turnMap.get(leaf));
          }
        }

        if (opts.apps) {
          const srcVaultApps = all(
            `SELECT DISTINCT a.id FROM vault_apps a
             LEFT JOIN vault_app_availability av ON av.app_id=a.id AND av.room=? AND av.enabled=1
             WHERE (a.room=? OR av.room IS NOT NULL) AND a.deleted_at IS NULL`,
            sourceRoomId,
            sourceRoomId,
          );
          for (const va of srcVaultApps) {
            canvas.shareVaultApp(va.id, groupId, { copyState: true, fromRoom: sourceRoomId });
          }
        }

        if (opts.memories) {
          const srcMems = all('SELECT content,source_title,created_at,updated_at FROM memories WHERE room=?', sourceRoomId);
          for (const m of srcMems) {
            const mid = uid();
            run(
              'INSERT INTO memories(id,room,content,source_chat,source_title,source_available,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)',
              mid,
              groupId,
              m.content,
              newChatId,
              m.source_title || srcChat.title || groupName,
              m.created_at,
              m.updated_at,
            );
            run('INSERT INTO memories_fts(content,memory_id,room) VALUES(?,?,?)', m.content, mid, groupId);
          }
        }

        if (opts.appearance) {
          desktopAppearance.cloneAppearance(sourceRoomId, sourceChatId, groupId, newChatId);
        }

        for (const er of extraRows) {
          groups.addMember(groupId, {
            sourceRoomId: er.id,
            card: er.card,
            image: er.image,
            arrivalChat: newChatId,
            arrivalTurn: newLeaf,
            allowEarlierHistory: false,
          });
        }

        return { room: groupId, chat: newChatId };
      });
    } else if (type === 'groupAddMember') {
      const roomId = clean(p.room, 120);
      const sourceRoomId = clean(p.sourceRoom, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      ensure(!groups.isGroup(sourceRoomId), 'Choose an individual character.');
      const src = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', sourceRoomId), 'Unknown character.');
      const destination = p.chat || p.chatId;
      const activeChat = destination
        ? ensure(one('SELECT id,leaf FROM chats WHERE id=? AND room=?', destination, roomId), 'Stale chat. Choose a chat in this group.')
        : one('SELECT id,leaf FROM chats WHERE room=? ORDER BY updated DESC LIMIT 1', roomId);
      const member = groups.addMember(roomId, {
        sourceRoomId: src.id,
        card: src.card,
        image: src.image,
        arrivalChat: activeChat?.id || null,
        arrivalTurn: activeChat?.leaf || null,
        allowEarlierHistory: p.allowEarlierHistory === true,
      });
      result = { member };
    } else if (type === 'groupRemoveMember') {
      const roomId = clean(p.room, 120);
      const memberId = clean(p.memberId, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      const activeCount = groups.listMembers(roomId, { includeInactive: false }).length;
      ensure(activeCount > 1, 'A group must keep at least one active character.');
      const member = groups.removeMember(roomId, memberId);
      result = { member };
    } else if (type === 'groupUpdateMember') {
      const roomId = clean(p.room, 120);
      const memberId = clean(p.memberId, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      const member = groups.updateMember(roomId, memberId, p);
      result = { member };
    } else if (type === 'groupSetTurnOrder') {
      const roomId = clean(p.room, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      const nextOrder = clean(p.turnOrder, 40).toLowerCase();
      ensure(GROUP_TURN_ORDERS.includes(nextOrder), 'Choose manual, round_robin, or least_recent.');
      const turnOrder = groups.setTurnOrder(roomId, nextOrder);
      result = { turnOrder };
    } else if (type === 'room')
      result = transaction(() =>
        addRoom({
          card: {
            name: clean(p.name),
            description: p.description || '',
            tags: Array.isArray(p.tags) ? p.tags : [],
            first_mes: p.greeting || '',
          },
          image: null,
        }),
      );
    else if (type === 'htmlWallpaper') {
      getRoom(p.room);
      ensure(['desktop','mobile','both'].includes(p.view), 'Unknown display.');
      ensure(typeof p.reviewedHtml === 'string', 'Review the wallpaper first.');
      const bytes = Buffer.from(reviewedCanvas(p));
      ensure(bytes.length <= 512 * 1024, 'Keep HTML wallpapers under 512 KB.');
      const views = p.view === 'both' ? ['desktop','mobile'] : [p.view];
      result = transaction(() =>
        desktopAppearance.setRoomWallpaper(
          { roomId: p.room, views, mime: 'text/html', bytes },
          { summary: 'Applied HTML wallpaper' },
        ),
      );
    } else if (type === 'appVisibility') {
      result = transaction(() => desktopAppearance.setVisibility(p));
    } else if (type === 'desktopAppearance') {
      result = transaction(() => desktopAppearance.save(p));
    } else if (type === 'resetDesktopAppearance') {
      result = transaction(() => desktopAppearance.reset(p));
    } else if (type === 'desktopSaveDefaultTheme') {
      result = transaction(() => desktopAppearance.saveAsDefaultTheme(p));
    } else if (type === 'desktopResetDefaultTheme') {
      result = transaction(() => desktopAppearance.resetDefaultTheme(p));
    } else if (type === 'desktopDecoration') {
      result = transaction(() => desktopAppearance.setDecoration(p));
    } else if (type === 'desktopUndo') {
      result = transaction(() => desktopAppearance.undo(p));
    } else if (type === 'desktopConfigSave') {
      result = transaction(() => desktopAppearance.saveConfig(p));
    } else if (type === 'desktopConfigList') {
      return { configs: desktopAppearance.listConfigs(p.room) };
    } else if (type === 'desktopConfigApply') {
      result = transaction(() => desktopAppearance.applyConfig(p));
    } else if (type === 'desktopConfigDelete') {
      result = transaction(() => desktopAppearance.deleteConfig(p));
    } else if (type === 'wallpaper') {
      ensure(['desktop', 'mobile'].includes(p.view), 'Unknown display.');
      const scope = p.scope || 'room';
      if (scope === 'room') {
        getRoom(p.room);
        if (p.image === null) {
          result = transaction(() =>
            desktopAppearance.setRoomWallpaper(
              { roomId: p.room, views: [p.view], mime: '', bytes: null },
              { summary: `Reset ${p.view} wallpaper` },
            ),
          );
        } else if (p.mediaId) {
          const found = validateWallpaperAsset(p.room, p.mediaId);
          result = transaction(() =>
            desktopAppearance.setRoomWallpaper(
              { roomId: p.room, views: [p.view], mime: found.asset.mime, bytes: found.bytes },
              { summary: `Updated ${p.view} wallpaper` },
            ),
          );
        } else {
          const { mime, bytes } = parseImage(p.image);
          result = transaction(() =>
            desktopAppearance.setRoomWallpaper(
              { roomId: p.room, views: [p.view], mime, bytes },
              { summary: `Updated ${p.view} wallpaper` },
            ),
          );
        }
      } else {
        ensure(scope === 'chat', 'Wallpapers can only be scoped to a room or chat.');
        const target = desktopAppearance.resolveTarget({ ...p, scope });
        if (p.image === null) {
          result = transaction(() =>
            desktopAppearance.setScopedWallpaper({ ...target, view: p.view, mime: '', bytes: null }),
          );
        } else if (p.mediaId) {
          const found = validateWallpaperAsset(target.roomId, p.mediaId);
          result = transaction(() =>
            desktopAppearance.setScopedWallpaper({
              ...target,
              view: p.view,
              mime: found.asset.mime,
              bytes: found.bytes,
            }),
          );
        } else {
          const { mime, bytes } = parseImage(p.image);
          result = transaction(() =>
            desktopAppearance.setScopedWallpaper({ ...target, view: p.view, mime, bytes }),
          );
        }
      }
    } else if (type === 'persona') result = transaction(() => personas.save(p));
    else if (type === 'defaultPersona') personas.setDefault(p);
    else if (type === 'deletePersona') transaction(() => personas.remove(p));
    else if (type === 'restoreCard') {
      transaction(()=>edits.restore(p));
    } else if (type === 'card') {
      const old = JSON.parse(one('SELECT card FROM rooms WHERE id=?', p.room).card);
      const fields = character(old);
      for (const key of [
        'name',
        'description',
        'personality',
        'scenario',
        'first_mes',
        'system_prompt',
        'post_history_instructions',
        'mes_example',
      ]) {
        if (typeof p[key] === 'string') fields[key] = p[key];
      }
      if (Array.isArray(p.tags)) fields.tags = p.tags.map((t) => clean(t, 100)).slice(0, 100);
      character(old);
      transaction(() => {
        edits.snapshot(p.room, [], p.source === 'import' ? 'import' : 'user', p.at);
        run('UPDATE rooms SET card=? WHERE id=?', JSON.stringify(old), p.room);
      });
    } else if (type === 'modelFavorite' || type === 'importModelFavorites') {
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
    } else if (type === 'saveCustomModel') {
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
    } else if (type === 'deleteCustomModel') {
      const previous = one('SELECT updated FROM custom_models WHERE id=?', p.id);
      ensure(!previous || previous.updated === p.expectedUpdated,
        'This preset changed on another screen. Reopen it before deleting.');
      const res = run('DELETE FROM custom_models WHERE id=?', p.id);
      ensure(res.changes > 0, 'Custom model not found.');
      run('DELETE FROM model_favorites WHERE ref=?', 'custom:' + p.id);
      result = { deleted: p.id };
    } else if (type === 'memoryProfile') {
      result = { memory: transaction(() => memory.setProfile(p.room, p)) };
    } else if (type === 'memoryAdd') {
      result = { entry: transaction(() => memory.save(p.room, { content: p.content })).entry };
    } else if (type === 'memoryUpdate' || type === 'memoryDelete') {
      result = transaction(() => {
        memory.checkReviewed(p.room, p.id, p.expectedUpdated);
        return type === 'memoryDelete'
          ? memory.remove(p.room, p.id)
          : { entry: memory.update(p.room, p.id, p.content) };
      });
    } else if (type === 'comfyConfig') {
      result = await media.setConfig(p.url);
    } else if (type === 'comfySync') {
      result = await media.syncFromComfy();
    } else if (type === 'smConfig') {
      result = { stabilityMatrix: media.setStabilityMatrixPath(p.path) };
    } else if (type === 'smSyncWorkflows') {
      result = await media.syncStabilityMatrixWorkflows();
    } else if (type === 'comfyImport') {
      result = { workflow: await media.importWorkflow(p) };
    } else if (type === 'comfyConfigure') {
      result = { workflow: await media.configureWorkflow(p) };
    } else if (type === 'comfyDeleteWorkflow') {
      result = media.deleteWorkflow(p.id);
    } else if (type === 'roomToolOptions') {
      getRoom(p.room);
      const current = toolOptions(p.room);
      const remote = media.getHordeConfig();
      if (p.horde === true) ensure(remote.enabled && p.baseUrl === remote.baseUrl,
        'AI Horde connection changed. Review the endpoint again.');
      const base = typeof p.horde === 'boolean' ? (p.horde ? remote.baseUrl : null) : current?.horde_base;
      const unlimited = typeof p.unlimited === 'boolean' ? p.unlimited : !!current?.unlimited;
      const piWebApps = typeof p.piWebApps === 'boolean' ? p.piWebApps : !!current?.pi_webapps;
      run('INSERT OR REPLACE INTO room_tool_options(room,horde_base,unlimited,pi_webapps) VALUES(?,?,?,?)',
        p.room, base ?? null, Number(unlimited), Number(piWebApps));
      result = {ok:true};
    } else if (type === 'comfyGrant') {
      result = { comfy: transaction(() => media.setGrant(p.room, p)) };
    } else if (type === 'comfyRun') {
      result = { job: media.createJob(p) };
    } else if (type === 'comfyApprove') {
      const pending = one('SELECT room,turn,backend FROM comfy_jobs WHERE id=?', p.id);
      if (pending?.turn && pending.backend==='horde')
        ensure(studioGrant(pending.room).horde,'AI Horde tools are off for this character.');
      result = { job: media.approveJob(p.id) };
    } else if (type === 'comfyDismiss') {
      result = { job: media.dismissJob(p.id) };
    } else if (type === 'comfyStop') {
      result = await media.stopJob(p.id);
    } else if (type === 'comfyClearDraft') {
      result = media.clearStudioDraft(p.room, p.id);
    } else if (type === 'hordeConfig') {
      const previousEndpoint=media.getHordeConfig().baseUrl;
      result = await media.setHordeConfig(p || {});
      // Proposals made for one service cannot follow the owner to another.
      if (!result.config.enabled || result.config.baseUrl!==previousEndpoint) {
        transaction(()=>{
          run('UPDATE room_tool_options SET horde_base=NULL WHERE horde_base IS NOT NULL');
          run(`UPDATE comfy_jobs SET status='dismissed', stage='Endpoint changed', updated_at=?
            WHERE backend='horde' AND status='awaiting_approval'`, Date.now());
        });
      }
    } else if (type === 'hordeBackend') {
      result = media.setActiveBackend(p?.backend);
    } else if (type === 'hordeRun') {
      result = { job: media.createHordeJob(p || {}) };
    } else if (type === 'hordePresetSave') {
      result = { preset: media.saveHordePreset(p || {}) };
    } else if (type === 'hordePresetDelete') {
      result = media.deleteHordePreset(p?.id);
    } else if (type === 'diagnosticSettings') {
      if (p.room != null && p.room !== '') getRoom(p.room);
      result = {
        diagnostics: {
          ...diagnostics.setEnabled(!!p.enabled, p.expectedRevision),
          disclosures: diagnostics.listDisclosures(30, p.room || null),
        },
      };
    } else if (type === 'diagnosticPreview') {
      getRoom(p.room);
      const conns = all('SELECT id,name,url,models,provider ' + connections);
      let conn = p.connectionId ? conns.find((c) => c.id === p.connectionId) : null;
      let modelId = String(p.modelId || '').trim();
      if (!conn) {
        conn = conns.find((c) => {
          try {
            return JSON.parse(c.models || '[]').length > 0;
          } catch {
            return false;
          }
        }) || conns[0];
      }
      ensure(conn, 'Connect a model API before explaining a failed job.');
      const models = JSON.parse(conn.models || '[]');
      if (!modelId) modelId = models[0] || '';
      ensure(modelId && (!models.length || models.includes(modelId)), 'Choose an available model on the selected connection.');
      return diagnostics.preview({
        room: p.room,
        jobId: p.jobId,
        connection: conn,
        modelId,
      });
    } else if (type === 'diagnosticExplain') {
      getRoom(p.room);
      const conn = one('SELECT * ' + connections + ' WHERE id=?', p.connectionId);
      ensure(conn, 'The approved model connection is no longer available.');
      const models = JSON.parse(conn.models || '[]');
      ensure(
        !models.length || models.includes(p.modelId),
        'The approved model is no longer available on this connection.',
      );
      const claimed = diagnostics.claimApproval({
        approvalId: p.approvalId,
        room: p.room,
        jobId: p.jobId,
        connectionId: p.connectionId,
        modelId: p.modelId,
        connectionUrl: conn.url,
      });
      const messages = [
        { role: 'system', content: DIAGNOSTIC_SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(claimed.report, null, 2) },
      ];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(Error('Diagnostic request timed out.')), 60000);
      let text = '';
      try {
        await complete(
          fetcher,
          conn,
          { model: claimed.modelId, params: { max_tokens: 450, temperature: 0.2 } },
          messages,
          false,
          controller.signal,
          (fragment) => {
            text += fragment;
          },
          { tools: null },
        );
        const explanation = clean(text, 4000) || 'No explanation was returned by the model.';
        const summary = `Explained ${claimed.report.stage} (${claimed.report.errorCode}) via ${claimed.destinationRemote ? 'Remote' : 'Local'} · ${claimed.modelId}`;
        const disclosure = diagnostics.recordDisclosure({
          approvalId: claimed.approvalId,
          room: claimed.room,
          chat: claimed.chat,
          turn: claimed.turn,
          jobId: claimed.jobId,
          workflowName: claimed.workflowName,
          destinationLabel: claimed.destinationLabel,
          destinationRemote: claimed.destinationRemote,
          status: 'ok',
          summary,
          payloadJson: claimed.payloadJson,
          explanation,
        });
        changed(claimed.chat || '');
        return { explanation, disclosure };
      } catch (err) {
        const summary = `Diagnostic failed (${claimed.report.errorCode}) via ${claimed.destinationRemote ? 'Remote' : 'Local'} · ${claimed.modelId}`;
        diagnostics.recordDisclosure({
          approvalId: claimed.approvalId,
          room: claimed.room,
          chat: claimed.chat,
          turn: claimed.turn,
          jobId: claimed.jobId,
          workflowName: claimed.workflowName,
          destinationLabel: claimed.destinationLabel,
          destinationRemote: claimed.destinationRemote,
          status: 'failed',
          summary,
          payloadJson: claimed.payloadJson,
        });
        changed(claimed.chat || '');
        throw err;
      } finally {
        clearTimeout(timeout);
      }
    } else if (type === 'vaultSaveApp') {
      getRoom(p.room);
      if (p.install) ensure(p.chat && p.turn && typeof p.reviewedHtml === 'string', 'Review the app first.');
      let html = typeof p.html === 'string' ? p.html : '';
      let initialState = null;
      let sourceChat = null;
      let sourceTurn = null;
      if (p.chat && p.turn) {
        html = reviewedCanvas(p);
        sourceChat = p.chat;
        sourceTurn = p.turn;
        if (p.install && !p.appId)
          ensure(!one('SELECT 1 FROM vault_apps WHERE room=? AND source_turn=? AND deleted_at IS NULL',
            p.room, p.turn), 'Already installed. Manage versions in Canvas.');
        if (p.includeState !== false) {
          initialState = one('SELECT state FROM games WHERE turn=?', sourceTurn)?.state ?? null;
        }
      }
      if (p.requireValid) {
        const v = validateHtmlCandidate(html);
        ensure(v.valid, v.errors[0] || 'Candidate HTML failed static validation.');
      }
      const app = transaction(() =>
        canvas.saveVaultApp({
          roomId: p.room,
          title: p.title,
          description: p.description || '',
          note: p.note || '',
          appId: p.appId,
          expectedVersion: p.expectedVersion,
          html,
          sourceChat,
          sourceTurn,
          initialState,
        }),
      );
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed(sourceChat || '');
      return { app };
    } else if (type === 'vaultBindChat') {
      const room = getRoom(p.room).id;
      ensure(canvas.isAvailableInRoom(p.appId, room), 'App not found in this room.');
      const appRow = ensure(
        one('SELECT id,room,title,chat_id FROM vault_apps WHERE id=? AND deleted_at IS NULL', p.appId),
        'App not found in this room.',
      );
      let chatId = null;
      if (p.create) {
        chatId = transaction(() => newChat(room, { title: p.title || appRow.title, blank: true }).chat);
      } else if (p.chat) {
        const target = getChat(p.chat);
        ensure(target.room === room, 'Choose a chat from this room.');
        chatId = target.id;
      }
      run(
        `INSERT INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at)
         VALUES(?,?,1,?,?,?)
         ON CONFLICT(app_id,room) DO UPDATE SET chat_id=excluded.chat_id, updated_at=excluded.updated_at`,
        appRow.id,
        room,
        chatId,
        Date.now(),
        Date.now(),
      );
      if (appRow.room === room) run('UPDATE vault_apps SET chat_id=? WHERE id=?', chatId, appRow.id);
      changed(chatId || '');
      return { chatId };
    } else if (type === 'vaultAppVersions') {
      getRoom(p.room);
      return canvas.listVaultAppVersions(p.room, p.appId);
    } else if (type === 'vaultRollbackApp') {
      getRoom(p.room);
      const app = transaction(() => canvas.rollbackVaultApp(p.room, p.appId, p.versionId));
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed();
      return { app };
    } else if (type === 'vaultSaveState') {
      getRoom(p.room);
      const res = transaction(() => {
        const appRow = canvas.getVaultApp(p.appId, p.room);
        if (appRow && appRow.branch_linked) {
          ensure(p.chat && p.leaf, 'Branch-linked app saves require an active chat branch.');
          return canvas.saveVaultBranchState(p.room, p.appId, p.chat, p.leaf, p.state, p.version);
        }
        return canvas.saveVaultState(p.room, p.appId, p.state, p.version, p.expectedWorldRevision);
      });
      if (res?.worldSaveId) changed();
      return res;
    } else if (type === 'vaultSetBranchLinked') {
      getRoom(p.room);
      const app = transaction(() =>
        canvas.setVaultBranchLinked(p.room, p.appId, p.branchLinked, p.chat || null, p.leaf || null),
      );
      changed();
      return { app };
    } else if (type === 'vaultListWorldSaves') {
      getRoom(p.room);
      return { worldSaves: canvas.listWorldSaves(p.room) };
    } else if (type === 'vaultCreateWorldSave') {
      getRoom(p.room);
      const participantRooms = Array.isArray(p.participantRooms)
        ? p.participantRooms.map((r) => getRoom(r).id)
        : [];
      const worldSave = transaction(() =>
        canvas.createWorldSave({
          roomId: p.room,
          name: p.name,
          initialState: p.initialState ?? null,
          participantRooms,
        }),
      );
      changed();
      return { worldSave };
    } else if (type === 'vaultShareWorldSave') {
      getRoom(p.room);
      getRoom(p.targetRoom);
      const worldSave = transaction(() => canvas.shareWorldSave(p.room, p.worldSaveId, p.targetRoom));
      changed();
      return { worldSave };
    } else if (type === 'vaultLinkWorldSave') {
      getRoom(p.room);
      const app = transaction(() => canvas.linkWorldSave(p.room, p.appId, p.worldSaveId || null));
      changed();
      return { app };
    } else if (type === 'vaultForkApp') {
      getRoom(p.room);
      const targetRoomId = p.targetRoom ? getRoom(p.targetRoom).id : p.room;
      const app = transaction(() =>
        canvas.forkVaultApp(p.room, p.appId, {
          targetRoomId,
          title: p.title,
          copyState: p.copyState === true,
        }),
      );
      changed();
      return { app };
    } else if (type === 'vaultDeleteApp') {
      getRoom(p.room);
      const res = transaction(() => canvas.deleteVaultApp(p.room, p.appId, !!p.permanent));
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed();
      return res;
    } else if (type === 'displayVisualCheck') {
      const chat = getChat(p.chat);
      if (p.leaf !== undefined && String(p.leaf || '') !== String(chat.leaf || '')) {
        return { visualCheck: null, stale: true };
      }
      const visualCheck = values.recordVisualCheck(chat.id, chat.leaf || '', p);
      return { visualCheck };
    } else if (type === 'displayVisualCheckClear') {
      const chat = getChat(p.chat);
      values.clearVisualCheck(chat.id, chat.leaf || '');
      return { cleared: true };
    } else if (type === 'vaultRestoreApp') {
      getRoom(p.room);
      const app = transaction(() => canvas.restoreVaultApp(p.room, p.appId));
      changed();
      return { app };
    } else if (type === 'vaultShareApp') {
      getRoom(p.targetRoom);
      if (p.fromRoom) getRoom(p.fromRoom);
      const app = transaction(() =>
        canvas.shareVaultApp(p.appId, p.targetRoom, { copyState: Boolean(p.copyState), fromRoom: p.fromRoom || null, overwriteState: Boolean(p.overwriteState) }),
      );
      changed();
      return { app };
    } else if (type === 'vaultUnshareApp') {
      getRoom(p.room);
      const res = transaction(() => canvas.unshareVaultApp(p.appId, p.room));
      tasks.revokeInvalid();
      changed();
      return res;
    } else if (type === 'vaultFileList') {
      getRoom(p.room);
      return { files: canvas.listVaultAppFiles(p.room, p.appId) };
    } else if (type === 'vaultFilePut') {
      getRoom(p.room);
      const file = transaction(() =>
        canvas.putVaultAppFile(p.room, p.appId, {
          path: p.path,
          mime: p.mime,
          content: p.content,
          encoding: p.encoding,
        }),
      );
      changed();
      return { file };
    } else if (type === 'vaultFileDelete') {
      getRoom(p.room);
      const res = transaction(() => canvas.deleteVaultAppFile(p.room, p.appId, p.path));
      changed();
      return res;
    } else if (type === 'vaultBundleExport') {
      getRoom(p.room);
      return { bundle: canvas.exportVaultBundle(p.room, p.appId) };
    } else if (type === 'vaultBundleImport') {
      getRoom(p.room);
      const imported = transaction(() => canvas.importVaultBundle(p.room, p.bundle));
      changed();
      return imported;
    } else if (type === 'piState') {
      return piAgent.state(p);
    } else if (type === 'piConfigure') {
      return piAgent.workspace.configure(p);
    } else if (type === 'piFork') {
      return piAgent.workspace.fork(p);
    } else if (type === 'piSteer') {
      return piAgent.workspace.steer(p);
    } else if (type === 'piCanvasResult') {
      return piAgent.canvases.stage(p);
    } else if (type === 'piCanvasDismiss') {
      return piAgent.canvases.dismiss(p);
    } else if (type === 'piCanvasRestore') {
      return piAgent.canvases.restore(p);
    } else if (type === 'piCanvasPromote') {
      return piAgent.canvases.promote(p);
    } else if (type === 'piCreateSession') {
      return piAgent.createSession(p.title);
    } else if (type === 'piDeleteSession') {
      return piAgent.deleteSession(p.sessionId);
    } else if (type === 'piSend') {
      return piAgent.send(p);
    } else if (type === 'piStop') {
      return piAgent.stop(p.sessionId, p.jobId);
    } else if (type === 'piApplyProposal') {
      const out = piAgent.applyProposal(p.proposalId);
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed();
      return out;
    } else if (type === 'piDiscardProposal') {
      return piAgent.discardProposal(p.proposalId);
    } else if (type === 'stageHistory') {
      getRoom(p.room);
      return stage.history(p);
    } else if (type === 'stageSave') {
      getRoom(p.room);
      result=transaction(()=>stage.save(p));
    } else if (type === 'mediaShare') {
      result = { asset: media.shareMedia(p.id, p.shared) };
    } else if (type === 'appInstall') {
      result = installedApps.install(p);
    } else if (type === 'appPause') {
      result = installedApps.setPaused(p.id, Boolean(p.paused));
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      if (p.id === BUILTIN_APP_IDS.canvas && p.paused)
        await cancel([...live.values()].filter((task) => task.vaultWaiting));
      if (p.id === BUILTIN_APP_IDS.view && p.paused) {
        const helpers = [...live.values()].filter((task) => task.view);
        if (helpers.length) await cancel(helpers);
      }
    } else if (type === 'appRemove') {
      result = installedApps.remove(p.id);
    } else if (type === 'mediaDelete') {
      result = media.deleteMedia(p.id);
    } else if (type === 'mediaUseWallpaper') {
      getRoom(p.room);
      ensure(['desktop', 'mobile'].includes(p.view), 'Unknown display.');
      const found = validateWallpaperAsset(p.room, p.id);
      run(
        'INSERT OR REPLACE INTO wallpapers VALUES(?,?,?,?,?)',
        p.room,
        p.view,
        uid(),
        found.asset.mime,
        found.bytes,
      );
      result = { ok: true };
    } else if (type === 'new') result = transaction(() => newChat(p.room));
    else if (type === 'note') {
      const id = p.id || uid();
      const title = clean(p.title,160), body = String(p.body ?? '');
      result = transaction(() => {
        if (p.id) {
          const before = one('SELECT * FROM notes WHERE id=? AND room=?',id,p.room);
          ensure(before && before.title === p.base?.title && before.body === p.base?.body,
            'This note changed. Reopen it or save a copy.');
          run('UPDATE notes SET title=?,body=? WHERE id=?',title,body,id);
        } else run('INSERT INTO notes VALUES(?,?,?,?)',id,p.room,title,body);
        const note = one('SELECT * FROM notes WHERE id=? AND room=?',id,p.room);
        ensure(note?.title === title && note.body === body,'Could not verify this note.');
        return note;
      });
    } else if (type === 'deleteNote') {
      const id = typeof p.id === 'string' ? p.id.trim() : '';
      const room = typeof p.room === 'string' ? p.room.trim() : '';
      ensure(id && id.length <= 120 && room && room.length <= 120, 'Choose a saved note to delete.');
      getRoom(room);
      result = transaction(() => {
        const before = one('SELECT * FROM notes WHERE id=? AND room=?', id, room);
        ensure(before, 'Note not found in this room.');
        ensure(
          before.title === p.base?.title && before.body === p.base?.body,
          'This note changed. Reopen it before deleting.',
        );
        run('INSERT INTO note_trash VALUES(?,?,?,?,?)', uid(), room, before.title, before.body, Date.now());
        const removed = run('DELETE FROM notes WHERE id=? AND room=?', id, room);
        ensure(
          removed.changes === 1 && !one('SELECT 1 FROM notes WHERE id=? AND room=?', id, room),
          'Could not delete this note.',
        );
        for (const grant of all("SELECT revision,selection FROM app_grants WHERE room=? AND app='notes'", room)) {
          const list = JSON.parse(grant.selection);
          if (Array.isArray(list) && list.includes(id)) {
            const next = list.filter((item) => item !== id);
            if (next.length) run('UPDATE app_grants SET selection=? WHERE revision=?', JSON.stringify(next), grant.revision);
            else run('DELETE FROM app_grants WHERE revision=?', grant.revision);
          }
        }
        return { deleted: true, id, room };
      });
    } else if (type === 'restoreNote') {
      getRoom(p.room);
      result = transaction(() => {
        ensure(typeof p.token === 'string', 'Choose a note in Trash.');
        const saved = one('SELECT * FROM note_trash WHERE room=? AND token=?', p.room, p.token);
        ensure(saved, 'Note no longer in this room’s Trash.');
        // Fresh identity prevents restoring a stale grant, edit or receipt.
        const id = uid();
        run('INSERT INTO notes VALUES(?,?,?,?)', id, saved.room, saved.title, saved.body);
        run('DELETE FROM note_trash WHERE token=?', saved.token);
        return one('SELECT * FROM notes WHERE id=?', id);
      });
    } else if (type === 'eventRuleCreate') {
      result = eventRules.create(p);
    } else if (type === 'eventRuleUpdate') {
      result = eventRules.update(p.id, p);
    } else if (type === 'eventRulePause') {
      result = eventRules.setPaused(p.id, Boolean(p.paused));
    } else if (type === 'eventRuleResetBudget') {
      result = eventRules.resetBudget(p.id);
    } else if (type === 'eventRuleDelete') {
      result = eventRules.remove(p.id);
    } else if (type === 'eventRuleFire') {
      result = eventRules.fire(p);
    } else if (type === 'eventRuleTick') {
      result = eventRules.tickTimers(p.now);
    } else if (type === 'assistantAsk') {
      const chatRow = p.chat ? one(
        `SELECT c.id, c.leaf, v.id AS contextId, i.depth,
          CASE WHEN json_valid(v.data) THEN json_array_length(v.data, '$.summaries') END AS summaryCount
         FROM chats c LEFT JOIN instructions i ON i.chat=c.id
         LEFT JOIN turn_context t ON t.turn=c.leaf
         LEFT JOIN context_versions v ON v.id=t.revision AND v.chat=c.id
         WHERE c.id=?`,
        p.chat,
      ) : null;
      let branchMeta = null;
      if (chatRow) {
        let turnCount = 0;
        if (chatRow.leaf) {
          const cntRow = one(
            `WITH RECURSIVE anc(id, parent) AS (
              SELECT id, parent FROM turns WHERE id=? AND chat=?
              UNION ALL
              SELECT t.id, t.parent FROM turns t JOIN anc a ON t.id = a.parent WHERE t.chat=?
            ) SELECT COUNT(*) AS n FROM anc`,
            chatRow.leaf,
            chatRow.id,
            chatRow.id,
          );
          turnCount = Number(cntRow?.n || 0);
        }
        branchMeta = {
          chatId: chatRow.id,
          leaf: chatRow.leaf,
          contextId: chatRow.contextId,
          initialDepth: chatRow.depth ?? 4,
          turnCount,
          summaryCount: chatRow.summaryCount ?? 0,
        };
      }
      result = answerAssistantQuestion({
        question: p.question,
        activeApp: p.activeApp || 'home',
        config: getAssistantConfig(),
        settingsSummary: {
          connections: all('SELECT id FROM connections').length,
          rooms: all('SELECT id FROM rooms WHERE id NOT IN (SELECT room FROM room_trash)').length,
        },
        recentActions,
        chatActivity: chatRow ? history.recent(chatRow.id) : [],
        branchMeta,
      });
    } else if (type === 'assistantApplyProposal') {
      if (['correct_message', 'undo_message'].includes(p.proposalKind)) return assistant.apply(p);
      ensure(p.chat, 'Chat required.');
      const chat = getChat(p.chat);
      checkBranchVersion(chat, p);
      const kind = clean(p.proposalKind, 60);
      if (kind === 'set_note_depth') {
        // Before the first turn, setContext updates the baseline without creating a revision.
        if (!chat.leaf) ensure(p.params?.expectedDepth === (chat.depth ?? 4),
          'This branch changed since the proposal was made. Ask again on the current branch.');
        const depth = p.params?.depth;
        ensure(
          typeof depth === 'number' && Number.isInteger(depth) && depth >= 0 && depth <= 100,
          'Choose a note depth from 0 to 100.',
        );
        transaction(() => tree.setContext(chat, { depth }));
        changed();
        result = { applied: true, proposalKind: kind, depth };
      } else if (kind === 'open_summary') {
        result = {
          applied: false,
          proposalKind: kind,
          action: 'open_summary',
          jumpTarget: { app: 'chat', section: 'summary', label: 'Open Branch Summary' },
        };
      } else {
        ensure(false, 'Unsupported assistant proposal.');
      }
    } else if (type === 'assistantConfig' || type === 'assistantWelcome') {
      if (type === 'assistantWelcome') ensure(!getAssistantConfig().welcomed, 'An assistant was already chosen.');
      const next = type === 'assistantWelcome' ? welcomeAssistant(p.choice) : normalizeAssistantConfig(p);
      run("INSERT OR REPLACE INTO assistant_settings VALUES('popup_assistant_config',?)", JSON.stringify(next));
      result = next;
    } else {
      const chat = getChat(p.chat);
      if (type === 'branchThinking') {
        const selected=p.local && p.leaf && p.leaf!==chat.leaf
          ? tree.context({...baseline(chat.id),leaf:getTurn(chat.id,p.leaf).id}) : chat;
        checkBranchVersion(selected,p);
        if (p.value!==null) {
          const [connection,...rest]=typeof p.model==='string'?p.model.split(':'):[];
          const ref=rest.join(':');
          const exists=connection==='custom'
            ? one('SELECT id FROM custom_models WHERE id=?',ref)
            : connection && JSON.parse(one('SELECT models FROM connections WHERE id=?',connection)?.models || '[]').includes(ref);
          ensure(exists,'This model is no longer available.');
        }
        const saved=transaction(()=>tree.saveThinking(selected,p));
        changed(chat.id);
        return saved;
      }
      if (type === 'summaryRows') {
        checkBranchVersion(chat, p);
        return summarySource(pathTo(chat.id, chat.leaf, chat), chat);
      }
      if (type === 'previewBackup') return tree.previewBackup(chat, p.id);
      if (type === 'inspect') {
        ensure(chat.leaf === p.leaf, 'This conversation changed. Reopen the inspector.');
        const path = pathTo(chat.id, chat.leaf, chat);
        if (p.job) {
          const gsRow = one('SELECT data FROM generation_settings WHERE job=?', p.job);
          const restoredRow = !gsRow ? one('SELECT data FROM restored_runs WHERE id=? AND chat=?', p.job, chat.id) : null;
          const gs = gsRow ? JSON.parse(gsRow.data) : restoredRow?.data ? JSON.parse(restoredRow.data) : null;
          const extEffects = gs?.extensionEffects?.length
            ? gs.extensionEffects
            : gs?.settings?.extensionEffects;
          // Each comparison candidate has its own wire parameters, even when
          // its prompt uses a shared frozen transcript.
          const withSettings = (report) => !report || report.unavailable ? report : {
            ...report,
            ...promptEffort(gs?.params ?? gs?.settings?.params),
            ...(extEffects?.length && { extensionEffects: extEffects }),
          };
          const saved = one(`SELECT i.test,i.data FROM comparison_inputs i
            JOIN comparison_sets s ON s.id=i.test WHERE i.job=? AND s.chat=?`, p.job, chat.id);
          if (saved) {
            const group = tests.get(chat.id, saved.test);
            return withSettings(comparisonReport(group.frozen, JSON.parse(saved.data)));
          }
          const job = one('SELECT target,mode FROM jobs WHERE id=? AND chat=?', p.job, chat.id);
          if (job?.mode === 'compare' && job.target) return withSettings(prompts.get(p.job));
          ensure(
            path.some((turn) => turn.id === job?.target),
            'Choose a reply on the selected branch.',
          );
          return withSettings(prompts.get(p.job));
        }
        if (p.edits !== undefined) {
          const edits = validateEdits(chat, path, p);
          chat.summaries = validSummaries(chat, edits, chat.revisions);
          chat.edits = edits;
        }
        if (p.rules !== undefined) {
          chat.rules = validateContextRules(chat, p);
        }
        const cg = studioGrant(chat.room);
        const isGroupRoom = groups.isGroup(chat.room);
        let groupContext = null;
        let inspectProfile = p.profile;
        let speakerModelFallback = false;
        if (isGroupRoom) {
          const allMembers = groups.listMembers(chat.room, { includeInactive: true });
          const activeMembers = allMembers.filter((m) => m.active);
          const speaker = (p.speakerId && allMembers.find((m) => m.id === p.speakerId && m.active)) || activeMembers[0] || null;
          if (speaker) {
            groupContext = { speaker, members: allMembers };
            const resolvedMember = resolveGroupMemberProfile(speaker, p.profile);
            inspectProfile = resolvedMember.selection;
            speakerModelFallback = resolvedMember.fallback;
          }
        }
        const selected = inspectProfile?.connection && one(
          'SELECT provider,capabilities,runtime,url,router,models ' + connections + ' WHERE id=?', inspectProfile.connection,
        );
        const catalog = selected ? modelCatalog(selected) : {};
        const caps = catalog.capabilities || {};
        const supported = Object.hasOwn(caps, inspectProfile?.model) ? caps[inspectProfile.model] : undefined;
        const engine = selected && JSON.parse(selected.models).includes(inspectProfile.model)
          ? modelProvider({ ...selected, ...catalog }, inspectProfile.model) : null;
        const params = engine ? parameters(engine, inspectProfile.params || {}, false, supported) : undefined;
        const inspectView = views.access(chat);
        const inspectHasCanvas = path.some((t) => t.role === 'assistant' && Boolean(extractCanvasHtml(t.content)));
        const preview = isGroupRoom
          ? { memory: null, comfy: null, notes: null, character: null, view: null, files: null, desktop: null, values: null, piWebApps: null, canvas: null }
          : promptTools(memory.profile(chat.room), cg.active ? cg : null,
              supported, access.grant(chat), edits.grant(chat.room), inspectView, installedApps.pausedBuiltins(), fileToolsAccess.grant(chat), desktopAppearance.promptAccess(chat), valuesAccess(chat, chat.leaf, inspectView.scene), toolOptions(chat.room)?.pi_webapps ? { enabled: true } : null, inspectHasCanvas ? { enabled: true } : null);
        const draftReport = draftPrompt(
          getRoom(chat.room).card,
          withBooks(chat),
          path,
          inspectProfile,
          p.text?.trim() ? clean(p.text) : '',
          !!p.image,
          preview.memory,
          preview.comfy,
          preview.notes,
          preview.character,
          preview.view,
          preview.files,
          groupContext,
          preview.desktop,
          preview.values,
          preview.piWebApps,
          preview.canvas,
        );
        const extPaused = installedApps.isPaused(BUILTIN_APP_IDS.extensions);
        const activeExts = extensions.activeForPath(chat, path.map((t) => t.id));
        if (!extPaused && activeExts.length && inspectProfile) {
          const previewTurn = prepareTurnRequest({
            profile: inspectProfile,
            engine: engine || 'compatible',
            supported,
            mode: 'send',
            activeExtensions: activeExts,
            paused: false,
            previewOnly: true,
          });
          if (previewTurn.extensionEffects.length) draftReport.extensionEffects = previewTurn.extensionEffects;
        }
        return {
          ...draftReport,
          ...promptEffort(params),
          ...(speakerModelFallback && { speakerModelFallback: true }),
        };
      }
      if (type === 'chatExtension') {
        const list = transaction(() => extensions.configure(chat, p));
        changed(chat.id);
        return { extensions: list };
      }
      function resolveConsistencyTarget(allowInactive = false) {
        if (!groups.isGroup(chat.room)) {
          return { isGroup: false, targetMember: null, groupContext: null, targetId: '' };
        }
        const allMembers = groups.listMembers(chat.room, { includeInactive: true });
        const requestedId = p.memberId || p.speakerId || '';
        const targetMember = ensure(
          requestedId && allMembers.find((m) => m.id === requestedId),
          'Choose a group member for this trial.',
        );
        if (!allowInactive) {
          ensure(targetMember.active, `${targetMember.name} is no longer active in this group.`);
        }
        return {
          isGroup: true,
          targetMember,
          groupContext: { speaker: targetMember, members: allMembers },
          targetId: targetMember.id,
        };
      }
      if (type === 'consistencySuggest') {
        checkBranchVersion(chat, p);
        const { isGroup, targetMember, targetId } = resolveConsistencyTarget(false);
        const existing = consistency.get(chat.id, chat.leaf, chat.contextId, targetId);
        const refinement = p.refinement ? normalizeRequestText(p.refinement, 'refinement') : '';
        if (refinement) ensure(existing, 'No active consistency trial on this branch.');
        const request = refinement ? existing.request : normalizeRequestText(p.request);
        const suggestSelection =
          p.profile && Number.isSafeInteger(p.profile.reserve) && p.profile.reserve > 0 && p.profile.reserve < 1024
            ? { ...p.profile, reserve: 1024 }
            : p.profile;
        const { conn, profile } = resolveModel(suggestSelection, 'summary');
        let path = pathTo(chat.id, chat.leaf, chat);
        if (isGroup && targetMember && !targetMember.allowEarlierHistory && (targetMember.arrivalChat || targetMember.arrivalTurn)) {
          const idx = path.findIndex((t) => t.id === targetMember.arrivalTurn);
          path = idx >= 0
            ? path.slice(idx + 1)
            : path.filter((t) => targetMember.joinedAt > 0 && t.at >= targetMember.joinedAt);
        }
        const card = targetMember ? targetMember.card : getRoom(chat.room).card;
        const messages = buildSuggestionMessages({
          card,
          chat,
          recentTurns: path,
          request,
          previousTrial: refinement ? existing : null,
          refinement,
          targetMember,
        });
        let raw = '';
        await complete(fetcher, conn, profile, messages, false, new AbortController().signal, (frag) => {
          if (frag) raw += frag;
        });
        const parsed = parseSuggestionResponse(raw, chat, targetMember);
        const trial = consistency.save(
          chat.id,
          chat.leaf,
          chat.contextId,
          {
            request,
            refinements: refinement ? [...(existing?.refinements || []), refinement] : [],
            ...parsed,
            ...(targetMember ? { targetMemberId: targetMember.id, targetMemberName: targetMember.name } : {}),
            trialText: null,
            trialThought: null,
            trialModel: null,
            trialPrompt: null,
            comparedTurnId: null,
            model: profile.model,
          },
          targetId,
        );
        changed(chat.id);
        return { trial };
      }
      if (type === 'consistencyInspect') {
        checkBranchVersion(chat, p);
        const { isGroup, targetMember, groupContext, targetId } = resolveConsistencyTarget(false);
        const trial = ensure(
          consistency.get(chat.id, chat.leaf, chat.contextId, targetId),
          'No active consistency trial on this branch.',
        );
        const path = pathTo(chat.id, chat.leaf, chat);
        const overlaid = overlayTrialOnChat(chat, trial, targetId);
        const cg = studioGrant(chat.room);
        const selected = p.profile?.connection && one('SELECT provider,capabilities,runtime ' + connections + ' WHERE id=?', p.profile.connection);
        const caps = selected && modelCatalog(selected).capabilities || {};
        const consistencyView = views.access(chat);
        const preview = isGroup
          ? { memory: null, comfy: null, notes: null, character: null, view: null, files: null, desktop: null, values: null }
          : promptTools(
              memory.profile(chat.room),
              cg.active ? cg : null,
              Object.hasOwn(caps, p.profile?.model) ? caps[p.profile.model] : undefined,
              access.grant(chat),
              edits.grant(chat.room),
              consistencyView,
              installedApps.pausedBuiltins(),
              fileToolsAccess.grant(chat),
              desktopAppearance.promptAccess(chat),
              valuesAccess(chat, chat.leaf, consistencyView.scene),
            );
        return draftPrompt(
          targetMember ? targetMember.card : getRoom(chat.room).card,
          withBooks(overlaid),
          path,
          p.profile,
          p.text?.trim() ? clean(p.text) : '',
          !!p.image,
          preview.memory,
          preview.comfy,
          preview.notes,
          preview.character,
          preview.view,
          preview.files,
          groupContext,
          preview.desktop,
          preview.values,
        );
      }
      if (type === 'consistencyTry') {
        checkBranchVersion(chat, p);
        const { isGroup, targetMember, groupContext, targetId } = resolveConsistencyTarget(false);
        const trial = ensure(
          consistency.get(chat.id, chat.leaf, chat.contextId, targetId),
          'No active consistency trial on this branch.',
        );
        const { conn, profile } = resolveModel(p.profile, 'send');
        const fullPath = pathTo(chat.id, chat.leaf, chat);
        const lastTurn = fullPath.at(-1);
        const sameSpeakerLeaf =
          !isGroup ||
          (lastTurn && groups.getTurnSpeaker(lastTurn.id)?.speakerId === targetMember?.id);
        const hasAssistantLeaf = fullPath.length > 1 && lastTurn?.role === 'assistant' && sameSpeakerLeaf;
        const targetPath = hasAssistantLeaf ? fullPath.slice(0, -1) : fullPath;
        const mode = hasAssistantLeaf ? 'regen' : 'send';
        const comparedTurnId = hasAssistantLeaf ? lastTurn.id : null;
        const overlaid = overlayTrialOnChat(chat, trial, targetId);
        const report = assemble(
          targetMember ? targetMember.card : getRoom(chat.room).card,
          withBooks(overlaid),
          targetPath,
          profile,
          mode,
          '',
          null,
          null,
          0,
          null,
          null,
          null,
          null,
          groupContext,
        );
        const wireMessages = providerMessages(report, picture);
        let text = '';
        let thought = '';
        await complete(fetcher, conn, profile, wireMessages, false, new AbortController().signal, (frag, think) => {
          if (frag) text += frag;
          if (think) thought += think;
        });
        const updated = consistency.save(
          chat.id,
          chat.leaf,
          chat.contextId,
          {
            ...trial,
            trialText: text.trim(),
            trialThought: thought.trim(),
            trialModel: profile.model,
            trialPrompt: report,
            comparedTurnId,
          },
          targetId,
        );
        changed(chat.id);
        return { trial: updated };
      }
      if (type === 'consistencyDecide') {
        checkBranchVersion(chat, p);
        ensure(p.decision === 'keep' || p.decision === 'discard', 'Choose keep or discard.');
        const { isGroup, targetId } = resolveConsistencyTarget(p.decision === 'discard');
        const trial = ensure(
          consistency.get(chat.id, chat.leaf, chat.contextId, targetId),
          'No active consistency trial on this branch.',
        );
        if (p.decision === 'discard') {
          consistency.clear(chat.id, chat.leaf, chat.contextId, targetId);
          changed(chat.id);
          return { discarded: true };
        }
        if (isGroup) {
          ensure(chat.leaf, 'Send a message before keeping a group member adjustment.');
        }
        transaction(() => {
          const next = overlayTrialOnChat(chat, trial, targetId);
          if (isGroup) {
            tree.setContext(chat, {
              memberContext: next.memberContext,
            });
          } else {
            tree.setContext(chat, {
              persona: chat.persona,
              personaSettings: chat.personaSettings,
              personaBio: String(chat.personaBio || ''),
              note: String(next.note || ''),
              system: String(next.system || ''),
              depth: Number.isInteger(next.depth) ? next.depth : (chat.depth ?? 4),
            });
          }
          consistency.clear(chat.id, chat.leaf, chat.contextId, targetId);
          const updatedCtx = getChat(chat.id).contextId;
          if (isGroup && updatedCtx && updatedCtx !== chat.contextId) {
            run(
              'UPDATE OR REPLACE consistency_trials SET context_id=? WHERE chat=? AND leaf=? AND context_id=?',
              updatedCtx,
              chat.id,
              chat.leaf || '',
              chat.contextId || '',
            );
          }
        });
        const nextContextId = getChat(chat.id).contextId;
        changed(chat.id);
        return { kept: true, control: trial.control, contextId: nextContextId };
      }
      if (type==='viewAccess') {
        transaction(()=>views.configure(chat,p));
        const task = live.get(chat.id);
        if (task?.view) await cancel([task]);
        changed(chat.id);
        return {};
      }
      if (type === 'canvasReview') return canvas.review(chat,p);
      if (type === 'canvasDismiss') {
        transaction(()=>{
          canvas.dismiss(chat,p);
          history.record(chat.id,'',chat.leaf,'canvas_dismiss','dismissed');
        });
        changed(chat.id);
        return {};
      }
      if (type === 'canvasSaveVersions') {
        return canvas.listSaveVersions(chat.id, p.turn);
      }
      if (type === 'canvasHide') {
        const res = transaction(() => canvas.hideCanvas(chat, p.turn));
        changed(chat.id);
        return res;
      }
      if (type === 'canvasUnhide') {
        const res = transaction(() => canvas.unhideCanvas(chat, p.turn));
        changed(chat.id);
        return res;
      }
      ensure(!live.has(chat.id), 'Stop the current reply before changing this chat.');
      const canvasChat = () =>
        p.leaf && p.leaf !== chat.leaf && one('SELECT 1 FROM turns WHERE chat=? AND id=?', chat.id, p.leaf)
          ? tree.context({ ...chat, leaf: p.leaf })
          : chat;
      if (type === 'game') {
        canvas.activeCanvasTurn(canvasChat(), p);
        const state = JSON.stringify(p.state);
        ensure(state.length < 100000, 'Game save too large.');
        const saved = transaction(() => canvas.recordSave(chat.id, p.turn, state, 'save'));
        return { versionId: saved.id };
      }
      if (type === 'canvasRestoreSave') {
        const res = transaction(() => canvas.restoreSave(canvasChat(), p));
        changed(chat.id);
        return res;
      }
      if (type === 'canvasClearSave') {
        const res = transaction(() => canvas.clearSave(canvasChat(), p));
        changed(chat.id);
        return res;
      }
      if (
        [
          'context',
          'contextVoiceBudget',
          'edit',
          'messageHistory',
          'restoreMessage',
          'branch',
          'generate',
          'remove',
          'backupTree',
        ].includes(type)
      ) {
        ensure(
          p.leaf === undefined || p.leaf === chat.leaf,
          'This conversation changed on another device. Review it before sending.',
        );
        ensure(
          p.contextId === undefined || p.contextId === chat.contextId,
          'Branch settings changed on another device. Reopen the branch and review them.',
        );
      }
      if (type === 'updateView') return updateView(chat,p);
      if (type === 'canvasResult') {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
        const result=transaction(()=>{
          ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
          const staged=canvas.stage(chat,p);
          if (!staged.duplicate) history.record(chat.id,'',chat.leaf,'canvas_result','offered');
          return staged;
        });
        if (!result.duplicate) changed(chat.id);
        return result;
      }
      if (type === 'shareCanvas') {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
        return generate(chat,{mode:'send',leaf:p.leaf,profile:p.profile},null,p);
      }
      if (type === 'compare') return compare(chat, p);
      if (type === 'keepComparison') {
        checkBranchVersion(chat, p);
        const group = tests.get(chat.id, p.comparison);
        ensure(
          group &&
            group.id === p.comparison &&
            group.candidates.some((c) => (p.job && c.job === p.job) || (p.turn && c.turn === p.turn)),
          'Reopen the current comparison.',
        );
        const target =
          (p.job && tree.runs(chat.id).find((r) => r.id === p.job && r.status === 'done')?.target) ||
          (p.turn && group.candidates.some((c) => c.turn === p.turn) ? p.turn : null);
        ensure(
          target && getTurn(chat.id, target).parent === group.parent,
          'Choose a finished reply.',
        );
        ensure(
          (p.revisit && onPath(chat, group.parent)) || group.parent === chat.leaf ||
            group.candidates.some(
              (c) =>
                c.turn === chat.leaf ||
                (c.job && one('SELECT 1 FROM jobs WHERE id=? AND target=?', c.job, chat.leaf)),
            ),
          'This chat has moved on. Open its branches to switch replies.',
        );
        transaction(() => {
          select(chat.id, target);
          run('UPDATE comparison_sets SET kept=? WHERE id=?', target, group.id);
        });
        changed(chat.id);
        return { chat: chat.id };
      }
      if (type === 'vaultSend') {
        viewer.validate(chat,p);
        return generate(chat,{mode:'send',leaf:p.leaf,text:clean(p.text,8000),profile:p.profile},null,null,p);
      }
      if (type === 'generate') {
        const repeats = regenCount(p.repeats);
        if (repeats === 1) return generate(chat, p);
        ensure(p.mode === 'regen', 'Only regenerate can repeat a reply.');
        return regenerate(chat, p, repeats);
      }
      if (type === 'deleteChat') {
        const turnIds = all('SELECT id FROM turns WHERE chat=?', chat.id).map((t) => t.id);
        const deleted = transaction(() => {
          memory.onChatDeleted(chat.id);
          media.onChatDeleted(chat.id);
          desktopAppearance.onChatDeleted(chat.id);
          run('DELETE FROM reply_recovery WHERE chat=?', chat.id);
          run('DELETE FROM pending_replies WHERE job IN (SELECT id FROM jobs WHERE chat=?)', chat.id);
          run('DELETE FROM continuation_forks WHERE job IN (SELECT id FROM jobs WHERE chat=?)', chat.id);
          run('DELETE FROM summary_previews WHERE leaf IN (SELECT id FROM turns WHERE chat=?)', chat.id);
          run('DELETE FROM restored_runs WHERE chat=?', chat.id);
          run('DELETE FROM tree_backups WHERE chat=?', chat.id);
          run('DELETE FROM turn_context WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
          run('DELETE FROM context_versions WHERE chat=?', chat.id);
          run('DELETE FROM message_revisions WHERE chat=?', chat.id);
          run('DELETE FROM branch_labels WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
          run('DELETE FROM games WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
          run('DELETE FROM pictures WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
          run('UPDATE jobs SET chat=NULL, target=NULL WHERE chat=?', chat.id);
          run('UPDATE vault_apps SET chat_id=NULL WHERE chat_id=?', chat.id);
          run('UPDATE vault_app_availability SET chat_id=NULL WHERE chat_id=?', chat.id);
          run('UPDATE chats SET leaf=NULL WHERE id=?', chat.id);
          run('UPDATE turns SET parent=NULL WHERE chat=?', chat.id);
          run('DELETE FROM turns WHERE chat=?', chat.id);
          run('DELETE FROM instructions WHERE chat=?', chat.id);
          run('DELETE FROM persona_details WHERE chat=?', chat.id);
          run('DELETE FROM chats WHERE id=?', chat.id);
          personas.prune();
          const next = one(
            'SELECT id FROM chats WHERE room=? ORDER BY updated DESC, rowid DESC LIMIT 1',
            chat.room,
          );
          return next
            ? { room: chat.room, chat: next.id, deleted: chat.id }
            : { ...newChat(chat.room), deleted: chat.id };
        });
        for (const tid of turnIds) prompts.forget(tid);
        changed(deleted.chat || '');
        return deleted;
      }
      if (['applySummary', 'discardSummary', 'undoSummary'].includes(type)) {
        checkBranchVersion(chat, p);
        const summaries = chat.summaries || [];
        if (type === 'undoSummary') {
          ensure(summaries.length, 'There is no summary to undo.');
          transaction(() => tree.setContext(chat, { summaries: summaries.slice(0, -1) }));
        } else {
          const preview = summaryPreview(chat);
          ensure(
            preview && p.job === preview.job,
            'This summary is no longer available. Review this branch again.',
          );
          if (type === 'discardSummary') run('DELETE FROM summary_previews WHERE leaf=?', chat.leaf);
          else {
            const ids = summarySource(pathTo(chat.id, chat.leaf, chat), chat).map((row) => row.id);
            ensure(ids.length, 'No dialogue to summarize.');
            const summary = { ids, text: clean(p.text) };
            transaction(() => tree.setContext(chat, { summaries: [...summaries, summary] }));
          }
        }
      } else if (type === 'contextEdits') {
        const edits = validateEdits(chat, pathTo(chat.id, chat.leaf), p);
        transaction(() => tree.setContext(chat, { edits }));
      } else if (type === 'contextRules') {
        const rules = validateContextRules(chat, p);
        transaction(() => tree.setContext(chat, { rules }));
      } else if (type === 'backupTree') result = transaction(() => tree.backup(chat));
      else if (type === 'restoreTree') result = transaction(() => tree.restore(chat, p.id));
      else if (type === 'removeBackup') {
        ensure(
          run('DELETE FROM tree_backups WHERE chat=? AND id=?', chat.id, p.id).changes,
          'Backup not found in this conversation.',
        );
        personas.prune();
      } else if (type === 'usePersona') {
        checkBranchVersion(chat, p);
        transaction(() => {
          tree.setContext(chat, personas.choice(p));
          if (chat.personaSettings?.portrait) personas.prune();
        });
      } else if (type === 'renameChat') {
        ensure(
          p.previous === undefined || p.previous === chat.title,
          'The chat was renamed on another device. Check the latest title.',
        );
        run('UPDATE chats SET title=? WHERE id=?', clean(p.title, 160), chat.id);
      } else if (type === 'contextVoiceBudget')
        transaction(() => {
          const voiceCue = p.voiceCue === true;
          const voiceCueText = typeof p.voiceCueText === 'string' ? p.voiceCueText.trim().slice(0, 400) : '';
          let dialogueBudget = null;
          const rawBudget = typeof p.dialogueBudget === 'string' ? p.dialogueBudget.trim() : p.dialogueBudget;
          if (rawBudget !== null && rawBudget !== undefined && rawBudget !== '') {
            const parsed = Number(rawBudget);
            ensure(
              Number.isInteger(parsed) && parsed >= 50 && parsed <= 200000,
              'Choose a dialogue budget between 50 and 200000 tokens, or leave blank.',
            );
            dialogueBudget = parsed;
          }
          tree.setContext(chat, { voiceCue, voiceCueText, dialogueBudget });
          result = { voiceCue, voiceCueText, dialogueBudget };
        });
      else if (type === 'context')
        transaction(() => {
          const depth = Number(p.depth ?? 4);
          ensure(
            Number.isInteger(depth) && depth >= 0 && depth <= 100,
            'Choose a note depth from 0 to 100.',
          );
          const persona = clean(p.persona, 100);
          const extraVoice = {};
          if (p.voiceCue !== undefined) extraVoice.voiceCue = p.voiceCue === true || p.voiceCue === 'on' || p.voiceCue === 'true';
          if (p.voiceCueText !== undefined) extraVoice.voiceCueText = typeof p.voiceCueText === 'string' ? p.voiceCueText.trim().slice(0, 400) : '';
          if (p.dialogueBudget !== undefined) {
            const rawB = typeof p.dialogueBudget === 'string' ? p.dialogueBudget.trim() : p.dialogueBudget;
            if (rawB === null || rawB === '') {
              extraVoice.dialogueBudget = null;
            } else {
              const parsedB = Number(rawB);
              ensure(
                Number.isInteger(parsedB) && parsedB >= 50 && parsedB <= 200000,
                'Choose a dialogue budget between 50 and 200000 tokens, or leave blank.',
              );
              extraVoice.dialogueBudget = parsedB;
            }
          }
          tree.setContext(chat, {
            persona,
            personaSettings: chat.persona === persona ? chat.personaSettings : null,
            personaBio: String(p.personaBio ?? (chat.persona === persona ? chat.personaBio || '' : '')),
            note: String(p.note || ''),
            system: String(p.system || ''),
            depth,
            ...extraVoice,
          });
          if (persona !== chat.persona && chat.personaSettings?.portrait) personas.prune();
        });
      else {
        const turn = getTurn(chat.id, p.turn);
        if (type === 'branchLabel') tree.label(turn.id, p);
        else if (type === 'select') {
          const target = p.follow ? tree.descendantLeaf(chat.id, turn.id) : turn.id;
          if (p.local) tree.rememberDescendant(chat.id, target);
          else select(chat.id, target);
          result = { leaf: target };
        }
        else if (type === 'branch') {
          transaction(() => copyTurn(scopeFor(chat, turn.id), turn));
        } else if (type === 'greeting') {
          const card = getRoom(chat.room).card;
          const greeting = [card.first_mes, ...(card.alternate_greetings || [])][p.index];
          ensure(!turn.parent && greeting, 'Greeting unavailable.');
          const found = one(
            'SELECT id FROM turns WHERE chat=? AND parent IS NULL AND content=?',
            chat.id,
            greeting,
          );
          if (found) select(chat.id, tree.descendantLeaf(chat.id, found.id));
          else append(chat.id, null, 'assistant', greeting, '', chat.leaf);
        } else if (['edit', 'messageHistory', 'restoreMessage'].includes(type)) {
          // A visible comparison sibling can be edited without moving the
          // reader to it or revising a different descendant's context.
          if (!onPath(chat, turn.id) && p.comparison) {
            const group = tests.get(chat.id, p.comparison);
            ensure(group.parent === turn.parent && onPath(chat, group.parent) &&
              group.candidates.some((c) => c.job && c.job === p.candidate) &&
              tree.runs(chat.id).some((r) => r.id === p.candidate && r.target === turn.id),
              'Choose a reply in this comparison.');
            const sibling = scopeFor(chat, turn.id);
            ensure((sibling.revisions?.[turn.id] ?? null) === p.siblingRevision,
              'This reply changed. Reopen the comparison to edit it.');
            Object.assign(chat, sibling);
          }
          ensure(onPath(chat, turn.id), 'Choose a message on the selected branch.');
          if (type === 'messageHistory') return tree.history(chat, turn);
          const current = tree.resolve(chat, turn);
          const version =
            type === 'restoreMessage' &&
            ensure(
              tree.history(chat, turn).find((v) => v.id === p.revision),
              'Choose a version of this message.',
            );
          const content = version ? version.content : clean(p.text);
          const thought = version
            ? version.thought
            : turn.role === 'assistant'
              ? (p.thought ?? current.thought)
              : '';
          ensure(
            typeof thought === 'string' && (version || thought.length <= 200000),
            'Invalid thinking text.',
          );
          const override = chat.edits?.[turn.id];
          if (
            content !== current.content ||
            thought !== current.thought ||
            override?.text ||
            override?.excluded
          )
            transaction(() => {
              tree.revise(chat, turn, content, thought);
              if (!p.comparison) select(chat.id, chat.leaf);
            });
          result = { id: turn.id };
        } else if (type === 'remove') {
          ensure(turn.parent, 'Keep the opening message.');
          ensure(
            !one('SELECT id FROM turns WHERE parent=?', turn.id),
            'This message has branches. Select a leaf to delete.',
          );
          transaction(() => {
            if (chat.leaf === turn.id) {
              // If the path now ends at the parent, retain edits to surviving messages.
              if (
                (chat.revisions || chat.summaries?.length) &&
                !one('SELECT 1 FROM turns WHERE parent=? AND id<>?', turn.parent, turn.id)
              ) {
                const revisions = { ...chat.revisions },
                  edits = { ...chat.edits };
                delete revisions[turn.id];
                delete edits[turn.id];
                tree.setContext(
                  { ...chat, leaf: turn.parent },
                  {
                    revisions,
                    edits,
                    summaries: chat.summaries?.filter((s) => !s.ids.includes(turn.id)),
                  },
                );
              }
              select(chat.id, turn.parent);
            }
            tree.moveLabel(turn.parent, turn.id, true);
            run('UPDATE jobs SET target=NULL WHERE target=?', turn.id);
            run('DELETE FROM games WHERE turn=?', turn.id);
            run('DELETE FROM turns WHERE id=?', turn.id);
            tree.prune(chat.id);
            personas.prune();
            tree.collect(chat.id);
          });
          prompts.forget(turn.id);
        } else throw Error('Unknown action.');
      }
    }
    changed(p.chat || result.chat || '');
    return result;
  }
  return {
    action,
    planComments: plan.list,
    memories: (room, query) => memory.list(room, query),
    comfyStatus: () => media.status(),
    comfyWorkflow: (id) => media.inspectWorkflow(id),
    hordeStatus: () => media.hordeStatus(),
    hordeModels: (opts) => media.listHordeModels(opts),
    hordeStyles: (opts) => media.listHordeStyles(opts),
    llamaSwapConnections: () =>
      all('SELECT * ' + connections + " WHERE router='llama-swap'").map((c) => ({
        id: c.id,
        name: c.name,
        url: c.url,
        key: c.key || '',
        models: JSON.parse(c.models || '[]'),
      })),
    probeLlamaSwap: (id, model) => action('probe', { id, model }),
    gallery: (filters) => media.gallery(filters),
    openMedia: media.openMedia,
    readMedia: (id, opts) => media.readMedia(id, opts),
    uploadMedia: (room, name, bytes, mime) => media.saveUploadedMedia(room, name, bytes, mime),
    state,
    thread,
    turnBodies: (chatId, opts = {}) => {
      const row = one('SELECT * FROM chats WHERE id=?', chatId);
      if (!row) return null;
      const base = baseline(chatId);
      let leaf = base.leaf;
      if (opts.leaf) {
        const leafRow = one('SELECT id FROM turns WHERE chat=? AND id=?', base.id, String(opts.leaf).trim());
        if (!leafRow) return { error: 'Unknown branch leaf.', status: 404 };
        leaf = leafRow.id;
      }
      const chat = tree.context({ ...base, leaf });
      if (Array.isArray(opts.ids) && opts.ids.length) {
        const cleanIds = [...new Set(opts.ids.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 100);
        return { turns: tree.turnPage(chat, cleanIds), hasMore: false, nextBefore: null };
      }
      if (opts.before) {
        return tree.turnBodiesBefore(chat, String(opts.before).trim(), opts.limit);
      }
      return { turns: [], hasMore: false, nextBefore: null };
    },
    canvas: (id) => {
      const row = one(
        'SELECT t.id,t.chat,t.content,g.state FROM turns t LEFT JOIN games g ON g.turn=t.id WHERE t.id=?',
        id,
      );
      if (!row) return;
      const chat=getChat(row.chat);
      const turn=tree.resolve(scopeFor(chat,id),row);
      return {room:chat.room,content:turn.content,state:row.state,lastResult:onPath(chat,id)?canvas.lastResult(chat,turn):null};
    },
    canvasLibrary: (roomId, chatId) => {
      getRoom(roomId);
      return canvas.listLibrary(roomId, chatId || '');
    },
    vaultApp: (appId, roomId = '', chatId = '', leafId = '') => {
      let targetRoom = roomId;
      let targetChat = chatId;
      let targetLeaf = leafId;
      let allowHomeFallback = false;
      if (roomId && chatId && !leafId) {
        // Legacy 3-arg call: vaultApp(appId, chatId, leafId)
        const chatRow = one('SELECT room FROM chats WHERE id=?', roomId);
        targetRoom = chatRow?.room || '';
        targetChat = roomId;
        targetLeaf = chatId;
        allowHomeFallback = !targetRoom;
      } else if (!roomId && !chatId && !leafId) {
        allowHomeFallback = true;
      }
      const app = canvas.getVaultApp(appId, targetRoom, { allowHomeFallback });
      if (!app || app.deleted_at) return null;
      const html = canvas.rewriteBundleHtml(app.id, app.html);
      if (app.branch_linked && targetChat && targetLeaf) {
        return { ...app, html, state: canvas.readBranchState(appId, targetChat, targetLeaf) };
      }
      return { ...app, html };
    },
    vaultAppFile: (appId, filePath) => canvas.getVaultAppFile(appId, filePath),
    canvasDownload: (turnId) => {
      const row = one('SELECT t.id,t.chat,t.content FROM turns t WHERE t.id=?', turnId);
      if (!row) return null;
      const chat = getChat(row.chat);
      const turn = tree.resolve(scopeFor(chat, turnId), row);
      const html = extractCanvasHtml(turn.content);
      if (!html) return null;
      return { filename: sanitizeDownloadFilename(extractCanvasTitle(turn.content, 'canvas')), html };
    },
    vaultDownload: (appId) => {
      const app = canvas.getVaultApp(appId, '', { allowHomeFallback: true });
      if (!app || app.deleted_at) return null;
      return { filename: sanitizeDownloadFilename(app.title, 'vault-app'), html: app.html };
    },
    picture,
    portrait: personas.portrait,
    versions: (id) =>
      all(`SELECT versions.rowid AS id,versions.at,versions.card,
        m.rev,m.source,m.creator_version,
        (SELECT json_group_array(slot) FROM version_art WHERE version=versions.rowid) AS artwork
        FROM versions LEFT JOIN version_meta m ON m.version=versions.rowid
        WHERE versions.room=? ORDER BY versions.rowid DESC`, id).map((v) => {
        const data = character(JSON.parse(v.card));
        return {
          id: v.id,
          at: v.at,
          rev: v.rev || undefined,
          source: v.source || 'user',
          creatorVersion: v.creator_version ?? (data.character_version || ''),
          artwork: JSON.parse(v.artwork),
          name: data.name,
          description: data.description,
          first_mes: data.first_mes,
        };
      }),
    importProfiles,
    background: (id, view, scope = 'room', chatId = '') => {
      if (scope === 'chat' || scope === 'global') {
        const row = desktopAppearance.readScopedWallpaper(scope, scope === 'global' ? 'bloom' : chatId, id, view);
        return row && String(row.mime || '').startsWith('image/') ? row : undefined;
      }
      return one("SELECT mime,bytes FROM wallpapers WHERE room=? AND view=? AND mime LIKE 'image/%'", id, view);
    },
    wallpaper: (id, view, scope = 'room', chatId = '') => {
      if (scope === 'chat' || scope === 'global') {
        const row = desktopAppearance.readScopedWallpaper(scope, scope === 'global' ? 'bloom' : chatId, id, view);
        return row && row.mime === 'text/html' ? row.bytes : undefined;
      }
      return view
        ? one("SELECT bytes FROM wallpapers WHERE room=? AND view=? AND mime='text/html'", id, view)?.bytes
        : one('SELECT live FROM openbloom WHERE room=?', id)?.live;
    },
    decoration: (id, scope = 'chat', chatId = '') =>
      desktopAppearance.readDecoration(scope, scope === 'room' ? id : chatId, id),
    desktopHistory: (id, chatId = '', limit = 60) =>
      desktopAppearance.listHistory(id, chatId || null, limit),
    groupMemberArt: (id) => groups.getMemberImage(id),
    art: (id, view) => {
      if (view === 'mobile') return one('SELECT mobile FROM openbloom WHERE room=?', id)?.mobile;
      if (view === 'desktop') return one('SELECT desktop FROM openbloom WHERE room=?', id)?.desktop;
      return one('SELECT image FROM rooms WHERE id=?', id)?.image;
    },
    versionArt: (room, version, slot) => edits.versionArt(room, version, slot),
    exportCharx(id) {
      const row = ensure(one('SELECT card,image FROM rooms WHERE id=?', id), 'Unknown character.');
      const files = all('SELECT path,bytes FROM card_assets WHERE room=?', id);
      const original = JSON.parse(row.card);
      const card = original.spec === 'chara_card_v3' ? original : editedCard(original, {}, 3);
      return writeCharx(card, row.image && Buffer.from(row.image),
        new Map(files.map(file => [file.path, file.bytes])));
    },
    uploadFile(name, bytes) {
      const saved = files.upload(name, bytes);
      filesRevision = uid();
      changed('', 'sync');
      return saved;
    },
    readRawFile: (name) => files.readRaw(name),
    vaultEditPreview(appId, room) {
      const st = appEdits.status({ appId, room });
      if (st.status !== 'done' || !st.html) return null;
      const appRow = canvas.getVaultApp(appId);
      if (!appRow || appRow.room !== room || appRow.deleted_at) return null;
      return { room: appRow.room, html: st.html, state: appRow.state };
    },
    piCanvasPreview: piAgent.canvases.preview,
    piProposalPreview: (proposalId) => piAgent.previewProposal(proposalId),
    piProposalAsset: (proposalId, filePath) => piAgent.previewProposalAsset(proposalId, filePath),
    exportCard: (id) => one('SELECT card FROM rooms WHERE id=?', id)?.card,
    close: async () => {
      clearInterval(timerTick);
      await Promise.all([cancel([...live.values()], shutdown),tasks.close(),appEdits.close(),piAgent.close(),assistant.stop()]);
      await media.close();
      probes.clear();
      refreshes.clear();
      lastAutoRefresh.clear();
      db.close();
    },
  };
}
