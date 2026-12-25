import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePref } from './api';
import { api, type Connection, Tuning, type ModelChoice, type Room } from './api';
import { Icon } from './ui';

type ToolEvent = { tool: string; status: string; summary?: string; at?: number };
type PiMessage = { id: string; role: string; content: string; toolEvents?: ToolEvent[]; createdAt: number };
type PiJob = {
  id: string;
  sessionId: string;
  status: 'queued' | 'running' | 'done' | 'cancelled' | 'failed' | 'interrupted';
  label: string;
  targetRoom?: string | null;
  targetAppId?: string | null;
  targetVersion?: number | null;
  error?: string;
  chars?: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  createdAt: number;
  finishedAt?: number | null;
};
type PiProposal = {
  id: string;
  sessionId: string;
  jobId?: string | null;
  room: string;
  appId: string;
  expectedVersion: number;
  title: string;
  summary: string;
  status: 'pending' | 'applied' | 'discarded' | 'stale' | 'revoked';
  chars: number;
  stale?: boolean;
  createdAt: number;
};
type PiSession = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: PiMessage[];
  latestJob: PiJob | null;
};
type PiState = {
  sdkAvailable: boolean;
  sdkVersion: string;
  persona: string;
  sessions: PiSession[];
  proposals: PiProposal[];
};

type Props = {
  rooms: Room[];
  choices: ModelChoice[];
  preferred?: string;
  connections: Connection[];
  profiles?: Record<string, Tuning>;
  openModels: () => void;
  refresh: () => Promise<unknown>;
};

