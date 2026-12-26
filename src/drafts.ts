import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

type Draft = { text: string; image?: Blob; savingImage?: boolean; revision?: string; warning?: string };
const memoryOnly = 'Draft recovery is unavailable. Keep this tab open until you send.';
const changedElsewhere = 'Another tab changed this draft. Copy your edits before reloading.';
const pendingKey = (chat: string) => 'bloom-a.pending.' + chat;

// A reload can cancel IndexedDB transactions. Only replay unfinished text
// edits if this tab still recognizes the saved revision.
function recover(chat: string, saved: Draft) {
  try {
    const key = pendingKey(chat);
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    sessionStorage.removeItem(key);
    const { bases, text, removeImage } = JSON.parse(raw);
    if (typeof text === 'string' && Array.isArray(bases) && bases.includes(saved.revision ?? null)) {
      return removeImage ? { text, image: undefined } : { text };
    }
  } catch {
    // The regular IndexedDB copy remains usable without session storage.
  }
}

// A chat has one local composer across its branches. Keep the image separate so
// typing beside a large attachment never rewrites the file.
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

async function read(chat: string): Promise<Draft> {
  const db = await storage();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['drafts', 'images']);
    const header = tx.objectStore('drafts').get(chat);
    const image = tx.objectStore('images').get(chat);
    tx.oncomplete = () => {
      const stored = image.result;
      // Older clients wrote the Blob itself. Keep those attachments readable.
      const restored = stored?.bytes instanceof ArrayBuffer
        ? new Blob([stored.bytes], {type: stored.type}) : stored;
      resolve({ text: '', ...header.result, image: restored });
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
      if (!draft.text && !draft.image) {
        drafts.delete(chat);
        images.delete(chat);
        return;
      }
      drafts.put({ text: draft.text, revision: draft.revision }, chat);
      if (previous.image !== draft.image) {
        if (attachment) images.put(attachment, chat);
        else images.delete(chat);
      }
    };
  });
}

export function useDrafts(first?: string, second?: string) {
  const listeners = useRef(new Map<string, Set<() => void>>());
  const latest = useRef<Record<string, Draft>>({});
  const loading = useRef(new Set<string>());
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
            JSON.stringify({ bases, text: draft.text, removeImage: !draft.image }),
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
  useEffect(() => {
    for (const chat of [first, second]) {
      if (!chat || latest.current[chat] || loading.current.has(chat)) continue;
      loading.current.add(chat);
      read(chat)
        .then(
          (draft) => {
            publish(chat, draft);
            const recovered = recover(chat, draft);
            if (recovered) update(chat, recovered);
          },
          () => publish(chat, { text: '', warning: memoryOnly }),
        )
        .finally(() => loading.current.delete(chat));
    }
  }, [first, second]);

  // One writer per chat. Coalesce keystrokes that arrive during a write.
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
    }
  }

  function update(chat: string, fields: Partial<Pick<Draft, 'text' | 'image'>>) {
    const previous = latest.current[chat];
    if (!previous) return;
    const draft = { ...previous, ...fields };
    if (draft.image !== previous.image) draft.savingImage = !!draft.image && !previous.warning;
    draft.revision = draft.text || draft.image ? crypto.randomUUID() : undefined;
    publish(chat, draft);
    if (!previous.warning && !pending.current.has(chat)) void persist(chat, previous);
  }
  function accepted(chat: string, sent: Draft) {
    // The sender might already be writing the next message when the host replies.
    const current = latest.current[chat];
    const nextText =
      current.text === sent.text
        ? ''
        : sent.text && current.text.startsWith(sent.text)
          ? current.text.slice(sent.text.length)
          : current.text;
    update(chat, {
      text: nextText,
      image: current.image === sent.image ? undefined : current.image,
    });
  }
  // Only the two panes that can display this draft and an open request
  // preview subscribe. Send actions read the snapshot at the instant of send.
  const source = useMemo(() => ({
    get: (chat: string): Draft | undefined => latest.current[chat],
    subscribe(chat: string, notify: () => void) {
      const set = listeners.current.get(chat) ?? new Set<() => void>();
      listeners.current.set(chat, set);
      set.add(notify);
      return () => {
        set.delete(notify);
        if (!set.size) listeners.current.delete(chat);
      };
    },
  }), []);
  return { source, update, accepted };
}

export type DraftSource = ReturnType<typeof useDrafts>['source'];

export function useChatDraft(source: DraftSource, chat: string) {
  const subscribe = useMemo(() => (notify: () => void) => source.subscribe(chat, notify), [source, chat]);
  return useSyncExternalStore(subscribe, () => source.get(chat));
}

export function imageData(image: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the attached image.'));
    reader.readAsDataURL(image);
  });
}
