import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, usePref, type Connection, type ModelChoice, type PiProposal, type Room, type Tuning } from './api';
import { Icon } from './ui';
import './pi-agent.css';

const workspaceLabel = 'Host shell + all rooms, apps, files & notes';
const newAppLabel = (room: Room) => 'New web app in ' + room.card.name;

type ToolEvent = { tool: string; status: string; summary?: string; at?: number };

const TOOL_LABELS: Record<string, string> = {
  bash: 'Ran bash',
  read: 'Read host file',
  write: 'Wrote host file',
  edit: 'Edited host file',
  rooms_list: 'Listed rooms & apps',
  vault_inspect_app: 'Inspected app',
  vault_propose_edit: 'Saved app update',
  webapp_propose_create: 'Created app',
  webapp_map: 'Mapped files',
  webapp_read_file: 'Read app file',
  webapp_write_file: 'Wrote app file',
  webapp_patch_file: 'Patched app file',
  webapp_delete_file: 'Removed app file',
  files_list: 'Listed files',
  files_read: 'Read file',
  files_write: 'Saved file',
  notes_list: 'Listed notes',
  notes_read: 'Read note',
  notes_write: 'Saved note',
};

const PROPOSAL_STATUS_LABELS: Record<string, string> = {
  pending: 'Ready to apply',
  applied: 'Installed',
  discarded: 'Discarded',
  stale: 'Outdated',
  revoked: 'Cancelled',
};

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
  activeRoomId?: string;
  choices: ModelChoice[];
  preferred?: string;
  connections: Connection[];
  profiles?: Record<string, Tuning>;
  openModels: () => void;
  onOpenApp?: (appId: string) => void;
  refresh: () => Promise<unknown>;
};

