// @ts-check
import { createInitiative } from './initiative.mjs';
import { createWorkspaceState } from './workspace-state.mjs';
import { createThreadState } from './thread-state.mjs';
import { createCatalogRefresh } from './catalog-refresh.mjs';
import { createInspector } from './chat-inspection.mjs';
import { consistencyCommands } from './consistency-commands.mjs';
import { createChatRevisions } from './chat-revisions.mjs';
import { createDesktopTool } from './generation-desktop.mjs';
import { canvasIssues, recentCanvasIssues } from './canvas-issues.mjs';
import { createCanvasTool } from './generation-canvas.mjs';
import { createPiTool } from './generation-pi.mjs';
import { createStudioTool } from './generation-studio.mjs';
import { createMemoryTool } from './generation-memory.mjs';
import { modelProfiles } from './model-profiles.mjs';
import { createGenerationStart } from './generation-start.mjs';
import { createPresenter } from './presentation.mjs';
import { createGenerator } from './generation.mjs';
import { comparisonQueue } from './comparison-queue.mjs';
import { createViewUpdater } from './view-updater.mjs';
import { commandRegistry } from './command-registry.mjs';
import { connectionsCommands } from './connections-commands.mjs';
import { charactersCommands } from './characters-commands.mjs';
import { groupsCommands } from './groups-commands.mjs';
import { desktopCommands } from './desktop-commands.mjs';
import { studioCommands } from './studio-commands.mjs';
import { diagnosticsCommands } from './diagnostics-commands.mjs';
import { webBuilds } from './web-builds.mjs';
import { vaultCommands } from './vault-commands.mjs';
import { piCommands } from './pi-commands.mjs';
import { notesCommands } from './notes-commands.mjs';
import { assistantCommands } from './assistant-commands.mjs';
import { chatTrash } from './chat-trash.mjs';
import { vaultLinks } from './vault-links.mjs';
import { vaultTasks } from './vault-tasks.mjs';
import { vaultEdits } from './vault-edit.mjs';
import { createPiAgent } from './pi-agent.mjs';
import { desktopAppearances } from './desktop-appearance.mjs';
import { sanitizeErrorText } from './sanitize-error.mjs';
import { vaultChat } from './vault-chat.mjs';
import { appHistory } from './activity.mjs';
import { liveViews } from './views.mjs';
import { displayValues, viewBindings } from './values.mjs';
import { canvasResults, extractCanvasHtml, extractCanvasTitle, sanitizeDownloadFilename } from './canvas.mjs';
import { characterEdits } from './character-edits.mjs';
import { appAccess } from './app-access.mjs';
import { fileAccess } from './file-access.mjs';
import { installedAppsStore } from './installed-apps.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { createEventRules } from './event-rules.mjs';
import { normalizeAssistantConfig } from './assistant-help.mjs';
import { createAssistant } from './assistant-model.mjs';
import { fileStore } from './files.mjs';
import { bookStore, normalizeBook } from './books.mjs';
import { createModelQueue } from './swap-queue.mjs';
import { comparisons } from './comparisons.mjs';
import { personaStore } from './personas.mjs';
import { summarySource } from './context.mjs';
import { createStage } from './stage.mjs';
import { createMediaSystem } from './media.mjs';
import { createDiagnosticsSystem } from './diagnostics.mjs';
import { createMemoryStore } from './memory.mjs';
import { trees, MAX_MESSAGE_PAGE_SIZE } from './trees.mjs';
import { chatExtensions } from './extensions.mjs';
import { createConsistencyStore } from './consistency.mjs';
import { createGroupStore } from './groups.mjs';
import { planStorage } from './plan.mjs';
import { openDatabase, storedJson } from './database.mjs';
import { randomUUID as uid } from 'node:crypto';
import { refreshSakura, starterProfiles } from './starters.mjs';
import { writeCharx } from './charx.mjs';
import { character, editedCard } from './cards.mjs';
import { probeLlamaSwapModel, restrictParameters } from './inference.mjs';
import { recentPrompts } from './prompt.mjs';
import { ensure, clean } from './validation.mjs';

