import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { api, usePref, type Connection, type ModelChoice, type PiProposal, type Room, type Tuning } from './api';
import { Btn, Icon, pushEscapeLayer } from './ui';
import { PiCanvas, type PiCanvasItem } from './pi-canvas';
import { PiModelSelect } from './pi-model';
import { RunLog, SessionOptions, SessionSearch, SessionSettings, sessionSnapshot, type PiContext } from './pi-workspace';
import './pi-agent.css';

const workspaceLabel = 'Host shell + all rooms';
const newAppLabel = (room: Room) => 'New HTML app in ' + room.card.name;

export type ToolEvent = { tool: string; status: string; summary?: string; at?: number };

const TOOL_LABELS: Record<string, [active: string, done: string]> = {
  canvas_create: ['Creating a Canvas', 'Created Canvas'],
  canvas_list: ['Listing canvases', 'Listed canvases'],
  canvas_read: ['Reading a Canvas', 'Read Canvas'],
  canvas_edit: ['Editing a Canvas', 'Updated Canvas'],
  bash: ['Running a command', 'Ran bash'],
  read: ['Reading a host file', 'Read host file'],
  write: ['Writing a host file', 'Wrote host file'],
  edit: ['Editing a host file', 'Edited host file'],
  rooms_list: ['Finding rooms and apps', 'Listed rooms & apps'],
  vault_inspect_app: ['Inspecting the app', 'Inspected app'],
  vault_propose_edit: ['Preparing an update', 'Prepared app update'],
  webapp_propose_create: ['Preparing an app', 'Prepared app'],
  webapp_map: ['Listing app files', 'Mapped files'],
  webapp_read_file: ['Reading an app file', 'Read app file'],
  webapp_write_file: ['Writing an app file', 'Wrote app file'],
  webapp_patch_file: ['Editing an app file', 'Patched app file'],
  webapp_delete_file: ['Removing an app file', 'Removed app file'],
  files_list: ['Listing files', 'Listed files'],
  files_read: ['Reading a file', 'Read file'],
  files_write: ['Saving a file', 'Saved file'],
  notes_list: ['Listing notes', 'Listed notes'],
  notes_read: ['Reading a note', 'Read note'],
  notes_write: ['Saving a note', 'Saved note'],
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
  onTask?: (task: PiTask | null) => void;
  refresh: () => Promise<unknown>;
};

export type PiTask = { sessionId: string; jobId: string; session: string; activity: string };

export function PiTaskStrip({ task, open, report }: {
  task: PiTask; open: () => void; report: (e: unknown) => void;
}) {
  const [stopping, setStopping] = useState(false);
  async function stop() {
    if (stopping) return;
    setStopping(true);
    try {
      await api('piStop', { sessionId: task.sessionId, jobId: task.jobId });
    } catch (error) {
      report(error);
      setStopping(false);
    }
  }
  return <div className="piPeek" onPointerDown={e => e.stopPropagation()}>
    <button type="button" onClick={open} aria-label={'Return to Pi · ' + task.session}>
      <Icon name="Brain" size={18} />
      <span><strong>Pi · {task.session}</strong><small>{task.activity}</small></span>
    </button>
    <button type="button" className="stop" disabled={stopping} onClick={stop}
      aria-label={'Stop Pi · ' + task.session}><Icon name="Square" size={13} />Stop Pi</button>
  </div>;
}

// Only show the tool that is actually running, even if a queued instruction
// just arrived. Tool arguments and summaries stay out of this status line.
function piActivity(job: PiJob) {
  const action = job.events.filter(event => event.tool !== 'steer' && event.tool !== 'followUp').at(-1);
  return job.status === 'queued' ? 'Waiting for model' :
    action?.status === 'running' ? TOOL_LABELS[action.tool]?.[0] || 'Running a tool' :
    job.liveText ? 'Writing reply' : 'Preparing reply';
}

