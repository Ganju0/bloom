import { commandRegistry } from './command-registry.mjs';
import { connectionsCommands } from './connections-commands.mjs';
import { charactersCommands } from './characters-commands.mjs';
import { groupsCommands } from './groups-commands.mjs';
import { desktopCommands } from './desktop-commands.mjs';
import { studioCommands } from './studio-commands.mjs';
import { diagnosticsCommands } from './diagnostics-commands.mjs';
import { vaultCommands } from './vault-commands.mjs';
import { piCommands } from './pi-commands.mjs';
import { notesCommands } from './notes-commands.mjs';
import { assistantCommands } from './assistant-commands.mjs';
import { chatTrash } from './chat-trash.mjs';
import { vaultLinks } from './vault-links.mjs';
import { vaultTasks } from './vault-tasks.mjs';
import { vaultEdits } from './vault-edit.mjs';
import { createPiAgent } from './pi-agent.mjs';
import {
  applyTextPatch, defaultHostCwd, editHostFile, execHostBash, paginateTextLines, readHostFile,
  writeHostFile,
} from './pi-host-tools.mjs';
import { desktopSurfaces, mergeSurfaces } from './desktop-surfaces.mjs';
import { desktopAppearances, DESKTOP_PRESETS } from './desktop-appearance.mjs';
import { sanitizeErrorText } from './sanitize-error.mjs';
import { vaultChat } from './vault-chat.mjs';
import { appHistory } from './activity.mjs';
import { liveViews } from './views.mjs';
import { displayValues, viewBindings, augmentViewRead } from './values.mjs';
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
import { awaitBase, orderQueue, createModelQueue } from './swap-queue.mjs';
import { comparisons, comparisonRounds } from './comparisons.mjs';
import { personaStore } from './personas.mjs';
import { validateEdits, validateContextRules, dialogue, summarySource, validSummaries } from './context.mjs';
import { createStage } from './stage.mjs';
import { createMediaSystem } from './media.mjs';
import { createDiagnosticsSystem } from './diagnostics.mjs';
import { createMemoryStore } from './memory.mjs';
import { trees, clampPageSize, MAX_MESSAGE_PAGE_SIZE } from './trees.mjs';
import { chatExtensions, prepareTurnRequest, normalizeExtensionConfig } from './extensions.mjs';
import {
  createConsistencyStore, buildSuggestionMessages, parseSuggestionResponse, overlayTrialOnChat,
  normalizeRequestText,
} from './consistency.mjs';
import { createGroupStore } from './groups.mjs';
import { planStorage } from './plan.mjs';
import { modelStats, saveMetrics, mergeUsage } from './metrics.mjs';
import { openDatabase } from './database.mjs';
import { randomUUID as uid } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { availableFields, modelProvider, parameters, provider } from './providers.mjs';
import { writeCharx } from './charx.mjs';
import { character, editedCard } from './cards.mjs';
import { complete, discover, endpoint, probeLlamaSwapModel, restrictParameters, StreamInterrupted } from './inference.mjs';
import {
  assemble, maxRegens, comparisonVariant, comparisonReport, promptTools, summaryPrompt,
  planSummaryChunks, MAX_SUMMARY_CHUNKS, titlePrompt, suggestedTitle, draftPrompt, promptEffort,
  fallbackContext, providerMessages, recentPrompts,
} from './prompt.mjs';
import { ensure, clean } from './validation.mjs';

