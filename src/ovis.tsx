import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePref } from './api';
import { prose } from './prose';
import { Btn, Icon } from './ui';

type OvisWorkspace = {
  id: string;
  label: string;
  number: number;
  focused: boolean;
  activeTab: string | null;
  agentStatus: string;
  paneCount: number;
  tabCount: number;
};
type OvisTab = {
  id: string;
  workspaceId: string;
  label: string;
  number: number;
  agentStatus: string;
};
type OvisPane = {
  id: string;
  workspaceId: string;
  tabId: string;
  agent: string | null;
  status: string;
  cwd: string;
  title: string;
  label: string | null;
  focused: boolean;
  revision: number | null;
  scroll: { offset: number; max: number; rows: number } | null;
  backgroundTasks: number;
  plan: { done: number; total: number; current: string | null } | null;
};
type OvisSession = { workspaces: OvisWorkspace[]; tabs: OvisTab[]; panes: OvisPane[] };
type OvisMachine = {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  state: string;
  error: string | null;
  workspaces: number;
  focusedWorkspace: string | null;
};
type ConversationPart =
  | { kind: 'text'; text: string; phase?: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool';
      name: string;
      summary?: string;
      input?: string;
      output?: string;
      error?: boolean;
      state?: string;
    }
  | { kind: 'image'; media_type: string; ref: string }
  | { kind: 'compact'; text: string }
  | { kind: 'notice'; text: string; source?: string }
  | { kind: 'shell'; command: string; stdout?: string; stderr?: string }
  | { kind: 'task_result';
      tasks: { id: string; title: string; status: string; result?: string }[];
    }
  | { kind: 'skill'; skill: { name: string; status: string } };
type ConversationTurn = { role: 'user' | 'assistant'; ts: string | null; parts: ConversationPart[] };
type Conversation = {
  source: string;
  turns: ConversationTurn[];
  activity?: string;
  screen?: boolean;
  metadata?: {
    model: string | null;
    reasoning_effort: string | null;
    context?: { used: number; window: number | null };
  };
};
type PromptOption = { label: string; description: string | null };
type OvisPrompt = {
  id: string;
  agent: string;
  kind: string;
  title: string;
  question: string;
  body: string | null;
  options: PromptOption[];
  multi_select: boolean;
  custom_option_index: number | null;
  steps?: { label: string; answered: boolean; current: boolean }[];
  answers?: { question: string | null; answer: string | null }[];
  queued?: string;
};
type PromptState = {
  prompt: OvisPrompt | null;
  suggestion?: string | null;
  restored?: string | null;
};

async function readError(res: Response) {
  try {
    const body = await res.json();
    if (typeof body?.error === 'string') return body.error;
    if (body?.error?.message) return String(body.error.message);
  } catch {}
  return res.statusText || `Request failed (${res.status})`;
}

async function getJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) throw Error(await readError(res));
  return (await res.json()) as T;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bloom': '1' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error(await readError(res));
  return (await res.json()) as T;
}

function pathFolder(path: string) {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed.split(/[\\/]/).pop() || path || 'folder';
}

function paneName(pane: OvisPane) {
  if (pane.label) return pane.label;
  const title = (pane.title || '').trim();
  const folder = pane.cwd ? pathFolder(pane.cwd) : '';
  if (!pane.agent) return folder || title || pane.id;
  const match = title.match(/(?:^|[\s:])(\/[^\s]+)$/);
  if (match) return pathFolder(match[1]);
  return title || folder || pane.id;
}

function OvisPages({
  labels,
  active,
  onActive,
  trackRef,
  actions,
  children,
}: {
  labels: string[];
  active: number;
  onActive: (index: number) => void;
  trackRef: { current: HTMLDivElement | null };
  actions?: ReactNode;
  children: ReactNode[];
}) {
  const activeRef = useRef(active);
  activeRef.current = active;
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        if (width) el.scrollLeft = activeRef.current * width;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="pages ovisPages">
      <div className="pageNames" role="group" aria-label="Ovis sections">
        {labels.map((name, index) => (
          <button
            type="button"
            key={name}
            aria-pressed={active === index}
            onClick={() => {
              const el = trackRef.current;
              if (!el) return;
              el.scrollTo({
                left: el.clientWidth * index,
                behavior:
                  el.closest('[data-reduced=true]') ||
                  matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
              });
              onActive(index);
            }}
          >
            {name}
          </button>
        ))}
        {actions && <div className="ovisTopActions">{actions}</div>}
      </div>
      <div
        className="pageTrack"
        ref={trackRef}
        onScroll={({ currentTarget: el }) => {
          if (!el.clientWidth) return;
          const next = Math.round(el.scrollLeft / el.clientWidth);
          if (next !== active) onActive(next);
        }}
      >
        {children.map((child, index) => (
          <section
            key={labels[index]}
            className="page"
            aria-label={labels[index]}
            inert={active !== index}
          >
            {child}
          </section>
        ))}
      </div>
    </div>
  );
}

