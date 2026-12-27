import type { Candidate, Thread, Turn } from './api';

export type Ending = { turn: Turn; prompt?: Turn; starred?: boolean };

// Build once per snapshot. Browsing samples and typing in a draft should
// never require rebuilding paths, or walking every ancestor of every tip.
export function indexReplies(thread: Thread, origin: string) {
  const turns = new Map(thread.turns.map(t => [t.id, t]));
  // Stepping back to a reply on the original path restores its exact ending.
  // The currently previewed path may stop many messages earlier.
  const originPath = new Set<string>();
  let ancestor = turns.get(origin);
  while (ancestor && !originPath.has(ancestor.id)) {
    originPath.add(ancestor.id);
    ancestor = ancestor.parent ? turns.get(ancestor.parent) : undefined;
  }
  const runs = new Map(thread.runs?.map(r => [r.id, r]));
  const groups = new Map(thread.comparisons?.map(g => [g.parent, g]));
  const candidates = new Map<string, Candidate>();
  const pending = new Map<string, Candidate[]>();
  for (const group of groups.values()) {
    const others: Candidate[] = [];
    for (const item of group.candidates) {
      const id = (item.job && runs.get(item.job)?.target) || item.turn;
      if (id && turns.has(id)) candidates.set(id, item);
      else others.push(item);
    }
    if (others.length) pending.set(group.parent, others);
  }
  const children = new Map<string | null, Turn[]>();
  for (const turn of thread.turns) {
    const family = children.get(turn.parent);
    if (family) family.push(turn);
    else children.set(turn.parent, [turn]);
  }
  const remembered = new Set(thread.replyTips);
  const replies = new Map<string | null, Turn[]>();
  const paths = new Map<string | null, Turn[]>();
  for (const [parent, family] of children) {
    const versions = family.filter(t => t.role === 'assistant');
    if (versions.length) replies.set(parent, versions);
    const continued = family.filter(t => t.role === 'user' || children.has(t.id));
    // An unanswered prompt is an ending too. A dozen samples answering the
    // same final prompt still represent one path through the conversation.
    if (!continued.length) {
      const chosen = versions.find(t => origin === t.id)
        ?? versions.find(t => remembered.has(t.id))
        ?? versions.find(t => parent && groups.get(parent)?.kept === t.id)
        ?? versions[0];
      if (chosen) continued.push(chosen);
    }
    paths.set(parent, continued);
  }

  // Send the first user message after the most recent fork to the picker.
  // Iterative traversal also handles very long imported transcripts.
  type Step = { turn: Turn; prompt?: Turn; fork?: Turn; divergent?: boolean };
  const stack: Step[] = (paths.get(null) || []).map(turn => ({ turn })).reverse();
  const endings: Ending[] = [];
  while (stack.length) {
    const step = stack.pop()!;
    const turn = step.turn;
    const prompt = turn.role === 'user' ? turn : step.prompt;
    const fork = step.divergent && turn.role === 'user' ? turn : step.fork;
    const next = paths.get(turn.id);
    if (!next) {
      endings.push({ turn, prompt: fork ?? prompt, starred: thread.labels?.[turn.id]?.starred });
      continue;
    }
    const split = next.length > 1;
    for (let i = next.length - 1; i >= 0; i--) {
      stack.push({ turn: next[i], prompt, fork: split ? undefined : fork,
        divergent: split || (step.divergent && !fork) });
    }
  }
  endings.sort((a,b) => Number(!!b.starred) - Number(!!a.starred));
  return { turns, runs, replies, groups, candidates, pending, endings, originPath };
}

export type ReplyIndex = ReturnType<typeof indexReplies>;

// Only the opened comparison needs the mapping back to its continuations.
export function continuations(index: ReplyIndex, parent: string | null) {
  const result = new Map<string, Ending[]>();
  const ancestors = new Map<string, Turn | undefined>();
  for (const end of index.endings) {
    let turn: Turn | undefined = end.turn;
    const visited: string[] = [];
    while (turn && turn.parent !== parent) {
      if (ancestors.has(turn.id)) {
        turn = ancestors.get(turn.id);
        break;
      }
      visited.push(turn.id);
      turn = turn.parent ? index.turns.get(turn.parent) : undefined;
    }
    for (const id of visited) ancestors.set(id, turn);
    if (!turn || end.turn === turn) continue;
    const paths = result.get(turn.id);
    if (paths) paths.push(end);
    else result.set(turn.id, [end]);
  }
  return result;
}
