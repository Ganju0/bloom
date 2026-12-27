import { randomUUID } from 'node:crypto';
import { awaitBase } from './swap-queue.mjs';
import { ensure, clean } from './validation.mjs';
import { normalizeRequestText, buildSuggestionMessages, parseSuggestionResponse, overlayTrialOnChat } from './consistency.mjs';
import { complete } from './inference.mjs';
import { promptTools, draftPrompt, assemble, providerMessages } from './prompt.mjs';

export function consistencyCommands({
  groups, checkBranchVersion, consistency, resolveModel, pathTo, getRoom, fetcher, changed,
  studioGrant, one, connections, modelCatalog, views, memory, access, edits, installedApps,
  fileToolsAccess, desktopAppearance, valuesAccess, withBooks, picture, transaction, tree, getChat,
  run, modelQueue, live, checkConnection,
}) {
  function resolveConsistencyTarget(chat, p, allowInactive = false) {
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
  // Trials are transient helpers. Reserve the chat and model, but never add a
  // reply placeholder, spend a tool grant or replace the user's selection.
  function runTrial(chat, p, resolved, messages, label, commit) {
    ensure(!live.has(chat.id), 'Stop the current reply before starting a trial.');
    const { conn, profile } = resolved;
    const controller = new AbortController();
    const { signal } = controller;
    const slot = modelQueue.acquire([{ resolved }], signal, modelQueue.ticket(), conn.router !== 'llama-swap');
    const task = {
      controller, job: randomUUID(), mode: 'helper', label, consistency: true,
      waitingForSlot: !!slot.ready, model: profile.model, startedAt: Date.now(),
    };
    function recheck() {
      signal.throwIfAborted();
      checkBranchVersion(getChat(chat.id), p);
      checkConnection(conn, profile.model);
      resolveConsistencyTarget(chat, p);
    }
    async function runModel() {
      try {
        changed(chat.id);
        if (slot.ready) {
          await slot.ready;
          signal.throwIfAborted();
          task.waitingForSlot = false;
          changed(chat.id);
        }
        recheck();
        if (conn.router === 'llama-swap') {
          await awaitBase(fetcher, conn, profile.model, signal);
          recheck();
        }
        let text = '', thought = '';
        await complete(fetcher, conn, profile, messages, false, signal, (fragment, reasoning) => {
          if (fragment) text += fragment;
          if (reasoning) thought += reasoning;
        });
        recheck();
        return commit(text, thought);
      } catch (error) {
        if (signal.aborted) throw Error('Consistency trial stopped. No changes saved.');
        throw error;
      } finally {
        if (slot.entry) slot.release();
        live.delete(chat.id);
        changed(chat.id);
      }
    }
    live.set(chat.id, task);
    const result = runModel();
    // The requester gets the original error. Stop and shutdown await cleanup.
    task.done = result.then(() => {}, () => {});
    return result;
  }

  return {
    async consistencySuggest(chat, p) {
      checkBranchVersion(chat, p);
      const { isGroup, targetMember, targetId } = resolveConsistencyTarget(chat, p, false);
      const existing = consistency.get(chat.id, chat.leaf, chat.contextId, targetId);
      const refinement = p.refinement ? normalizeRequestText(p.refinement, 'refinement') : '';
      if (refinement) ensure(existing, 'No active consistency trial on this branch.');
      const request = refinement ? existing.request : normalizeRequestText(p.request);
      const suggestSelection =
        p.profile && Number.isSafeInteger(p.profile.reserve) && p.profile.reserve > 0 && p.profile.reserve < 1024
          ? { ...p.profile, reserve: 1024 }
          : p.profile;
      const resolved = resolveModel(suggestSelection, 'summary');
      const { profile } = resolved;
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
      return runTrial(chat, p, resolved, messages, 'Consistency suggestion', raw => {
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
        return { trial };
      });
    },
    consistencyInspect(chat, p) {
      checkBranchVersion(chat, p);
      const { isGroup, targetMember, groupContext, targetId } = resolveConsistencyTarget(chat, p, false);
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
        null,
        { present: !isGroup && !installedApps.pausedBuiltins().canvas },
      );
    },
    async consistencyTry(chat, p) {
      checkBranchVersion(chat, p);
      const { isGroup, targetMember, groupContext, targetId } = resolveConsistencyTarget(chat, p, false);
      const trial = ensure(
        consistency.get(chat.id, chat.leaf, chat.contextId, targetId),
        'No active consistency trial on this branch.',
      );
      const resolved = resolveModel(p.profile, 'send');
      const { profile } = resolved;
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
      return runTrial(chat, p, resolved, wireMessages, 'Consistency trial reply', (text, thought) => {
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
        return { trial: updated };
      });
    },
    consistencyDecide(chat, p) {
      ensure(!live.get(chat.id)?.consistency, 'Stop the current trial before changing it.');
      checkBranchVersion(chat, p);
      ensure(p.decision === 'keep' || p.decision === 'discard', 'Choose keep or discard.');
      const { isGroup, targetId } = resolveConsistencyTarget(chat, p, p.decision === 'discard');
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
    },
  };
}
