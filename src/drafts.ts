import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Thread } from './api';

export type ChatFile = {name: string; content: string};
export type Attachments = { image?: Blob; files?: ChatFile[] };
type Draft = Attachments & { text: string; savingImage?: boolean; revision?: string; warning?: string };
export const draftKey = (chat: string, leaf: string) => JSON.stringify([chat, leaf || '']);
const memoryOnly = 'Draft recovery is unavailable. Keep this tab open until you send.';
const changedElsewhere = 'Another tab changed this draft. Copy your edits before reloading.';
const pendingKey = (chat: string) => 'bloom-a.pending.' + chat;

// A reload can cancel IndexedDB transactions. Only replay unfinished text
// edits if this tab still recognizes the saved revision.
function recover(chat: string, saved: Draft, consume = true) {
  try {
    const key = pendingKey(chat);
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    if (consume) sessionStorage.removeItem(key);
    const { bases, text, files, removeImage } = JSON.parse(raw);
    if (typeof text === 'string' && Array.isArray(bases) && bases.includes(saved.revision ?? null)) {
      return removeImage ? { text, files, image: undefined } : { text, files };
    }
  } catch {
    // The regular IndexedDB copy remains usable without session storage.
  }
}

// Keep the image separate so typing and listing branches never read or
// rewrite a large attachment.
let opening: Promise<IDBDatabase> | undefined;
function storage() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('bloom-a.drafts', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('drafts');
      request.result.createObjectStore('images');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error(memoryOnly));
  }));
}

async function read(key: string, legacy?: string): Promise<Draft> {
  const db = await storage();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['drafts', 'images'], legacy ? 'readwrite' : 'readonly');
    const drafts = tx.objectStore('drafts');
    const images = tx.objectStore('images');
    const header = drafts.get(key);
    const image = images.get(key);
    // Claim an old chat-wide draft once, on the shared branch only. Other
    // panes and the branch picker cannot accidentally take it.
    const old = legacy ? drafts.get(legacy) : undefined;
    const file = legacy ? images.get(legacy) : undefined;
    if (file && old && legacy) file.onsuccess = () => {
      if (header.result || !old.result) return;
      drafts.put({ ...old.result, hasImage: !!file.result }, key);
      drafts.delete(legacy);
      if (file.result) {
        images.put(file.result, key);
        images.delete(legacy);
      }
    };
    tx.oncomplete = () => {
      const stored = header.result ? image.result : file?.result;
      // Older clients wrote the Blob itself. Keep those attachments readable.
      const restored = stored?.bytes instanceof ArrayBuffer
        ? new Blob([stored.bytes], {type: stored.type}) : stored;
      resolve({ text: '', ...(header.result || old?.result), image: restored });
    };
    tx.onabort = () => reject(tx.error);
  });
}

async function write(chat: string, previous: Draft, draft: Draft) {
  // Some WebKit stores reject File and Blob. Convert once per new attachment,
  // before opening a transaction so the browser cannot auto-commit mid-read.
  const attachment = draft.image && previous.image !== draft.image
    ? {type:draft.image.type, bytes:await draft.image.arrayBuffer()} : undefined;
  const db = await storage();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['drafts', 'images'], 'readwrite');
    const drafts = tx.objectStore('drafts');
    const images = tx.objectStore('images');
    const saved = drafts.get(chat);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve();
    saved.onsuccess = () => {
      if (saved.result?.revision !== previous.revision) {
        reject(new Error(changedElsewhere));
        return;
      }
      if (!draft.text && !draft.image && !draft.files?.length) {
        drafts.delete(chat);
        images.delete(chat);
        return;
      }
      drafts.put({ text: draft.text, files: draft.files, revision: draft.revision, hasImage: !!draft.image }, chat);
      if (previous.image !== draft.image) {
        if (attachment) images.put(attachment, chat);
        else images.delete(chat);
      }
    };
  });
}

function snippet(draft?: Attachments & { text: string; hasImage?: boolean }) {
  return draft?.text.trim().slice(0, 120) || draft?.files?.[0].name || (draft?.image || draft?.hasImage ? 'Image' : '');
}