function PartView({
  part,
  paneId,
  machineId,
}: {
  part: ConversationPart;
  paneId: string;
  machineId: string;
}) {
  if (part.kind === 'text')
    return (
      <div className="ovisText prose">
        {prose(String(part.text ?? ''), { allowHtmlCode: true })}
      </div>
    );
  if (part.kind === 'thinking')
    return (
      <details className="ovisPart">
        <summary>Thinking</summary>
        <pre>{String(part.text ?? '')}</pre>
      </details>
    );
  if (part.kind === 'tool') {
    const summary = [part.name, part.summary, part.error ? 'error' : part.state]
      .filter(Boolean)
      .join(' · ');
    return (
      <details className="ovisPart">
        <summary>{summary || 'Tool call'}</summary>
        {part.input ? <pre>{String(part.input)}</pre> : null}
        {part.output ? <pre>{String(part.output)}</pre> : null}
      </details>
    );
  }
  if (part.kind === 'image')
    return (
      <img
        className="ovisImage"
        alt="Conversation image"
        src={
          '/api/ovis/image?pane_id=' +
          encodeURIComponent(paneId) +
          '&machine_id=' +
          encodeURIComponent(machineId) +
          '&ref=' +
          encodeURIComponent(String(part.ref ?? ''))
        }
      />
    );
  if (part.kind === 'compact')
    return <div className="ovisNotice">Compacted: {String(part.text ?? '')}</div>;
  if (part.kind === 'notice')
    return <div className="ovisNotice">{String(part.text ?? '')}</div>;
  if (part.kind === 'shell')
    return (
      <details className="ovisPart">
        <summary>$ {String(part.command ?? '')}</summary>
        <pre>{`${part.stdout ?? ''}${part.stderr ?? ''}`}</pre>
      </details>
    );
  if (part.kind === 'task_result') {
    const tasks = Array.isArray(part.tasks) ? part.tasks : [];
    return (
      <div className="ovisNotice">
        {tasks.map((task) => (
          <div key={task.id}>
            {task.title || task.id} · {task.status}
            {task.result ? ` — ${task.result}` : ''}
          </div>
        ))}
      </div>
    );
  }
  if (part.kind === 'skill') {
    const skill = part.skill;
    return (
      <div className="ovisNotice">
        Skill {skill?.name || 'unknown'} · {skill?.status || ''}
      </div>
    );
  }
  return null;
}

