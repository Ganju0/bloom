import { clampPageSize } from './trees.mjs';

export function createThreadState({
  baseline, one, tree, tests, live, views, summaryPreview, consistency, withBooks, canvas,
  valuesAccess, edits, fileToolsAccess, piAgent, access, history, media, extensions,
}) {
  return function thread(id, opts = {}) {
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
    const {turns, path, replyTips} = tree.transcript(chat, {compact, pageSize, keepIds});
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
      canvasCopies: canvas.copies(chat),
      liveView,
      displayValues: valuesAccess(chat, chat.leaf, liveView.scene),
      characterEdits: edits.list(chat),
      fileProposals: fileToolsAccess.pendingProposals(id),
      piProposals: piAgent.proposalsForChat(id),
      appActivity: access.activity(id),
      recentActions: history.recent(id),
      ...(labels && { labels }),
      ...(replyTips.length && { replyTips }),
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
  };
}
