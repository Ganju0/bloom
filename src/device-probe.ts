// The recorder never reads field values, API payloads, error messages, IDs or URLs.
export const hostDiagnostics = typeof document !== 'undefined' &&
  !!document.querySelector('meta[name="bloom-diagnostics"][content="enabled"]');
export const showDiagnostics = hostDiagnostics ||
  (typeof location !== 'undefined' && new URLSearchParams(location.search).get('diagnostics') === '1');

type EventKind = 'input' | 'scroll' | 'frameGap' | 'error' | 'online' | 'offline' | 'visible' | 'hidden' |
  'focus' | 'request' | 'response' | 'failed' | 'connected' | 'disconnected' | 'checkpoint' |
  'replyFrame' | 'restored' | 'transcript' | 'fallback' | 'resize' | 'switch' | 'keyboard';
export type Sample = [number, EventKind, string, number];
export type Checks = Record<string, number>;
const clock = () => Math.round(performance.now());
const round = (n: number) => Math.round(n * 10) / 10;
export const p95 = (values: number[]) => values.slice().sort((a,b) => a-b)[Math.ceil(values.length * .95)-1];
const appFor = (target: EventTarget | null) => target instanceof Element
  ? target.closest<HTMLElement>('[data-surface]')?.dataset.surface || (target.closest('.chat') ? 'chat' : 'shell')
  : 'shell';
export function deviceInfo() {
  const ua = navigator.userAgent;
  const engine = /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Edg/.test(ua) ? 'Edge' :
    /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Other';
  return {engine, width:innerWidth, height:innerHeight, pixelRatio:devicePixelRatio};
}

let active: AbortController | undefined;
let trace: Sample[] = [];
let lastSurface = 'shell';
let started = 0;
// Compare the synchronous input handlers with time spent waiting for a frame.
// Keep only durations, never events, field values or task attribution.
let dispatch: [number,number][] = [];
let tasks: [number,number][] | undefined;
export function signalDevice(kind: EventKind, value = 0, surface = lastSurface) {
  if (!active) return;
  const now = clock();
  trace.push([now,kind,surface,round(value)]);
  // Limit memory on fast scroll devices, even before the minute expires.
  while (trace.length > 1024 || trace[0][0] < now - 60000) trace.shift();
}

export function recordDevice() {
  active?.abort();
  active = new AbortController();
  const {signal} = active;
  const options = {signal,passive:true,capture:true};
  trace = [];
  started = clock();
  lastSurface = 'diagnostics';
  dispatch = [];
  tasks = undefined;
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    const durations: [number,number][] = [];
    tasks = durations;
    const observer = new PerformanceObserver(list=>{
      for (const entry of list.getEntries()) durations.push([entry.startTime,entry.duration]);
      if (durations.length>1200) durations.splice(0,durations.length-1200);
    });
    observer.observe({type:'longtask'});
    signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  }
  signalDevice('visible');
  let previous = started, lastScroll = 0;
  function tick() {
    if (signal.aborted) return;
    const now = clock();
    if (now-previous >= 50 && !document.hidden) signalDevice('frameGap',now-previous);
    previous = now;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  function locate(event: Event) {
    const surface = appFor(event.target);
    if (surface !== lastSurface) {
      lastSurface = surface;
      signalDevice('switch');
    }
    return surface;
  }
  document.addEventListener('pointerdown',locate,options);
  document.addEventListener('focusin',event=>signalDevice('focus',0,locate(event)),options);
  const inputStarts = new WeakMap<Event,number>();
  document.addEventListener('input',event=>{
    const el = event.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ||
      el.type === 'password' || el.closest('.deviceChecks')) return;
    const at = performance.now(), surface = locate(event);
    inputStarts.set(event,at);
    requestAnimationFrame(()=>{
      if (!signal.aborted) signalDevice('input',performance.now()-at,surface);
    });
  },options);
  window.addEventListener('input',event=>{
    const at = inputStarts.get(event);
    if (at == null) return;
    dispatch.push([at,round(performance.now()-at)]);
    if (dispatch.length>1024) dispatch.shift();
  },{signal,passive:true});
  document.addEventListener('scroll',event=>{
    if (clock()-lastScroll < 100) return;
    lastScroll = clock();
    signalDevice('scroll',0,appFor(event.target));
  },options);
  document.addEventListener('visibilitychange',()=>{
    previous = clock();
    signalDevice(document.hidden?'hidden':'visible');
  },options);
  window.addEventListener('resize',()=>signalDevice('resize',innerHeight),options);
  window.visualViewport?.addEventListener('resize',()=>signalDevice('keyboard',window.visualViewport!.height),options);
  window.addEventListener('online',()=>signalDevice('online'),options);
  window.addEventListener('offline',()=>signalDevice('offline'),options);
  window.addEventListener('error',()=>signalDevice('error'),options);
  window.addEventListener('unhandledrejection',()=>signalDevice('error'),options);
  const observer = new MutationObserver(changes=>{
    const changed = new Map<string,Element>();
    for (const item of changes) {
      const el = item.target instanceof Element ? item.target : item.target.parentElement;
      const stream = el?.closest('.chat .stream, .ovisChat');
      if (!stream || !el?.closest('.prose') && !Array.from(item.addedNodes).some(node=>
        node instanceof Element && (node.matches('.prose') || node.querySelector('.prose')))) continue;
      changed.set(stream.closest('[data-surface=agents]') ? 'agents' : stream.classList.contains('ovisChat') ? 'ovis' : 'chat',stream);
    }
    if (changed.size) requestAnimationFrame(()=>{
      if (!signal.aborted) for (const [surface,stream] of changed) signalDevice('replyFrame',stream.childElementCount,surface);
    });
  });
  observer.observe(document.getElementById('root')!,{subtree:true,childList:true,characterData:true});
  signal.addEventListener('abort',()=>observer.disconnect(), {once:true});
}