export function Ovis() {
  const [session, setSession] = useState<OvisSession>();
  const [sessionError, setSessionError] = useState('');
  const [machines, setMachines] = useState<OvisMachine[]>([]);
  const [page, setPage] = useState(1);
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState('');
  const [renameLabel, setRenameLabel] = useState('');
  const [closingId, setClosingId] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newCwd, setNewCwd] = useState('');
  const [machineId, setMachineId] = usePref('ovisMachine', 'local');
  const [paneByMachine, setPaneByMachine] = usePref<Record<string, string>>('ovisPanes', {});
  const paneId = paneByMachine[machineId] || '';
  const setPaneId = useCallback(
    (id: string) => setPaneByMachine((current) => ({ ...current, [machineId]: id })),
    [machineId, setPaneByMachine],
  );
  const [mode, setMode] = useState<'chat' | 'terminal'>('chat');
  const [conversation, setConversation] = useState<Conversation>();
  const [promptState, setPromptState] = useState<PromptState>();
  const [read, setRead] = useState('');
  const [draft, setDraft] = useState('');
  const [customAnswer, setCustomAnswer] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const etag = useRef('');
  const tickRef = useRef<(fresh?: boolean) => void>(() => {});
  const chatRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<HTMLPreElement>(null);
  const chatStick = useRef(true);
  const termStick = useRef(true);
  const trackRef = useRef<HTMLDivElement>(null);
  const expandedInit = useRef(false);
  const pendingPane = useRef('');
  const pane = session?.panes.find((item) => item.id === paneId);
  const tab = session?.tabs.find((item) => item.id === pane?.tabId);
  const workspace = session?.workspaces.find((item) => item.id === pane?.workspaceId);
  const selectedMachine = machines.find((item) => item.id === machineId);

  const selectMachine = (id: string) => {
    if (id === machineId) return;
    setMachineId(id);
    setSession(undefined);
    setSessionError('');
    setConversation(undefined);
    setPromptState(undefined);
    setRead('');
    setNotice('');
    setMode('chat');
    setExpandedWorkspaces([]);
    expandedInit.current = false;
    pendingPane.current = '';
    etag.current = '';
  };

  const goPage = (index: number) => {
    setPage(index);
    const el = trackRef.current;
    if (!el) return;
    el.scrollTo({
      left: el.clientWidth * index,
      behavior:
        el.closest('[data-reduced=true]') || matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
    });
  };

  const selectPane = (id: string) => {
    setPaneId(id);
    setNotice('');
    goPage(1);
  };

  const openWorkspace = (item: OvisWorkspace) => {
    const candidates = (session?.panes || []).filter(
      (candidate) => candidate.workspaceId === item.id,
    );
    const target =
      candidates.find((candidate) => candidate.focused) ||
      candidates.find((candidate) => candidate.tabId === item.activeTab) ||
      candidates[0];
    if (target) selectPane(target.id);
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await getJson<OvisSession>(
          '/api/ovis/session?machine_id=' + encodeURIComponent(machineId),
        );
        if (!active) return;
        setSession(data);
        setSessionError('');
      } catch (error) {
        if (active) setSessionError((error as Error).message);
      }
    };
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refresh, machineId]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await getJson<{ machines: OvisMachine[] }>('/api/ovis/machines');
        if (active) setMachines(data.machines || []);
      } catch {}
    };
    void load();
    const timer = setInterval(load, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!session || expandedInit.current) return;
    const id =
      pane?.workspaceId ||
      session.workspaces.find((item) => item.focused)?.id ||
      session.workspaces[0]?.id;
    if (id) {
      setExpandedWorkspaces([id]);
      expandedInit.current = true;
    }
  }, [session, pane?.workspaceId, machineId]);

  useEffect(() => {
    if (!session) return;
    if (paneId && session.panes.some((item) => item.id === paneId)) {
      if (pendingPane.current === paneId) pendingPane.current = '';
      return;
    }
    if (paneId && pendingPane.current === paneId) return;
    const next =
      session.panes.find((item) => item.focused) ||
      session.panes.find((item) => item.agent) ||
      session.panes[0];
    if (next) setPaneId(next.id);
  }, [session, paneId, setPaneId]);

  useEffect(() => {
    setPicked([]);
    setCustomAnswer('');
  }, [promptState?.prompt?.id]);

  useEffect(() => {
    if (!paneId) return;
    let active = true;
    let running = false;
    etag.current = '';
    setConversation(undefined);
    setPromptState(undefined);
    setRead('');
    setNotice('');
    setMode('chat');
    chatStick.current = true;
    termStick.current = true;
    const tick = async (fresh = false) => {
      if (running) return;
      running = true;
      try {
        const headers: Record<string, string> = {};
        if (!fresh && etag.current) headers['if-none-match'] = etag.current;
        const res = await fetch(
          '/api/ovis/conversation?pane_id=' +
            encodeURIComponent(paneId) +
            '&machine_id=' +
            encodeURIComponent(machineId),
          { headers, cache: 'no-store' },
        );
        if (res.status !== 304) {
          if (!res.ok) throw Error(await readError(res));
          const data = (await res.json()) as Conversation;
          if (!active) return;
          setConversation(data);
          etag.current = res.headers.get('etag') || '';
        }
        const prompt = await getJson<PromptState>(
          '/api/ovis/prompt?pane_id=' +
            encodeURIComponent(paneId) +
            '&machine_id=' +
            encodeURIComponent(machineId),
        );
        if (!active) return;
        setPromptState(prompt);
        const terminal = await getJson<{ text?: string }>(
          '/api/ovis/read?pane_id=' +
            encodeURIComponent(paneId) +
            '&lines=200&machine_id=' +
            encodeURIComponent(machineId),
        );
        if (!active) return;
        setRead(terminal.text || '');
      } catch (error) {
        if (active) setNotice((error as Error).message);
      } finally {
        running = false;
      }
    };
    tickRef.current = (fresh) => void tick(fresh);
    void tick(true);
    const timer = setInterval(() => void tick(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
      tickRef.current = () => {};
    };
  }, [paneId, machineId]);

  const structured = conversation !== undefined && conversation.source !== 'scrollback';
  const showTerminal = !pane?.agent || mode === 'terminal' || !structured;
  const chatPanes = (session?.panes || []).filter((item) => item.agent);

  useLayoutEffect(() => {
    const element = chatRef.current;
    if (element && chatStick.current) element.scrollTop = element.scrollHeight;
  }, [conversation, showTerminal]);

  useLayoutEffect(() => {
    const element = termRef.current;
    if (element && termStick.current) element.scrollTop = element.scrollHeight;
  }, [read, showTerminal, paneId]);

  const send = async () => {
    if (!pane || !draft.trim() || busy) return;
    setBusy(true);
    setNotice('');
    try {
      if (showTerminal)
        await postJson('/api/ovis/input', {
          pane_id: pane.id,
          text: draft,
          enter: true,
          machine_id: machineId,
        });
      else
        await postJson('/api/ovis/send', {
          pane_id: pane.id,
          text: draft,
          agent: pane.agent,
          machine_id: machineId,
        });
      setDraft('');
      tickRef.current(true);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendKeys = async (text: string) => {
    if (!pane || busy) return;
    try {
      await postJson('/api/ovis/input', {
        pane_id: pane.id,
        text,
        enter: false,
        machine_id: machineId,
      });
      tickRef.current(true);
    } catch (error) {
      setNotice((error as Error).message);
    }
  };

  const answerPrompt = async (answer: Record<string, unknown>) => {
    if (!paneId || !promptState?.prompt || busy) return;
    setBusy(true);
    setNotice('');
    try {
      await postJson('/api/ovis/prompt-answer', {
        pane_id: paneId,
        prompt_id: promptState.prompt.id,
        machine_id: machineId,
        ...answer,
      });
      setPicked([]);
      setCustomAnswer('');
      tickRef.current(true);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const workspaceAction = async (body: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await postJson<{ workspace_id?: string | null; pane_id?: string | null }>(
        '/api/ovis/workspace',
        { ...body, machine_id: machineId },
      );
      setRenamingId('');
      setClosingId('');
      setNewLabel('');
      setNewCwd('');
      setRefresh((value) => value + 1);
      if (result?.pane_id) {
        pendingPane.current = result.pane_id;
        selectPane(result.pane_id);
      }
      tickRef.current(true);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleMachine = async (machine: OvisMachine) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await postJson('/api/ovis/machine', { id: machine.id, enabled: !machine.enabled });
      setMachines((current) =>
        current.map((item) =>
          item.id === machine.id ? { ...item, enabled: !machine.enabled } : item,
        ),
      );
      setRefresh((value) => value + 1);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const prompt = promptState?.prompt || null;
  const canCustom = prompt?.custom_option_index !== null && prompt?.custom_option_index !== undefined;

  const workspacesPage = (
    <div className="ovisPage stack">
      {notice && (
        <div className="ovisNotice" role="alert">
          {notice}
        </div>
      )}
      <section className="ovisSection">
        <h3>Devices</h3>
        <div className="ovisDeviceList">
          {machines.map((machine) => (
            <div
              className="ovisDevice"
              key={machine.id}
              data-selected={machine.id === machineId ? 'true' : undefined}
            >
              <button
                type="button"
                className="ovisDeviceOpen"
                aria-label={`Open ${machine.name}`}
                aria-pressed={machine.id === machineId}
                disabled={machine.state !== 'connected'}
                onClick={() => selectMachine(machine.id)}
              >
                <i
                  className="ovisStatusDot"
                  data-status={
                    machine.state === 'connected'
                      ? 'done'
                      : machine.state === 'connecting'
                        ? 'working'
                        : machine.state === 'disconnected'
                          ? 'blocked'
                          : 'unknown'
                  }
                  title={machine.state}
                />
                <span className="ovisDeviceName">{machine.name}</span>
                <small>
                  {machine.kind === 'local' ? 'this PC' : machine.kind} · {machine.state} ·{' '}
                  {machine.workspaces} {machine.workspaces === 1 ? 'workspace' : 'workspaces'}
                </small>
              </button>
              {machine.kind !== 'local' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleMachine(machine)}
                >
                  {machine.enabled ? 'Disable' : 'Enable'}
                </button>
              )}
              {machine.error && <small className="ovisError">{machine.error}</small>}
            </div>
          ))}
          {!machines.length && <p className="ovisNotice">No devices reported by Ovis.</p>}
        </div>
      </section>
      <section className="ovisSection">
        <h3>Workspaces{selectedMachine ? ` · ${selectedMachine.name}` : ''}</h3>
        <div className="ovisWorkspaceList">
          {session?.workspaces.map((item) => {
            const open = expandedWorkspaces.includes(item.id);
            const panes = session.panes.filter(
              (candidate) => candidate.workspaceId === item.id,
            );
            const renaming = renamingId === item.id;
            const closing = closingId === item.id;
            return (
              <div className="ovisWorkspaceCard" key={item.id}>
                {renaming ? (
                  <form
                    className="ovisRename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void workspaceAction({
                        action: 'rename',
                        workspace_id: item.id,
                        label: renameLabel,
                      });
                    }}
                  >
                    <input
                      aria-label={`Workspace name for ${item.label}`}
                      value={renameLabel}
                      onChange={(event) => setRenameLabel(event.target.value)}
                      required
                    />
                    <button className="primary" disabled={busy || !renameLabel.trim()}>
                      Save
                    </button>
                    <button type="button" onClick={() => setRenamingId('')}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="ovisWorkspaceRow">
                    <button
                      type="button"
                      className="ovisExpand"
                      aria-label={(open ? 'Collapse ' : 'Expand ') + item.label}
                      aria-expanded={open}
                      onClick={() =>
                        setExpandedWorkspaces((current) =>
                          open
                            ? current.filter((id) => id !== item.id)
                            : [...current, item.id],
                        )
                      }
                    >
                      <Icon name={open ? 'ChevronDown' : 'ChevronRight'} />
                    </button>
                    <button
                      type="button"
                      className="ovisWorkspaceOpen"
                      onClick={() => openWorkspace(item)}
                    >
                      {panes.some((candidate) => candidate.agent) && (
                        <i
                          className="ovisStatusDot"
                          data-status={item.agentStatus}
                          title={item.agentStatus}
                        />
                      )}
                      <strong>{item.label || item.id}</strong>
                      <small>
                        {item.paneCount} {item.paneCount === 1 ? 'pane' : 'panes'}
                      </small>
                    </button>
                    <Btn
                      label={`Rename ${item.label}`}
                      icon="PenLine"
                      run={() => {
                        setRenamingId(item.id);
                        setRenameLabel(item.label);
                        setClosingId('');
                      }}
                    />
                    <Btn
                      label={`Close ${item.label}`}
                      icon="Trash2"
                      run={() => {
                        setClosingId(item.id);
                        setRenamingId('');
                      }}
                    />
                  </div>
                )}
                {closing && (
                  <div className="ovisConfirm">
                    <span>Close “{item.label}” and its panes?</span>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        void workspaceAction({ action: 'close', workspace_id: item.id })
                      }
                    >
                      Close workspace
                    </button>
                    <button type="button" onClick={() => setClosingId('')}>
                      Cancel
                    </button>
                  </div>
                )}
                {open && (
                  <div className="ovisPaneList">
                    {panes.map((candidate) => (
                      <button
                        type="button"
                        key={candidate.id}
                        className="ovisPaneItem"
                        aria-current={candidate.id === paneId ? 'true' : undefined}
                        onClick={() => selectPane(candidate.id)}
                      >
                        <span className="ovisPaneAgent">{candidate.agent || 'shell'}</span>
                        <span className="ovisPaneTitle">{paneName(candidate)}</span>
                        {candidate.agent && (
                          <i
                            className="ovisStatusDot"
                            data-status={candidate.status}
                            title={candidate.status}
                          />
                        )}
                      </button>
                    ))}
                    {!panes.length && <small className="ovisNotice">No panes</small>}
                  </div>
                )}
              </div>
            );
          })}
          {!session?.workspaces.length && <p className="ovisNotice">No workspaces found.</p>}
        </div>
        <form
          className="ovisNewWorkspace"
          onSubmit={(event) => {
            event.preventDefault();
            void workspaceAction({ action: 'create', label: newLabel, cwd: newCwd });
          }}
        >
          <input
            placeholder="New workspace name (optional)"
            aria-label="New workspace name"
            value={newLabel}
            onChange={(event) => setNewLabel(event.target.value)}
          />
          <input
            placeholder="Folder (optional)"
            aria-label="New workspace folder"
            value={newCwd}
            onChange={(event) => setNewCwd(event.target.value)}
          />
          <button className="primary" disabled={busy}>
            New workspace
          </button>
        </form>
      </section>
    </div>
  );

  const mainPage = (
    <div className="stack fill ovisMain">
      {sessionError && <p role="alert">{sessionError}</p>}
      {!session && !sessionError && <p>Reading Ovis…</p>}
      {session && !session.panes.length && (
        <p>No Herdr panes found. Start an agent in Herdr or check the Ovis plugin bridge.</p>
      )}
      {pane && (
        <>
          <div className="ovisStatus">
            {workspace?.label || pane.workspaceId} / {tab?.label || pane.tabId} ·{' '}
            {pane.agent || 'shell'} · {pane.status}
            {pane.cwd ? ` · ${pathFolder(pane.cwd)}` : ''}
            {pane.plan ? ` · plan ${pane.plan.done}/${pane.plan.total}` : ''}
            {pane.backgroundTasks ? ` · ${pane.backgroundTasks} background` : ''}
          </div>
          {notice && (
            <div className="ovisNotice" role="alert">
              {notice}
            </div>
          )}
          {prompt && (
            <div className="ovisPromptCard">
              <strong>{prompt.title || prompt.kind}</strong>
              {prompt.question && <p>{prompt.question}</p>}
              {prompt.body && <pre>{prompt.body}</pre>}
              {prompt.steps?.length ? (
                <small>
                  {prompt.steps
                    .map(
                      (step, index) =>
                        `${step.answered ? '✓' : step.current ? '▸' : '○'} ${index + 1}`,
                    )
                    .join(' ')}
                </small>
              ) : null}
              <div className="ovisPromptOptions">
                {prompt.options.map((option, index) => (
                  <button
                    key={index}
                    type="button"
                    disabled={busy}
                    aria-pressed={prompt.multi_select ? picked.includes(index) : undefined}
                    onClick={() => {
                      if (prompt.multi_select) {
                        setPicked((current) =>
                          current.includes(index)
                            ? current.filter((value) => value !== index)
                            : [...current, index],
                        );
                      } else void answerPrompt({ option_index: index });
                    }}
                  >
                    <strong>{option.label}</strong>
                    {option.description && <small>{option.description}</small>}
                  </button>
                ))}
              </div>
              {prompt.multi_select && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || (!picked.length && !customAnswer.trim())}
                  onClick={() =>
                    void answerPrompt({
                      option_indices: picked,
                      ...(customAnswer.trim() ? { custom_text: customAnswer } : {}),
                    })
                  }
                >
                  Submit answer
                </button>
              )}
              {canCustom && (
                <div className="row">
                  <input
                    value={customAnswer}
                    onChange={(event) => setCustomAnswer(event.target.value)}
                    placeholder="Type an answer…"
                  />
                  <button
                    type="button"
                    disabled={busy || !customAnswer.trim()}
                    onClick={() => void answerPrompt({ custom_text: customAnswer })}
                  >
                    Answer
                  </button>
                </div>
              )}
              {promptState?.suggestion && (
                <small>Suggested: {promptState.suggestion}</small>
              )}
            </div>
          )}
          {showTerminal ? (
            <pre
              ref={termRef}
              className="ovisTerminal"
              onScroll={(event) => {
                const element = event.currentTarget;
                termStick.current =
                  element.scrollHeight - element.scrollTop - element.clientHeight < 40;
              }}
            >
              {read || 'No terminal output.'}
            </pre>
          ) : (
            <div
              ref={chatRef}
              className="ovisChat"
              onScroll={(event) => {
                const element = event.currentTarget;
                chatStick.current =
                  element.scrollHeight - element.scrollTop - element.clientHeight < 40;
              }}
            >
              {!conversation && <p>Reading conversation…</p>}
              {conversation?.turns.length === 0 && (
                <p className="ovisNotice">No messages in this conversation yet.</p>
              )}
              {conversation?.turns.map((turn, turnIndex) => (
                <div
                  key={turnIndex}
                  className={turn.role === 'user' ? 'ovisTurn user' : 'ovisTurn assistant'}
                >
                  {turn.role === 'user' ? (
                    <div className="ovisBubble">
                      {turn.parts.map((part, index) =>
                        part.kind === 'text' ? (
                          <div className="ovisText prose" key={index}>
                            {prose(String(part.text ?? ''), { allowHtmlCode: true })}
                          </div>
                        ) : null,
                      )}
                    </div>
                  ) : (
                    turn.parts.map((part, index) => (
                      <PartView
                        key={index}
                        part={part}
                        paneId={paneId}
                        machineId={machineId}
                      />
                    ))
                  )}
                </div>
              ))}
            </div>
          )}
          {showTerminal && (
            <div className="ovisKeys" aria-label="Terminal keys">
              {[
                ['Esc', '\x1b'],
                ['Tab', '\t'],
                ['^C', '\x03'],
                ['↑', '\x1b[A'],
                ['↓', '\x1b[B'],
                ['←', '\x1b[D'],
                ['→', '\x1b[C'],
                ['⌫', '\x7f'],
                ['Enter', '\r'],
              ].map(([label, sequence]) => (
                <button
                  key={label}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendKeys(sequence)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <form
            className="ovisComposer"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={
                showTerminal
                  ? 'Type a command and press Send…'
                  : `Reply to ${pane.agent || 'agent'}…`
              }
              rows={2}
            />
            <button className="primary" disabled={busy || !draft.trim()}>
              <Icon name="Send" />
              {busy ? 'Sending…' : 'Send'}
            </button>
          </form>
        </>
      )}
    </div>
  );

  const chatsPage = (
    <div className="ovisPage stack">
      {notice && (
        <div className="ovisNotice" role="alert">
          {notice}
        </div>
      )}
      <section className="ovisSection">
        <h3>Active chats{selectedMachine ? ` · ${selectedMachine.name}` : ''}</h3>
        <div className="ovisChatList">
          {chatPanes.map((item) => {
            const itemWorkspace = session?.workspaces.find(
              (entry) => entry.id === item.workspaceId,
            );
            const itemTab = session?.tabs.find((entry) => entry.id === item.tabId);
            return (
              <button
                type="button"
                key={item.id}
                className="ovisChatRow"
                aria-current={item.id === paneId ? 'true' : undefined}
                onClick={() => selectPane(item.id)}
              >
                <i
                  className="ovisStatusDot"
                  data-status={item.status}
                  title={item.status}
                  aria-label={item.status}
                />
                <span className="ovisChatName">{paneName(item)}</span>
                <small>
                  {itemWorkspace?.label || item.workspaceId} / {itemTab?.label || item.tabId} ·{' '}
                  {item.agent}
                </small>
              </button>
            );
          })}
          {!chatPanes.length && <p className="ovisNotice">No active agent chats.</p>}
        </div>
      </section>
    </div>
  );

  return (
    <OvisPages
      labels={['Workspaces', 'Ovis', 'Chats']}
      active={page}
      onActive={setPage}
      trackRef={trackRef}
      actions={
        <>
          <Btn
            label="Refresh Ovis"
            icon="RefreshCw"
            run={() => {
              setRefresh((value) => value + 1);
              tickRef.current(true);
            }}
          />
          {pane?.agent && (
            <Btn
              label={mode === 'terminal' ? 'Show chat' : 'Show terminal'}
              icon={mode === 'terminal' ? 'MessageCircle' : 'Terminal'}
              run={() => {
                chatStick.current = true;
                termStick.current = true;
                setMode((value) => (value === 'terminal' ? 'chat' : 'terminal'));
              }}
            />
          )}
        </>
      }
    >
      {workspacesPage}
      {mainPage}
      {chatsPage}
    </OvisPages>
  );
}
