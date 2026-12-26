import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';
import {api, type SystemInfo} from './api';

type Status = {info?: SystemInfo; failed: boolean};
const Readings = createContext<Status>({failed:false});
export const useReadings = () => useContext(Readings);

// Updating the hardware readout must not redraw the chat or unrelated windows.
export function SystemReadings({enabled, children}: {enabled:boolean; children:ReactNode}) {
  const [status, update] = useState<Status>({failed:false});
  useEffect(() => {
    if (!enabled) return;
    let pending: AbortController | undefined;
    let timer: number;
    function pause() {
      clearTimeout(timer);
      pending?.abort();
      pending = undefined;
    }
    async function read() {
      if (document.hidden || pending) return;
      const request = pending = new AbortController();
      try {
        const info = await api<SystemInfo>('system', undefined, request.signal);
        if (!request.signal.aborted) update({info,failed:false});
      } catch {
        if (!request.signal.aborted) update(last => last.failed ? last : {...last,failed:true});
      } finally {
        if (pending === request) {
          pending = undefined;
          timer = window.setTimeout(read, 10000);
        }
      }
    }
    const visibility = () => {
      pause();
      if (!document.hidden) void read();
    };
    void read();
    document.addEventListener('visibilitychange',visibility);
    return () => {
      pause();
      document.removeEventListener('visibilitychange',visibility);
    };
  },[enabled]);
  return <Readings.Provider value={status}>{children}</Readings.Provider>;
}

export function GpuLabel({fallback}: {fallback?:string}) {
  const {info,failed} = useReadings();
  const gpu = !failed && info?.gpu?.[0];
  if (!gpu || !(Number(gpu[2]) > 0)) return fallback ?? null;
  const label = (Number(gpu[1]) / 1024).toFixed(1) + ' / ' + Math.round(Number(gpu[2]) / 1024) + ' GB';
  return fallback === undefined ? <small className="swapStripVram">{label}</small> : label;
}
