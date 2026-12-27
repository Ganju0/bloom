import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Thread } from './api';
import { mergeHydrated } from './thread-cache';

export async function readBranch(chat: string, leaf: string, pageSize: number, signal?: AbortSignal) {
  const target = await api<Thread>('thread?id=' + encodeURIComponent(chat) +
    '&leaf=' + encodeURIComponent(leaf) + '&compact=1&pageSize=' + pageSize, undefined, signal);
  // Legacy servers return the shared branch when a requested turn vanished.
  if (target.chat.id !== chat || target.chat.leaf !== leaf)
    throw Error('This reply is no longer available. Reopen the branch.');
  return target;
}

type Selection = Pick<Thread['chat'],'leaf'|'contextId'>;
export const selection = ({chat}: Thread): Selection => ({ leaf: chat.leaf, contextId: chat.contextId });

// Previews are local to one pane. Remember what was selected when the user
// opened it, even if another device changes the shared branch during editing.
export function useReplyPreview(base: Thread | undefined, shared: Thread | undefined,
  pageSize: number, report: (message: string) => void) {
  const [state, set] = useState<{thread: Thread; origin: Selection; request: number}>();
  const [loading, setLoading] = useState(false);
  const serial = useRef(0);
  const id = base?.chat.id;
  useLayoutEffect(() => {
    ++serial.current;
    set(undefined);
    setLoading(false);
  }, [id]);
  const current = state?.thread.chat.id === id ? state : undefined;
  async function previewReply(leaf: string | null) {
    const request = ++serial.current;
    if (!leaf || leaf === base?.chat.leaf) {
      setLoading(false);
      set(undefined);
      return;
    }
    if (!id || !shared) return;
    setLoading(true);
    try {
      const thread = await readBranch(id, leaf, pageSize);
      if (serial.current === request) set({ thread, origin: selection(shared), request });
    } catch (error) {
      if (serial.current === request) report(error instanceof Error ? error.message : String(error));
    } finally {
      if (serial.current === request) setLoading(false);
    }
  }
  function finish() {
    set(prev => prev?.request === current?.request ? undefined : prev);
  }
  function patch(update: (value?: Thread) => Thread | undefined) {
    set(prev => {
      if (!prev) return prev;
      const thread = update(prev.thread);
      return thread && thread !== prev.thread ? { ...prev, thread } : prev;
    });
  }
  useEffect(() => {
    if (!current || !id || current.origin.leaf !== shared?.chat.leaf) return;
    const controller = new AbortController();
    // A regeneration can add replies while the preview remains open. Never
    // replace the version the user reviewed with a competing device edit.
    void readBranch(id, current.thread.chat.leaf, pageSize, controller.signal).then(next => {
      if (next.chat.contextId !== current.thread.chat.contextId || controller.signal.aborted) return;
      set(prev => prev?.request === current.request ?
        { ...prev, thread: mergeHydrated(prev.thread, next) } : prev);
    }).catch(() => {});
    return () => controller.abort();
  }, [shared, pageSize]);
  return { thread: current?.thread, origin: current?.origin, previewReply, loading, finish, patch };
}
