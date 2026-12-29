import { signalDevice } from './device-probe';
import { api, type Thread } from './api';
import { liveClient, receiveAppCommand } from './live-frame';

export type Checkpoint = { id: string; job: string; content: string; thought: string };

export function withCheckpoint(thread: Thread, patch?: Checkpoint): Thread {
  if (!patch || thread.chat.leaf !== patch.id) return thread;
  // A continuation reuses a turn. Only update the running generation that sent this patch.
  if (!thread.runs?.some((run) => run.id === patch.job && run.status === 'running')) return thread;
  const index = thread.turns.findIndex(turn => turn.id === patch.id);
  const turn = thread.turns[index];
  if (!turn || turn.content.length > patch.content.length || turn.thought.length > patch.thought.length ||
      (turn.content === patch.content && turn.thought === patch.thought)) return thread;
  const turns = thread.turns.slice();
  turns[index] = { ...turn, content: patch.content, thought: patch.thought };
  return { ...thread, turns };
}

export type MemoryNotice = {
  room: string;
  action: 'save' | 'update' | 'delete';
  id: string;
  content?: string;
};

export type StudioNotice = {
  room: string;
  draftId: string;
  openStudio?: boolean;
};

export type Presentation = {turn:string; app?:string; canvas?:boolean; popup?:boolean; installFailed?:boolean};

type Handlers = {
  present?: (chat:string, target:Presentation) => void;
  connected: (online: boolean) => void;
  checkpoint: (chat: string, patch: Checkpoint) => void;
  memory?: (chat: string, patch: MemoryNotice) => void;
  studio?: (chat: string, patch: StudioNotice) => void;
  busy?: () => boolean;
  update: (changes?: ReadonlyMap<string, string>, signal?:AbortSignal) => Promise<void>;
};