/**
 * @param {string} file
 * @param {{
 *   starters?: Array<{source: string, card: object}>,
 *   fetcher?: typeof fetch,
 *   changed?: (chat?: string, kind?: string, data?: unknown) => void,
 *   sendAppCommand?: (client:string, command:object, signal:AbortSignal) => Promise<any>,
 *   directory?: string | null,
 *   onArtwork?: (bytes: Uint8Array) => void,
 *   hordeOptions?: object
 * }} [options]
 */
export function createCore(file, { starters, fetcher = fetch, changed = () => {}, sendAppCommand, onArtwork = () => {}, directory = null, hordeOptions = {} } = {}) {
  const { db, one, all, run } = openDatabase(file);
  const plan = planStorage(db, changed);
  const prompts = recentPrompts();
  const personas = personaStore({ one, all, run, parseImage });
  const installedApps = installedAppsStore({ one, all, run });
  const views = liveViews({ one, run, isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.view) });
  const history = appHistory({all,run});
  const access = appAccess({ one, all, run, isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.notes) });
  const builds = directory ? webBuilds(directory) : null;
  const files = fileStore(directory, { one, all, run });
  const fileToolsAccess = fileAccess({ one, all, run, files, isPaused: () => installedApps.isPaused(BUILTIN_APP_IDS.files) });
  const consistency = createConsistencyStore({ one, all, run });
  const groups = createGroupStore({ one, all, run });
  let filesRevision = uid();
  function markFilesChanged() { filesRevision = uid(); }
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
    if (type === 'assistantAsk' || type === 'inspect' || type === 'canvasIssue') return;
    recentActions.unshift({ type, scope, at: Date.now() });
    if (recentActions.length > 20) recentActions.length = 20;
  }
  function getAssistantConfig() {
    const row = one("SELECT value FROM assistant_settings WHERE key='popup_assistant_config'");
    try {
      return normalizeAssistantConfig(row ? storedJson(row.value) : null);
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
      onArtwork(bytes);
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
  const edits=characterEdits({one,all,run,media,parseImage,validateImage,onArtwork,onPath,isPaused:()=>installedApps.isPaused(BUILTIN_APP_IDS.character)});
  // Connections saved before provider selection retain Bloom's original sampler fields.
  const connections =
    'FROM connections LEFT JOIN connection_providers USING(id) LEFT JOIN connection_limits USING(id) LEFT JOIN connection_capabilities USING(id) LEFT JOIN connection_routers USING(id) LEFT JOIN connection_runtime USING(id) LEFT JOIN connection_thinking USING(id)';
  // Keep router and upstream restrictions separate. Either can narrow support.
  // Commands, credentials and raw runtime responses never enter this view.
  function modelCatalog(connection) {
    const capabilities = new Map(Object.entries(storedJson(connection.capabilities || '{}')));
    const engines = new Map();
    if (connection.provider === 'auto') {
      for (const [id, info] of Object.entries(storedJson(connection.runtime || '{}'))) {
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
        for (const [m, info] of Object.entries(storedJson(existingJson))) {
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
    if (connection?.router !== 'llama-swap' || !storedJson(connection.models).includes(model))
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
        const limits = storedJson(current.limits || '{}');
        const runtime = storedJson(current.runtime || '{}');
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
    return { ...r, card: character(storedJson(r.card)) };
  }
  const baseline = (id) =>
    ensure(
      one(
        'SELECT c.*,i.system,i.depth,d.description AS personaBio FROM chats c LEFT JOIN instructions i ON i.chat=c.id LEFT JOIN persona_details d ON d.chat=c.id WHERE c.id=? AND c.id NOT IN (SELECT chat FROM chat_trash)',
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
  const { resolveModel, checkConnection, regenCount, resolveGroupMemberProfile } = modelProfiles({ one, connections, modelCatalog });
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
  const links = vaultLinks({one,all,run,transaction,viewer,changed,recordCanvasRun});
  const tasks = vaultTasks({recordCanvasRun,one,all,run,transaction,viewer,modelQueue,resolveModel,checkConnection,fetcher,probe,changed,shutdown});
  const canvas=canvasResults({one,all,run,onPath,getTurn,tree,checkBranchVersion});
  const piAgent = createPiAgent({
    one,
    all,
    run,
    transaction,
    canvas,
    files,
    onFilesMutated: () => {
      markFilesChanged();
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
  const appEdits = vaultEdits({transaction,canvas,piAgent,recordCanvasRun,one,viewer,modelQueue,resolveModel,checkConnection,fetcher,probe,changed,shutdown});
  function pathTo(chat, id, scope) {
    if (!id) return [];
    // A single round trip for the selected ancestors. UNION terminates on
    // cycles. Walk by ID so ordering never depends on rowid or query plans.
    const rows = all(`WITH RECURSIVE ancestors(id,parent) AS (
      SELECT id,parent FROM turns WHERE chat=? AND id=?
      UNION SELECT t.id,t.parent FROM turns t JOIN ancestors a ON a.parent=t.id WHERE t.chat=?
    ) SELECT t.*, l.data AS loreEvents, EXISTS(SELECT 1 FROM pictures WHERE turn=t.id) AS picture,
        s.speaker_id AS speakerId, s.speaker_name AS speakerName
      FROM ancestors a JOIN turns t ON t.id=a.id LEFT JOIN lore_events l ON l.turn=t.id
      LEFT JOIN turn_speakers s ON s.turn=t.id AND t.role='assistant'`, chat, id, chat);
    const byId = new Map(rows.map(row => [row.id, row]));
    const path = [];
    while (id) {
      const turn = ensure(byId.get(id), 'Message not found in this chat.');
      ensure(path.length < rows.length, 'Invalid branch.');
      if (turn.speakerId == null) {
        delete turn.speakerId;
        delete turn.speakerName;
      }
      path.push(scope ? tree.resolve(scope, turn) : turn);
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
    if (!one('SELECT 1 FROM turns WHERE parent=? AND chat=? LIMIT 1', target, chat.id)) return false;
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
      if (reply && !String(reply.content).trim()) {
        // Older installations have no restore record. The prompt is still available.
        select(reply.chat, reply.restore ?? reply.parent);
        run('UPDATE jobs SET target=NULL WHERE id=?', job);
        tree.moveLabel(reply.parent, reply.target, true);
        run('DELETE FROM turns WHERE id=?', reply.target);
        recovery = (request.mode === 'send' || request.mode === 'retry') ? reply.parent : null;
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
    canvas.copySelections(turn.id, id, turn.role === 'assistant' && !!extractCanvasHtml(tree.resolve(chat,turn).content));
    run('INSERT INTO lore_events SELECT ?,data FROM lore_events WHERE turn=?', id, turn.id);
    run('INSERT INTO turn_replay SELECT ?,destination,fingerprint,data FROM turn_replay WHERE turn=?', id, turn.id);
    return id;
  }
  const picture = (id) => one('SELECT p.mime,p.bytes FROM pictures p JOIN turns t ON t.id=p.turn WHERE p.turn=? AND t.chat NOT IN (SELECT chat FROM chat_trash)', id);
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
    onArtwork(found.bytes);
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
    run('INSERT INTO chats(id,room,title,persona,updated) VALUES(?,?,?,?,?)', id, room, cleanTitle, personas.baseName(), Date.now());
    if (groups.isGroup(room)) {
      return { room, chat: id };
    }
    const leaf = blank ? null : append(id, null, 'assistant', card.first_mes || 'Hello, {{user}}.');
    const initial = personas.initial();
    if (initial) tree.setContext({ id, leaf }, initial);
    return { room, chat: id };
  }
  function addRoom({ card, image, attachments = [] }, warm = true) {
    const id = uid();
    character(card);
    run('INSERT INTO rooms VALUES(?,?,?)', id, JSON.stringify(card), image);
    if (warm && image) onArtwork(image);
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
      typeof p.persona === 'string' && p.persona.trim() ? p.persona.trim() : personas.baseName(),
      typeof p.note === 'string' ? p.note : '',
      Date.now(),
    );
    // A new linear transcript has no branch settings, labels or revisions to
    // copy. Insert it in order and remember the final path just once.
    const insert = db.prepare(`INSERT INTO turns(id,chat,parent,role,content,model,thought,stats,at)
      VALUES(?,?,?,?,?,?,?,?,?)`);
    let parent = null;
    for (const message of messages) {
      ensure(
        message?.role === 'user' || message?.role === 'assistant',
        'Each message needs the role user or assistant.',
      );
      const turn = uid();
      insert.run(turn, id, parent, message.role, clean(message.content),
        typeof message.model === 'string' ? message.model : '',
        typeof message.thought === 'string' && message.thought.trim() ? message.thought : '',
        message.stats && typeof message.stats === 'object' ? JSON.stringify(message.stats) : null,
        Number.isSafeInteger(message.at) && message.at > 0 ? message.at : Date.now());
      parent = turn;
    }
    select(id, parent);
    if (typeof p.system === 'string' && p.system.trim())
      run(
        'INSERT INTO instructions VALUES(?,?,?)',
        id,
        p.system,
        Number.isInteger(p.depth) && p.depth >= 0 && p.depth <= 100 ? p.depth : 4,
      );
    return { room, chat: id, messages: messages.length };
  }
  const profiles = starters ?? starterProfiles();
  if (!one('SELECT id FROM rooms LIMIT 1')) importProfiles(profiles);
  else refreshSakura({ one, run, transaction }, profiles.find(p => p.source === 'sakura'));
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
        const room = existing ? existing.id : addRoom({ card: entry.card, image }, false).room;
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
  const trash=chatTrash({one,all,run,transaction,ensure,live,newChat,personas,desktopAppearance,memory,media,prompts});
  const state = createWorkspaceState({
    all, links, tasks, access, fileToolsAccess, diagnostics, memory, media, live, desktopAppearance,
    trash, studioGrant, groups, stage, connections, modelCatalog, personas,
    getFilesRevision: () => filesRevision, assistant, installedApps, books, eventRules,
    getAssistantConfig,
  });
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
  // A preview or pinned split can point away from the shared cursor. Require
  // both snapshots before assembling a prompt. Never select just to preview.
  function replyBranch(chat, input) {
    if (!input.branchOrigin) return chat;
    checkBranchVersion(chat, input.branchOrigin);
    const selected = tree.context({ ...baseline(chat.id), leaf: getTurn(chat.id, input.leaf).id });
    checkBranchVersion(selected, input);
    return selected;
  }
  const thread = createThreadState({
    baseline, one, tree, tests, live, views, summaryPreview, consistency, withBooks, canvas,
    valuesAccess, edits, fileToolsAccess, piAgent, access, history, media, extensions,
  });
  const initiative=createInitiative();
  const beginGeneration = createGenerationStart({
    initiative,
    groups, one, resolveGroupMemberProfile, resolveModel, installedApps, extensions, pathTo, memory,
    studioGrant, access, fileToolsAccess, edits, getTurn, views, valuesAccess, desktopAppearance,
    toolOptions, picture, append, select, checkBranchVersion, summaryPreview, getRoom, canvas, tests,
    run, getChat, attach, scopeFor, withBooks, copyTurn, tree, transaction, history, viewer,
    eventRules, sendAppCommand,
  });
  const presenter = createPresenter({one,all,run,canvas,installedApps,history,recordCanvasRun});
  const executeDesktop = createDesktopTool({
    presenter,
    transaction, desktopAppearance, installedApps, getRoom, media, all,
    validateWallpaperAsset,
  });
  const issues = recentCanvasIssues();
  const executeCanvas = createCanvasTool({ issues, presenter, transaction, installedApps, pathTo, one, recordCanvasRun, canvas });
  const executePi = createPiTool({ toolOptions, installedApps, getRoom, all, recordCanvasRun, piAgent });
  const executeStudio = createStudioTool({
    run, transaction, history, edits, installedApps, media, validateWallpaperAsset,
  });
  const executeMemory = createMemoryTool({ transaction, installedApps, memory });
  const generate = createGenerator({
    initiative,
    presenter, one, sendAppCommand,
    modelQueue, live, prompts, changed, run, tree, getChat, getTurn, transaction, access,
    fileToolsAccess, history, edits, views, values, desktopAppearance, lastDisplayOutcome,
    toolOptions, checkConnection, fetcher, probe, modelCatalog, picture, installedApps, memory,
    studioGrant, viewer, shutdown, finishJob, markFilesChanged, beginGeneration, executeDesktop,
    executeCanvas, executePi, executeStudio, executeMemory,
  });
  const { compare, regenerate } = comparisonQueue({
    replyBranch,
    checkBranchVersion, getTurn, onPath, pathTo, groups, resolveGroupMemberProfile, resolveModel,
    getRoom, withBooks, regenCount, one, connections, fetcher, getChat, live, tests, transaction,
    append, attach, run, eventRules, tree, baseline, installedApps, changed, modelQueue,
    checkConnection, generate, shutdown, select,
  });
  const updateView = createViewUpdater({
    resolveModel, getChat, checkBranchVersion, views, checkConnection, transaction, run, modelQueue,
    live, changed, finishJob, shutdown, fetcher, probe, modelCatalog, installedApps,
  });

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

  // Every registered write goes through action's room and Trash checks.
  // Read-only commands and services that publish their own events return directly.
  const publish = (p, result = {}) => {
    changed(p.chat || result.chat || '');
    return result;
  };
  const commands = commandRegistry(
    connectionsCommands({
      fetcher, transaction, run, saveCatalog, one, connections, probes, bumpThinkingEpoch, refreshes,
      mergeThinking, liveThinkingJson, thinkingEpochs, saveThinking, all, publish,
    }),
    charactersCommands({ transaction, addRoom, importChat, one, edits, personas, run, publish }),
    groupsCommands({ transaction, one, groups, run, append, all, canvas, desktopAppearance, personas, publish }),
    desktopCommands({
      getRoom, reviewedCanvas, transaction, desktopAppearance, validateWallpaperAsset,
      parseImage(data) {
        const file = parseImage(data);
        onArtwork(file.bytes);
        return file;
      },
      publish,
    }),
    studioCommands({
      media, getRoom, toolOptions, live, run, transaction, one, studioGrant, stage, validateWallpaperAsset,
      publish,
    }),
    diagnosticsCommands({ getRoom, diagnostics, all, connections, one, fetcher, changed, publish }),
    vaultCommands({
      builds, files, getRoom, reviewedCanvas, one, transaction, canvas, tasks, appEdits, piAgent, changed, newChat,
      getChat, run, values, installedApps, cancel, live, publish,
    }),
    piCommands({ piAgent, tasks, appEdits, changed }),
    notesCommands({ transaction, memory, one, run, getRoom, all, eventRules, publish }),
    assistantCommands({
      one, getAssistantConfig, all, recentActions, history, assistant, getChat, checkBranchVersion,
      transaction, tree, changed, run, publish,
    }),
  );

  const refreshCatalog = createCatalogRefresh({
    all, connections, refreshes, lastAutoRefresh, fetcher, mergeThinking, liveThinkingJson,
    transaction, run, saveCatalog, changed,
  });
  const inspectChat = createInspector({
    pathTo, one, tests, prompts, studioGrant, groups, resolveGroupMemberProfile, connections, canvas, sendAppCommand,
    modelCatalog, views, memory, access, edits, installedApps, fileToolsAccess, desktopAppearance,
    valuesAccess, toolOptions, getRoom, withBooks, extensions,
  });
  const consistencyActions = commandRegistry(consistencyCommands({
    groups, checkBranchVersion, consistency, resolveModel, pathTo, getRoom, fetcher, changed,
    studioGrant, one, connections, modelCatalog, views, memory, access, edits, installedApps,
    fileToolsAccess, desktopAppearance, valuesAccess, withBooks, picture, transaction, tree, getChat,
    run, modelQueue, live, checkConnection,
  }));
  const reviseChat = createChatRevisions({
    checkBranchVersion, transaction, tree, summaryPreview, run, pathTo, personas, getTurn, select,
    copyTurn, scopeFor, getRoom, one, append, onPath, tests, prompts, publish,
  });

  async function action(type, p = {}) {
    if (type==='restoreChat' || type==='purgeChat') {
      const result=trash.decide({ room: p.room, id: p.id, token: p.token },type==='purgeChat');
      changed('', 'sync');
      return result;
    }
    if (typeof p.chat==='string' && type!=='stop')
      ensure(!one('SELECT 1 FROM chat_trash WHERE chat=?',p.chat),'Restore this conversation from Trash first.');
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
    if (type === 'vaultEditApply') {
      const saved=appEdits.apply(p);
      tasks.revokeInvalid();
      piAgent.revokeInvalid();
      return saved;
    }
    if (type === 'vaultEditClear') return appEdits.clear(p);
    if (type === 'vaultReply') return viewer.snapshot({ ticket: p.ticket, appId: p.appId, room: p.room, version: p.version, chat: p.chat });
    if (type === 'vaultRevoke') return viewer.revoke(p.ticket);
    if (type === 'vaultFollow') return transaction(() => viewer.follow(p));
    recordRecentAction(type, p?.room || p?.activeApp || null);
    if (type==='compareCard') return edits.compare({ room: p.room, version: p.version });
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
      if (p.ids !== undefined) {
        ensure(Array.isArray(p.ids) && p.ids.length > 0 && p.ids.length <= 20 &&
          p.ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 100),
          'Choose 1 to 20 search results.');
      }
      return tree.searchTurns(chat, p.query, {index: p.index === true, ids:p.ids});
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
    if (type === 'refreshAll') return refreshCatalog(p);
    if (type==='characterAccess') {
      transaction(()=>edits.configure({ room: p.room, expected: p.expected, mode: p.mode }));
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
      const grants = await fileToolsAccess.update(chat, { scope: p.scope, mode: p.mode, files: p.files, file: p.file, allFiles: p.allFiles, expected: p.expected });
      changed(chat.id);
      return { grants };
    }
    if (type === 'fileProposals') return { proposals: await fileToolsAccess.listProposals(getChat(p.chat)) };
    if (type === 'applyFileProposal') {
      const chat = getChat(p.chat);
      const res = await fileToolsAccess.applyProposal(chat, p.id);
      markFilesChanged();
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
      const grants=transaction(()=>access.update(chat,{ scope: p.scope, notes: p.notes, allNotes: p.allNotes, expected: p.expected }));
      changed('', 'sync');
      return {grants};
    }
    if (files.handles(type)) {
      const result = await files.action(type, p);
      if (['saveFile','trashFile','restoreFile','deleteFile'].includes(type)) {
        markFilesChanged();
        changed('', 'sync');
      }
      return result;
    }
    if (type === 'readLorebook') return books.read(p.id, p.format === 'world');
    if (type === 'importLorebook') return { book: normalizeBook(p.book, p.name) };
    if (type === 'saveLorebook' || type === 'deleteLorebook') {
      const result = transaction(() => type === 'saveLorebook'
        ? books.save({ id: p.id, revision: p.revision, book: p.book, global: p.global, rooms: p.rooms, chats: p.chats })
        : books.remove({ id: p.id, revision: p.revision }));
      changed('', 'sync');
      return result;
    }
    if (type === 'plan-comment') return plan.write(p);
    if (type === 'probe') return probe(p.id, p.model);
    const command = commands.get(type);
    if (command) return command(p, type);
    let result = {};
    if (type === 'stop') {
      const allJobs = !Object.hasOwn(p, 'job');
      ensure(allJobs || (typeof p.job === 'string' && p.job.trim()), 'Choose a job to stop.');
      if (allJobs) {
        initiative.clear();
        changed('', 'cancel-checks');
      }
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
    } else if (type === 'new') result = transaction(() => newChat(p.room)); else {
      let chat = getChat(p.chat);
      if (type === 'branchThinking') {
        const selected=p.local && p.leaf && p.leaf!==chat.leaf
          ? tree.context({...baseline(chat.id),leaf:getTurn(chat.id,p.leaf).id}) : chat;
        checkBranchVersion(selected,p);
        if (p.value!==null) {
          const [connection,...rest]=typeof p.model==='string'?p.model.split(':'):[];
          const ref=rest.join(':');
          const exists=connection==='custom'
            ? one('SELECT id FROM custom_models WHERE id=?',ref)
            : connection && storedJson(one('SELECT models FROM connections WHERE id=?',connection)?.models || '[]').includes(ref);
          ensure(exists,'This model is no longer available.');
        }
        const saved=transaction(()=>tree.saveThinking(selected,{ model: p.model, value: p.value, revision: p.revision }));
        changed(chat.id);
        return saved;
      }
      if (type === 'summaryRows') {
        checkBranchVersion(chat, p);
        return summarySource(pathTo(chat.id, chat.leaf, chat), chat);
      }
      if (type === 'previewBackup') return tree.previewBackup(chat, p.id);
      if (type === 'inspect') return inspectChat(chat, p);
      if (type === 'chatExtension') {
        const list = transaction(() => extensions.configure(chat, p));
        changed(chat.id);
        return { extensions: list };
      }
      const trial = consistencyActions.get(type);
      if (trial) return trial(chat, p);
      if (type==='viewAccess') {
        transaction(()=>views.configure(chat,{ enabled: p.enabled }));
        const task = live.get(chat.id);
        if (task?.view) await cancel([task]);
        changed(chat.id);
        return {};
      }
      // A model action may update the app during an ordinary send. Only the
      // current target can receive writes, never a comparison or pinned fork.
      const mayPublish = () => !live.has(chat.id) || (live.get(chat.id).actionTurn===p.turn && p.leaf===chat.leaf && one(
        "SELECT 1 FROM jobs WHERE chat=? AND target=? AND status='running' AND mode='send'",chat.id,chat.leaf));
      if (type === 'canvasIssue') {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas),'Canvas is paused.');
        ensure(canvasIssues.includes(p.kind),'Unknown Canvas issue.');
        const turn=tree.resolve(chat,getTurn(chat.id,p.turn));
        ensure(turn.role==='assistant' && onPath(chat,turn.id) && extractCanvasHtml(turn.content) &&
          (turn.revision || null)===(p.revision || null),'Canvas changed.');
        issues.save(chat.id,turn,p.kind);
        return {};
      }
      if (type === 'canvasReview') return canvas.review(chat,p);
      if (type === 'canvasExpose') {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Canvas is paused.');
        ensure(mayPublish(), 'Wait for the reply to finish, then reload the checklist.');
        const result=transaction(()=>canvas.expose(chat,p));
        if (result.changed) changed(chat.id,'canvas-selection',{turn:p.turn,leaf:p.leaf});
        return result;
      }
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
      ensure(!live.has(chat.id) || (type==='game' && mayPublish()), 'Stop the current reply before changing this chat.');
      if (type === 'generate' && p.branchOrigin) {
        ensure(['send','speak','regen'].includes(p.mode) && !p.keepComparison,
          'Choose the reply you want to use before generating.');
        chat = replyBranch(chat, p);
      }
      if (type === 'select' && p.branchOrigin) replyBranch(chat, p);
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
      // New clients must never send the former hard-delete command to an
      // older server. Accept legacy clients here, always as a soft archive.
      if (type === 'archiveChat' || type === 'deleteChat') {
        const deleted=trash.archive(chat,p);
        changed(deleted.chat || '', 'sync');
        return deleted;
      }
      return reviseChat(type, chat, p);
    }
    return publish(p, result);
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
        models: storedJson(c.models || '[]'),
      })),
    probeLlamaSwap: (id, model) => action('probe', { id, model }),
    gallery: (filters) => media.gallery(filters),
    openMedia: media.openMedia,
    readMedia: (id, opts) => media.readMedia(id, opts),
    uploadMedia: (room, name, bytes, mime) => media.saveUploadedMedia(room, name, bytes, mime),
    state,
    thread,
    turnBodies: (chatId, opts = {}) => {
      const row = one('SELECT * FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', chatId);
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
    canvas: (id, leaf = undefined) => {
      const row = one(
        'SELECT t.id,t.chat,t.content,g.state FROM turns t LEFT JOIN games g ON g.turn=t.id WHERE t.id=?',
        id,
      );
      if (!row) return;
      let chat=getChat(row.chat);
      if (leaf && leaf!==chat.leaf) {
        if (!one('SELECT id FROM turns WHERE chat=? AND id=?',chat.id,leaf)) return;
        chat=tree.context({...baseline(chat.id),leaf});
      }
      const turn=tree.resolve(scopeFor(chat,id),row);
      const active=onPath(chat,id);
      return {room:chat.room,content:turn.content,state:row.state,lastResult:active?canvas.lastResult(chat,turn):null,
        exposed:active?canvas.selection(turn,chat.leaf):null};
    },
    canvasLibrary: (roomId, chatId) => {
      getRoom(roomId);
      return canvas.listLibrary(roomId, chatId || '');
    },
    builds,
    webAssetDigest: (appId,version) => one(`SELECT b.digest FROM web_app_builds b JOIN vault_apps a
      ON a.id=b.app_id AND a.version=b.version WHERE b.app_id=? AND b.version=? AND a.deleted_at IS NULL`,appId,version)?.digest,
    vaultApp(appId, roomId = '', chatId = '', leafId = '') {
      let targetRoom = roomId;
      let targetChat = chatId;
      let targetLeaf = leafId;
      let allowHomeFallback = false;
      if (arguments.length === 3 && roomId && chatId) {
        // Legacy 3-arg call: vaultApp(appId, chatId, leafId)
        const chatRow = one('SELECT room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', roomId);
        if (typeof chatRow?.room !== 'string') return null;
        targetRoom = chatRow.room;
        targetChat = roomId;
        targetLeaf = chatId;
      } else if (!roomId && !chatId && !leafId) {
        allowHomeFallback = true;
      }
      const app = canvas.getVaultApp(appId, targetRoom, { allowHomeFallback });
      if (!app || app.deleted_at) return null;
      const build = canvas.webBuild(app.id,app.version);
      const html = build ? '' : canvas.rewriteBundleHtml(app.id, app.html);
      const exposed = canvas.vaultSelection(app, targetChat, targetLeaf);
      if (app.branch_linked && targetChat && targetLeaf) {
        return { ...app, build, html, exposed, state: canvas.readBranchState(appId, targetChat, targetLeaf, app.room) };
      }
      return { ...app, build, html, exposed };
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
      if (!app || app.deleted_at || canvas.webBuild(app.id,app.version)) return null;
      const filename = sanitizeDownloadFilename(app.title, 'vault-app');
      const bundle = canvas.exportVaultBundle(app.room, app.id);
      if (!bundle.files.length) return { filename, html: app.html };
      return { filename: filename.replace(/\.html$/i, '.bloom.json'), html: JSON.stringify(bundle) };
    },
    picture,
    portrait: personas.portrait,
    versions: (id) =>
      all(`SELECT versions.rowid AS id,versions.at,versions.card,
        m.rev,m.source,m.creator_version,
        (SELECT json_group_array(slot) FROM version_art WHERE version=versions.rowid) AS artwork
        FROM versions LEFT JOIN version_meta m ON m.version=versions.rowid
        WHERE versions.room=? ORDER BY versions.rowid DESC`, id).map((v) => {
        const data = character(storedJson(v.card));
        return {
          id: v.id,
          at: v.at,
          rev: v.rev || undefined,
          source: v.source || 'user',
          creatorVersion: v.creator_version ?? (data.character_version || ''),
          artwork: storedJson(v.artwork),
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
      const original = storedJson(row.card);
      const card = original.spec === 'chara_card_v3' ? original : editedCard(original, {}, 3);
      return writeCharx(card, row.image && Buffer.from(row.image),
        new Map(files.map(file => [file.path, file.bytes])));
    },
    uploadFile(name, bytes) {
      const saved = files.upload(name, bytes);
      markFilesChanged();
      changed('', 'sync');
      return saved;
    },
    readRawFile: (name) => files.readRaw(name),
    vaultEditPreview: p=>appEdits.preview(p),
    piCanvasPreview: piAgent.canvases.preview,
    piProposalPreview: (proposalId) => piAgent.previewProposal(proposalId),
    piProposalAsset: (proposalId, filePath) => piAgent.previewProposalAsset(proposalId, filePath),
    exportCard: (id) => {
      const card = one('SELECT card FROM rooms WHERE id=?', id)?.card;
      return typeof card === 'string' ? card : undefined;
    },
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