// A new ordinary reply may arrive from a second device. Carry typing forward
// only along a newly appended, unambiguous path, never on sibling selection.
export function advancesDraft(previous: Thread, next: Thread) {
  const before = previous.chat.leaf;
  if (previous.chat.id !== next.chat.id || before === next.chat.leaf) return false;
  const target = next.turns.find(t => t.id === next.chat.leaf);
  if (!target) return false;
  const prior = previous.turns.find(t => t.id === before);
  if (prior?.parent === target.id && !next.turns.some(t => t.id === before))
    return !!previous.runs?.some(run => run.target === before && run.status === 'running');
  // Retrying an unanswered prompt adds only an assistant turn. Follow the
  // first answer, never a new sample or a selection among existing replies.
  if (prior?.role === 'user' && target.role === 'assistant' && target.parent === before)
    return !previous.turns.some(t => t.parent === before) &&
      !next.turns.some(t => t.parent === before && t.id !== target.id) &&
      !next.comparisons?.some(group => group.parent === before);
  const prompt = target.role === 'assistant' ? next.turns.find(t => t.id === target.parent) : target;
  return prompt?.role === 'user' && prompt.parent === before &&
    !previous.turns.some(t => t.id === prompt.id || t.parent === before) &&
    !next.turns.some(t => (t.parent === before && t.id !== prompt.id) ||
      (t.parent === prompt.id && t.id !== target.id)) &&
    !next.comparisons?.some(group => group.parent === prompt.id);
}

