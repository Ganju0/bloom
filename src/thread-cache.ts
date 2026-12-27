import type { Thread, Turn } from './api';

// Cache only inactive snapshots, never impose a limit on saved history. The
// two chat panes and the sources of floating Canvas windows stay available.
export type ThreadCache = Record<string, Thread>;
export function rememberThread(cache: ThreadCache, thread: Thread, pinned: ReadonlySet<string>): ThreadCache {
  const id = thread.chat.id;
  const next = { ...cache };
  delete next[id];
  next[id] = thread;
  // Chat identifiers are UUIDs. Property order is the order we read them.
  const inactive = Object.keys(next).filter(key => !pinned.has(key));
  for (const key of inactive.slice(0, -4)) delete next[key];
  return next;
}

export function mergeHydrated(prevThread: Thread | undefined, nextThread: Thread, keepHydrated = true): Thread {
  if (!keepHydrated || !prevThread || prevThread.chat.id !== nextThread.chat.id || !nextThread.pagedBodies)
    return nextThread;
  const prevById = new Map(prevThread.turns.map((t) => [t.id, t]));
  // A running regeneration can be sent in full, then paged away when it
  // finishes. Its partial contents have the same revision as the final text.
  const running = new Set(prevThread.runs?.filter(r => r.status === 'running').map(r => r.target));
  let reused = false;
  const turns = nextThread.turns.map((t) => {
    if (!t.bodyDeferred) return t;
    const old = prevById.get(t.id);
    if (old && !old.bodyDeferred && !running.has(t.id) && old.revision === t.revision) {
      reused = true;
      return old;
    }
    return t;
  });
  return reused ? { ...nextThread, turns } : nextThread;
}

// Paging can race a branch switch, edit, eviction or move to Trash.
export function hydratePage(thread: Thread | undefined, chat: string, leaf: string | undefined, pages: Map<string,Turn>) {
  if (!thread || thread.chat.id !== chat || (leaf && thread.chat.leaf !== leaf)) return thread;
  let changed = false;
  const turns = thread.turns.map(turn => {
    if (!turn.bodyDeferred) return turn;
    const fetched = pages.get(turn.id);
    if (!fetched || fetched.revision !== turn.revision) return turn;
    changed = true;
    return fetched;
  });
  return changed ? { ...thread, turns } : thread;
}