function PiProgress({ job, target, stop, disabled, openLog, logButton }: {
  job: PiJob; target: string; stop: () => void; disabled: boolean;
  openLog?: () => void; logButton: Ref<HTMLButtonElement>;
}) {
  const status = piActivity(job);
  const pending = job.events.filter(event => event.status === 'queued').length;
  // Pi polls active jobs. Use that refresh for the timer too.
  const elapsed = Math.max(0, Math.floor((Date.now() - job.createdAt) / 1000));
  const activity = (
    <span className="piProgress" role="status" id="piCurrentRun">
      <span className="row">
        <strong>{status}</strong>
        {pending > 0 && <small>{pending} queued</small>}
        <small aria-hidden="true">{elapsed < 60 ? elapsed + 's' : Math.floor(elapsed / 60) + 'm ' + elapsed % 60 + 's'}</small>
        {openLog && <Icon name="ChevronRight" size={14} />}
      </span>
      <small title={target + ' · ' + job.label}>{target} · {job.label}</small>
    </span>
  );
  return <div className="row piRunStrip">
    {openLog ? (
      <button type="button" className="piLogLink" ref={logButton} onClick={openLog}
        aria-label="Open run log" aria-describedby="piCurrentRun" title="Open run log">{activity}</button>
    ) : activity}
    <button type="button" className="stop" aria-describedby="piCurrentRun" disabled={disabled} onClick={stop}>
      <Icon name="Square" size={13} /> Stop
    </button>
  </div>;
}

