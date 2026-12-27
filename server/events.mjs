import { randomUUID } from 'node:crypto';

export const appCommandLimit = 16 * 1024;
const appCommandTimeout = 6000;

export function eventStream() {
  // A cursor is valid only for the lifetime of this server.
  const prefix = randomUUID() + ':';
  const clients = new Map();
  const tabs = new Map();
  const history = [];
  let seq = 0;
  let bytes = 0;
  const limit = 2 * 1024 * 1024;
  let previous;

  // A suspended device can keep its TCP connection while no longer reading.
  // Bound its queue and let EventSource resume at its own last delivered ID.
  function write(res, record) {
    if (res.writableLength > limit) {
      disconnect(res);
      res.destroy();
      return;
    }
    res.write(record);
  }

  function frame(id, chat, event, patch) {
    return 'id: ' + id + '\ndata: ' + JSON.stringify({ chat, event, patch }) + '\n\n';
  }

  function changed(chat, event = 'change', patch) {
    // Never replay delayed turns to a reconnecting or second browser.
    if (event==='check-back') {
      const tab=tabs.get(patch.client);
      if (tab) write(tab.res, 'data: ' + JSON.stringify({chat,event,patch}) + '\n\n');
      return;
    }
    const id = prefix + ++seq;
    const record = frame(id, chat, event, patch);
    // Checkpoints include all text so far. Bound both event count and UTF-8 payload.
    // Reconnect refreshes the transcript without stealing focus a second time.
    const replay = event==='done' && patch?.presentation ? frame(id,chat,event,undefined) : record;
    const size = Buffer.byteLength(replay);
    history.push({ record:replay, size });
    bytes += size;
    while (history.length > 256 || bytes > limit) bytes -= history.shift().size;

    // Only adjacent appends use the short wire format. Every replay remains
    // independent, including the first live event on a new connection.
    const checkpoint = event === 'delta' && typeof patch?.content === 'string' &&
      typeof patch.thought === 'string' && patch.id && patch.job;
    const prior = previous?.patch;
    let append;
    if (checkpoint && prior && previous.chat === chat && prior.id === patch.id && prior.job === patch.job &&
        patch.content.startsWith(prior.content) && patch.thought.startsWith(prior.thought)) {
      append = frame(id, chat, 'append', {
        base: previous.id, content: patch.content.slice(prior.content.length),
        thought: patch.thought.slice(prior.thought.length),
      });
    }
    previous = checkpoint && size <= limit ? {id, chat, patch} : undefined;
    for (const [res,client] of clients) {
      write(res, append && client.append && client.joined < seq - 1 ? append : record);
    }
  }

  // A phone may receive buffered events after Stop or a timeout. Send just
  // a one-use claim ID, outside the shared cursor and replay history.
  async function sendAppCommand(client, command, signal) {
    signal?.throwIfAborted();
    const tab = tabs.get(client);
    if (!tab || tab.res.destroyed || tab.res.writableEnded) throw Error('App browser is offline.');
    const { chat, instance, action, args, request } = command;
    const payload = JSON.stringify({ chat, instance, action, args, request });
    if (Buffer.byteLength(payload) > appCommandLimit) throw Error('App command is too large.');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      function finish(error, result = undefined) {
        if (!tab.pending.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(result);
      }
      function notify(event) {
        try {
          write(tab.res, 'data: ' + JSON.stringify({ event, id }) + '\n\n');
        } catch {
          finish(Error('App browser disconnected.'));
        }
      }
      function interrupt(error) {
        // After a claim the tab may still be waiting for the frame to mount.
        const claimed = tab.pending.get(id)?.payload === null;
        finish(error);
        if (claimed) notify('app-cancel');
      }
      const abort = () => interrupt(signal.reason instanceof Error ? signal.reason : new DOMException('Stopped.', 'AbortError'));
      const timeout = () => interrupt(Error('App command timed out.'));
      const timer = setTimeout(timeout, appCommandTimeout);
      tab.pending.set(id, { payload, finish, timeout, expires: Date.now() + appCommandTimeout });
      signal?.addEventListener('abort', abort, { once: true });
      notify('app-command');
    });
  }

  function appCommand(body) {
    const call = tabs.get(body?.client)?.pending.get(body.id);
    if (!call) return { ok: false };
    const remaining = call.expires - Date.now();
    if (remaining <= 0) {
      call.timeout();
      return { ok: false };
    }
    if (body.claim === true && call.payload) {
      const command = JSON.parse(call.payload);
      call.payload = null;
      return { command, remaining };
    }
    if (body.claim || call.payload) return { ok: false };
    const { result } = body;
    if (body.failed || !result || typeof result !== 'object' || Array.isArray(result))
      call.finish(Error('The app could not complete the command.'));
    else call.finish(null, result);
    return { ok: true };
  }

  function detach(client) {
    const tab = tabs.get(client);
    if (!tab) return;
    tabs.delete(client);
    for (const call of tab.pending.values()) call.finish(Error('App browser disconnected.'));
  }

  function disconnect(res) {
    const connection = clients.get(res);
    clearInterval(connection?.pulse);
    if (tabs.get(connection?.client)?.res === res) detach(connection.client);
    clients.delete(res);
  }

  function subscribe(lastId, res, append = false, client = null) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.socket?.setNoDelay(true);
    res.write('retry: 1500\n\n');
    const last = Number(lastId?.slice(prefix.length));
    const offset = last - (seq - history.length);
    if (Number.isSafeInteger(last) && lastId === prefix + last && offset >= 0 && last <= seq) {
      for (let i = offset; i < history.length; i++) res.write(history[i].record);
    } else {
      res.write('id: ' + prefix + seq + '\ndata: {"event":"sync"}\n\n');
    }
    const pulse = setInterval(() => write(res, 'data: {"event":"ping"}\n\n'), 10000);
    if (typeof client === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(client)) {
      detach(client);
      tabs.set(client, { res, pending: new Map() });
    }
    clients.set(res, { pulse, append, joined: seq, client });
    res.once('close', () => disconnect(res));
  }

  function close() {
    // Stopping active jobs can still publish events before Node emits 'close'.
    for (const res of clients.keys()) {
      disconnect(res);
      res.end();
    }
  }
  return { changed, subscribe, close, sendAppCommand, appCommand };
}
