import { useMemo, useSyncExternalStore } from 'react';
import type { Thread } from './api';
import { withCheckpoint, type Checkpoint } from './events';

// Only mounted panes need a stream. Authoritative snapshots, including the final
// reply, still come from load(). An in-flight read also receives the latest patch.
export function createChatStreams() {
  const channels = new Map<string, {
    listeners: Set<() => void>;
    latest?: Checkpoint;
  }>();
  return {
    publish(chat: string, patch: Checkpoint) {
      const channel = channels.get(chat);
      if (!channel) return;
      const prev = channel.latest;
      if (prev?.job === patch.job && prev.id === patch.id &&
          (prev.content.length > patch.content.length || prev.thought.length > patch.thought.length ||
            (prev.content === patch.content && prev.thought === patch.thought))) return;
      channel.latest = patch;
      for (const notify of channel.listeners) notify();
    },
    subscribe(chat: string, notify: () => void) {
      const channel = channels.get(chat) ?? {listeners: new Set<() => void>()};
      channels.set(chat, channel);
      channel.listeners.add(notify);
      return () => {
        channel.listeners.delete(notify);
        if (!channel.listeners.size) channels.delete(chat);
      };
    },
    latest(chat: string) {
      return channels.get(chat)?.latest;
    },
  };
}

export type ChatStreams = ReturnType<typeof createChatStreams>;

export function useStreamingThread(streams: ChatStreams, base: Thread) {
  const {id, leaf} = base.chat;
  const subscribe = useMemo(() => (notify: () => void) => streams.subscribe(id, notify), [streams, id]);
  const patch = useSyncExternalStore(subscribe, () => {
    const latest = streams.latest(id);
    // A reference pane can be looking at a different leaf of the same chat.
    return latest?.id === leaf && base.runs?.some(run => run.id === latest.job && run.status === 'running')
      ? latest : undefined;
  });
  return useMemo(() => withCheckpoint(base, patch), [base, patch]);
}
