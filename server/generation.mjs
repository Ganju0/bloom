// @ts-check
import { planCheck } from './initiative.mjs';
import { runAppTool } from './workspace.mjs';
import { decodeArguments, argumentHint } from './tool-arguments.mjs';
import { saveMetrics, mergeUsage } from './metrics.mjs';
import { viewBindings, augmentViewRead } from './values.mjs';
import { awaitBase } from './swap-queue.mjs';
import { modelProvider, availableFields } from './providers.mjs';
import { ensure, clean } from './validation.mjs';
import { summaryPrompt, providerMessages, promptTools, suggestedTitle } from './prompt.mjs';
import { complete, StreamInterrupted } from './inference.mjs';
import { BUILTIN_APP_IDS, piToolGrant } from './app-tools.mjs';
import { actionLabel, actionOutcome } from './activity.mjs';
import { extractCanvasHtml } from './canvas.mjs';
import { guardOutput, RepetitionError, toolGuard } from './loop-guard.mjs';
import { contextLimit, fingerprint, fitHistory, replayReasoning, stoppedExchange } from './tool-history.mjs';

// Keep each tool call paired with its result. Once a patch is saved, the
// previous source pages are stale and can crowd the receipt out of context.
function retireEditedSource(rounds, receipt, call) {
  for (const item of rounds) {
    if (item.role !== 'tool' || item.name !== 'pi_read_webapp') continue;
    const { appId, file, version, content } = JSON.parse(item.content);
    if (appId !== receipt.appId || file !== receipt.file || version >= receipt.version || !content) continue;
    item.content = JSON.stringify({ appId, file, version, supersededBy: receipt.version,
      message: 'Earlier source omitted after save. Read the current version before further edits.' });
  }
  // A full replacement can itself be larger than the remaining input budget.
  // Shorten only the already-executed call in the next model request.
  if (call.function.arguments.length > 2048) {
    const { appId, file, summary } = receipt;
    call.function.arguments = JSON.stringify({ appId, file, summary, sourceOmittedAfterSave: true });
  }
}

