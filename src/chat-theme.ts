import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Data } from './api';

const textSizeKey = 'bloom-a.chatTextSize';
export const textSizeMin = 8;
export const textSizeMax = 22;

function readTextSize() {
  try {
    const value = Number(localStorage.getItem(textSizeKey));
    if (Number.isInteger(value) && value >= textSizeMin && value <= textSizeMax) return value;
  } catch { /* Browser storage can be disabled. */ }
  return null;
}

// A reading preference belongs to the browser. Keep it out of saved looks,
// even when the owner edits a shared theme while this override is active.
export function useChatTextSize(themeSize: number) {
  const [local, setLocal] = useState(readTextSize);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === textSizeKey || event.key === null) setLocal(readTextSize());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function set(value: number | null) {
    setLocal(value);
    try {
      if (value === null) localStorage.removeItem(textSizeKey);
      else localStorage.setItem(textSizeKey, String(value));
    } catch { /* Keep the choice for the current tab. */ }
  }
  return { value: local ?? themeSize, overridden: local !== null, set };
}

// Pausing a saved look belongs to the visit, not the stored appearance. Only
// the visual revision matters. A reply or a new window must not wake up HTML.
export function useChatTheme(data: Data | undefined, room: string, chat: string | undefined) {
  const revision = !chat ? '' : JSON.stringify([
    data?.desktopAppearances?.chats?.[chat]?.revision,
    data?.desktopDecorations?.find(d => d.scopeType === 'chat' && d.scopeId === chat)?.revision,
    ...['desktop', 'mobile'].map(view => data?.scopedWallpapers?.find(
      w => w.scopeType === 'chat' && w.scopeId === chat && w.view === view,
    )?.revision),
  ]);
  const [visit, setVisit] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('bloom-a.themeVisit') || 'null');
      if (typeof saved?.chat === 'string' && typeof saved?.paused === 'boolean')
        return saved as { room: string; chat: string; revision: string; paused: boolean };
    } catch { /* Tab storage is optional. */ }
    return { room: '', chat: '', revision: '', paused: false };
  });
  const copy = useRef('');
  const changed = chat !== visit.chat || room !== visit.room;
  // A tab reload keeps its current choice. A new edit from a character or
  // the owner takes effect immediately while the conversation is active.
  const paused = changed ? chat !== copy.current : visit.paused && visit.revision === revision;
  useLayoutEffect(() => {
    if (!chat) return;
    if (changed && copy.current === chat) copy.current = '';
    if (changed || visit.revision !== revision) setVisit({room, chat, revision, paused});
    try { sessionStorage.setItem('bloom-a.themeVisit', JSON.stringify({room,chat,revision,paused})); }
    catch { /* Keep the in-memory choice. */ }
  }, [room, chat, changed, revision, paused, visit.revision]);
  return {
    paused,
    openCopy: (id: string) => { copy.current = id; },
    show: (visible: boolean) => {
      if (chat) setVisit({room, chat, revision, paused: !visible});
    },
  };
}
