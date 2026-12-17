import { useEffect, useRef, useState } from 'react';
import { api } from './api';

// One installation owns the stars. Keep only unacknowledged changes on this screen.
export function useModelFavorites(
  saved: string[] | undefined,
  refresh: () => Promise<void>,
  onError: (reason: unknown) => void,
) {
  const [pending, setPending] = useState(new Map<string, boolean>());
  const writes = useRef(Promise.resolve());
  const ready = !!saved;
  useEffect(() => {
    if (!ready) return;
    const key = 'bloom-a.favoriteModels';
    let refs: unknown;
    try {
      refs = JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      return;
    }
    if (!Array.isArray(refs) || !refs.length) return;
    void api('importModelFavorites', { refs })
      .then(() => {
        try {
          localStorage.removeItem(key);
        } catch {}
        return refresh();
      })
      .catch(onError);
  }, [ready]);

  const ids = new Set(saved);
  for (const [ref, starred] of pending) {
    if (starred) ids.add(ref);
    else ids.delete(ref);
  }
  return {
    ids,
    toggle(ref: string) {
      const starred = !ids.has(ref);
      setPending((previous) => new Map(previous).set(ref, starred));
      writes.current = writes.current.then(async () => {
        try {
          await api('modelFavorite', { ref, starred });
          await refresh();
        } catch (error) {
          onError(error);
        } finally {
          setPending((prev) => {
            if (prev.get(ref) !== starred) return prev;
            const next = new Map(prev);
            next.delete(ref);
            return next;
          });
        }
      });
    },
  };
}
