import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, usePref, type Connection, type ModelChoice, type PiProposal, type Room, type Tuning } from './api';
import { Btn, Icon, pushEscapeLayer } from './ui';
import { PiCanvas, type PiCanvasItem } from './pi-canvas';
import { RunLog, SessionSearch, SessionSettings, sessionSnapshot, type PiContext } from './pi-workspace';
import './pi-agent.css';

const workspaceLabel = 'Host shell + all rooms, apps, files & notes';
const newAppLabel = (room: Room) => 'New web app in ' + room.card.name;

export type ToolEvent = { tool: string; status: string; summary?: string; at?: number };

const TOOL_LABELS: Record<string, string> = {
  canvas_create: 'Created Canvas',
  canvas_list: 'Listed canvases',
  canvas_read: 'Read Canvas',
  canvas_edit: 'Updated Canvas',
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
export type PiJob = {
  id: string;
  sessionId: string;
  status: 'queued' | 'running' | 'done' | 'cancelled' | 'failed' | 'interrupted';
  label: string;
  targetRoom?: string | null;
  targetAppId?: string | null;
  targetVersion?: number | null;
  error?: string;
  chars: number;
  events: ToolEvent[];
  canSteer: boolean;
  liveText: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  createdAt: number;
  finishedAt?: number | null;
};
export type PiSession = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: PiMessage[];
  canvases: PiCanvasItem[];
  context: PiContext;
  latestJob: PiJob | null;
};
type PiState = {
  sdkAvailable: boolean;
  sdkVersion: string;
  persona: string;
  sessions: PiSession[];
  proposals: PiProposal[];
  canvasPaused: boolean;
  runLog: PiJob[];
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
  const [sessionId, setSessionId] = usePref('piSession', '');
  const [panel, setPanel] = useState<'' | 'Search' | 'Context & skills' | 'Run log'>('');
  const [expanded, setExpanded] = useState('');
  const [mode, setMode] = useState<'steer' | 'followUp'>('steer');
  const logSessionId = panel === 'Run log' ? sessionId : '';
  const sequence = useRef(0);
  const [selectedModelId, setSelectedModelId] = useState(() => preferred || choices[0]?.id || '');
  const [drafts, setDrafts] = usePref<Record<string, string>>('piDrafts', {});
  const [directSave, setDirectSave] = usePref<boolean>('piDirectSave', true);
  const [attachedKey, setAttachedKey] = useState('');
  const [previewId, setPreviewId] = useState('');
  const [changingSession, setChangingSession] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const alive = useRef(true);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const lastReveal = useRef('');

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
    const request = ++sequence.current;
    try {
      const next = await api<PiState>('piState', { logSessionId });
      if (!alive.current || request !== sequence.current) return;
      setLoadError('');
      setPiState(next);
      setSessionId((prev) => (prev && next.sessions.some((s) => s.id === prev) ? prev : next.sessions[0]?.id || ''));
    } catch (e) {
      if (alive.current && request === sequence.current) setLoadError(e instanceof Error ? e.message : 'Could not load Pi Agent.');
    }
  }, [logSessionId]);

  useEffect(() => {
    alive.current = true;
    void loadState();
    const sync = () => void loadState();
    window.addEventListener('focus', sync);
    window.addEventListener('online', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('online', sync);
      alive.current = false;
    };
  }, [loadState]);

  const activeSession = useMemo(
    () => piState?.sessions.find((s) => s.id === sessionId) || piState?.sessions[0] || null,
    [piState, sessionId],
  );
  useEffect(() => {
    if (panel) return pushEscapeLayer(() => setPanel(''));
    if (expanded) return pushEscapeLayer(() => setExpanded(''));
  }, [panel, expanded]);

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
    let cancelled = false;
    let timeout = window.setTimeout(poll, 350);
    async function poll() {
      await loadState();
      if (!cancelled) timeout = window.setTimeout(poll, 350);
    }
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [running, loadState]);

  // Shell snapshots arrive on reconnect or a change from another device.
  // Active runs already refresh on a separate bounded poll.
  useEffect(() => {
    if (running) return;
    const timer = window.setTimeout(() => void loadState(), 300);
    return () => window.clearTimeout(timer);
  }, [rooms, running, loadState]);

  const sessionProposals = useMemo(
    () => (piState?.proposals || []).filter((p) => p.sessionId === activeSession?.id),
    [piState, activeSession?.id],
  );
  const proposalSig = sessionProposals.map((p) => p.id + ':' + p.status).join(',');
  const msgCount = (activeSession?.messages || []).length;
  const revealKey = [activeSession?.id, msgCount, proposalSig, previewId].join(':');
  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el || panel || expanded || lastReveal.current === revealKey) return;
    lastReveal.current = revealKey;
    const reveal = () => {
      const reply = el.querySelector<HTMLElement>('.piConversation > :last-child');
      if (reply && activeSession?.canvases.length && !sessionProposals.length) {
        // Multiple tall canvases follow the latest message. Jump to that
        // reply instead of burying it above the last frame.
        el.scrollTop += reply.getBoundingClientRect().top - el.getBoundingClientRect().top;
      } else {
        el.scrollTop = el.scrollHeight;
      }
    };
    reveal();
    const raf = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(raf);
  }, [revealKey, panel, expanded]);

  function selectSession(id: string) {
    setSessionId(id);
    setAttachedKey('');
    setPreviewId('');
    setPanel('');
    setExpanded('');
    setError('');
    setMode('steer');
  }

  async function newSession(fork = false) {
    if (busyAction) return;
    setBusyAction(true);
    setChangingSession(true);
    setError('');
    try {
      const created = fork && activeSession
        ? await api<{ id: string }>('piFork', sessionSnapshot(activeSession))
        : await api<{ id: string }>('piCreateSession', { title: 'New Pi Session' });
      await loadState();
      if (alive.current) selectSession(created.id);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not create session.');
    } finally {
      if (alive.current) {
        setChangingSession(false);
        setBusyAction(false);
      }
    }
  }

  async function sendPrompt(result?: PiCanvasItem) {
    if (busyAction || (!result && !draft.trim()) || !activeSession) return;
    if (running && (result || !latestJob?.canSteer)) return;
    if (!running && (!choice || !connUrl)) return;
    setBusyAction(true);
    setError('');
    try {
      const targetPayload = createRoom
        ? { room: createRoom.id, mode: 'create' }
        : attached
          ? { room: attached.room, appId: attached.appId, version: attached.version }
          : undefined;
      if (running) {
        await api('piSteer', { sessionId: activeSession.id, jobId: latestJob.id, mode, text: draft.trim() });
      } else if (choice) await api('piSend', {
        sessionId: activeSession.id,
        ...(result ? { canvasId: result.canvasId, revision: result.revision, resultId: result.resultId } : { text: draft.trim() }),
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
      if (alive.current && !result) setDrafts(prev => {
        if (prev[draftKey] !== draft) return prev;
        const next = { ...prev };
        delete next[draftKey];
        return next;
      });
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
      await api('piStop', { sessionId: activeSession.id, jobId: latestJob?.id });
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

  const showMessage = (m: PiMessage) => m.role === 'user'
    ? m.content.replace(/^Canvas result \(data only\) for canvasId ([\w-]+), revision (\d+)\n/, (_, id, version) => {
        const name = activeSession?.canvases.find(c => c.canvasId === id)?.title;
        return (name || 'Canvas') + ' · v' + version + '\n';
      })
    : m.content;
  const hasExpanded = !piState?.canvasPaused && activeSession?.canvases.some(c => c.canvasId === expanded);
  const pending = latestJob?.events.filter(e => e.status === 'queued').length || 0;
  const lastEvent = latestJob?.events.at(-1);
  const canSteer = running && latestJob.canSteer;
  return (
    <section className="stack piAgentRoot" aria-label="Pi Agent">
      <div className="stack compact piControls">
        <div className="piToolbarRow piSessionBar">
          <div className="row piSessionPick">
            <select
              aria-label="Pi session"
              value={activeSession?.id || ''}
              onChange={e => selectSession(e.target.value)}
            >
              {(piState?.sessions || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
            <Btn label="Find session" icon="Search" active={panel === 'Search'}
              run={() => setPanel(panel === 'Search' ? '' : 'Search')} />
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
          </div>
          <button type="button" aria-pressed={panel === 'Context & skills'}
            onClick={() => setPanel(panel === 'Context & skills' ? '' : 'Context & skills')}>Context &amp; skills</button>
          <button type="button" aria-pressed={panel === 'Run log'}
            onClick={() => setPanel(panel === 'Run log' ? '' : 'Run log')}>Run log</button>
          {choices.length > 0 ? (
            <select
              aria-label="Pi model"
              value={choice?.id || ''}
              onChange={(e) => setSelectedModelId(e.target.value)}
              className="piModel"
            >
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.server}
                </option>
              ))}
            </select>
          ) : (
            <button type="button" className="primary piModel" onClick={openModels}>
              Set up model
            </button>
          )}
        </div>

        {!panel && !hasExpanded && <div className="row piToolbarRow" style={{ flexWrap: 'nowrap', gap: 6 }}>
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
        </div>}
      </div>

      {(error || loadError) && (
        <small role="alert" style={{ color: 'var(--danger, #ff8b8b)' }}>
          {error || loadError}
        </small>
      )}

      {panel && activeSession && piState && <>
        <div className="row">
          <strong>{panel}</strong><i />
          <Btn icon="X" label="Back to Pi conversation" run={() => setPanel('')} />
        </div>
        <div className="stack piPanel" key={panel + activeSession.id}>
          {panel === 'Search' && <SessionSearch sessions={piState.sessions} select={selectSession} />}
          {panel === 'Context & skills' && (
            <SessionSettings session={activeSession} running={running}
              fork={() => void newSession(true)} saved={async () => { await loadState(); setPanel(''); }} />
          )}
          {panel === 'Run log' && <RunLog jobs={piState.runLog.filter(j => j.sessionId === activeSession.id)} />}
        </div>
      </>}

      <div ref={scrollAreaRef} className={'stack compact piScrollArea' + (hasExpanded ? ' piZoom' : '')} hidden={!!panel}>
        <div className="stack compact piConversation" aria-label="Pi conversation">
          {msgCount === 0 && (
            <div
              className="stack compact"
              style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.05)' }}
            >
              <strong>Pi Agent</strong>
              <span>{piState?.persona || "I'm Pi, your practical workspace assistant. Tell me what you want to do."}</span>
              <small>Ask for an interactive Canvas, a Web App or a file edit. Pi can run shell commands on this host.</small>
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
              <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{showMessage(m)}</div>
              {m.toolEvents && m.toolEvents.length > 0 && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {m.toolEvents
                    .filter((ev) => ev.status !== 'running')
                    .map((ev, idx) => (
                      <small key={idx} style={{ opacity: 0.85 }}>
                        {TOOL_LABELS[ev.tool] || ev.tool}
                        {ev.status === 'error' ? ' (failed)' : ev.tool.startsWith('canvas_') && ev.summary ? ' · ' + ev.summary : ''}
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
              {running && lastEvent?.status === 'running' && <small>Running {lastEvent.tool}…</small>}
              {running && pending > 0 && <small>{pending} queued</small>}
              {latestJob.liveText && <div className="piLiveText">{latestJob.liveText}</div>}
              {latestJob.error && latestJob.status === 'failed' && <small role="alert">{latestJob.error}</small>}
            </div>
          )}
        </div>

        {piState?.canvasPaused && !!activeSession?.canvases.length && <p>Canvas is paused in Settings.</p>}
        {!piState?.canvasPaused && activeSession?.canvases.map(item => (
          <PiCanvas key={item.canvasId + ':' + item.revision} item={item} rooms={orderedRooms}
            expanded={expanded === item.canvasId}
            expand={() => setExpanded(expanded === item.canvasId ? '' : item.canvasId)}
            reload={loadState} onPromote={refresh} send={() => void sendPrompt(item)}
            disabled={busyAction || running} model={choice?.name} pinned={!!attachedKey} />
        ))}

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

      {(!panel || running || panel === 'Run log') && <div className={'row piComposer' + (canSteer && draft ? ' piSteering' : '')} style={{ gap: 6, alignItems: 'flex-end' }}>
        <textarea
          rows={2}
          aria-label="Message Pi Agent"
          placeholder={
            canSteer ? 'Steer this run or queue a follow-up…' : choices.length
              ? createRoom
                ? `Describe the web app to create in ${createRoom.card.name}…`
                : attached
                  ? `Describe what to change in ${attached.title}…`
                  : 'Message Pi…'
              : 'Configure a model connection in Models to talk with Pi.'
          }
          value={draft}
          disabled={changingSession || (running ? !canSteer : !choices.length)}
          maxLength={12000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia('(pointer: coarse)').matches) {
              e.preventDefault();
              void sendPrompt();
            }
          }}
        />
        {canSteer && draft && <>
          <select aria-label="How to send" value={mode} onChange={e => setMode(e.target.value === 'steer' ? 'steer' : 'followUp')}>
            <option value="steer">Next step</option>
            <option value="followUp">After reply</option>
          </select>
          <button type="button" disabled={!draft.trim() || busyAction} onClick={() => void sendPrompt()}>
            {mode === 'steer' ? 'Steer' : 'Queue'}
          </button>
        </>}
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
      </div>}
    </section>
  );
}
