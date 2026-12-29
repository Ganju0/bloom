// @ts-check
import { ensure, clean } from './validation.mjs';
import { chatTitle, readChatFiles } from './chat-files.mjs';
import { activityModel } from './initiative.mjs';
import { currentWorkspace } from './workspace.mjs';
import { BUILTIN_APP_IDS, piGrants, workspaceTools } from './app-tools.mjs';
import { availableFields } from './providers.mjs';
import { prepareTurnRequest } from './extensions.mjs';
import { extractCanvasHtml } from './canvas.mjs';
import {
  promptTools, providerMessages, titlePrompt, planSummaryChunks, MAX_SUMMARY_CHUNKS, summaryPrompt,
  assemble,
} from './prompt.mjs';
import { dialogue, summarySource } from './context.mjs';
import { randomUUID as uid } from 'node:crypto';
import { saveMetrics } from './metrics.mjs';
import { characterHistory } from './tool-history.mjs';

// Authorize the turn and assemble the exact prompt before inference.
// Insert the reply, claim one-use grants and record the job in one transaction.
export function createGenerationStart({
  groups, one, resolveGroupMemberProfile, resolveModel, installedApps, extensions, pathTo, memory,
  studioGrant, access, fileToolsAccess, edits, getTurn, views, valuesAccess, desktopAppearance,
  toolOptions, picture, append, select, checkBranchVersion, summaryPreview, getRoom, canvas, tests,
  run, getChat, attach, scopeFor, withBooks, copyTurn, tree, transaction, history, viewer,
  eventRules, sendAppCommand, initiative,
}) {
  return function beginGeneration(chat, options, batch, canvasResult, vaultRequest) {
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
    // Both checks inspect the pre-send leaf. Never reuse this snapshot after
    // prepare() appends, switches branches or changes message visibility.
    let selectedPath;
    const beforeSend = (leaf) => leaf === chat.leaf
      ? selectedPath ??= pathTo(chat.id, leaf, chat)
      : pathTo(chat.id, leaf, chat);
    const activeExts =
      !comparing && !auxiliary
        ? extensions.activeForPath(chat, beforeSend(chat.leaf).map((t) => t.id))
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
    const trigger=options.trigger;
    if (trigger) ensure(appTools && mode==='send' && !options.branchOrigin && !options.keepComparison && !options.image,
      'An app can only start a reply in the current solo chat.');
    // A sandbox move or automatic check is not a typed request to use
    // host files, consume a one-use grant, edit a card or start an external job.
    const direct=appTools && !trigger;
    const memProfile = direct ? memory.profile(chat.room) : null;
    const comfyGrant = direct ? studioGrant(chat.room) : null;
    const comfyActive = comfyGrant?.active;
    const notePermission = direct ? access.grant(chat) : null;
    const filePermission = direct ? fileToolsAccess.grant(chat) : null;
    const permission = direct ? edits.grant(chat.room) : null;
    const characterPermission = permission && {...permission,base:edits.revision(chat.room)};
    // Regeneration inherits the parent, including when editing an older reply.
    const viewBase=appTools && ['regen','correct','guided'].includes(mode)
      ? getTurn(chat.id,options.turn || chat.leaf).parent
      : mode==='retry' ? options.turn : chat.leaf;
    let viewGrant=appTools ? views.access(chat,viewBase) : null;
    let valuesGrant=appTools ? valuesAccess(chat,viewBase,viewGrant?.scene) : null;
    const desktopGrant = appTools ? desktopAppearance.promptAccess(chat) : null;
    const piGrant = direct ? piGrants(toolOptions(chat.room)) : null;
    const before = batch?.task.resume || batch?.task.lastReply || chat.leaf;
    const branchHasCanvas = (leafId) =>
      Boolean(leafId && beforeSend(leafId).some((t) => t.role === 'assistant' && Boolean(extractCanvasHtml(t.content))));
    let canvasGrant = direct && branchHasCanvas(viewBase || before) ? { enabled: true } : null;
    if (canvasResult) ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
    let { view: viewForPrompt, character: characterForPrompt, notes: notesForPrompt, memory: memoryForPrompt, comfy: comfyForPrompt, files: filesForPrompt, desktop: desktopForPrompt, values: valuesForPrompt, pi: piForPrompt, canvas: canvasForPrompt, tools: activeTools } =
      promptTools(memProfile, comfyActive ? comfyGrant : null, supported, notePermission, characterPermission, viewGrant, installedApps.pausedBuiltins(), filePermission, desktopGrant, valuesGrant, piGrant, canvasGrant);
    let workspace = null;
    const modelKey=JSON.stringify([conn.id,profile.model,profile.preset]);
    const supportsTools=!supported || supported.includes('tools');
    function snapshot(path) {
      // A persistent selection may identify the open journal or text file.
      // Never consume or silently use a one-reply permission for a title.
      const persistent=grant=>grant?.scope==='once' ? null : grant;
      const observe=trigger && trigger.kind!=='interact' && supportsTools;
      return currentWorkspace(options.workspace,{one,chat,path,canvas,
        desktop:desktopForPrompt,
        notes:observe ? persistent(access.grant(chat)) : notesForPrompt,
        files:observe ? persistent(fileToolsAccess.grant(chat)) : filesForPrompt,
        paused:installedApps.pausedBuiltins(),commands:supportsTools && !!sendAppCommand});
    }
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
        let text;
        if (trigger) {
          workspace=snapshot(beforeSend(before));
          text=initiative.describe(chat,workspace,trigger,modelKey);
          workspace.trigger=true;
          if (!supportsTools) { workspace.proactive=false; workspace.textOnly=true; }
        } else text=canvasResult ? canvas.text(chat,canvasResult) : clean(options.text);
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
                pi: piForPrompt,
                canvas: canvasForPrompt,
                tools: activeTools,
              } = promptTools(
                memProfile,
                comfyActive ? comfyGrant : null,
                supported,
                notePermission,
                characterPermission,
                viewGrant, installedApps.pausedBuiltins(), filePermission, desktopGrant, valuesGrant, piGrant, canvasGrant,
              ));
            }
          }
        }
        if (canvasResult) ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas), 'Sandboxed Canvas is paused.');
        id = append(chat.id, parentTurn, 'user', text, trigger ? activityModel : '');
        if (canvasResult) canvas.claim(canvasResult.result,id);
        if (options.image) attach(id, options.image);
        if (!trigger && chat.title === 'New chat')
          run('UPDATE chats SET title=? WHERE id=?', chatTitle(text), chat.id);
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
      if (appTools && mode==='send' && !options.branchOrigin && options.workspace && supportsTools) {
        workspace ??= snapshot(path);
        const liveTools=workspaceTools(workspace);
        if (liveTools.length) activeTools=[...(activeTools||[]),...liveTools];
      }
      const replay = direct && piForPrompt && !piForPrompt.toolsUnsupported &&
        notePermission?.scope !== 'once' && filePermission?.scope !== 'once'
        ? characterHistory(one, chat.id, conn, profile, activeTools, {
          notes: notePermission?.revision, files: filePermission?.revision, character: permission?.revision,
        }) : null;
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
        piForPrompt,
        { ...canvasForPrompt, workspace, present: appTools && !installedApps.isPaused(BUILTIN_APP_IDS.canvas) },
        replay?.allowance,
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
        replay,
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
      // Split sends and extra samples do not move the shared cursor, even
      // when stopped before the first token or interrupted by a restart.
      const preserve = options.branchOrigin?.split || (mode === 'regen' && options.preserveLeaf);
      const pinned = preserve ? options.branchOrigin?.leaf || before : null;
      if (pinned) select(chat.id, pinned);
      if (!continuing && !auxiliary)
        run('INSERT INTO pending_replies VALUES(?,?)', job, pinned || (mode === 'send' ? id : before));
      saveMetrics(run, job, conn.name, null, null, 0, null, null, null);
      const share = vaultRequest ? viewer.grant(getChat(chat.id),vaultRequest,job) : undefined;
      if (vaultRequest) history.record(chat.id,job,id,'vault_send','shared');
      if (mode === 'send' && !canvasResult && !vaultRequest && !trigger) {
        const message = clean(options.text);
        eventRules.onSend({
          trigger: 'phrase_match', room: chat.room, chat: chat.id,
          text: readChatFiles(message)?.text ?? message, eventId: `send:${chat.id}:${id}`,
        });
      }
      return { ...prepared, job, share };
    });
    if (!auxiliary) initiative.started(chat.id,trigger);
    return {
      modelKey, info, conn, profile, mode, auxiliary, comparing, continuing, notePermission, filePermission,
      characterPermission, viewGrant, valuesGrant, activeTools, candidate, engine, summarizing, before,
      permission, naming, appTools, workspace,
    };
  };
}