export function createCore(file, { starters, fetcher = fetch, changed = () => {}, directory = null, hordeOptions = {} } = {}) {
  const { db, one, all, run } = openDatabase(file);
  const plan = planStorage(db, changed);
  const prompts = recentPrompts();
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
  const trash=chatTrash({one,all,run,transaction,ensure,live,newChat,personas,desktopAppearance,memory,media,prompts});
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
    const noteGrants = access.grantsByRoom();
    const fileGrants = fileToolsAccess.grantsByRoom();
    const disclosures = diagnostics.disclosuresByRoom();
    const memProfiles = memory.profiles();
    const studioJobs = media.listJobs();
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
      trashedChats: trash.list(),
      trashedRooms: all(`SELECT t.room AS id,t.token,t.at,
        coalesce(json_extract(r.card,'$.data.name'),json_extract(r.card,'$.name')) AS name,
        (SELECT count(*) FROM chats WHERE room=t.room) AS chats
        FROM room_trash t JOIN rooms r ON r.id=t.room ORDER BY t.at DESC,t.rowid DESC`),
      rooms: all(
        `SELECT rooms.id,rooms.card,rooms.image IS NOT NULL AS art,hex(substr(rooms.image,1,8))='89504E470D0A1A0A' AS png,
                gr.room AS groupId,openbloom.style,e.revision AS editRevision,g.revision AS grantRevision,g.selection
         FROM rooms LEFT JOIN openbloom ON rooms.id=openbloom.room
         LEFT JOIN group_rooms gr ON gr.room=rooms.id
         LEFT JOIN room_edits e ON e.room=rooms.id
         LEFT JOIN app_grants g ON g.room=rooms.id AND g.app='character' AND g.chat IS NULL
         WHERE rooms.id NOT IN (SELECT room FROM room_trash)
         ORDER BY rooms.rowid`,
      ).map((r) => ({
        id: r.id, art: r.art, png: r.png, card: character(JSON.parse(r.card)),
        vaultApps: launchers.get(r.id) || [],
        characterGrant: r.grantRevision ? {enabled:true,revision:r.grantRevision,images:r.selection==='images'} : null,
        editRevision: r.editRevision || 'initial',
        backgrounds: backgrounds.get(r.id) || {},
        noteGrants: noteGrants.get(r.id) || [],
        fileGrants: fileGrants.get(r.id) || [],
        memory: memProfiles.get(r.id),
        unlimitedTools: !!optionsByRoom.get(r.id)?.unlimited,
        piWebApps: !!optionsByRoom.get(r.id)?.pi_webapps,
        comfy: studioGrant(r.id, comfyGrants.get(r.id), optionsByRoom.get(r.id) ?? null, remote, comfyReady),
        diagnosticDisclosures: disclosures.get(r.id) || [],
        original: r.style ? JSON.parse(r.style) : undefined,
        group: r.groupId ? groups.infoForRoom(r.id) : undefined,
      })),
      comfy: {
        url: media.getConfig().url,
        workflows: media.listWorkflows(),
        jobs: studioJobs,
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
        WHERE c.room NOT IN (SELECT room FROM room_trash) AND c.id NOT IN (SELECT chat FROM chat_trash)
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
        "SELECT j.*,m.connection,m.preset FROM jobs j LEFT JOIN job_models m ON m.job=j.id WHERE j.status='running' OR (j.rowid IN (SELECT max(rowid) FROM jobs GROUP BY chat) AND (j.chat IS NULL OR j.chat NOT IN (SELECT chat FROM chat_trash)))",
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
        const out = [];
        const activeStudio = studioJobs.filter(j => ['queued','running','waiting','pending'].includes(j.status));
        const activeApps = tasks.listActive();
        if (!live.size && !activeApps.length && !activeStudio.length) return assistant.jobs().sort((a,b) => b.at-a.at);
        const roomNames = new Map(all('SELECT id,card FROM rooms').map((r) => { const c = JSON.parse(r.card); return [r.id, c.data?.name || c.name || 'Room']; }));
        const chatRows = new Map(all('SELECT id,room,title FROM chats').map((c) => [c.id, c]));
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
        for (const cj of activeStudio) {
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
        for (const vt of activeApps) {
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
    let keepIds;
    if (compact) {
      keepIds = new Set();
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
    }
    const {turns, path} = tree.transcript(chat, {compact, pageSize, keepIds});
    const liveView = views.access(chat);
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
      liveView,
      displayValues: valuesAccess(chat, chat.leaf, liveView.scene),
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
      turns,
      extensions: extensions.list(chat, path),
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
    groupsCommands({ transaction, one, groups, run, append, all, canvas, desktopAppearance, publish }),
    desktopCommands({
      getRoom, reviewedCanvas, transaction, desktopAppearance, validateWallpaperAsset, parseImage,
      publish,
    }),
    studioCommands({
      media, getRoom, toolOptions, run, transaction, one, studioGrant, stage, validateWallpaperAsset,
      publish,
    }),
    diagnosticsCommands({ getRoom, diagnostics, all, connections, one, fetcher, changed, publish }),
    vaultCommands({
      getRoom, reviewedCanvas, one, transaction, canvas, tasks, appEdits, piAgent, changed, newChat,
      getChat, run, values, installedApps, cancel, live, publish,
    }),
    piCommands({ piAgent, tasks, appEdits, changed }),
    notesCommands({ transaction, memory, one, run, getRoom, all, eventRules, publish }),
    assistantCommands({
      one, getAssistantConfig, all, recentActions, history, assistant, getChat, checkBranchVersion,
      transaction, tree, changed, run, publish,
    }),
  );

  async function action(type, p = {}) {
    if (type==='restoreChat' || type==='purgeChat') {
      const result=trash.decide(p,type==='purgeChat');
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
    const command = commands.get(type);
    if (command) return command(p, type);
    let result = {};
    if (type === 'stop') {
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
    } else if (type === 'new') result = transaction(() => newChat(p.room)); else {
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
      // New clients must never send the former hard-delete command to an
      // older server. Accept legacy clients here, always as a soft archive.
      if (type === 'archiveChat' || type === 'deleteChat') {
        const deleted=trash.archive(chat,p);
        changed(deleted.chat || '', 'sync');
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
        const chatRow = one('SELECT room FROM chats WHERE id=? AND id NOT IN (SELECT chat FROM chat_trash)', roomId);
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
