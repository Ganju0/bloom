import { useSyncExternalStore } from 'react';
import { deviceInfo, hostDiagnostics, showDiagnostics, type Checks, type Sample } from './device-probe';

type Report = ReturnType<typeof deviceInfo> & {
  version:1; checks:Checks; keyboard:string; issue:string; events:Sample[];
};
type Entry = {key:string; revision:number; report:Report; receipt?:string};
const storageKey = 'bloom-a.device-checks.'+(hostDiagnostics ? 'host' : 'local');
const listeners = new Set<()=>void>();
const pending = new Map<string,Entry>();
let latest: Entry | undefined;
let sending = false, retries = 0, timer = 0;

// Scope the outbox to this tab and launch mode. A local-only report must never
// be submitted when a later visit happens to have host diagnostics enabled.
if (showDiagnostics) {
  try {
    const restored = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (restored?.latest?.report?.version === 1) latest = restored.latest;
    if (hostDiagnostics) for (const entry of restored?.pending ?? []) {
      if (entry?.report?.version === 1) pending.set(entry.key,entry);
    }
  } catch { /* storage unavailable */ }
}
function status() {
  return {latest, retrying:retries > 0, queued:pending.size, volatile:false};
}
let snapshot = status();
function publish() {
  snapshot = status();
  try {
    if (latest || pending.size) sessionStorage.setItem(storageKey,JSON.stringify({latest,pending:[...pending.values()]}));
    else sessionStorage.removeItem(storageKey);
  } catch { snapshot.volatile = true; }
  listeners.forEach(fn=>fn());
}
function subscribe(fn:()=>void) {
  listeners.add(fn);
  return ()=>{ listeners.delete(fn); };
}
export const useDeviceReport = ()=>useSyncExternalStore(subscribe,()=>snapshot);

function schedule(delay = 0) {
  window.clearTimeout(timer);
  if (pending.size && !sending) timer = window.setTimeout(upload,delay);
}
async function upload() {
  const entry = pending.values().next().value;
  if (!hostDiagnostics || sending || !entry) return;
  sending = true;
  const {key,revision,report} = entry;
  try {
    const res = await fetch('/api/device-checks',{
      method:'POST',headers:{'X-Bloom':'1','Content-Type':'application/json'},
      body:JSON.stringify({...report,autosave:{key,revision}}),
      signal:AbortSignal.timeout(10000),keepalive:true,
    });
    if (!res.ok) throw Error();
    const {id} = await res.json();
    if (typeof id !== 'string' || !/^[a-f0-9-]{36,64}$/.test(id)) throw Error();
    // A newer revision may already be waiting while this response was in flight.
    if (pending.get(key)?.revision === revision) {
      pending.delete(key);
      if (latest?.key === key) latest = {...latest,receipt:id.slice(0,8)};
    }
    retries = 0;
  } catch {
    retries = pending.size ? retries + 1 : 0;
  } finally {
    sending = false;
    publish();
    schedule(retries ? Math.min(30000,1250*2**(retries-1)) : 0);
  }
}
export function retryDeviceReport() { schedule(); }
if (hostDiagnostics) {
  window.addEventListener('online',retryDeviceReport);
  window.addEventListener('pagehide',()=>void upload());
  schedule();
}

export function updateReport(fields: Partial<Report>, fresh = false, delay = 0) {
  const prior = fresh ? undefined : latest;
  const key = prior?.key ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
    n=>n.toString(16).padStart(2,'0')).join('');
  const report:Report = {
    version:1,keyboard:'untested',issue:'general',events:[],...deviceInfo(),...prior?.report,
    ...fields,checks:{...prior?.report.checks,...fields.checks},
  };
  latest = {key,revision:(prior?.revision ?? 0)+1,report};
  if (hostDiagnostics) pending.set(key,latest);
  publish();
  schedule(delay);
}
export function completeRecording({events,checks}:{events:Sample[];checks:Checks}) {
  if (!events.length) return;
  // Preserve earlier recordings on the host, even if the previous one is still queued.
  updateReport({events,checks},!!latest?.report.events.length);
  if (document.hidden) void upload();
}
export function clearReport() {
  if (latest) pending.delete(latest.key);
  latest = undefined;
  retries = 0;
  publish();
  schedule();
}
