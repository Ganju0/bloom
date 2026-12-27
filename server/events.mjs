import { randomUUID } from 'node:crypto';

export function eventStream() {
  // A cursor is valid only for the lifetime of this server.
  const prefix = randomUUID() + ':';
  const clients = new Map();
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

  function disconnect(res) {
    clearInterval(clients.get(res)?.pulse);
    clients.delete(res);
  }

  function subscribe(lastId, res, append = false) {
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
    clients.set(res, { pulse, append, joined: seq });
    res.once('close', () => disconnect(res));
  }

  function close() {
    // Stopping active jobs can still publish events before Node emits 'close'.
    for (const res of clients.keys()) {
      disconnect(res);
      res.end();
    }
  }
  return { changed, subscribe, close };
}
