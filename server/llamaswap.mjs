import { commandEngine } from './engines.mjs';
import { provider } from './providers.mjs';

const MAX_LOG_LINES = 500;
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const ERROR_LINE_RE =
  /\b(?:out of memory|cuda error|cublas|failed to load|cannot allocate|runtimeerror|valueerror|exit status [1-9]|signal: killed|oom|fatal|traceback)\b/i;

export function llamaSwapBase(urlInput) {
  const u = new URL(String(urlInput || '').trim());
  if (!['http:', 'https:'].includes(u.protocol)) throw Error('Invalid llama-swap URL.');
  if (u.hostname === '0.0.0.0' || u.hostname === '[::]' || u.hostname === '::') {
    u.hostname = '127.0.0.1';
  }
  const cleanPath = u.pathname.replace(/\/+$/, '');
  if (cleanPath && cleanPath !== '/v1') {
    u.pathname = cleanPath.replace(/\/v1$/, '') || '/';
  } else {
    u.pathname = '/';
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function detectEngine(cmd) {
  const id = commandEngine(cmd);
  return id ? provider(id).name : null;
}

export function sanitizeLogLine(line) {
  return String(line || '')
    .replace(ANSI_RE, '')
    .replace(/\r/g, '')
    .replace(/(\bhttps?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/(["']?\bauthorization["']?\s*[:=]\s*["']?bearer\s+|\bbearer\s+)[^\s,;"'}\]>]+/gi, '$1[redacted]')
    .replace(
      /(["']?\b(?:[a-z0-9_-]*[-_])?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|token)\b["']?\s*(?:=|:|\s)\s*)(["']?)[^\s,;"'}\]>]+\2/gi,
      '$1$2[redacted]$2',
    )
    .slice(0, 2000);
}

export function sanitizeCommand(command) {
  return String(command || '')
    .replace(/(\bhttps?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:[a-z0-9_-]*[-_])?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)=)[^&\s"']+/gi, '$1[redacted]')
    .replace(/(--(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|access[-_]?token|refresh[-_]?token|token|password|passwd|secret)(?:=|\s+))["']?[^\s"']+["']?/gi, '$1[redacted]')
    .replace(/((?:^|\s)[A-Z0-9_]*(?:API_KEY|ACCESS_TOKEN|REFRESH_TOKEN|PASSWORD|SECRET|TOKEN)=["']?)([^\s"']+)/gi, '$1[redacted]')
    .replace(/(\b(?:Authorization:\s*Bearer\s+|Bearer\s+))[^\s"']+/gi, '$1[redacted]');
}

export function canUnloadAll(inflight) {
  return !inflight || inflight.size === 0;
}

export function sanitizeSwapError(raw) {
  return sanitizeLogLine(raw)
    .replace(ANSI_RE, '')
    .replace(/\/(?:home|Users|mnt|tmp|var|etc)\/[^\s"':]+/g, '[path]')
    .replace(/https?:\/\/[^\s"']+/g, '[url]')
    .trim()
    .slice(0, 260);
}

function authHeaders(key, extra = {}) {
  return {
    ...(key ? { Authorization: 'Bearer ' + key } : {}),
    ...extra,
  };
}

function guessLogSource(data, declared) {
  if (declared === 'proxy' || declared === 'upstream') return declared;
  const s = String(data || '');
  if (/^\[(?:INFO|WARN|ERROR|DEBUG)\]\s+Request\s/m.test(s) || /HTTP\/1\.[01]"\s+\d{3}/m.test(s)) {
    return 'proxy';
  }
  return 'upstream';
}

export function createLlamaSwapBridge({
  getConnections,
  onModelReady,
  fetcher = fetch,
  changed = () => {},
} = {}) {
  const states = new Map(); // connId -> tracker
  let closed = false;

  function listConfigured() {
    try {
      return (getConnections?.() || []).filter((c) => c && c.id && c.url);
    } catch {
      return [];
    }
  }

  function getOrCreate(conn) {
    let st = states.get(conn.id);
    const base = llamaSwapBase(conn.url);
    if (!st) {
      st = {
        id: conn.id,
        name: conn.name,
        url: conn.url,
        base,
        key: conn.key || '',
        connected: false,
        version: null,
        error: null,
        updatedAt: 0,
        models: new Map(),
        runningMeta: new Map(),
        loadingSince: new Map(),
        manualUnloads: new Map(),
        inflight: new Map(),
        profiles: { active: null, list: [] },
        logs: { proxy: [], upstream: [] },
        logTimeline: [],
        lastError: null,
        subscribers: new Set(),
        sseAbort: null,
        sseRunning: false,
        retryTimer: null,
        retryMs: 2000,
        notifyTimer: null,
        loadControllers: new Map(),
      };
      states.set(conn.id, st);
    } else {
      const nextKey = conn.key || '';
      const endpointChanged = st.base !== base || st.key !== nextKey;
      st.name = conn.name;
      st.url = conn.url;
      st.key = nextKey;
      if (endpointChanged) {
        stopSse(st);
        st.base = base;
        st.connected = false;
        st.version = null;
        st.error = null;
        st.updatedAt = 0;
        st.models.clear();
        st.runningMeta.clear();
        st.loadingSince.clear();
        st.manualUnloads.clear();
        st.inflight.clear();
        st.profiles = { active: null, list: [] };
        st.logs = { proxy: [], upstream: [] };
        st.logTimeline = [];
        st.lastError = null;
        st.retryMs = 2000;
      }
    }
    // Seed known model IDs from connection catalog so unloaded models appear immediately.
    for (const modelId of conn.models || []) {
      if (!st.models.has(modelId)) {
        st.models.set(modelId, {
          id: modelId,
          name: '',
          description: '',
          state: 'stopped',
          unlisted: false,
        });
      }
    }
    return st;
  }

  function pruneStale() {
    const activeIds = new Set(listConfigured().map((c) => c.id));
    for (const [id, st] of states) {
      if (!activeIds.has(id)) {
        stopSse(st);
        for (const res of st.subscribers) {
          try {
            res.end();
          } catch {}
        }
        st.subscribers.clear();
        states.delete(id);
      }
    }
  }

  function pushSubscriberEvent(st, type, payload) {
    if (!st.subscribers.size) return;
    const frame = `data: ${JSON.stringify({ type, data: payload })}\n\n`;
    for (const res of [...st.subscribers]) {
      try {
        res.write(frame);
      } catch {
        st.subscribers.delete(res);
      }
    }
  }

  function scheduleSummaryBroadcast(st) {
    if (closed || st.notifyTimer) return;
    st.notifyTimer = setTimeout(() => {
      st.notifyTimer = null;
      if (closed) return;
      changed('', 'llamaswap', { id: st.id });
    }, 150);
    st.notifyTimer.unref?.();
  }

  function formatModels(st) {
    const out = [];
    for (const m of st.models.values()) {
      const meta = st.runningMeta.get(m.id);
      out.push({
        id: m.id,
        name: m.name || '',
        description: m.description || '',
        state: m.state || 'stopped',
        unlisted: !!m.unlisted,
        engine: meta?.engine || null,
        ttl: meta?.ttl ?? null,
        cmd: sanitizeCommand(meta?.cmd || ''),
        proxy: sanitizeCommand(meta?.proxy || ''),
        since: st.loadingSince.get(m.id) || null,
      });
    }
    const order = { starting: 0, ready: 1, stopping: 2, stopped: 3, unknown: 4 };
    out.sort((a, b) => (order[a.state] ?? 5) - (order[b.state] ?? 5) || a.id.localeCompare(b.id));
    return out;
  }

  function formatInflight(st) {
    return [...st.inflight.values()].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  }

  function appendLogs(st, source, rawText) {
    const lines = String(rawText || '')
      .split('\n')
      .map(sanitizeLogLine)
      .filter((l) => l.length > 0);
    if (!lines.length) return;
    const buf = st.logs[source];
    for (const line of lines) buf.push(line);
    const at = Date.now();
    for (const line of lines) st.logTimeline.push({ source, line, at });
    if (st.logTimeline.length > MAX_LOG_LINES) st.logTimeline.splice(0, st.logTimeline.length - MAX_LOG_LINES);
    if (buf.length > MAX_LOG_LINES) buf.splice(0, buf.length - MAX_LOG_LINES);
    pushSubscriberEvent(st, 'log', { source, lines });
  }

  function findRecentErrorLine(st) {
    for (let i = st.logs.upstream.length - 1; i >= Math.max(0, st.logs.upstream.length - 30); i--) {
      if (ERROR_LINE_RE.test(st.logs.upstream[i])) return sanitizeSwapError(st.logs.upstream[i]);
    }
    for (let i = st.logs.proxy.length - 1; i >= Math.max(0, st.logs.proxy.length - 15); i--) {
      if (ERROR_LINE_RE.test(st.logs.proxy[i])) return sanitizeSwapError(st.logs.proxy[i]);
    }
    return '';
  }

  function applyModelStatusList(st, list) {
    if (!Array.isArray(list)) return;
    const now = Date.now();
    let changedAny = false;
    const readyNow = [];
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      const prev = st.models.get(item.id);
      const prevState = prev?.state || 'stopped';
      const nextState = typeof item.state === 'string' ? item.state : 'stopped';
      if (prevState !== nextState || !prev) changedAny = true;
      st.models.set(item.id, {
        id: item.id,
        name: typeof item.name === 'string' ? item.name : prev?.name || '',
        description: typeof item.description === 'string' ? item.description : prev?.description || '',
        state: nextState,
        unlisted: !!item.unlisted,
      });
      if (nextState === 'starting' || nextState === 'stopping') {
        if (!st.loadingSince.has(item.id)) st.loadingSince.set(item.id, now);
        if (nextState === 'starting' && st.lastError?.model === item.id) st.lastError = null;
      } else {
        st.loadingSince.delete(item.id);
      }
      if (prevState !== 'ready' && nextState === 'ready') {
        readyNow.push(item.id);
        if (st.lastError?.model === item.id) st.lastError = null;
      }
      if (prevState === 'starting' && nextState === 'stopped') {
        const manualAt = st.manualUnloads.get(item.id) || 0;
        if (now - manualAt > 15000) {
      const detail = findRecentErrorLine(st);
          st.lastError = {
            model: item.id,
            message: detail || `${item.id} stopped while loading. Open logs for details.`,
            at: now,
          };
          changedAny = true;
        }
      }
    }
    st.updatedAt = now;
    if (changedAny) {
      pushSubscriberEvent(st, 'status', {
        models: formatModels(st),
        lastError: st.lastError,
        connected: st.connected,
      });
      scheduleSummaryBroadcast(st);
    }
    if (readyNow.length) {
      void refreshRunning(st);
      for (const modelId of readyNow) {
        void onModelReady?.(st.id, modelId)?.catch?.(() => {});
      }
    }
  }

  function applyInflightEvent(st, payload) {
    if (!payload || typeof payload !== 'object') return;
    const op = payload.operation;
    if (op === 'snapshot') {
      st.inflight.clear();
      for (const req of payload.requests || payload.items || []) {
        if (!req?.id) continue;
        st.inflight.set(String(req.id), {
          id: String(req.id),
          model: String(req.model || ''),
          path: String(req.path || req.req_path || ''),
          startedAt: req.startedAt || req.start_time || Date.now(),
        });
      }
    } else if (op === 'add' || op === 'start' || op === 'update') {
      const req = payload.request || payload;
      if (req?.id) {
        st.inflight.set(String(req.id), {
          id: String(req.id),
          model: String(req.model || ''),
          path: String(req.path || req.req_path || ''),
          startedAt: req.startedAt || req.start_time || Date.now(),
        });
      }
    } else if (op === 'remove' || op === 'done' || op === 'end') {
      const rid = payload.id || payload.request?.id;
      if (rid) st.inflight.delete(String(rid));
    }
    pushSubscriberEvent(st, 'inflight', formatInflight(st));
  }

  async function fetchJson(st, path, { method = 'GET', body, timeout = 3000 } = {}) {
    const res = await fetcher(st.base + path, {
      method,
      headers: authHeaders(
        st.key,
        body !== undefined ? { 'Content-Type': 'application/json' } : {},
      ),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await res.text();
    if (!res.ok) {
      throw Error(sanitizeSwapError(text) || `llama-swap returned HTTP ${res.status}`);
    }
    if (!text.trim()) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { text };
    }
  }

  async function refreshRunning(st) {
    try {
      const data = await fetchJson(st, '/running', { timeout: 2500 });
      const running = Array.isArray(data?.running) ? data.running : [];
      const activeIds = new Set();
      st.runningMeta.clear();
      const now = Date.now();
      for (const item of running) {
        if (!item?.model) continue;
        activeIds.add(item.model);
        const engine = detectEngine(item.cmd);
        st.runningMeta.set(item.model, {
          engine,
          ttl: typeof item.ttl === 'number' ? item.ttl : null,
          cmd: sanitizeCommand(typeof item.cmd === 'string' ? item.cmd.replace(/\s*\n\s*/g, ' ').trim() : ''),
          proxy: sanitizeCommand(typeof item.proxy === 'string' ? item.proxy.replace(/\s*\n\s*/g, ' ').trim() : ''),
        });
        const prev = st.models.get(item.model);
        st.models.set(item.model, {
          id: item.model,
          name: item.name || prev?.name || '',
          description: item.description || prev?.description || '',
          state: item.state || 'ready',
          unlisted: prev?.unlisted || false,
        });
        if (item.state === 'starting' || item.state === 'stopping') {
          if (!st.loadingSince.has(item.model)) st.loadingSince.set(item.model, now);
        } else {
          st.loadingSince.delete(item.model);
        }
      }
      // Mark previously ready models not in /running as stopped when SSE isn't active.
      if (!st.connected) {
        for (const m of st.models.values()) {
          if (!activeIds.has(m.id) && (m.state === 'ready' || m.state === 'starting')) {
            m.state = 'stopped';
            st.loadingSince.delete(m.id);
          }
        }
      }
      st.error = null;
      st.updatedAt = now;
      return true;
    } catch (e) {
      st.error = sanitizeSwapError(e?.message || 'llama-swap unreachable.');
      return false;
    }
  }

  function stopSse(st) {
    if (st.retryTimer) {
      clearTimeout(st.retryTimer);
      st.retryTimer = null;
    }
    if (st.notifyTimer) {
      clearTimeout(st.notifyTimer);
      st.notifyTimer = null;
    }
    if (st.sseAbort) {
      try {
        st.sseAbort.abort();
      } catch {}
      st.sseAbort = null;
    }
    st.sseRunning = false;
    for (const ac of st.loadControllers.values()) {
      try {
        ac.abort();
      } catch {}
    }
    st.loadControllers.clear();
  }

  function ensureSse(st) {
    if (closed || st.sseRunning) return;
    st.sseRunning = true;
    const ac = new AbortController();
    st.sseAbort = ac;

    (async () => {
      try {
        const res = await fetcher(st.base + '/api/events', {
          headers: authHeaders(st.key, { Accept: 'text/event-stream' }),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) throw Error(`HTTP ${res.status}`);
        st.connected = true;
        st.error = null;
        st.retryMs = 2000;
        pushSubscriberEvent(st, 'connection', { connected: true });
        scheduleSummaryBroadcast(st);
        void refreshRunning(st);

        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        while (!closed && !ac.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let sep;
          while ((sep = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            const dataLines = block
              .split('\n')
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trimStart());
            if (!dataLines.length) continue;
            let env;
            try {
              env = JSON.parse(dataLines.join('\n'));
            } catch {
              continue;
            }
            if (env.type === 'modelStatus') {
              const list = typeof env.data === 'string' ? JSON.parse(env.data) : env.data;
              applyModelStatusList(st, list);
            } else if (env.type === 'logData') {
              let chunk = env.data;
              if (typeof chunk === 'string') {
                try {
                  chunk = JSON.parse(chunk);
                } catch {
                  chunk = { data: chunk };
                }
              }
              const src = guessLogSource(chunk?.data, chunk?.source);
              appendLogs(st, src, chunk?.data || '');
            } else if (env.type === 'inflight') {
              const inf = typeof env.data === 'string' ? JSON.parse(env.data) : env.data;
              applyInflightEvent(st, inf);
            } else if (env.type === 'profileChanged') {
              const prof = typeof env.data === 'string' ? JSON.parse(env.data) : env.data;
              st.profiles.active = prof?.active ?? null;
              pushSubscriberEvent(st, 'profile', st.profiles);
            }
          }
        }
      } catch (e) {
        if (!ac.signal.aborted && !closed) {
          st.error = sanitizeSwapError(e?.message || 'Event stream disconnected.');
        }
      } finally {
        const isCurrent = st.sseAbort === ac;
        if (isCurrent) {
          const wasConnected = st.connected;
          st.connected = false;
          st.sseRunning = false;
          st.sseAbort = null;
          if (wasConnected && !closed) {
            pushSubscriberEvent(st, 'connection', { connected: false, error: st.error });
            scheduleSummaryBroadcast(st);
          }
        }
        // Only reconnect if this connection is still configured and was not intentionally aborted.
        if (!closed && !ac.signal.aborted && states.get(st.id) === st) {
          const delay = st.retryMs;
          st.retryMs = Math.min(15000, st.retryMs * 2);
          st.retryTimer = setTimeout(() => {
            st.retryTimer = null;
            if (!closed && states.get(st.id) === st && (st.subscribers.size > 0 || listConfigured().some((c) => c.id === st.id))) {
              ensureSse(st);
            }
          }, delay);
          st.retryTimer.unref?.();
        }
      }
    })();
  }

  function resolveTracker(connId) {
    pruneStale();
    const conns = listConfigured();
    if (!conns.length) return { conns, st: null };
    if (connId && !conns.some((c) => c.id === connId)) {
      throw Error('This llama-swap connection is no longer available. Refresh the app and choose a current connection.');
    }
    const chosen = (connId && conns.find((c) => c.id === connId)) || conns[0];
    const st = getOrCreate(chosen);
    return { conns, st };
  }

  async function summary() {
    pruneStale();
    const conns = listConfigured();
    if (!conns.length) return { configured: false, connections: [] };
    const results = [];
    for (const c of conns) {
      const st = getOrCreate(c);
      ensureSse(st);
      if (!st.updatedAt) await refreshRunning(st);
      results.push({
        id: st.id,
        name: st.name,
        connected: st.connected && !st.error,
        error: st.error,
        models: formatModels(st).filter((m) => m.state !== 'stopped'),
        lastError: st.lastError,
      });
    }
    return { configured: true, connections: results };
  }

  async function fullState(connId) {
    const { conns, st } = resolveTracker(connId);
    if (!st) {
      return {
        configured: false,
        connections: [],
        selected: null,
      };
    }
    ensureSse(st);
    const [okRunning, versionData, profilesData, activityData, statsData] = await Promise.all([
      refreshRunning(st),
      fetchJson(st, '/api/version', { timeout: 2000 }).catch(() => null),
      fetchJson(st, '/api/profiles', { timeout: 2000 }).catch(() => null),
      fetchJson(st, '/api/metrics/activity', { timeout: 2500 }).catch(() => null),
      fetchJson(st, '/api/metrics/stats', { timeout: 2500 }).catch(() => null),
    ]);
    if (versionData?.version) st.version = String(versionData.version);
    if (profilesData && typeof profilesData === 'object') {
      st.profiles = {
        active: profilesData.active ?? null,
        list: Array.isArray(profilesData.profiles) ? profilesData.profiles : [],
      };
    }
    const activity = Array.isArray(activityData?.data) ? activityData.data.slice(0, 40) : [];
    return {
      configured: true,
      connections: conns.map((c) => ({ id: c.id, name: c.name, url: c.url })),
      selected: st.id,
      connected: st.connected && okRunning && !st.error,
      version: st.version,
      error: okRunning ? null : st.error,
      models: formatModels(st),
      inflight: formatInflight(st),
      profiles: st.profiles,
      activity,
      stats: statsData || null,
      logs: {
        upstream: st.logs.upstream.slice(-250),
        proxy: st.logs.proxy.slice(-250),
        timeline: st.logTimeline.slice(-500),
      },
      lastError: st.lastError,
    };
  }

  async function loadModel(connId, model) {
    const { st } = resolveTracker(connId);
    if (!st) throw Error('No llama-swap connection is configured.');
    const target = String(model || '').trim();
    if (!target || !st.models.has(target)) throw Error('Select an available llama-swap model.');
    ensureSse(st);
    const now = Date.now();
    const cur = st.models.get(target);
    if (cur.state !== 'ready') {
      cur.state = 'starting';
      st.loadingSince.set(target, now);
    }
    if (st.lastError?.model === target) st.lastError = null;
    pushSubscriberEvent(st, 'status', {
      models: formatModels(st),
      lastError: st.lastError,
      connected: st.connected,
    });
    scheduleSummaryBroadcast(st);

    // Trigger warm load asynchronously via llama-swap's upstream route (same as llama-swap UI).
    const prevAc = st.loadControllers.get(target);
    if (prevAc) prevAc.abort();
    const ac = new AbortController();
    st.loadControllers.set(target, ac);
    const timer = setTimeout(() => ac.abort(), 5 * 60 * 1000);
    timer.unref?.();
    void (async () => {
      try {
        const res = await fetcher(
          st.base + '/upstream/' + encodeURIComponent(target) + '/?_=' + Date.now(),
          { headers: authHeaders(st.key), signal: ac.signal },
        );
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          const detail = sanitizeSwapError(errText) || findRecentErrorLine(st);
          st.lastError = {
            model: target,
            message: detail || `Could not load ${target} (HTTP ${res.status}).`,
            at: Date.now(),
          };
          const m = st.models.get(target);
          if (m && m.state === 'starting') m.state = 'stopped';
          st.loadingSince.delete(target);
          pushSubscriberEvent(st, 'status', {
            models: formatModels(st),
            lastError: st.lastError,
            connected: st.connected,
          });
          scheduleSummaryBroadcast(st);
        } else {
          await refreshRunning(st);
          pushSubscriberEvent(st, 'status', {
            models: formatModels(st),
            lastError: st.lastError,
            connected: st.connected,
          });
          scheduleSummaryBroadcast(st);
          void onModelReady?.(st.id, target)?.catch?.(() => {});
        }
      } catch (e) {
        if (!ac.signal.aborted && !closed) {
          const detail = findRecentErrorLine(st) || sanitizeSwapError(e?.message);
          st.lastError = {
            model: target,
            message: detail || `Could not load ${target}.`,
            at: Date.now(),
          };
          const m = st.models.get(target);
          if (m && m.state === 'starting') m.state = 'stopped';
          st.loadingSince.delete(target);
          pushSubscriberEvent(st, 'status', {
            models: formatModels(st),
            lastError: st.lastError,
            connected: st.connected,
          });
          scheduleSummaryBroadcast(st);
        }
      } finally {
        clearTimeout(timer);
        if (st.loadControllers.get(target) === ac) st.loadControllers.delete(target);
      }
    })();

    return { ok: true, model: target, state: st.models.get(target)?.state || 'starting' };
  }

  async function unloadModel(connId, model) {
    const { st } = resolveTracker(connId);
    if (!st) throw Error('No llama-swap connection is configured.');
    const now = Date.now();
    const target = typeof model === 'string' ? model.trim() : '';
    if (target) {
      st.manualUnloads.set(target, now);
      st.loadControllers.get(target)?.abort();
      await fetchJson(st, '/api/models/unload/' + encodeURIComponent(target), {
        method: 'POST',
        timeout: 15000,
      });
      const m = st.models.get(target);
      if (m) m.state = 'stopped';
      st.loadingSince.delete(target);
    } else {
      for (const m of st.models.values()) {
        if (m.state !== 'stopped') st.manualUnloads.set(m.id, now);
      }
      for (const ac of st.loadControllers.values()) ac.abort();
      st.loadControllers.clear();
      await fetchJson(st, '/api/models/unload', { method: 'POST', timeout: 15000 });
      for (const m of st.models.values()) {
        m.state = 'stopped';
        st.loadingSince.delete(m.id);
      }
    }
    await refreshRunning(st);
    pushSubscriberEvent(st, 'status', {
      models: formatModels(st),
      lastError: st.lastError,
      connected: st.connected,
    });
    scheduleSummaryBroadcast(st);
    return { ok: true };
  }

  async function cancelInflight(connId, requestId) {
    const { st } = resolveTracker(connId);
    if (!st) throw Error('No llama-swap connection is configured.');
    const rid = String(requestId || '').trim();
    if (!rid) throw Error('Missing request ID.');
    await fetchJson(st, '/api/inflight/' + encodeURIComponent(rid) + '/cancel', {
      method: 'POST',
      timeout: 5000,
    });
    st.inflight.delete(rid);
    pushSubscriberEvent(st, 'inflight', formatInflight(st));
    return { ok: true };
  }

  async function setProfile(connId, name) {
    const { st } = resolveTracker(connId);
    if (!st) throw Error('No llama-swap connection is configured.');
    await fetchJson(st, '/api/profiles/active', {
      method: 'PUT',
      body: { name: name || null },
      timeout: 10000,
    });
    st.profiles.active = name || null;
    pushSubscriberEvent(st, 'profile', st.profiles);
    return { ok: true, active: st.profiles.active };
  }

  function clearLogs(connId, source = 'all') {
    const { st } = resolveTracker(connId);
    if (!st) return { ok: true };
    if (source === 'proxy' || source === 'all') st.logs.proxy = [];
    if (source === 'upstream' || source === 'all') st.logs.upstream = [];
    if (source === 'all') {
      st.logTimeline = [];
    } else if (source === 'proxy' || source === 'upstream') {
      st.logTimeline = st.logTimeline.filter((entry) => entry.source !== source);
    }
    pushSubscriberEvent(st, 'logsCleared', { source });
    return { ok: true };
  }

  function dismissError(connId) {
    const { st } = resolveTracker(connId);
    if (!st) return { ok: true };
    st.lastError = null;
    pushSubscriberEvent(st, 'status', {
      models: formatModels(st),
      lastError: null,
      connected: st.connected,
    });
    scheduleSummaryBroadcast(st);
    return { ok: true };
  }

  function subscribe(connId, res) {
    const { st } = resolveTracker(connId);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    if (!st) {
      res.write(`data: ${JSON.stringify({ type: 'unconfigured' })}\n\n`);
      res.end();
      return;
    }
    ensureSse(st);
    st.subscribers.add(res);
    res.write(
      `data: ${JSON.stringify({
        type: 'snapshot',
        data: {
          connected: st.connected,
          error: st.error,
          models: formatModels(st),
          inflight: formatInflight(st),
          profiles: st.profiles,
          logs: {
            upstream: st.logs.upstream.slice(-250),
            proxy: st.logs.proxy.slice(-250),
            timeline: st.logTimeline.slice(-500),
          },
          lastError: st.lastError,
        },
      })}\n\n`,
    );
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
        st.subscribers.delete(res);
      }
    }, 20000);
    ping.unref?.();
    res.on('close', () => {
      clearInterval(ping);
      st.subscribers.delete(res);
    });
  }

  async function handle(req, res, url, bodyBuf) {
    const path = url.pathname;
    if (!path.startsWith('/api/llamaswap/')) return false;
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const connId = url.searchParams.get('id') || undefined;
    if (req.method === 'GET') {
      if (path === '/api/llamaswap/summary' || path === '/api/llamaswap/state') {
        try {
          json(path.endsWith('/summary') ? await summary() : await fullState(connId));
        } catch (error) {
          json({ error: sanitizeSwapError(error?.message || 'llama-swap is unavailable.') }, 409);
        }
        return true;
      }
      if (path === '/api/llamaswap/events') {
        subscribe(connId, res);
        return true;
      }
      return false;
    }
    if (req.method === 'POST') {
      const p = bodyBuf?.length ? JSON.parse(bodyBuf.toString()) : {};
      const targetId = p.id || connId;
      if (!targetId || !listConfigured().some((c) => c.id === targetId)) {
        json({ error: 'This llama-swap connection is no longer available. Refresh the app and choose a current connection.' }, 409);
        return true;
      }
      if (path === '/api/llamaswap/load') {
        json(await loadModel(targetId, p.model));
        return true;
      }
      if (path === '/api/llamaswap/unload') {
        const conn = listConfigured().find((c) => c.id === targetId);
        const tracker = conn && getOrCreate(conn);
        if (!p.model && !canUnloadAll(tracker?.inflight)) {
          json({ error: 'Wait for active requests to finish or cancel them individually before unloading every model.' }, 409);
          return true;
        }
        json(await unloadModel(targetId, p.model));
        return true;
      }
      if (path === '/api/llamaswap/cancel') {
        json(await cancelInflight(targetId, p.requestId));
        return true;
      }
      if (path === '/api/llamaswap/profile') {
        json(await setProfile(targetId, p.name));
        return true;
      }
      if (path === '/api/llamaswap/clear-logs') {
        json(clearLogs(targetId, p.source));
        return true;
      }
      if (path === '/api/llamaswap/dismiss-error') {
        json(dismissError(targetId));
        return true;
      }
    }
    return false;
  }

  function close() {
    closed = true;
    for (const st of states.values()) {
      stopSse(st);
      for (const res of st.subscribers) {
        try {
          res.end();
        } catch {}
      }
      st.subscribers.clear();
    }
    states.clear();
  }

  return {
    handle,
    summary,
    fullState,
    loadModel,
    unloadModel,
    cancelInflight,
    setProfile,
    clearLogs,
    dismissError,
    close,
  };
}