export function PiAgent({ rooms, activeRoomId, choices, preferred, connections, profiles, openModels, onOpenApp, onTask, refresh }: Props) {
  const [piState, setPiState] = useState<PiState | null>(null);
  const [sessionId, setSessionId] = usePref('piSession', '');
  const [panel, setPanel] = useState<'' | 'Sessions' | 'Session options' | 'Context & skills' | 'Run log'>('');
  const [expanded, setExpanded] = useState('');
  const [mode, setMode] = useState<'steer' | 'followUp'>('steer');
  const logSessionId = panel === 'Run log' ? sessionId : '';
  const sequence = useRef(0);
  const [selectedModelId, setSelectedModelId] = useState(() => preferred || choices[0]?.id || '');
  const [drafts, setDrafts] = usePref<Record<string, string>>('piDrafts', {});
  const [directSave, setDirectSave] = usePref<boolean>('piDirectSave', true);
  const [targets, setTargets] = usePref<Record<string, string>>('piDraftTargets', {});
  const attachedKey = targets[sessionId] || '';
  const setAttachedKey = (key: string) => setTargets(prev => {
    if (key) return { ...prev, [sessionId]: key };
    const next = { ...prev };
    delete next[sessionId];
    return next;
  });
  const [previewId, setPreviewId] = useState('');
  const [changingSession, setChangingSession] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const alive = useRef(true);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const sessionPicker = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const logButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef(options);
  const panelHead = useRef<HTMLDivElement>(null);
  const lastReveal = useRef('');

  const webAppChoices = useMemo(() => {
    const list: { key: string; room: string; label: string; appId: string; title: string; version: number }[] = [];
    for (const r of rooms) {
      for (const app of r.vaultApps || []) {
        if (app.webApp) continue;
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

  const unavailable = !!attachedKey && !attached && !createRoom;
  const targetLabel = unavailable ? 'Unavailable · Choose again' :
    attached?.label ?? (createRoom ? newAppLabel(createRoom) : workspaceLabel);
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
  function closePanel() {
    setPanel('');
    const opener = panel === 'Sessions' ? sessionPicker : returnTo.current;
    requestAnimationFrame(() => (opener.current || options.current)?.focus({ preventScroll: true }));
  }
  useEffect(() => {
    if (panel) return pushEscapeLayer(closePanel);
    if (expanded) return pushEscapeLayer(() => setExpanded(''));
  }, [panel, expanded]);
  useLayoutEffect(() => {
    if (panel && panel !== 'Sessions') panelHead.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [panel]);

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
  // Publish only changes to the visible session. The app already polls this job.
  const taskId = running ? latestJob.id : '';
  const activity = running ? piActivity(latestJob) : '';
  useLayoutEffect(() => {
    if (!onTask || !taskId || !activeSession) return;
    onTask({jobId: taskId, sessionId: activeSession.id, session: activeSession.title, activity});
    return () => onTask(null);
  }, [onTask, taskId, activeSession?.id, activeSession?.title, activity]);
  const showComposer = !panel || running || panel === 'Run log';
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    const size = () => {
      field.style.height = '';
      if (draft) field.style.height = field.scrollHeight + 'px';
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(field.parentElement!);
    return () => observer.disconnect();
  }, [draft, showComposer, running]);

  function startTask(prompt: string, key = '') {
    if (draft || running || busyAction || !activeSession) return;
    setAttachedKey(key);
    setDraft(prompt);
    input.current?.focus();
  }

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

  // Keep following the active reply as the keyboard or steering controls
  // resize the transcript. Leave readers browsing older messages in place.
  useLayoutEffect(() => {
    const el = scrollAreaRef.current;
    const progress = el?.querySelector<HTMLElement>('.piStreaming');
    if (!running || !el || !progress || panel || expanded) return;
    const bottom = () => progress.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
    let width = el.clientWidth;
    let height = el.clientHeight;
    let extent = el.scrollHeight;
    let following = true;
    const track = () => {
      // Some browsers clamp scrollTop before delivering a resize.
      if (width !== el.clientWidth || height !== el.clientHeight || extent !== el.scrollHeight) return;
      const end = bottom();
      following = end > 0 && end <= height + 24;
    };
    const observer = new ResizeObserver(() => {
      width = el.clientWidth;
      height = el.clientHeight;
      extent = el.scrollHeight;
      if (following && height) el.scrollTop += bottom() - height + 8;
    });
    el.addEventListener('scroll', track);
    observer.observe(el);
    observer.observe(progress);
    return () => {
      el.removeEventListener('scroll', track);
      observer.disconnect();
    };
  }, [running, latestJob?.id, panel, expanded]);

  function selectSession(id: string) {
    if (panel === 'Sessions') {
      closePanel();
      if (id === activeSession?.id) return;
    }
    setSessionId(id);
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
    if (!running && (!choice || !connUrl || unavailable)) return;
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
  const canSteer = running && latestJob.canSteer;
  const appOptions = webAppChoices.map(v => <option key={v.key} value={v.key}>{v.label}</option>);
  const saveMode = directSave ? 'Direct save' : 'Review first';
  const runTarget = running && latestJob.targetRoom && latestJob.targetVersion != null
    ? latestJob.targetAppId
      ? webAppChoices.find(v => v.appId === latestJob.targetAppId)?.label || 'Pinned app'
      : 'New HTML app in ' + roomNameOf(latestJob.targetRoom)
    : workspaceLabel;
  return (
    <section className="stack piAgentRoot" aria-label="Pi Agent">
      <div className="row piSessionBar" hidden={!!panel}>
        <button type="button" className="piSessionPick" ref={sessionPicker} value={activeSession?.id || ''}
          disabled={!activeSession || changingSession} onClick={() => setPanel('Sessions')}
          title="Switch or search sessions" aria-label={'Switch session · ' + (activeSession?.title || 'Pi')}>
          <span>{activeSession?.title || (loadError ? 'Sessions unavailable' : 'Loading sessions…')}</span>
          <Icon name="ChevronDown" size={14} />
        </button>
        <button type="button" aria-label="New session" title="New session" className="piNewSession"
          disabled={busyAction || !piState} onClick={() => void newSession()}>
          <Icon name="Plus" size={18} /><span>New</span>
        </button>
        <button type="button" className="piMore" ref={options} disabled={!activeSession || changingSession}
          title="Session options" aria-label="Session options" onClick={() => { returnTo.current = options; setPanel('Session options'); }}>
          <Icon name="Ellipsis" size={18} />
        </button>
      </div>

      {(error || loadError) && <small role="alert">{error || loadError}</small>}

      {panel && activeSession && piState && <>
        <div className="row piPanelHead" ref={panelHead}>
          <strong>{panel}</strong><i />
          <Btn icon="X" label="Back to Pi conversation" run={closePanel} />
        </div>
        <div className="stack piPanel" key={panel + activeSession.id}>
          {panel === 'Sessions' && <SessionSearch sessions={piState.sessions} current={activeSession.id} select={selectSession} />}
          {panel === 'Session options' && <SessionOptions open={setPanel} directSave={directSave} setDirectSave={setDirectSave} />}
          {panel === 'Context & skills' && (
            <SessionSettings session={activeSession} running={running}
              fork={() => void newSession(true)} saved={async () => { await loadState(); closePanel(); }} />
          )}
          {panel === 'Run log' && <RunLog jobs={piState.runLog.filter(j => j.sessionId === activeSession.id)} />}
        </div>
      </>}

      <div ref={scrollAreaRef} className={'stack compact piScrollArea' + (hasExpanded ? ' piZoom' : '')} hidden={!!panel}>
        <div className="stack compact piConversation" aria-label="Pi conversation">
          {activeSession && !msgCount && !latestJob && !attachedKey && !draft && (
            <div className="piStart" role="group" aria-label="Start a task">
              <strong>Start a task</strong>
              <div className="piStarters">
                {orderedRooms[0] && <button type="button"
                  onClick={() => startTask('Build an HTML app that ', 'create:' + orderedRooms[0].id)}>
                  <Icon name="Plus" /> New room app
                </button>}
                {!!appOptions.length && <span className="piEditPicker">
                  <Icon name="Pencil" /> Edit room app
                  <select aria-label="Edit room app" value="" onChange={e => startTask('Update this app to ', e.target.value)}>
                    <option disabled value="">Choose an app</option>
                    {appOptions}
                  </select>
                </span>}
                {!piState?.canvasPaused && <button type="button" onClick={() => startTask('Make an interactive Canvas for ')}>
                  <Icon name="PanelsTopLeft" /> Make a Canvas
                </button>}
                <button type="button" onClick={() => startTask('Check free disk space on the host and summarize the results.')}>
                  <Icon name="Terminal" /> Check storage
                </button>
              </div>
              <small>Host shell lets Pi run commands and edit files on the computer running Bloom.</small>
            </div>
          )}

          {(activeSession?.messages || []).map((m) => (
            <div key={m.id} className={'stack compact piTurn ' + m.role} aria-label={m.role === 'user' ? 'You' : 'Pi'}>
              <div className="piLiveText">{showMessage(m)}</div>
              {m.toolEvents && m.toolEvents.length > 0 && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {m.toolEvents
                    .filter((ev) => ev.status !== 'running')
                    .map((ev, idx) => (
                      <small key={idx}>
                        {TOOL_LABELS[ev.tool]?.[1] || ev.tool}
                        {ev.status === 'error' ? ' (failed)' : ev.tool.startsWith('canvas_') && ev.summary ? ' · ' + ev.summary : ''}
                      </small>
                    ))}
                </div>
              )}
            </div>
          ))}

          {running && <div className="piStreaming piLiveText">{latestJob.liveText}</div>}
          {latestJob && ['interrupted', 'failed', 'cancelled'].includes(latestJob.status) && (
            <div className="stack compact piProgress" role="status">
              <strong>
                {latestJob.status === 'interrupted' ? 'Interrupted by restart' :
                  latestJob.status === 'cancelled' ? 'Stopped' : 'Run failed'}
              </strong>
              {latestJob.label && <small>{latestJob.label}</small>}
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
                            ? `New HTML app: ${prop.title}`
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

      {showComposer && <div className="piInput">
        <div className={'row piComposer' + (canSteer && draft ? ' piSteering' : '')}>
          <textarea ref={input} rows={1} aria-label="Message Pi Agent"
            placeholder={canSteer ? 'Steer or follow up…' : createRoom ? 'Describe your app…' :
              attached ? 'Describe a change…' : 'Message Pi…'}
            value={draft} disabled={!activeSession || changingSession || (running && !canSteer)}
            maxLength={12000} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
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
          {!running && (
            <button type="button" className="primary bSend" aria-label="Send" title="Send"
              disabled={busyAction || !draft.trim() || !choice || !connUrl || unavailable} onClick={() => void sendPrompt()}>
              <Icon name="Send" size={18} />
            </button>
          )}
        </div>
        {running ? <PiProgress job={latestJob} target={runTarget} logButton={logButton}
          openLog={panel ? undefined : () => { returnTo.current = logButton; setPanel('Run log'); }}
          disabled={busyAction} stop={() => void stopRun()} /> : (
          <div className="row piInputMeta">
            {choices.length > 0
              ? <PiModelSelect choices={choices} value={choice?.id || ''} change={setSelectedModelId} />
              : <button type="button" className="piSetUpModel" onClick={openModels}>Set up model <Icon name="ChevronRight" size={14} /></button>}
            <span className="piTarget">
              <span className="piTargetDisplay" aria-hidden="true">
                <span className="piTargetText">{targetLabel}</span>
                <Icon name="ChevronDown" size={14} />
              </span>
              <select aria-label="Target HTML app or room" title={targetLabel}
                value={attachedKey} onChange={e => setAttachedKey(e.target.value)}>
                {unavailable && <option value={attachedKey} disabled>{targetLabel}</option>}
                <option value="">{workspaceLabel}</option>
                <optgroup label="Create a new HTML app">
                  {orderedRooms.map(r => (
                    <option key={r.id} value={'create:' + r.id}>{newAppLabel(r)}</option>
                  ))}
                </optgroup>
                {!!appOptions.length && <optgroup label="Edit an installed HTML app">{appOptions}</optgroup>}
              </select>
            </span>
            <button type="button" className="piSaveMode" ref={saveButton} disabled={!activeSession || changingSession}
              title="Change how Pi saves HTML app edits" aria-label={'HTML app edits · ' + saveMode}
              onClick={() => { returnTo.current = saveButton; setPanel('Session options'); }}>
              <span>App edits<Icon name="ChevronRight" size={14} /></span><span>{saveMode}</span>
            </button>
          </div>
        )}
      </div>}
    </section>
  );
}