export function PiAgent({ rooms, activeRoomId, choices, preferred, connections, profiles, openModels, onOpenApp, refresh }: Props) {
  const [piState, setPiState] = useState<PiState | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [selectedModelId, setSelectedModelId] = useState(() => preferred || choices[0]?.id || '');
  const [drafts, setDrafts] = usePref<Record<string, string>>('piDrafts', {});
  const [directSave, setDirectSave] = usePref<boolean>('piDirectSave', true);
  const [attachedKey, setAttachedKey] = useState('');
  const [previewId, setPreviewId] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  const webAppChoices = useMemo(() => {
    const list: { key: string; room: string; label: string; appId: string; title: string; version: number }[] = [];
    for (const r of rooms) {
      for (const app of r.vaultApps || []) {
        list.push({
          key: `${r.id}:${app.id}`,
          room: r.id,
          label: `${r.card.name} · ${app.title} (v${app.version})`,
          appId: app.id,
          title: app.title,
          version: app.version,
        });
      }
    }
    return list;
  }, [rooms]);

  const createRoom = useMemo(() => {
    if (!attachedKey.startsWith('create:')) return null;
    const rid = attachedKey.slice('create:'.length);
    return rooms.find((r) => r.id === rid) || null;
  }, [rooms, attachedKey]);

  const attached = useMemo(() => webAppChoices.find((v) => v.key === attachedKey) || null, [webAppChoices, attachedKey]);

  const targetLabel = attached?.label ?? (createRoom ? newAppLabel(createRoom) : workspaceLabel);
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
    const t = window.setInterval(() => void loadState(), 350);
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
      const targetPayload = createRoom
        ? { room: createRoom.id, mode: 'create' }
        : attached
          ? { room: attached.room, appId: attached.appId, version: attached.version }
          : undefined;
      await api('piSend', {
        sessionId: activeSession.id,
        text: draft.trim(),
        connection: choice.connectionId,
        model: choice.baseModel,
        provider: choice.provider,
        preset: choice.custom?.id,
        updated: choice.custom?.updated,
        url: connUrl,
        activeRoom: activeRoomId || rooms[0]?.id || '',
        directSave,
        ...(!choice.custom && profiles?.[choice.baseRef] ? { tuning: profiles[choice.baseRef] } : {}),
        ...(targetPayload ? { target: targetPayload } : {}),
      });
      if (alive.current) setDraft('');
      await loadState();
      if (directSave) void refresh();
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
      const res = await api<{ app?: { id: string; room: string; version: number } }>('piApplyProposal', { proposalId });
      setPreviewId('');
      await Promise.all([loadState(), refresh()]);
      if (alive.current && res?.app?.id && res.app.room) {
        setAttachedKey(`${res.app.room}:${res.app.id}`);
      }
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
  const orderedRooms = useMemo(() => {
    if (!activeRoomId) return rooms;
    const cur = rooms.find((r) => r.id === activeRoomId);
    return cur ? [cur, ...rooms.filter((r) => r.id !== activeRoomId)] : rooms;
  }, [rooms, activeRoomId]);

  return (
    <section className="stack piAgentRoot" aria-label="Pi Agent">
      <div className="row piToolbarRow" style={{ flexWrap: 'wrap', gap: 6 }}>
        <select
          aria-label="Pi session"
          value={activeSession?.id || ''}
          onChange={(e) => {
            setSessionId(e.target.value);
            setPreviewId('');
          }}
          style={{ flex: '1 1 140px', minWidth: 110 }}
        >
          {(piState?.sessions || []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="New session"
          title="New session"
          disabled={busyAction}
          onClick={() => void newSession()}
        >
          <Icon name="Plus" size={14} />
          New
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

      <div className="row piToolbarRow" style={{ flexWrap: 'nowrap', gap: 6 }}>
        <div className="piTarget">
          <div className="piTargetDisplay" aria-hidden="true">
            <span className="piTargetText">{targetLabel}</span>
            <Icon name="ChevronDown" size={14} />
          </div>
          <select
            aria-label="Target web app or room"
            title={targetLabel}
            value={attachedKey}
            onChange={(e) => setAttachedKey(e.target.value)}
          >
            <option value="">{workspaceLabel}</option>
            <optgroup label="Focus: create new web app">
              {orderedRooms.map((r) => (
                <option key={r.id} value={`create:${r.id}`}>{newAppLabel(r)}</option>
              ))}
            </optgroup>
            {webAppChoices.length > 0 && (
              <optgroup label="Focus: edit installed web app">
                {webAppChoices.map((v) => (
                  <option key={v.key} value={v.key}>{v.label}</option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        {(attached || createRoom) && (
          <button
            type="button"
            className="piUnpinBtn"
            onClick={() => setAttachedKey('')}
            aria-label="Unpin target"
            title="Return to all rooms, apps, files & notes"
          >
            <Icon name="X" size={15} />
          </button>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={directSave}
          aria-label="Direct save"
          className="piModeSwitch"
          onClick={() => setDirectSave(!directSave)}
          title={
            directSave
              ? 'Direct save is on: web app updates install immediately (rollback in Versions)'
              : 'Direct save is off: web app updates stage a preview for review first'
          }
        >
          <span>Direct save</span>
          <b className="switchRail" />
        </button>
      </div>

      {error && (
        <small role="alert" style={{ color: 'var(--danger, #ff8b8b)' }}>
          {error}
        </small>
      )}

      <div ref={scrollAreaRef} className="stack compact piScrollArea">
        <div className="stack compact piConversation" aria-label="Pi conversation">
          {msgCount === 0 && (
            <div
              className="stack compact"
              style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.05)' }}
            >
              <strong>Pi Agent</strong>
              <span>{piState?.persona || "I'm Pi, your practical workspace assistant. Tell me what you want to do."}</span>
              <small>Runs bash commands, reads and edits host files, builds multi-file web apps, and manages Shared Files &amp; Room Notes.</small>
            </div>
          )}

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
                        {TOOL_LABELS[ev.tool] || ev.tool}
                        {ev.status === 'error' ? ' (failed)' : ''}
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
              {latestJob.label && <small>{latestJob.label}</small>}
              {latestJob.error && latestJob.status === 'failed' && <small role="alert">{latestJob.error}</small>}
            </div>
          )}
        </div>

        {sessionProposals.length > 0 && (
          <div className="stack compact piProposalTray" aria-label="Pending proposals">
            {sessionProposals.map((prop) => {
              const isCreate = prop.kind === 'create';
              return (
                <div key={prop.id} className="stack compact piProposalCard" aria-label={`Proposal for ${prop.title}`}>
                  <div className="stack compact piProposalBody">
                    <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <strong>
                        {prop.status === 'applied'
                          ? `${prop.title} (v${prop.expectedVersion + 1})`
                          : isCreate
                            ? `New web app: ${prop.title}`
                            : `Proposed update: ${prop.title} (v${prop.expectedVersion} → v${prop.expectedVersion + 1})`}
                      </strong>
                      <i />
                      <small>
                        {roomNameOf(prop.room)} · {PROPOSAL_STATUS_LABELS[prop.stale ? 'stale' : prop.status] || prop.status}
                      </small>
                    </div>
                    {prop.summary && <small>{prop.summary}</small>}
                    {prop.files && prop.files.length > 0 && (
                      <small>index.html, {prop.files.map((f) => f.path).join(', ')}</small>
                    )}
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
                    <div className="row piProposalActions" style={{ gap: 8 }}>
                      <button type="button" onClick={() => setPreviewId(previewId === prop.id ? '' : prop.id)}>
                        {previewId === prop.id ? 'Hide preview' : 'Preview'}
                      </button>
                      <button type="button" disabled={busyAction} onClick={() => void discardProposal(prop.id)}>
                        Discard
                      </button>
                      <button
                        type="button"
                        className="primary"
                        style={{ marginLeft: 'auto' }}
                        disabled={busyAction || running}
                        title={running ? 'Wait for the current Pi run to finish before applying' : undefined}
                        onClick={() => void applyProposal(prop.id)}
                      >
                        {isCreate ? 'Install app' : `Apply v${prop.expectedVersion + 1}`}
                      </button>
                    </div>
                  )}
                  {prop.status === 'applied' && onOpenApp && prop.room === activeRoomId && (
                    <div className="row piProposalActions" style={{ gap: 8 }}>
                      <button type="button" onClick={() => setPreviewId(previewId === prop.id ? '' : prop.id)}>
                        {previewId === prop.id ? 'Hide preview' : 'Preview'}
                      </button>
                      <button type="button" className="primary" style={{ marginLeft: 'auto' }} onClick={() => onOpenApp(prop.appId)}>
                        Open app
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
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
              ? createRoom
                ? `Describe the web app to create in ${createRoom.card.name}…`
                : attached
                  ? `Describe what to change in ${attached.title}…`
                  : 'Ask Pi to run a bash command, edit files, build a web app, or answer a question…'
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