export function useDrafts(first?: Thread, second?: Thread) {
  const listeners = useRef(new Map<string, Set<() => void>>());
  const latest = useRef<Record<string, Draft>>({});
  const snippets = useRef(new Map<string,string>());
  const loading = useRef(new Map<string, Promise<void>>());
  const writes = useRef(new Map<string, Promise<void>>());
  const sending = useRef(new Map<string, string | null>());
  const pending = useRef(new Map<string, {base:Draft; writing:Draft}>());
  useEffect(() => {
    function preserve(event: PageTransitionEvent) {
      if (event.persisted) return;
      for (const [chat, writes] of pending.current) {
        const draft = latest.current[chat];
        if (draft.warning) continue;
        try {
          const bases = [writes.base.revision, writes.writing.revision];
          sessionStorage.setItem(
            pendingKey(chat),
            JSON.stringify({ bases, text: draft.text, files: draft.files, removeImage: !draft.image }),
          );
        } catch {
          // Best effort when the page closes before the write completes.
        }
      }
    }
    window.addEventListener('pagehide', preserve);
    return () => window.removeEventListener('pagehide', preserve);
  }, []);
  function publish(chat: string, draft: Draft) {
    latest.current[chat] = draft;
    for (const notify of listeners.current.get(chat) || []) notify();
  }
  function load(key: string, legacy?: string) {
    if (latest.current[key]) return Promise.resolve();
    const prior = loading.current.get(key);
    if (prior) return prior;
    const request = read(key, legacy).then(draft => {
      publish(key, draft);
      const recovered = recover(key, draft) ?? (legacy && recover(legacy, draft));
      if (recovered) update(key, recovered);
    }, () => publish(key, { text: '', warning: memoryOnly }))
      .finally(() => loading.current.delete(key));
    loading.current.set(key, request);
    return request;
  }

  async function carry(from: string, to: string) {
    const draft = latest.current[from];
    if (!draft || (!draft.text && !draft.image && !draft.files?.length) || sending.current.has(from)) return;
    await load(to);
    const destination = latest.current[to];
    if (latest.current[from].revision !== draft.revision || destination.text || destination.image || destination.files?.length ||
      sending.current.has(from)) return;
    update(to, { text: draft.text, files: draft.files, image: draft.image });
    // In particular, don't delete an image until its bytes are durable at
    // the destination. A quota error or another tab may have won the write.
    await writes.current.get(to);
    if (latest.current[from].revision === draft.revision && !latest.current[to].warning)
      update(from, { text: '', files: undefined, image: undefined });
  }

  const previous = useRef<Array<Thread|undefined>>([]);
  useLayoutEffect(() => {
    const panes = [first, second];
    for (const thread of panes) {
      if (!thread) continue;
      const {id,leaf} = thread.chat;
      const key = draftKey(id,leaf);
      const prior = previous.current.find(t => t?.chat.id === id);
      void load(key,id);
      if (prior && advancesDraft(prior,thread)) void carry(draftKey(id,prior.chat.leaf),key);
    }
    previous.current = panes;
  }, [first, second]);

  // One writer per reply. Coalesce keystrokes that arrive during a write.
  // Re-check the stored revision on each commit, including after a file read.
  async function persist(chat: string, base: Draft) {
    try {
      for (;;) {
        const writing = latest.current[chat];
        pending.current.set(chat, {base, writing});
        await write(chat, base, writing);
        const current = latest.current[chat];
        if (current.savingImage && current.image === writing.image)
          publish(chat, {...current, savingImage:false});
        if (current.revision === writing.revision) break;
        base = writing;
      }
    } catch (error) {
      const warning = error instanceof Error && error.message === changedElsewhere ? changedElsewhere : memoryOnly;
      publish(chat, {...latest.current[chat], savingImage:false, warning});
    } finally {
      pending.current.delete(chat);
      writes.current.delete(chat);
    }
  }

  function update(chat: string, fields: Partial<Pick<Draft, 'text' | 'image' | 'files'>>) {
    const previous = latest.current[chat];
    if (!previous) return;
    const draft = { ...previous, ...fields };
    const prefix = sending.current.get(chat);
    if (prefix && !draft.text.startsWith(prefix)) sending.current.set(chat, null);
    if (draft.image !== previous.image) draft.savingImage = !!draft.image && !previous.warning;
    draft.revision = draft.text || draft.image || draft.files?.length ? crypto.randomUUID() : undefined;
    publish(chat, draft);
    if (!previous.warning && !pending.current.has(chat)) writes.current.set(chat,persist(chat, previous));
  }
  function begin(chat: string, draft: Draft) {
    if (sending.current.has(chat)) throw Error('This message is already being sent.');
    sending.current.set(chat, draft.text);
  }
  function accepted(chat: string, sent: Draft, next?: string) {
    const prefix = sending.current.get(chat);
    sending.current.delete(chat);
    // Remove a sent prefix only if it survived every edit while waiting.
    // Clearing "Yes" and typing "Yesterday" is an independent draft.
    const current = latest.current[chat];
    update(chat, {
      text: prefix ? current.text.slice(prefix.length) : current.text,
      files: current.files?.filter(file => !sent.files?.includes(file)),
      image: current.image === sent.image ? undefined : current.image,
    });
    if (next && next !== chat) void carry(chat, next);
  }
  // Only the two panes that can display this draft and an open request
  // preview subscribe. Send actions read the snapshot at the instant of send.
  const source = useMemo(() => ({
    get: (chat: string): Draft | undefined => latest.current[chat],
    snippet(key: string) {
      return latest.current[key] ? snippet(latest.current[key]) : snippets.current.get(key) || '';
    },
    subscribe(chat: string, notify: () => void, summary = false) {
      const set = listeners.current.get(chat) ?? new Set<() => void>();
      listeners.current.set(chat, set);
      set.add(notify);
      if (!summary) void load(chat);
      else if (!latest.current[chat] && !snippets.current.has(chat)) {
        void storage().then(db => {
          const header = db.transaction('drafts').objectStore('drafts').get(chat);
          header.onsuccess = () => {
            const saved = header.result ?? {text:''};
            const pending = recover(chat, saved, false);
            snippets.current.set(chat, snippet(pending ?
              { ...saved, ...pending, hasImage: !('image' in pending) && saved.hasImage } : saved));
            for (const fn of listeners.current.get(chat) || []) fn();
          };
        }).catch(() => {});
      }
      return () => {
        set.delete(notify);
        if (!set.size) listeners.current.delete(chat);
      };
    },
  }), []);
  return { source, update, begin, accepted, cancel: (key: string) => sending.current.delete(key) };
}

export type DraftSource = ReturnType<typeof useDrafts>['source'];

export function useChatDraft(source: DraftSource, chat: string, leaf: string) {
  const key = draftKey(chat,leaf);
  const subscribe = useMemo(() => (notify: () => void) => source.subscribe(key, notify), [source, key]);
  return useSyncExternalStore(subscribe, () => source.get(key));
}

export function useDraftSnippet(source: DraftSource, chat: string, leaf: string) {
  const key = draftKey(chat,leaf);
  const subscribe = useMemo(() => (notify: () => void) => source.subscribe(key, notify, true), [source, key]);
  return useSyncExternalStore(subscribe, () => source.snippet(key));
}

export function imageData(image: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the attached image.'));
    reader.readAsDataURL(image);
  });
}
