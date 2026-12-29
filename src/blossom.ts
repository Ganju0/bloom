import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePref } from './api';

export const levels = ['low','medium','high'] as const;
type Level = typeof levels[number];

// Only the mounted, sandboxed wallpaper can request this preference. It
// receives a rendering level, never a room identifier, chat or app access.
export function useBlossom(url: string, reduced: boolean) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [level, setLevel] = usePref<Level>('blossomQuality','medium');
  const [ready, setReady] = useState<HTMLIFrameElement>();
  const [system, setSystem] = useState(false);
  useLayoutEffect(() => {
    if (!url) return;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setSystem(media.matches);
    const receive = (event: MessageEvent) => {
      if (event.data === 'bloom:blossom-ready' && frame.current && event.source === frame.current.contentWindow)
        setReady(frame.current);
    };
    sync();
    media.addEventListener('change',sync);
    window.addEventListener('message',receive);
    return () => {
      media.removeEventListener('change',sync);
      window.removeEventListener('message',receive);
      setReady(undefined);
    };
  }, [url]);
  const still = reduced || system;
  const quality = still ? 'low' : levels.includes(level) ? level : 'medium';
  useEffect(() => {
    if (ready && ready === frame.current)
      ready.contentWindow?.postMessage({type:'bloom:blossom-quality',quality},'*');
  }, [ready,quality]);
  return {frame, controls: ready ? {quality,still,setLevel} : undefined};
}
