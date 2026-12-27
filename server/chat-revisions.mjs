import { ensure, clean } from './validation.mjs';
import { summarySource, validateEdits, validateContextRules } from './context.mjs';

export function createChatRevisions({
  checkBranchVersion, transaction, tree, summaryPreview, run, pathTo, personas, getTurn, select,
  copyTurn, scopeFor, getRoom, one, append, onPath, tests, prompts, publish,
}) {
  return function reviseChat(type, chat, p) {
    let result = {};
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
      if (type === 'branchLabel') tree.label(turn.id, { name: p.name, starred: p.starred, previous: p.previous });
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
        result = transaction(() => {
          const leaf = found ? tree.descendantLeaf(chat.id, found.id)
            : append(chat.id, null, 'assistant', greeting, '', p.local ? turn.id : chat.leaf);
          if (p.local && !found) select(chat.id, chat.leaf);
          if (!p.local && found) select(chat.id, leaf);
          return { leaf };
        });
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
    return publish(p, result);
  };
}
