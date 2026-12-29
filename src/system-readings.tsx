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

export function gpuDetails([, , , temp, busy]: string[]) {
  return [
    busy?.trim() && Number.isFinite(Number(busy)) && busy + '% GPU load',
    temp?.trim() && Number.isFinite(Number(temp)) && temp + '°C',
  ].filter(Boolean).join(' · ');
}

// NVIDIA reports memory in MiB. Keep the taskbar, System and llama-swap in sync.
export function vramLabel(gpu?: string[]) {
  if (!gpu?.[1]?.trim() || !gpu[2]?.trim()) return '';
  const used = Number(gpu[1]), total = Number(gpu[2]);
  if (!Number.isFinite(used) || used < 0 || !Number.isFinite(total) || total <= 0) return '';
  return (used / 1024).toFixed(1) + ' / ' + (total / 1024).toFixed(1).replace(/\.0$/, '') + ' GB';
}

export function GpuLabel({fallback}: {fallback?:string}) {
  const {info,failed} = useReadings();
  const label = !failed && vramLabel(info?.gpu?.[0]);
  if (!label) return fallback ?? null;
  return fallback === undefined ? <small className="swapStripVram">{label}</small> : label;
}
