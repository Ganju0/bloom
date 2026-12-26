// @ts-check
import { answerAssistantQuestion, welcomeAssistant, normalizeAssistantConfig } from './assistant-help.mjs';
import { ensure, clean } from './validation.mjs';

export function assistantCommands({
  one, getAssistantConfig, all, recentActions, history, assistant, getChat, checkBranchVersion,
  transaction, tree, changed, run, publish,
}) {
  function configureAssistant(p, type) {
    let result = {};
    if (type === 'assistantWelcome') ensure(!getAssistantConfig().welcomed, 'An assistant was already chosen.');
    const next = type === 'assistantWelcome' ? welcomeAssistant(p.choice) : normalizeAssistantConfig(p);
    run("INSERT OR REPLACE INTO assistant_settings VALUES('popup_assistant_config',?)", JSON.stringify(next));
    result = next;
    return publish(p, result);
  }
  return {
    assistantAsk(p) {
      let result = {};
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
      return publish(p, result);
    },
    assistantApplyProposal(p) {
      let result = {};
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
      return publish(p, result);
    },
    assistantConfig: configureAssistant,
    assistantWelcome: configureAssistant,
  };
}