// Own the asynchronous lifetime of an accepted turn. Only the database transaction
// that finishes the job may publish a staged tool result.
export function createGenerator({
  modelQueue, live, prompts, changed, run, tree, getChat, getTurn, transaction, access,
  fileToolsAccess, history, edits, views, values, desktopAppearance, lastDisplayOutcome,
  toolOptions, checkConnection, fetcher, probe, modelCatalog, picture, installedApps, memory,
  studioGrant, viewer, shutdown, finishJob, markFilesChanged, beginGeneration, executeDesktop,
  executeCanvas, executePi, executeStudio, executeMemory, presenter, one, sendAppCommand, initiative,
}) {
  return async function generate(chat, options, batch, canvasResult, vaultRequest) {
    const {
      modelKey, info, conn, profile, mode, auxiliary, comparing, continuing, notePermission, filePermission,
      characterPermission, viewGrant, valuesGrant, activeTools, candidate, engine, summarizing, before,
      permission, naming, appTools, workspace,
    } = beginGeneration(chat, options, batch, canvasResult, vaultRequest);
    const { answer, job, messages, prior } = info;
    const controller = batch?.task.controller ?? new AbortController();
    const task = batch?.task ?? { controller };
    const acquireChatSlot = () => modelQueue.acquire([{ resolved: { conn, profile } }],
      controller.signal, modelQueue.ticket(), conn.router !== 'llama-swap');
    let slot = batch ? null : acquireChatSlot();
    let resumeChat = false;
    function yieldChatSlot(destination) {
      // Reuse a held endpoint, including when Pi loads a different base there.
      // Never hold A while waiting on B. Another character can delegate B → A.
      const transfer = conn.url !== destination.url || conn.router !== destination.router;
      if (transfer) {
        slot.release();
        slot = null;
      }
      resumeChat = true;
      return transfer;
    }
    if (vaultRequest) task.vaultWaiting = true;
    task.waitingForSlot = !!slot?.ready;
    task.job = job;
    task.model = profile.model || '';
    task.mode = mode;
    if (info.report.piWebAppsEnabled || info.report.piHostEnabled) {
      task.piAccess = {
        room: chat.room, piWebApps: !!info.report.piWebAppsEnabled, piHost: !!info.report.piHostEnabled,
        codingModel: toolOptions(chat.room)?.pi_model ?? null,
      };
    }
    if (!task.startedAt) task.startedAt = Date.now();
    live.set(chat.id, task);
    if (!auxiliary && !comparing) { try { prompts.remember(job, answer, info.report); } catch {} }
    changed(chat.id);
    let suggestion, presentation;
    let truncated = false;
    const canvasDraft = {html:'', turn:'', open:''};
    const done = (async () => {
      let started = Date.now();
      let text = '',
        thought = info.priorThought,
        usage,
        last = 0,
        status = 'done',
        error = null;
      const thoughtStart = thought.length;
      // The client already has the reasoning text. Store offsets and safe
      // activity labels only. Arguments and results belong in private history.
      const steps = [];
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
          ...(steps.length && { steps }),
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
      let timer, activityTimer;
      function flush() {
        clearTimeout(timer);
        timer = undefined;
        if (controller.signal.aborted) return;
        transaction(checkpoint);
        if (!auxiliary) changed(chat.id, 'delta', { id: answer, job, content: prior + text, thought });
      }
      let probed = false;

      const conversation = [...messages];
      const guard = toolGuard();
      // Only direct, solo requests can carry Pi history. Treat the branch's
      // assembled prompt as authoritative, including edits and exclusions.
      const historyKey = info.replay?.key;
      const baseInput = info.report.input;
      const dialogue = info.report.dialogueBudget == null ? Infinity : info.report.dialogueBudget - info.report.dialogueTokens;
      const reasoning = replayReasoning(conn, profile, engine);
      let limit = historyKey ? contextLimit(conn, profile) : profile.context;
      let finalMessage;
      const lookup = (index, item) => {
        const source = info.report.messages[index];
        if (!source?.turn || source.changed || typeof item.content !== 'string') return;
        return info.replay.lookup(source.turn, item.content);
      };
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
      let checkBack;
      let unlimited = !options.trigger && !!toolOptions(chat.room)?.unlimited;
      const MAX_ROUNDS = 4, MAX_CALLS = 8;
      let rounds = 0, totalCalls = 0;
      let providerMs = 0, toolMs = 0, modelRounds = 0;
      let releaseNotesGrant = false;
      let releaseFilesGrant = false;
      const sumUsage = mergeUsage;
      let committedUsage;
      async function prepareChat(resuming = false) {
        const reacquire = resuming && !slot;
        if (resuming) {
          controller.signal.throwIfAborted();
          checkConnection(conn, profile.model);
        }
        if (reacquire) {
          slot = acquireChatSlot();
          if (slot.ready) {
            task.waitingForSlot = true;
            changed(chat.id);
          }
        }
        if ((!resuming || reacquire) && slot?.ready) {
          await slot.ready;
          if (!resuming) started = Date.now();
          task.waitingForSlot = false;
          controller.signal.throwIfAborted();
          checkConnection(conn, profile.model);
          changed(chat.id);
        }
        if (conn.router === 'llama-swap') {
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
          limit = contextLimit(current, profile);
          ensure((engine === 'compatible' || engine === now) &&
            !Object.keys(profile.params).some((key) => !fields.has(key)) &&
            (!limit || info.report.input + Math.max(1, profile.reserve) <= limit),
            'The loaded model has different limits or settings. Review them and run it again.');
        }
      }
      try {
        if (slot?.ready || (batch && conn.router === 'llama-swap')) await prepareChat();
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
            if (info.report.filesEnabled && !fileSession.valid()) {
              ensure(!fileSession.log.some(entry => entry.status === 'ok'),
                'Files access changed. Send again to continue.');
              if (installedApps.isPaused(BUILTIN_APP_IDS.files)) releaseFilesGrant = true;
              roundTools = roundTools?.filter(tool=>!tool.function.name.startsWith('files_'));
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
            if (task.piAccess && roundTools) {
              roundTools = roundTools.filter(({function:{name}}) => {
                const grant = piToolGrant(name);
                return !grant || task.piAccess[grant];
              });
              if (!roundTools?.length) roundTools=null;
            }
            if (installedApps.isPaused(BUILTIN_APP_IDS.canvas)) {
              roundTools = roundTools?.filter(
                ({function:{name}}) => !/^(app|canvas)_/.test(name) && piToolGrant(name) !== 'piWebApps',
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
            const fitted = fitHistory({
              messages: conversation, start: messages.length, lookup: historyKey && lookup,
              tools: roundTools, baseTokens: baseInput - (roundTools ? 0 : info.report.toolTokens || 0),
              limit, reserve: profile.reserve, reasoning,
              dialogue,
            });
            ensure(!fitted.overflow, 'Tool results exceed the context window. Increase context or request fewer results.');
            if (!modelRounds && (fitted.calls || fitted.reduced)) {
              info.report.input = baseInput + fitted.extra;
              info.report.historyCalls = fitted.calls;
              info.report.historyTokens = fitted.extra;
              if (info.report.dialogueTokens != null) info.report.dialogueTokens += fitted.extra;
              if (fitted.reduced) info.report.omissions.push('Earlier Pi details shortened or omitted for this request.');
              prompts.remember(job, answer, info.report);
            }
            let roundText = '', roundReasoning = '';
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
              fitted.messages,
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
                if (reasoning) roundReasoning += thinking;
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
              { tools: roundTools, fallbackMessages: fitted.fallbackMessages, guardOutput: !auxiliary && guardOutput },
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
            // A provider can return well-formed arguments for the first action
            // even when it ran out of room halfway through a multi-action turn.
            if (outcome?.finishReason === 'length') {
              truncated = true;
              ensure(!calls.length, 'The provider reached its output limit during a tool request. No actions from that round ran. Increase the output limit or ask for a smaller change.');
              ensure(text.trim(), 'No visible answer returned. The provider reached its output limit. Allow more output tokens or reduce reasoning.');
            }
            if (!calls.length) {
              finalMessage = { role: 'assistant', content: roundText, ...(roundReasoning && { reasoning: roundReasoning }) };
              if (!text.trim() && outcome?.finishReason === 'tool_calls') {
                throw Error('No visible answer returned. The provider reported a tool request without a usable call. Check tool support for this model.');
              }
              if (!text.trim() && thought.trim()) {
                throw Error('No visible answer returned. The model sent only reasoning. Check reasoning and output limits.');
              }
              break;
            }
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
              ...(roundReasoning && { reasoning: roundReasoning }),
              tool_calls: calls,
            });
            const actions = calls.map(call => ({ label: actionLabel(call.function.name), state: 'Waiting' }));
            steps.push({ end: thought.length, actions });
            const notices = [];
            let stateChanged = false;
            const toolsStart = Date.now();
            // Publish slow actions while they run, without another thread
            // refresh for every fast read in a batch.
            activityTimer = setTimeout(() => {
              if (controller.signal.aborted) return;
              try {
                transaction(checkpoint);
                changed(chat.id);
              } catch (e) { controller.abort(e); }
            }, 450);
            for (const [index, call] of calls.entries()) {
              controller.signal.throwIfAborted();
              const fn = call.function?.name || '';
              const { args, parseError } = decodeArguments(call.function?.arguments);
              if (guard.blocked(fn, args)) throw new RepetitionError('tools');
              const action = actions[index];
              action.state = 'Running';
              const isComfyTool = fn.startsWith('comfy_') || fn.startsWith('horde_');
              const isNotesTool = fn.startsWith('notes_');
              if (unlimited && !toolOptions(chat.room)?.unlimited) unlimited=false;
              totalCalls++;
              const overBudget = !unlimited && (totalCalls>MAX_CALLS || rounds>MAX_ROUNDS);
              const definition = !overBudget && roundTools.find(tool => tool.function.name === fn);
              const offered = Boolean(definition);
              const liveProfile = memory.profile(chat.room);
              const liveComfy = isComfyTool ? studioGrant(chat.room) : null;
              const request = {fn, args, parseError, overBudget, offered};
              let payload;
              let entryLog;
              const isCharacterTool=fn.startsWith('character_');
              const isViewTool=fn.startsWith('view_');
              const isDesktopTool=fn.startsWith('desktop_');
              const isValuesTool=fn.startsWith('values_');
              const isPiTool=fn.startsWith('pi_');
              const isCanvasTool=fn.startsWith('canvas_');
              const isAppTool=fn==='app_read'||fn==='app_action'||fn==='check_back';
              if (parseError && offered) {
                payload = { error: parseError, code: 'invalid_arguments' };
                entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
                if (isNotesTool || isCharacterTool || isViewTool || isDesktopTool || isValuesTool ||
                    isPiTool || isCanvasTool || isAppTool || fn.startsWith('files_')) apps.log.push(entryLog);
              } else if (isValuesTool) {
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
                  stateChanged = true;
                  installedApps.recordRun(BUILTIN_APP_IDS.notes);
                }
              } else if (fn.startsWith('files_')) {
                payload=await fileSession.execute(call,parseError ? null : args,offered);
                const lastFileLog = fileSession.log.at(-1);
                if (lastFileLog) {
                  apps.log.push(lastFileLog);
                  if (lastFileLog.mutated) {
                    markFilesChanged();
                    stateChanged = true;
                    installedApps.recordRun(BUILTIN_APP_IDS.files);
                  }
                }
              } else if (fn==='check_back') {
                payload = !offered ? {error:'Check-ins are unavailable for this turn.'}
                  : checkBack ? {error:'One check-in per turn.'} : planCheck(args);
                if (!payload.error) checkBack=payload;
                recordCall({tool:fn,status:payload.error?'error':'ok',at:Date.now()});
              } else if (isAppTool) {
                ({payload,entryLog}=await runAppTool(request,{
                  workspace,one,chat,installedApps,sendAppCommand,signal:controller.signal,task,
                }));
                apps.log.push(entryLog);
              } else if (isDesktopTool || isCanvasTool || isPiTool) {
                const result = isDesktopTool ? executeDesktop(request, { chat, answer, canvasDraft })
                  : isCanvasTool ? executeCanvas(request, { chat, before, info, canvasDraft })
                  : await executePi(request, { chat, answer, controller, conn, profile, task, yieldChatSlot });
                ({payload, entryLog} = result);
                if (result.stateChanged) stateChanged = true;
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
                  const result = isComfyTool
                    ? await executeStudio(request, { chat, answer, controller, job, permission, liveComfy })
                    : executeMemory(request, { chat, notices, liveProfile });
                  ({payload, entryLog} = result);
                  if (result.stateChanged) stateChanged = true;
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
              else if (!isNotesTool && !isCharacterTool && !isViewTool && !isDesktopTool && !isValuesTool && !isPiTool && !isCanvasTool && !isAppTool) memoryCalls.push(entryLog);
              guard.record(fn, args, payload, !!payload?.error || (fn === 'pi_bash' && !!payload?.exit_code));
              if ((isViewTool || isDesktopTool || isValuesTool) && payload && typeof payload === 'object' && !Array.isArray(payload)) {
                payload = { ...payload, budget };
              }
              if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
                if (payload.staged) {
                  stagedActions.push({ tool: fn, revision: Number.isInteger(payload.revision) ? payload.revision : null });
                  if (stagedActions.length > 8) stagedActions.shift();
                }
                if (payload.error) {
                  const hint = argumentHint(definition, args, parseError);
                  if (hint) payload = { ...payload, argumentHint: hint };
                  failedActions.push({ tool: fn, code: typeof payload.code === 'string' ? payload.code : 'blocked' });
                  if (failedActions.length > 8) failedActions.shift();
                }
              }
              if (fn === 'pi_edit_webapp' && payload?.status === 'installed') {
                retireEditedSource(conversation.slice(messages.length), payload, call);
              }
              conversation.push({
                role: 'tool',
                tool_call_id: call.id,
                name: fn,
                content: JSON.stringify(payload),
              });
              action.state = actionOutcome(fn, payload, entryLog);
              if (resumeChat) {
                await prepareChat(true);
                resumeChat = false;
              }
            }
            clearTimeout(activityTimer);
            transaction(checkpoint);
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
            if (stateChanged) changed('');
            changed(chat.id);
          }
          if (!auxiliary && canvasDraft.html) {
            controller.signal.throwIfAborted();
            if (!text.trim()) text = 'Updated the interactive HTML canvas.';
            if (!extractCanvasHtml(text)) {
              text = `${text.trim()}\n\n\`\`\`html\n${canvasDraft.html}\n\`\`\``;
            }
          }
        }
        controller.signal.throwIfAborted();
        ensure(text.trim(), 'No visible answer returned. Check the reasoning and output limits.');
        if (summarizing) clean(text);
        if (naming) suggestion = suggestedTitle(text);
      } catch (e) {
        const reason = controller.signal.reason;
        if (reason?.name === 'AbortError' || e instanceof RepetitionError) status = 'stopped';
        else if (reason === shutdown || (e instanceof StreamInterrupted && firstMs !== null))
          status = 'interrupted';
        else status = 'failed';
        if (status !== 'stopped' || e instanceof RepetitionError) error = e.message;
      } finally {
        clearTimeout(timer);
        clearTimeout(activityTimer);
        transaction(() => {
          const stopped = status === 'stopped' || status === 'interrupted';
          if (historyKey && !truncated && !canvasDraft.html && rounds && (status === 'done' || stopped)) {
            const work = conversation.slice(messages.length).filter(m => m.role !== 'system');
            const exchange = stopped ? stoppedExchange(work) : finalMessage && [...work, finalMessage];
            const saved = exchange && info.replay.encode(exchange, name => task.piAccess[piToolGrant(name)] === true);
            if (saved) {
              // Keep an anchor for returned actions when Stop came before
              // any narration. Empty, action-free attempts still roll back.
              if (stopped && !text.trim()) text = 'Reply stopped after tool use. Check activity before resuming.';
              run('INSERT INTO turn_replay VALUES(?,?,?,?)', answer, historyKey, fingerprint(text), saved);
            }
          }
          for (const action of steps.at(-1)?.actions || []) {
            if (action.state === 'Running') action.state = 'Unconfirmed';
            if (action.state === 'Waiting') action.state = 'Not run';
          }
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
          if (!filesSucceeded && (releaseFilesGrant || (info.report.filesEnabled && installedApps.isPaused(BUILTIN_APP_IDS.files)))) {
            fileToolsAccess.release(job);
          }
          const viewSaved = status==='done' && viewSession.commit();
          const valuesSaved = status==='done' && valuesSession.commit();
          if (status !== 'done' && answer) {
            run("UPDATE pi_proposals SET status='revoked', updated_at=? WHERE source_turn=? AND status='pending'", Date.now(), answer);
          }
          if (appTools && status==='done' && !truncated)
            presentation = presenter.complete(chat,answer,job,text,canvasDraft);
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
          changed(chat.id, auxiliary ? 'change' : status, presentation ? {presentation} : undefined);
          if (status==='done' && !truncated && checkBack && !controller.signal.aborted)
            changed(chat.id,'check-back',initiative.schedule(chat.id,answer,workspace,checkBack,modelKey));
        }
      }
    })();
    if (batch) return done;
    task.done = done.finally(() => { if (slot?.entry) slot.release(); });
    if (naming) {
      await task.done;
      return { job, chat: chat.id, suggestion };
    }
    if (vaultRequest) return info.share;
    return canvasResult ? {job} : {
      job, chat: chat.id,
      ...(options.includeTarget && { leaf: answer, parent: info.id }),
    };
  };
}
