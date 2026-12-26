import { useReadings } from './system-readings';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  type LlamaSwapActivity,
  type LlamaSwapError,
  type LlamaSwapInflight,
  type LlamaSwapModel,
  type LlamaSwapState,
  type LlamaSwapStats,
  type SystemInfo,
} from './api';
import { Pages } from './menus';
import { Btn } from './ui';
import './llamaswap.css';

function formatElapsed(since?: number | null, now = Date.now()) {
  if (!since) return '';
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}

function formatDuration(ms?: number) {
  if (!ms || ms < 0) return '—';
  if (ms < 1000) return ms + ' ms';
  return (ms / 1000).toFixed(1) + ' s';
}

function formatTime(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function vramLabel(info?: SystemInfo) {
  const gpu = info?.gpu?.[0];
  if (!gpu || gpu.length < 3) return '';
  const used = Number(gpu[1]);
  const total = Number(gpu[2]);
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return '';
  return (used / 1024).toFixed(1) + ' / ' + Math.round(total / 1024) + ' GB';
}

export function LlamaSwapApp({
  initialPage = 0,
  initialConnection = '',
  openModels,
}: {
  initialPage?: number;
  initialConnection?: string;
  openModels: () => void;
}) {
  const readings = useReadings();
  const info = readings.failed ? undefined : readings.info;
  const [selectedId, setSelectedId] = useState(initialConnection);
  const [state, setState] = useState<LlamaSwapState | null>(null);
  const [models, setModels] = useState<LlamaSwapModel[]>([]);
  const [inflight, setInflight] = useState<LlamaSwapInflight[]>([]);
  const [profiles, setProfiles] = useState<{ active: string | null; list: string[] }>({
    active: null,
    list: [],
  });
  const [activity, setActivity] = useState<LlamaSwapActivity[]>([]);
  const [stats, setStats] = useState<LlamaSwapStats | null>(null);
  const [logs, setLogs] = useState<{ upstream: string[]; proxy: string[] }>({
    upstream: [],
    proxy: [],
  });
  const [logTimeline, setLogTimeline] = useState<{ source: 'upstream' | 'proxy'; line: string; at: number }[]>([]);
  const [connected, setConnected] = useState(false);
  const [lastError, setLastError] = useState<LlamaSwapError | null>(null);
  const [actionError, setActionError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [logSource, setLogSource] = useState<'upstream' | 'proxy' | 'all'>('upstream');
  const [logQuery, setLogQuery] = useState('');
  const [followLogs, setFollowLogs] = useState(true);
  const [copiedKey, setCopiedKey] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const logBox = useRef<HTMLDivElement>(null);

  const refreshSequence = useRef(0);
  const [activityVisible, setActivityVisible] = useState(initialPage === 2);
  const connId = selectedId || state?.selected || '';

  async function refreshAll(targetId = connId) {
    const sequence = ++refreshSequence.current;
    try {
      const qs = targetId ? '?id=' + encodeURIComponent(targetId) : '';
      const res = await api<LlamaSwapState>('llamaswap/state' + qs);
      if (sequence !== refreshSequence.current) return;
      setState(res);
      if (res.selected && res.selected !== selectedId) setSelectedId(res.selected);
      setConnected(!!res.connected);
      setModels(res.models || []);
      setInflight(res.inflight || []);
      setProfiles(res.profiles || { active: null, list: [] });
      setActivity(res.activity || []);
      setStats(res.stats || null);
      if (res.logs) setLogs(res.logs);
      if (Array.isArray(res.logs?.timeline)) setLogTimeline(res.logs.timeline);
      setLastError(res.lastError || null);
    } catch (e) {
      if (sequence !== refreshSequence.current) return;
      setConnected(false);
      setActionError(e instanceof Error ? e.message : 'Could not reach llama-swap.');
    }
  }

  useEffect(() => {
    void refreshAll(selectedId);
    return () => { ++refreshSequence.current; };
  }, [selectedId]);

  useEffect(() => {
    if (!state?.configured || !connId) return;
    const es = new EventSource('/api/llamaswap/events?id=' + encodeURIComponent(connId));
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'snapshot') {
          setConnected(!!msg.data.connected);
          if (Array.isArray(msg.data.models)) setModels(msg.data.models);
          if (Array.isArray(msg.data.inflight)) setInflight(msg.data.inflight);
          if (msg.data.profiles) setProfiles(msg.data.profiles);
          if (msg.data.logs) setLogs(msg.data.logs);
          if (Array.isArray(msg.data.logs?.timeline)) setLogTimeline(msg.data.logs.timeline);
          setLastError(msg.data.lastError || null);
        } else if (msg.type === 'status') {
          if (Array.isArray(msg.data.models)) setModels(msg.data.models);
          if (typeof msg.data.connected === 'boolean') setConnected(msg.data.connected);
          setLastError(msg.data.lastError || null);
        } else if (msg.type === 'log') {
          const src: 'proxy' | 'upstream' = msg.data?.source === 'proxy' ? 'proxy' : 'upstream';
          const incoming: string[] = Array.isArray(msg.data?.lines) ? msg.data.lines : [];
          if (!incoming.length) return;
          setLogs((prev) => {
            const next = [...prev[src], ...incoming];
            if (next.length > 500) next.splice(0, next.length - 500);
            return { ...prev, [src]: next };
          });
          setLogTimeline((prev) => [...prev, ...incoming.map((line) => ({ source: src, line, at: Date.now() }))].slice(-500));
        } else if (msg.type === 'inflight') {
          if (Array.isArray(msg.data)) setInflight(msg.data);
        } else if (msg.type === 'profile') {
          if (msg.data) setProfiles(msg.data);
        } else if (msg.type === 'connection') {
          setConnected(!!msg.data?.connected);
        } else if (msg.type === 'logsCleared') {
          const s = msg.data?.source || 'all';
          if (s === 'all') setLogTimeline([]);
          else setLogTimeline((prev) => prev.filter((line) => line.source !== s));
          setLogs((prev) => ({
            upstream: s === 'upstream' || s === 'all' ? [] : prev.upstream,
            proxy: s === 'proxy' || s === 'all' ? [] : prev.proxy,
          }));
        }
      } catch {}
    };
    return () => es.close();
  }, [state?.configured, connId]);

  useEffect(() => {
    if (!activityVisible || !connId) return;
    const timer = setInterval(() => {
      if (!document.hidden && !busyKey) void refreshAll(connId);
    }, 10000);
    return () => clearInterval(timer);
  }, [activityVisible, connId, busyKey]);

  const activeModels = useMemo(
    () => models.filter((m) => m.state !== 'stopped'),
    [models],
  );
  const stateCounts = [
    ['ready', 'ready'], ['starting', 'loading'], ['stopping', 'unloading'],
  ].flatMap(([state, label]) => {
    const count = activeModels.filter((m) => m.state === state).length;
    return count ? [count + ' ' + label] : [];
  }).join(' · ');
  const hasLoading = activeModels.some((m) => m.state === 'starting' || m.state === 'stopping');
  useEffect(() => {
    if (!hasLoading && !inflight.length) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasLoading, inflight.length]);

  const visibleLogs = useMemo(() => {
    const raw =
      logSource === 'upstream'
        ? logs.upstream
        : logSource === 'proxy'
          ? logs.proxy
              : logTimeline.map((item) => '[' + item.source + '] ' + item.line);
    const q = logQuery.trim().toLowerCase();
    return q ? raw.filter((line) => line.toLowerCase().includes(q)) : raw;
  }, [logs, logTimeline, logSource, logQuery]);

  useEffect(() => {
    if (!followLogs) return;
    const el = logBox.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visibleLogs, followLogs]);

  async function runAction(key: string, endpoint: string, body: object) {
    setBusyKey(key);
    setActionError('');
    try {
      await api('llamaswap/' + endpoint, { id: connId, ...body });
      if (endpoint === 'unload' || endpoint === 'profile') await refreshAll(connId);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusyKey('');
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1200);
    } catch {}
  }

  if (state && !state.configured) {
    return (
      <div className="swapEmpty">
        <strong>No llama-swap server connected</strong>
        <p>Add a llama-swap API endpoint in Models to inspect loaded launch commands, stream logs, and track throughput.</p>
        <button type="button" className="primary" onClick={openModels}>
          Open Models &amp; APIs
        </button>
      </div>
    );
  }

  const vram = vramLabel(info);
  const gpu = info?.gpu?.[0];
  const gpuPct =
    gpu && Number(gpu[2]) > 0 ? Math.min(100, Math.round((100 * Number(gpu[1])) / Number(gpu[2]))) : null;

  return (
    <div className="swapApp">
      <div className="swapTop">
        <span className={'swapDot ' + (connected ? 'ready' : 'offline')} />
        {state && state.connections.length > 1 ? (
          <select
            className="swapSelect"
            aria-label="llama-swap connection"
            value={connId}
            onChange={(e) => {
              ++refreshSequence.current;
              setModels([]);
              setInflight([]);
              setLogs({ upstream: [], proxy: [] });
              setLogTimeline([]);
              setStats(null);
              setActivity([]);
              setProfiles({active: null, list: []});
              setActionError('');
              setLastError(null);
              setSelectedId(e.target.value);
            }}
          >
            {state.connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          <strong className="swapConnName">
            {state?.connections?.[0]?.name || 'llama-swap'}
          </strong>
        )}
        <small className="swapMeta">
          {connected ? (state?.version ? state.version : 'Live') : 'Offline'}
          {vram ? ' · Host GPU ' + vram : ''}
        </small>
        <i />
        <Btn
          icon="RefreshCw"
          label="Refresh llama-swap"
          disabled={busyKey === 'refresh'}
          run={async () => {
            setBusyKey('refresh');
            await refreshAll(connId);
            setBusyKey('');
          }}
        />
        <button
          type="button"
          className="swapUnloadBtn"
          disabled={!connected || !activeModels.length || inflight.length > 0 || busyKey === 'unload-all'}
          title={
            !connected
              ? 'Server is offline'
              : inflight.length
                ? 'Finish or cancel active requests first'
                : 'Unload all models'
          }
          onClick={() => {
            const name = state?.connections.find((c) => c.id === connId)?.name || 'this server';
            if (window.confirm('Unload all models on ' + name + '?')) void runAction('unload-all', 'unload', {});
          }}
        >
          Unload all
        </button>
      </div>

      {(actionError || lastError || state?.error) && (
        <div className="swapBanner error" role="alert">
          <span>{actionError || lastError?.message || state?.error}</span>
          <Btn
            icon="X"
            label="Dismiss error"
            run={() => {
              setActionError('');
              if (lastError) void runAction('dismiss', 'dismiss-error', {});
            }}
          />
        </div>
      )}

      <Pages
        labels={[
          'Runtime',
          'Logs',
          `Activity${inflight.length ? ' · ' + inflight.length : ''}`,
        ]}
        initial={initialPage}
        onPage={(label) => {
          setActivityVisible(label.startsWith('Activity'));
          if (label.startsWith('Activity') || label.startsWith('Runtime')) void refreshAll(connId);
        }}
      >
        <div className="swapPane swapRuntimePane">
          {gpu && (
            <div className="swapGpuCard">
              <div className="swapGpuHead">
                <strong>{gpu[0]}</strong>
                <span>
                  {'Host GPU · ' + vram}
                  {gpu[3] ? ` · ${gpu[3]}°C` : ''}
                  {gpu[4] ? ` · ${gpu[4]}%` : ''}
                </span>
              </div>
              {gpuPct !== null && (
                <div className="swapBar" aria-hidden="true">
                  <b style={{ width: gpuPct + '%' }} />
                </div>
              )}
            </div>
          )}

          {!!profiles.list.length && (
            <div className="swapProfileRow">
              <span>Profile</span>
              <select
                aria-label="Active llama-swap profile"
                value={profiles.active || ''}
                disabled={busyKey === 'profile'}
                onChange={(e) => void runAction('profile', 'profile', { name: e.target.value || null })}
              >
                <option value="">Default</option>
                {profiles.list.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="swapSection">
            <div className="swapSectionHead">
              <small className="swapHeading">
                {!connected && activeModels.length
                  ? 'Last known state (offline)'
                  : stateCounts || 'Models in memory'}
              </small>
              <button type="button" className="swapTextBtn" onClick={openModels}>
                Manage models ({models.length})
              </button>
            </div>
            {!activeModels.length ? (
              <div className="swapEmptyCard">
                <p className="swapQuiet">
                  {connected ? 'No models currently loaded in VRAM.' : 'Server offline — status unavailable.'}
                </p>
                <button type="button" onClick={openModels}>
                  Open Models
                </button>
              </div>
            ) : (
              activeModels.map((m) => {
                const busy = busyKey === 'unload:' + m.id;
                const stateText =
                  m.state === 'ready'
                    ? 'Warm' +
                      (m.engine ? ' · ' + m.engine : '') +
                      (m.ttl ? ' · TTL ' + m.ttl + 's' : '')
                    : m.state === 'starting'
                      ? 'Loading · ' + (formatElapsed(m.since, now) || '0:00')
                      : 'Unloading…';
                return (
                  <div key={m.id} className={'swapLoadedCard ' + m.state + (connected ? '' : ' stale')}>
                    <div className="swapLoadedHead">
                      <span
                        className={'swapDot ' + (connected ? m.state : 'stale')}
                        title={connected ? m.state : 'offline'}
                      />
                      <div className="swapLoadedTitle">
                        <strong>{m.id}</strong>
                        <small>
                          {!connected && 'Last seen · '}
                          {stateText}
                          {m.proxy ? ' · ' + m.proxy : ''}
                        </small>
                      </div>
                      <Btn
                        icon="Square"
                        size={13}
                        label={'Unload ' + m.id}
                        disabled={!connected || busy || m.state === 'stopping'}
                        run={() => void runAction('unload:' + m.id, 'unload', { model: m.id })}
                      />
                    </div>
                    {(m.cmd || m.proxy) && (
                      <details className="swapCmdBox">
                        <summary>Launch details</summary>
                        {m.proxy && <small>{m.proxy}</small>}
                        <div className="swapCmdHead">
                          <small>Command</small>
                          <Btn
                            icon={copiedKey === 'cmd:' + m.id ? 'Check' : 'Copy'}
                            size={12}
                            label={'Copy launch command for ' + m.id}
                            run={() => void copyText('cmd:' + m.id, m.cmd!)}
                          />
                        </div>
                        {m.cmd && <pre className="swapCmd">{m.cmd}</pre>}
                      </details>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {!!inflight.length && (
            <div className="swapSection">
              <small className="swapHeading">In-flight requests</small>
              {inflight.map((req) => (
                <div key={req.id} className="swapRow starting">
                  <span className="swapDot starting" />
                  <div className="swapRowMain">
                    <span className="swapModelId">{req.model || 'Request'}</span>
                    <small>
                      {req.path || '/v1/chat/completions'} · {formatElapsed(req.startedAt, now) || '0:00'}
                    </small>
                  </div>
                  <Btn
                    icon="Square"
                    label="Cancel request"
                    disabled={busyKey === 'cancel:' + req.id}
                    run={() => void runAction('cancel:' + req.id, 'cancel', { requestId: req.id })}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="swapPane swapLogsPane">
          <div className="swapToolbar swapLogBar">
            <div className="swapLogControls">
              <div className="swapSeg" role="group" aria-label="Log stream">
                {(['upstream', 'proxy', 'all'] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    aria-pressed={logSource === src}
                    onClick={() => setLogSource(src)}
                  >
                    {src === 'upstream' ? 'Upstream' : src === 'proxy' ? 'Proxy' : 'All'}
                  </button>
                ))}
              </div>
              <i />
              <Btn
                icon={followLogs ? 'Pause' : 'Play'}
                label={followLogs ? 'Pause log scroll' : 'Follow latest logs'}
                active={!followLogs}
                run={() => setFollowLogs((v) => !v)}
              />
              <Btn
                icon={copiedKey === 'logs' ? 'Check' : 'Copy'}
                label="Copy logs"
                run={() => void copyText('logs', visibleLogs.join('\n'))}
              />
              <Btn
                icon="Trash2"
                label="Clear logs"
                run={() => void runAction('clear-logs', 'clear-logs', { source: logSource })}
              />
            </div>
            <input
              type="search"
              placeholder="Filter logs"
              value={logQuery}
              onChange={(e) => setLogQuery(e.target.value)}
            />
          </div>

          <div
            ref={logBox}
            className="swapLogView"
            role="log"
            aria-label="llama-swap logs"
            onScroll={(e) => {
              const el = e.currentTarget;
              const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
              if (!atBottom && followLogs) setFollowLogs(false);
              else if (atBottom && !followLogs) setFollowLogs(true);
            }}
          >
            {!visibleLogs.length ? (
              <div className="swapQuiet">No log lines yet. Load a model or send a prompt to stream output.</div>
            ) : (
                visibleLogs.map((line, idx) => (
                <div
                  key={idx}
                  className={
                    'swapLogLine' +
                    (/\b(?:error|oom|out of memory|failed|traceback|fatal)\b/i.test(line)
                      ? ' err'
                      : /\bwarn(?:ing)?\b/i.test(line)
                        ? ' warn'
                        : '')
                  }
                >
                  {line}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="swapPane">
          {stats && typeof stats.total_requests === 'number' && (
            <div className="swapStatsGrid">
              <div>
                <small>Requests</small>
                <strong>{stats.total_requests.toLocaleString()}</strong>
              </div>
              <div>
                <small>Prompt p50</small>
                <strong>
                  {stats.prompt_histogram?.p50
                    ? Math.round(stats.prompt_histogram.p50) + ' t/s'
                    : '—'}
                </strong>
              </div>
              <div>
                <small>Decode p50</small>
                <strong>
                  {stats.gen_histogram?.p50 ? stats.gen_histogram.p50.toFixed(1) + ' t/s' : '—'}
                </strong>
              </div>
              <div>
                <small>Output tok</small>
                <strong>{(stats.total_output_tokens || 0).toLocaleString()}</strong>
              </div>
            </div>
          )}

          <div className="swapSection">
            <small className="swapHeading">Recent requests</small>
            {!activity.length ? (
              <p className="swapQuiet">No recent requests recorded by llama-swap.</p>
            ) : (
              activity.map((item) => (
                <div key={item.id} className="swapActRow">
                  <div className="swapActTop">
                    <strong>{item.model}</strong>
                    <small>
                      {item.resp_status_code ? item.resp_status_code + ' · ' : ''}
                      {formatDuration(item.duration_ms)}
                      {item.timestamp ? ' · ' + formatTime(item.timestamp) : ''}
                    </small>
                  </div>
                  {item.tokens && (
                    <small className="swapActMetrics">
                      {item.tokens.input_tokens ?? 0} in → {item.tokens.output_tokens ?? 0} out
                      {item.tokens.prompt_per_second
                        ? ' · ' + Math.round(item.tokens.prompt_per_second) + ' prompt t/s'
                        : ''}
                      {item.tokens.tokens_per_second
                        ? ' · ' + item.tokens.tokens_per_second.toFixed(1) + ' gen t/s'
                        : ''}
                    </small>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Pages>
    </div>
  );
}