export function finishDevice() {
  signalDevice(document.hidden ? 'hidden' : 'visible');
  active?.abort();
  active = undefined;
  const from = Math.max(started,clock()-60000);
  const events: Sample[] = trace.filter(r=>r[0]>=from).map(([at,...row])=>[at-from,...row]);
  trace = [];
  const handlers = dispatch.filter(([at])=>at>=from).map(([,ms])=>ms);
  const long = tasks?.filter(([at])=>at>=from).map(([,ms])=>ms);
  const checks:Checks = {};
  if (handlers.length) {
    checks.inputDispatchP95 = p95(handlers);
    checks.inputDispatchMax = Math.max(...handlers);
  }
  if (long) {
    checks.longTasks = long.length;
    checks.longestTaskMs = round(Math.max(0,...long));
  }
  dispatch = [];
  tasks = undefined;
  return {events,checks};
}

// Time only the built-in API wrapper. No response or path is retained.
export function timeRequest(type: string) {
  if (!active || type.startsWith('device-checks')) return;
  const token = active;
  const surface = type.startsWith('ovis/') ? 'ovis' : type === 'generate' ? 'chat' : lastSurface;
  const at = clock();
  signalDevice('request',0,surface);
  return (ok: boolean) => {
    if (active === token) signalDevice(ok?'response':'failed',clock()-at,surface);
  };
}

export function geometry(): Checks {
  const bar = document.querySelector('main > nav');
  const rect = bar?.getBoundingClientRect();
  const controls = [...bar?.querySelectorAll('button') || []].filter(el=>el.offsetWidth);
  const viewport = window.visualViewport;
  const bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
  let clipped = 0, reachable = 0;
  for (const button of controls) {
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x+box.width/2, box.y+box.height/2);
    if (hit && button.contains(hit)) reachable++;
    if (box.left < -1 || box.right > innerWidth+1 || box.bottom > bottom+1) clipped++;
  }
  const memory = (performance as Performance & { memory?: { usedJSHeapSize:number } }).memory;
  const root = document.querySelector('main');
  const inset = root && parseFloat(getComputedStyle(root).getPropertyValue('--safe-bottom'));
  return {safeBottom:inset || 0,viewportHeight:Math.round(viewport?.height ?? innerHeight),
    viewportTop:Math.max(0,Math.round(viewport?.offsetTop ?? 0)),barHeight: Math.round(rect?.height ?? 0), bottomGap:Math.max(0,Math.round(bottom-(rect?.bottom ?? bottom))),
    overflow: Math.max(0,document.documentElement.scrollWidth-innerWidth), clipped, reachable,
    ...(memory ? {memoryMB:round(memory.usedJSHeapSize/1048576)} : {})};
}

async function sampleScroll(el: HTMLElement, glass: boolean, signal: AbortSignal) {
  el.dataset.glass = String(glass);
  const frames:number[] = [];
  let last = 0;
  for (let i=0; i<=27; i++) {
    const now = await new Promise<number>(resolve=>requestAnimationFrame(resolve));
    signal.throwIfAborted();
    if (document.hidden || !el.offsetWidth) throw Error('Keep Diagnostics visible during the scroll check.');
    if (i > 3) frames.push(now-last);
    last=now;
    el.scrollTop = Math.round((el.scrollHeight-el.clientHeight) * i/27);
  }
  return {fps: round(1000 * frames.length/frames.reduce((a,b)=>a+b)), slow:p95(frames)};
}

async function connection(signal: AbortSignal): Promise<Checks> {
  const timed = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const start = performance.now();
  const res = await fetch(hostDiagnostics ? '/api/device-checks?ping' : '/icons.svg', {cache:'no-store',signal:timed});
  if (!res.ok) throw Error();
  await res.arrayBuffer();
  const result: Checks = {rttMs:round(performance.now()-start)};
  if (hostDiagnostics) {
    const sent = performance.now();
    const pulse = await fetch('/api/device-checks?pulse',{signal:timed});
    if (!pulse.ok || !pulse.body) throw Error();
    const reader = pulse.body.getReader();
    const decoder = new TextDecoder();
    let text = '', chunks = 0, first = 0, last = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      last = performance.now();
      if (!chunks++) first=last;
      text += decoder.decode(part.value,{stream:true});
      if (text.length>256) { await reader.cancel(); throw Error(); }
    }
    if (text !== 'data: 1\n\ndata: 2\n\ndata: 3\n\n') throw Error();
    Object.assign(result,{chunks,firstByteMs:round(first-sent),deliveryMs:round(last-first)});
  }
  return result;
}

export async function runChecks(sample: HTMLElement, signal: AbortSignal) {
  const checks = geometry();
  const net = connection(signal).catch(()=>null);
  const solid = await sampleScroll(sample,false,signal);
  const glass = await sampleScroll(sample,true,signal);
  const link = await net;
  signal.throwIfAborted();
  return {
    checks: {...checks,...link, sampleWidth:sample.offsetWidth,sampleHeight:sample.offsetHeight,
      solidFps:solid.fps, glassFps:glass.fps, solidP95:round(solid.slow),glassP95:round(glass.slow)},
    offline: !link,
  };
}
