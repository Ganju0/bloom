// @ts-check
import { ensure, clean } from './validation.mjs';
import { chatTitle, readChatFiles } from './chat-files.mjs';
import { assemble, comparisonVariant, comparisonReport } from './prompt.mjs';
import { orderQueue } from './swap-queue.mjs';
import { randomUUID as uid } from 'node:crypto';
import { normalizeExtensionConfig, prepareTurnRequest } from './extensions.mjs';
import { comparisonRounds } from './comparisons.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';

// Freeze one source branch for swipes and comparisons. Scheduling stays per
// endpoint across chats. A candidate never sees a sibling’s generated output.
export function comparisonQueue({
  replyBranch,
  checkBranchVersion, getTurn, onPath, pathTo, groups, resolveGroupMemberProfile, resolveModel,
  getRoom, withBooks, regenCount, one, connections, fetcher, getChat, live, tests, transaction,
  append, attach, run, eventRules, tree, baseline, installedApps, changed, modelQueue,
  checkConnection, generate, shutdown, select,
}) {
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
    const resume = input.preserveLeaf
      ? input.branchOrigin?.leaf || chat.leaf
      : target.id === chat.leaf ? null : chat.leaf;
    return runQueue(chat, [plan], { candidates, resume, repeats });
  }

  async function compare(chat, input) {
    chat = replyBranch(chat, input);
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
      chat = replyBranch(getChat(chat.id), input);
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
    // Comparing an existing answer in preview never accepts the preview.
    const pinned = (input.branchOrigin?.split || old || promoting) && input.branchOrigin?.leaf;
    const resume = pinned ||
      (old && chat.leaf !== old.parent
        ? chat.leaf
        : promoting
          ? chat.leaf
          : null);
    const plans = transaction(() => {
      let parent = old?.parent || promoting?.parent;
      if (!parent) {
        const text = clean(input.text);
        parent = append(chat.id, chat.leaf, 'user', text);
        if (input.image) attach(parent, input.image);
        if (chat.title === 'New chat')
          run('UPDATE chats SET title=? WHERE id=?', chatTitle(text), chat.id);
        eventRules.onSend({
          trigger: 'phrase_match',
          room: chat.room,
          chat: chat.id,
          text: readChatFiles(text)?.text ?? text,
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
      if (pinned && !old && !promoting) select(chat.id, pinned);
      return plans;
    });

    if (staging) {
      changed(chat.id);
      return { comparison: id };
    }
    return {
      ...runQueue(chat, plans, { candidates, comparison: id, resume, repeats }),
      ...(pinned && !old && !promoting && { leaf: plans[0].parent }),
    };
  }

  function runQueue(chat, plans, { candidates, comparison = undefined, resume, repeats }) {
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

  return { compare, regenerate };
}