// EventSource sends Last-Event-ID on automatic retries. After phone sleep a socket can
// look open but stop delivering data. Start a new one at the last event this page saw.
export function listen({ connected, checkpoint, memory, studio, present, busy, update }: Handlers) {
  let stream: EventSource;
  let lastId = '';
  let batch: number | undefined;
  let retry: number | undefined;
  let disposed = false;
  let suspended = false;
  let pageReads = new AbortController();
  let sync = false;
  let plan = false;
  let memoryChanged = false;
  let changes = new Map<string, string>();
  let lastEventAt = Date.now();
  let lastPollAt = 0;
  let seenMessage = false;
  let idleDelay = 4000;
  let polling = false;
  const commands = new Map<string, AbortController>();

  function stopCommands() {
    for (const controller of commands.values()) controller.abort();
    commands.clear();
  }

  // The server grants each ID once, only while this generation is waiting.
  // Compare elapsed time so a phone with a different clock can still reply.
  async function runAppCommand(source: EventSource, id: string, stop: AbortSignal) {
    const ref = { client: liveClient, id };
    const signal = AbortSignal.any([pageReads.signal, stop, AbortSignal.timeout(6000)]);
    const start = Date.now();
    const { command, remaining } = await api<{
      command?: Parameters<typeof receiveAppCommand>[0];
      remaining: number;
    }>('app-command', { ...ref, claim: true }, signal);
    const active = () => !signal.aborted && source === stream && source.readyState === EventSource.OPEN &&
      Date.now() - start < remaining;
    if (!command || !active()) return;
    let reply: object = { ...ref, failed: true };
    try {
      const deadline = AbortSignal.timeout(Math.max(0, start + remaining - Date.now()));
      const result = await receiveAppCommand(command, AbortSignal.any([signal, deadline]));
      const packet = { ...ref, result };
      if (new TextEncoder().encode(JSON.stringify(packet)).length <= 16 * 1024) reply = packet;
    } catch {
      // Never include exception text, app content or a stack in a failure.
    }
    if (active()) await api('app-command', reply, signal);
  }

  // A failed snapshot leaves a hole even if the browser has acknowledged its event ID.
  function recover() {
    if (disposed || suspended || retry !== undefined) return;
    stopCommands();
    connected(false);
    stream.close();
    lastId = '';
    lastEventAt = Date.now();
    retry = window.setTimeout(open, 1500);
  }

  // Combine consecutive invalidations. A replay can include many edits to one chat.
  function flush() {
    batch = undefined;
    if (plan || sync) window.dispatchEvent(new Event('bloom-plan-change'));
    if (memoryChanged || sync) window.dispatchEvent(new Event('bloom-memory-change'));
    if (sync || changes.size) {
      const {signal} = pageReads;
      void update(sync ? undefined : changes,signal).catch(()=>{if (!signal.aborted) recover();});
    }
    changes = new Map();
    sync = plan = memoryChanged = false;
  }

  function open() {
    if (disposed || suspended) return;
    clearTimeout(retry);
    retry = undefined;
    stopCommands();
    stream?.close();
    let preceding: {chat:string; id:string; patch:Checkpoint} | undefined;
    const source = new EventSource('/api/events?append=1&client=' + encodeURIComponent(liveClient) +
      (lastId ? '&since=' + encodeURIComponent(lastId) : ''));
    stream = source;
    source.onerror = () => {
      if (stream !== source || suspended || disposed) return;
      if (document.querySelector('meta[name="bloom-access"]')) {
        void fetch('/api/owner').then((res) => {
          if (res.status === 401 || res.status === 403) location.reload();
        }).catch(() => {});
      }
      stopCommands();
      signalDevice('disconnected',0,'shell');
      if (stream.readyState === EventSource.CLOSED) recover();
      else connected(false);
    };
    seenMessage = false;
    source.onopen = () => {
      if (stream !== source || suspended || disposed) return;
      preceding = undefined;
      signalDevice('connected',0,'shell');
      lastEventAt = Date.now();
      connected(true);
    };
    source.onmessage = (e) => {
      if (stream !== source || suspended || disposed || retry !== undefined) return;
      seenMessage = true;
      idleDelay = 4000;
      lastEventAt = Date.now();
      if (e.lastEventId) lastId = e.lastEventId;
      const { chat, event, patch, id } = JSON.parse(e.data);
      if (event === 'ping') return;
      if (event === 'check-back' || event === 'cancel-checks') {
        window.dispatchEvent(new CustomEvent('bloom-'+event,{detail:{chat,...patch}}));
        return;
      }
      if (event === 'app-cancel') return commands.get(id)?.abort();
      if (event === 'app-command') {
        // Never retry an action or reset the transcript stream on failure.
        if (commands.has(id)) return;
        const controller = new AbortController();
        commands.set(id, controller);
        void runAppCommand(source, id, controller.signal).catch(() => {}).finally(() => commands.delete(id));
        return;
      }
      if (event === 'canvas-selection') {
        window.dispatchEvent(new CustomEvent('bloom-canvas-selection',{detail:patch}));
        return;
      }
      if (event === 'append') {
        // Never invent missing text after waking or replacing a connection.
        if (!preceding || preceding.id !== patch.base || preceding.chat !== chat) return recover();
        const prior = preceding.patch;
        const next = { ...prior, content: prior.content + patch.content, thought: prior.thought + patch.thought };
        preceding = {chat, id:lastId, patch:next};
        return checkpoint(chat, next);
      }
      if (event === 'delta') {
        preceding = {chat, id:lastId, patch};
        return checkpoint(chat, patch);
      }
      preceding = undefined;
      if (event === 'llamaswap') {
        window.dispatchEvent(new Event('bloom-llamaswap-change'));
        return;
      }
      if (event==='done' && patch?.presentation) present?.(chat,patch.presentation);
      if (event === 'memory') {
        memory?.(chat, patch);
        memoryChanged = true;
      } else if (event === 'comfy') {
        changes.set(chat || '', 'comfy');
      } else if (event === 'studio') {
        studio?.(chat, patch);
        changes.set(chat || '', 'studio');
      } else if (event === 'sync') sync = true;
      else if (event === 'plan') plan = true;
      else {
        changes.set(chat, event);
        if (!chat) memoryChanged = true;
      }
      batch ??= window.setTimeout(flush, 24);
    };
  }
  // Closing the page is different from a brief change of focus. A page
  // restored from the back-forward cache may have acknowledged a batch that
  // never fetched its snapshot. Reopen there without an event cursor.
  function hidePage() {
    suspended = true;
    pageReads.abort();
    stream.close();
    clearTimeout(retry);
    clearTimeout(batch);
    batch = retry = undefined;
    lastId = '';
    changes.clear();
    sync = plan = memoryChanged = false;
  }
  function showPage() {
    if (!suspended) return;
    suspended = false;
    pageReads = new AbortController();
    open();
  }
  const wake = () => {
    if (!document.hidden) open();
  };
  // A laptop window may regain focus without ever becoming hidden.
  const focus = () => {
    if (stream.readyState !== EventSource.CONNECTING) wake();
  };
  // A proxy can keep the SSE socket open while buffering every frame. Poll
  // snapshots if the stream goes quiet during a local job, never delivers its
  // initial frame, or misses server keepalive pings (10s) so remote-started
  // generations still appear and settle.
  const watchdog = window.setInterval(() => {
    if (disposed || suspended || polling || document.hidden) return;
    const now = Date.now();
    const quiet = now - lastEventAt;
    const isBusy = !!busy?.();
    const silentLimit = isBusy ? 4000 : seenMessage ? 15000 : 4000;
    const pollGap = isBusy ? 4000 : idleDelay;
    if (quiet < silentLimit || now - lastPollAt < pollGap) return;
    polling = true;
    lastPollAt = now;
    if (!isBusy) idleDelay = Math.min(idleDelay * 2, 15000);
    const {signal}=pageReads;
    void update(undefined,signal).catch(()=>{if (!signal.aborted) recover();}).finally(() => {
      polling = false;
    });
  }, 1000);
  open();
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pagehide', hidePage);
  window.addEventListener('pageshow', showPage);
  window.addEventListener('online', wake);
  window.addEventListener('focus', focus);
  return () => {
    disposed = true;
    pageReads.abort();
    stream.close();
    clearTimeout(batch);
    clearTimeout(retry);
    clearInterval(watchdog);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('pagehide', hidePage);
    window.removeEventListener('pageshow', showPage);
    window.removeEventListener('online', wake);
    window.removeEventListener('focus', focus);
  };
}
