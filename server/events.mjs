import { randomUUID } from 'node:crypto';

export function eventStream() {
  // A cursor is valid only for the lifetime of this server.
  const prefix = randomUUID() + ':';
  const clients = new Map();
  const history = [];
  let seq = 0;
  let bytes = 0;

  function changed(chat, event = 'change', patch) {
    const id = prefix + ++seq;
    const record = 'id: ' + id + '\ndata: ' + JSON.stringify({ chat, event, patch }) + '\n\n';
    // Checkpoints include all text so far. Bound both event count and UTF-8 payload.
    const size = Buffer.byteLength(record);
    history.push({ record, size });
    bytes += size;
    while (history.length > 256 || bytes > 2 * 1024 * 1024) bytes -= history.shift().size;
    for (const res of clients.keys()) res.write(record);
  }

  function disconnect(res) {
    clearInterval(clients.get(res));
    clients.delete(res);
  }

  function subscribe(lastId, res) {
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
    clients.set(res, setInterval(() => res.write('data: {"event":"ping"}\n\n'), 10000));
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