export function PiAgent({ rooms, choices, preferred, connections, profiles, openModels, refresh }: Props) {
  const [piState, setPiState] = useState<PiState | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [selectedModelId, setSelectedModelId] = useState(() => preferred || choices[0]?.id || '');
  const [drafts, setDrafts] = usePref<Record<string, string>>('piDrafts', {});
  const [attachedKey, setAttachedKey] = useState('');
  const [previewId, setPreviewId] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  const vaultChoices = useMemo(() => {
    const list: { key: string; room: string; roomName: string; appId: string; title: string; version: number }[] = [];
    for (const r of rooms) {
      for (const app of r.vaultApps || []) {
        list.push({
          key: `${r.id}:${app.id}`,
          room: r.id,
          roomName: r.card.name,
          appId: app.id,
          title: app.title,
          version: app.version,
        });
      }
    }
    return list;
  }, [rooms]);

  const attached = useMemo(() => vaultChoices.find((v) => v.key === attachedKey) || null, [vaultChoices, attachedKey]);
  const choice = useMemo(
    () => choices.find((c) => c.id === selectedModelId) || choices.find((c) => c.id === preferred) || choices[0],
    [choices, selectedModelId, preferred],
  );
  const connUrl = useMemo(() => connections.find((c) => c.id === choice?.connectionId)?.url || '', [connections, choice]);

  const loadState = useCallback(async () => {
    try {
      const next = await api<PiState>('piState', {});
      if (!alive.current) return;
      setPiState(next);
      setSessionId((prev) => (prev && next.sessions.some((s) => s.id === prev) ? prev : next.sessions[0]?.id || ''));
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not load Pi Agent.');
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void loadState();
    return () => {
      alive.current = false;
    };
  }, [loadState]);

  const activeSession = useMemo(
    () => piState?.sessions.find((s) => s.id === sessionId) || piState?.sessions[0] || null,
    [piState, sessionId],
  );
  const draftKey = activeSession?.id || sessionId || '__new__';
  const draft = drafts[draftKey] || '';
  const setDraft = (val: string) => {
    setDrafts((prev) => {
      if (!val) {
        if (!prev[draftKey]) return prev;
        const next = { ...prev };
        delete next[draftKey];
        return next;
      }
      return { ...prev, [draftKey]: val };
    });
  };
  const latestJob = activeSession?.latestJob || null;
  const running = latestJob?.status === 'queued' || latestJob?.status === 'running';

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => void loadState(), 450);
    return () => window.clearInterval(t);
  }, [running, loadState]);

  const sessionProposals = useMemo(
    () => (piState?.proposals || []).filter((p) => p.sessionId === activeSession?.id),
    [piState, activeSession?.id],
  );
  const proposalSig = sessionProposals.map((p) => p.id + ':' + p.status).join(',');
  const msgCount = (activeSession?.messages || []).length;
  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [proposalSig, previewId, msgCount, activeSession?.id]);

  async function newSession() {
    if (busyAction) return;
    setBusyAction(true);
    setError('');
    try {
      const created = await api<{ id: string }>('piCreateSession', { title: 'New Pi Session' });
      await loadState();
      if (alive.current) {
        setSessionId(created.id);
        setAttachedKey('');
        setPreviewId('');
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not create session.');
    } finally {
      if (alive.current) setBusyAction(false);
    }
  }

  async function sendPrompt() {
    if (busyAction || running || !draft.trim() || !choice || !connUrl || !activeSession) return;
    setBusyAction(true);
    setError('');
    try {
      await api('piSend', {
        sessionId: activeSession.id,
        text: draft.trim(),
        connection: choice.connectionId,
        model: choice.baseModel,
        provider: choice.provider,
        preset: choice.custom?.id,
        updated: choice.custom?.updated,
        url: connUrl,
        ...(!choice.custom && profiles?.[choice.baseRef] ? { tuning: profiles[choice.baseRef] } : {}),
        ...(attached
          ? { target: { room: attached.room, appId: attached.appId, version: attached.version } }
          : {}),
      });
      if (alive.current) setDraft('');
      await loadState();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not send message to Pi.');
    } finally {
      if (alive.current) setBusyAction(false);
    }
  }

  async function stopRun() {
    if (!activeSession || busyAction) return;
    setBusyAction(true);
    setError('');
    try {
      await api('piStop', { sessionId: activeSession.id });
      await loadState();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not stop Pi.');
    } finally {
      if (alive.current) setBusyAction(false);
    }
  }

  async function applyProposal(proposalId: string) {
    if (busyAction) return;
    setBusyAction(true);
    setError('');
    try {
      await api('piApplyProposal', { proposalId });
      setPreviewId('');
      await Promise.all([loadState(), refresh()]);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not apply proposal.');
      await loadState();
    } finally {
      if (alive.current) setBusyAction(false);
    }
  }

  async function discardProposal(proposalId: string) {
    if (busyAction) return;
    setBusyAction(true);
    setError('');
    try {
      await api('piDiscardProposal', { proposalId });
      if (previewId === proposalId) setPreviewId('');
      await loadState();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not discard proposal.');
    } finally {
      if (alive.current) setBusyAction(false);
    }
  }

  const roomNameOf = (rid: string) => rooms.find((r) => r.id === rid)?.card.name || 'Room';

  return (
    <section
      className="stack piAgentRoot"
      aria-label="Pi Agent"
    >
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <select
          aria-label="Pi session"
          value={activeSession?.id || ''}
          onChange={(e) => {
            setSessionId(e.target.value);
            setPreviewId('');
          }}
          style={{ flex: '1 1 160px', minWidth: 120 }}
        >
          {(piState?.sessions || []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <button type="button" disabled={busyAction} onClick={() => void newSession()}>
          <Icon name="Plus" size={14} />
          New session
        </button>
        {choices.length > 0 ? (
          <select
            aria-label="Pi model"
            value={choice?.id || ''}
            onChange={(e) => setSelectedModelId(e.target.value)}
            style={{ flex: '1 1 160px', minWidth: 120 }}
          >
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.server}
              </option>
            ))}
          </select>
        ) : (
          <button type="button" className="primary" onClick={openModels}>
            Set up model
          </button>
        )}
      </div>

      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <select
          aria-label="Attach saved Vault app"
          value={attachedKey}
          onChange={(e) => setAttachedKey(e.target.value)}
          style={{ flex: '1 1 200px', minWidth: 140 }}
        >
          <option value="">No attached Vault app (general question)</option>
          {vaultChoices.map((v) => (
            <option key={v.key} value={v.key}>
              {v.roomName} · {v.title} (v{v.version})
            </option>
          ))}
        </select>
        {attached && (
          <button type="button" onClick={() => setAttachedKey('')} aria-label="Remove attached Vault app">
            <Icon name="X" size={14} />
            Remove
          </button>
        )}
      </div>

      {attached && (
        <small role="status">
          Attached source: <strong>{attached.title}</strong> (v{attached.version}) from <strong>{attached.roomName}</strong>.
          Pi can inspect and propose updates; nothing applies until you approve.
        </small>
      )}

      {error && (
        <small role="alert" style={{ color: 'var(--danger, #ff8b8b)' }}>
          {error}
        </small>
      )}

      <div ref={scrollAreaRef} className="stack compact piScrollArea">
      <div
        className="stack compact piConversation"
        aria-label="Pi conversation"
      >
        <div
          className="stack compact"
          style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.05)' }}
        >
          <strong>Pi Agent</strong>
          <span>{piState?.persona || "I'm Pi, your practical workspace assistant. Tell me what you want to do."}</span>
          <small>
            SDK v{piState?.sdkVersion || '0.73.1'} · Independent workspace session (room chats &amp; cards stay private)
          </small>
        </div>

        {(activeSession?.messages || []).map((m) => (
          <div
            key={m.id}
            className="stack compact"
            style={{
              padding: 10,
              borderRadius: 10,
              background: m.role === 'user' ? 'rgba(156, 230, 255, 0.12)' : 'rgba(255,255,255,0.06)',
            }}
          >
            <small>
              <strong>{m.role === 'user' ? 'You' : 'Pi'}</strong>
            </small>
            <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</div>
            {m.toolEvents && m.toolEvents.length > 0 && (
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {m.toolEvents
                  .filter((ev) => ev.status !== 'running')
                  .map((ev, idx) => (
                    <small key={idx} style={{ opacity: 0.85 }}>
                      [{ev.tool}: {ev.status}]
                    </small>
                  ))}
              </div>
            )}
          </div>
        ))}

        {latestJob && ['queued', 'running', 'interrupted', 'failed', 'cancelled'].includes(latestJob.status) && (
          <div
            className="stack compact"
            role="status"
            style={{ padding: 10, borderRadius: 10, border: '1px solid rgba(255,255,255,0.16)' }}
          >
            <div className="row">
              <strong>
                {latestJob.status === 'queued'
                  ? 'Waiting for model…'
                  : latestJob.status === 'running'
                    ? `Pi is working… ${(latestJob.chars || 0).toLocaleString()} chars`
                    : latestJob.status === 'interrupted'
                      ? 'Interrupted by restart'
                      : latestJob.status === 'cancelled'
                        ? 'Stopped'
                        : 'Run failed'}
              </strong>
              <i />
              {running && (
                <button type="button" className="primary" disabled={busyAction} onClick={() => void stopRun()}>
                  Stop
                </button>
              )}
            </div>
            {latestJob.label && <small>{latestJob.label}</small>}
            {latestJob.error && <small role="alert">{latestJob.error}</small>}
          </div>
        )}

      </div>

      {sessionProposals.length > 0 && (
        <div
          className="stack compact piProposalTray"
          aria-label="Pending proposals"
        >
          {sessionProposals.map((prop) => (
            <div
              key={prop.id}
              className="stack compact piProposalCard"
              aria-label={`Proposal for ${prop.title}`}
            >
              <div className="stack compact piProposalBody">
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <strong>
                    Proposed update: {prop.title} (v{prop.expectedVersion} → v{prop.expectedVersion + 1})
                  </strong>
                  <i />
                  <small>
                    {roomNameOf(prop.room)} · {prop.stale ? 'stale' : prop.status} ·{' '}
                    {prop.chars < 1024 ? `${prop.chars} B` : `${Math.round(prop.chars / 1024)} KB`}
                  </small>
                </div>
                {prop.summary && <small>{prop.summary}</small>}
                {previewId === prop.id && (
                  <iframe
                    title={`Preview ${prop.title}`}
                    sandbox="allow-scripts"
                    src={`/pi-proposal-preview?id=${encodeURIComponent(prop.id)}`}
                    className="piProposalPreview"
                  />
                )}
              </div>
              {prop.status === 'pending' && !prop.stale && (
                <div className="row piProposalActions">
                  <button type="button" onClick={() => setPreviewId(previewId === prop.id ? '' : prop.id)}>
                    {previewId === prop.id ? 'Hide preview' : 'Preview'}
                  </button>
                  <button type="button" disabled={busyAction} onClick={() => void discardProposal(prop.id)}>
                    Discard
                  </button>
                  <i />
                  <button
                    type="button"
                    className="primary"
                    disabled={busyAction || running}
                    title={running ? 'Wait for the current Pi run to finish before applying' : undefined}
                    onClick={() => void applyProposal(prop.id)}
                  >
                    Apply v{prop.expectedVersion + 1}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      </div>

      <div className="row piComposer" style={{ gap: 6, alignItems: 'flex-end' }}>
        <textarea
          ref={inputRef}
          rows={2}
          aria-label="Message Pi Agent"
          placeholder={
            choices.length
              ? attached
                ? `Ask Pi what to inspect or fix in ${attached.title}…`
                : 'Ask Pi a question or attach a saved Vault app above…'
              : 'Configure a model connection in Models to talk with Pi.'
          }
          value={draft}
          disabled={!choices.length || running}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendPrompt();
            }
          }}
          style={{ flex: '1 1 auto', resize: 'none' }}
        />
        {running ? (
          <button type="button" className="primary" disabled={busyAction} onClick={() => void stopRun()}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={busyAction || !draft.trim() || !choices.length}
            onClick={() => void sendPrompt()}
          >
            Send
          </button>
        )}
      </div>
    </section>
  );
}
