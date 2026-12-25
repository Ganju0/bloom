import {
  DEFAULT_OVIS_QUICK_ACTIONS,
  addQuickAction,
  buildOvisRunLog,
  normalizeQuickActions,
  removeQuickAction,
  type OvisQuickAction,
  type OvisRunLogCategory,
} from './ovis-dashboard';
import { useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePref } from './api';
import { prose } from './prose';
import { Btn, Icon, Pop } from './ui';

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
// Ovis sometimes has only the visible Codex pane. Recover marked dialogue,
// never the command box at the bottom, tool logs, shortcuts or the status bar.
// This is display-only and never feeds an agent prompt or a saved transcript.
function codexScreenTurns(screen: string): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  let role: ConversationTurn['role'] | undefined;
  let lines: string[] = [];
  const finish = () => {
    const text = lines.join('\n').trim();
    if (role && text) turns.push({ role, ts: null, parts: [{kind: 'text', text}] });
    lines = [];
    role = undefined;
  };
  for (const line of screen.replace(/\r/g, '').split('\n')) {
    const mark = /^(›|•)(?:\s+(.*)|$)/.exec(line);
    if (mark) {
      finish();
      const value = mark[2] || '';
      if (!value || (mark[1] === '•' &&
        /^(?:Ran|You ran|Called|Explored|Searched|Waited|Running|Calling|Exploring|Searching|Waiting|Edited|Added|Deleted|Working|Model changed)\b/.test(value)))
        continue;
      role = mark[1] === '›' ? 'user' : 'assistant';
      lines.push(value);
    } else if (/^\s*(?:└|╰|─{3}|[◦✻]|[?] for shortcuts|Worked for \d)/.test(line) || /% (?:context left|left)\b/.test(line)) {
      finish();
    } else if (role && (!line || /^\s/.test(line))) {
      lines.push(line.replace(/^ {1,2}/, ''));
    } else finish();
  }
  // A final › is the live input (often a suggested task), not a sent message.
  if (role === 'assistant') finish();
  while (turns.at(-1)?.role === 'user') turns.pop();
  return turns;
}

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
type AgyBucket = {
  id: string;
  name: string;
  window: string;
  percent: number;
  resetTime: string | null;
  description?: string;
};
type AgyGroup = {
  name: string;
  description?: string;
  buckets: AgyBucket[];
};
type AgySummary = { weekly: number | null; fiveHour: number | null };
type AgyUsage = {
  available: boolean;
  fetchedAt?: number;
  error?: string;
  summary: AgySummary | null;
  groups: AgyGroup[];
};
type CodexWindow = {
  label: string;
  windowMins: number | null;
  usedPercent: number;
  remainingPercent: number;
  resetsAt: number | null;
};
type CodexLimit = {
  id: string;
  name: string;
  model: string | null;
  planType: string | null;
  rateLimitReached: string | null;
  windows: CodexWindow[];
};
type CodexUsage = {
  available: boolean;
  fetchedAt?: number;
  error?: string;
  planType?: string | null;
  ordinaryUsageAllowed?: boolean;
  credits?: { hasCredits: boolean; unlimited: boolean; balance: string } | null;
  limits: CodexLimit[];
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

function quotaTone(percent: number): 'ok' | 'warn' | 'low' {
  if (percent >= 50) return 'ok';
  if (percent >= 20) return 'warn';
  return 'low';
}

function formatReset(value: string | number | null | undefined) {
  if (value == null || value === '') return '';
  const target = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(target)) return '';
  const mins = Math.max(0, Math.round((target - Date.now()) / 60000));
  if (mins <= 1) return 'Resets soon';
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${remMins}m`;
  return `Resets in ${remMins}m`;
}

function QuotaBar({
  label,
  percent,
  valueText,
  detail,
}: {
  label: string;
  percent: number;
  valueText?: string;
  detail?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className="ovisQuotaRow">
      <div className="ovisQuotaLabels">
        <span>{label}</span>
        <span className="ovisQuotaValue">{valueText ?? `${clamped}%`}</span>
      </div>
      <div className="ovisBarTrack full">
        <div
          className="ovisBarFill"
          data-tone={quotaTone(clamped)}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {detail && <small className="ovisQuotaReset">{detail}</small>}
    </div>
  );
}

function pathFolder(path: string) {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed.split(/[\\/]/).pop() || path || 'folder';
}

function paneFolder(pane: OvisPane) {
  if (pane.cwd) {
    const folder = pathFolder(pane.cwd);
    return folder.startsWith('/') ? folder : '/' + folder;
  }
  const match = (pane.title || '').trim().match(/(?:^|[\s:])(\/[^\s]+)$/);
  if (!match) return '';
  const folder = pathFolder(match[1]);
  return folder.startsWith('/') ? folder : '/' + folder;
}

function workspacePaneLabel(pane: OvisPane, tab?: OvisTab) {
  const folder = paneFolder(pane);
  const tabName =
    tab?.label || pane.label || (folder ? (pane.title || '').trim() || pane.id : paneName(pane));
  return folder ? `${tabName} • ${folder}` : tabName;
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

export function Ovis({
  onClose,
  onQuota,
}: {
  onClose?: () => void;
  onQuota?: (summary: AgySummary | null) => void;
}) {
  const [session, setSession] = useState<OvisSession>();
  const [sessionError, setSessionError] = useState('');
  const [machines, setMachines] = useState<OvisMachine[]>([]);
  const [page, setPage] = useState(1);
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<string[]>([]);
  const [expandedChatWorkspaces, setExpandedChatWorkspaces] = useState<string[]>([]);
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
  const [mode, setMode] = useState<'chat' | 'terminal' | 'runlog'>('chat');
  const [runLogFilter, setRunLogFilter] = useState<OvisRunLogCategory>('all');
  const [rawQuickActions, setRawQuickActions] = usePref<OvisQuickAction[]>(
    'ovisQuickActions',
    DEFAULT_OVIS_QUICK_ACTIONS,
  );
  const quickActions = useMemo(() => normalizeQuickActions(rawQuickActions), [rawQuickActions]);
  const [editingQuick, setEditingQuick] = useState(false);
  const [qaLabel, setQaLabel] = useState('');
  const [qaPrompt, setQaPrompt] = useState('');
  const [conversation, setConversation] = useState<Conversation>();
  const [promptState, setPromptState] = useState<PromptState>();
  const [read, setRead] = useState('');
  const [screenOnly, setScreenOnly] = useState(false);
  const [codexPane, identifyCodex] = useState('');
  const [draft, setDraft] = useState('');
  const [expandedDraft, setExpandedDraft] = useState(false);
  const [promptHeight, setPromptHeight] = usePref('ovisPromptHeight', 52);
  const promptDrag = useRef<{ pointer: number; y: number; height: number } | null>(null);
  const promptSize = (height: number) => setPromptHeight(Math.max(42, Math.min(280, height)));
  const [customAnswer, setCustomAnswer] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [agyUsage, setAgyUsage] = useState<AgyUsage>();
  const [agyOpen, setAgyOpen] = useState(false);
  const [agyBusy, setAgyBusy] = useState(false);
  const [codexUsage, setCodexUsage] = useState<CodexUsage>();
  const [codexOpen, setCodexOpen] = useState(false);
  const [codexBusy, setCodexBusy] = useState(false);
  const etag = useRef('');
  const tickRef = useRef<(fresh?: boolean) => void>(() => {});
  const chatRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<HTMLPreElement>(null);
  const popDraftRef = useRef<HTMLTextAreaElement>(null);
  const chatStick = useRef(true);
  const termStick = useRef(true);
  const trackRef = useRef<HTMLDivElement>(null);
  const expandedInit = useRef(false);
  const chatExpandedInit = useRef(false);
  const pendingPane = useRef('');
  const selectedPane = session?.panes.find((item) => item.id === paneId);
  // Local agent.prompt checks the foreground process. Never infer a remote
  // input destination from terminal contents.
  const localCodex = machineId === 'local' && !selectedPane?.agent && codexPane === paneId;
  const pane = selectedPane && localCodex ? { ...selectedPane, agent: 'codex' } : selectedPane;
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
    setScreenOnly(false);
    identifyCodex('');
    setNotice('');
    setMode('chat');
    setExpandedDraft(false);
    setExpandedWorkspaces([]);
    setExpandedChatWorkspaces([]);
    expandedInit.current = false;
    chatExpandedInit.current = false;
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
        // Herdr can briefly drop Codex metadata at the end of a turn.
        // Keep local replies on agent.prompt, which checks the foreground
        // process and can refuse a send. Never fall back to typing in a shell.
        setSession((previous) => {
          if (!previous || machineId !== 'local') return data;
          const codex = new Set(previous.panes.filter((p) => p.agent === 'codex')
            .map((p) => JSON.stringify([p.id, p.tabId, p.workspaceId])));
          return { ...data, panes: data.panes.map((p) =>
            !p.agent && codex.has(JSON.stringify([p.id, p.tabId, p.workspaceId]))
              ? { ...p, agent: 'codex' } : p) };
        });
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

  const loadAgyUsage = useCallback(
    async (force = false) => {
      setAgyBusy(true);
      try {
        const data = await getJson<AgyUsage>(
          '/api/ovis/agy-usage' + (force ? '?refresh=1' : ''),
        );
        setAgyUsage(data);
        onQuota?.(data.available ? data.summary : null);
      } catch (error) {
        setAgyUsage({
          available: false,
          error: (error as Error).message,
          summary: null,
          groups: [],
        });
        onQuota?.(null);
      } finally {
        setAgyBusy(false);
      }
    },
    [onQuota],
  );

  const loadCodexUsage = useCallback(async (force = false) => {
    setCodexBusy(true);
    try {
      const data = await getJson<CodexUsage>(
        '/api/ovis/codex-usage' + (force ? '?refresh=1' : ''),
      );
      setCodexUsage(data);
    } catch (error) {
      setCodexUsage({
        available: false,
        error: (error as Error).message,
        limits: [],
      });
    } finally {
      setCodexBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadAgyUsage(false);
    const timer = setInterval(() => void loadAgyUsage(false), 120000);
    return () => {
      clearInterval(timer);
      onQuota?.(null);
    };
  }, [loadAgyUsage, onQuota]);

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
    if (!session || chatExpandedInit.current) return;
    const chats = session.panes.filter((item) => item.agent);
    const id =
      (pane?.agent ? pane.workspaceId : '') ||
      session.workspaces.find(
        (item) => item.focused && chats.some((c) => c.workspaceId === item.id),
      )?.id ||
      chats[0]?.workspaceId;
    if (id) {
      setExpandedChatWorkspaces([id]);
      chatExpandedInit.current = true;
    }
  }, [session, pane?.workspaceId, pane?.agent, machineId]);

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
    setScreenOnly(false);
    identifyCodex('');
    setNotice('');
    setMode('chat');
    setExpandedDraft(false);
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
          if (!res.ok && res.status !== 503) throw Error(await readError(res));
          const data: Conversation = res.ok ? await res.json() : { source: 'scrollback', turns: [] };
          if (!active) return;
          if (machineId === 'local' && data.source === 'codex-transcript') identifyCodex(paneId);
          setScreenOnly(data.source === 'scrollback');
          setConversation((prior) =>
            data.source === 'scrollback' && prior?.turns.length ? prior : data,
          );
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
        const screen = terminal.text || '';
        if (machineId === 'local' && /^[│ ]*OpenAI Codex \(v[0-9]/m.test(screen) && /^›/m.test(screen))
          identifyCodex(paneId);
        setRead(screen);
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

  // Transcript availability controls the rendering, never the input transport.
  const showTerminal = !pane?.agent || mode === 'terminal';
  const showRunLog = !!pane?.agent && mode === 'runlog';
  const runLogEntries = useMemo(
    () => buildOvisRunLog(conversation?.turns, runLogFilter),
    [conversation?.turns, runLogFilter],
  );
  const codexFallback = screenOnly && pane?.agent?.toLowerCase() === 'codex';
  const visibleTurns = useMemo(() => {
    const native = conversation?.turns || [];
    if (!codexFallback) return native;
    const screen = codexScreenTurns(read);
    if (!native.length) return screen;
    // Retain verified history when a poll falls back. Join only at a matching
    // prompt in this pane so a new reply can still appear before Ovis recovers.
    const latest = native.map(t => t.role).lastIndexOf('user');
    if (latest < 0) return native;
    const key = (t: ConversationTurn) => t.parts.map(p => p.kind === 'text' ? p.text : '')
      .join('').replace(/\s+/g, '');
    const prompt = key(native[latest]);
    if (!prompt) return native;
    const anchor = screen.map(t => t.role === 'user' ? key(t) : '').lastIndexOf(prompt);
    if (anchor < 0) return native;
    const rest = screen.slice(anchor+1);
    const next = rest.findIndex(t => t.role === 'user');
    if (next >= 0) return [...native, ...rest.slice(next)];
    if (latest === native.length-1) return [...native, ...rest];
    return native;
  }, [conversation, codexFallback, read]);
  const chatPanes = (session?.panes || []).filter((item) => item.agent);

  useLayoutEffect(() => {
    const element = chatRef.current;
    if (element && chatStick.current) element.scrollTop = element.scrollHeight;
  }, [visibleTurns, showTerminal]);

  useLayoutEffect(() => {
    const element = termRef.current;
    if (element && termStick.current) element.scrollTop = element.scrollHeight;
  }, [read, showTerminal, paneId]);

  useEffect(() => {
    if (!expandedDraft) return;
    const element = popDraftRef.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, [expandedDraft]);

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
      setExpandedDraft(false);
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
                    {panes.map((candidate) => {
                      const candidateTab = session.tabs.find(
                        (entry) => entry.id === candidate.tabId,
                      );
                      return (
                        <button
                          type="button"
                          key={candidate.id}
                          className="ovisPaneItem"
                          aria-current={candidate.id === paneId ? 'true' : undefined}
                          onClick={() => selectPane(candidate.id)}
                        >
                          <span className="ovisPaneAgent">{candidate.agent || 'shell'}</span>
                          <span className="ovisPaneTitle">
                            {workspacePaneLabel(candidate, candidateTab)}
                          </span>
                          {candidate.agent && (
                            <i
                              className="ovisStatusDot"
                              data-status={candidate.status}
                              title={candidate.status}
                            />
                          )}
                        </button>
                      );
                    })}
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
      {sessionError && (
        <div className="ovisErrorCard" role="alert">
          <strong>Could not reach Ovis</strong>
          <small>{sessionError}</small>
          <div className="row">
            <button type="button" className="primary" onClick={() => setRefresh((n) => n + 1)}>
              Retry
            </button>
          </div>
        </div>
      )}
      {!session && !sessionError && <p>Reading Ovis…</p>}
      {session && !session.panes.length && (
        <p>No Herdr panes found. Start an agent in Herdr or check the Ovis plugin bridge.</p>
      )}
      {pane && (
        <>
          <div className="ovisStatus">
            <span className="ovisStatusText">
              {workspace?.label || pane.workspaceId} / {tab?.label || pane.tabId} ·{' '}
              {pane.agent || 'shell'} · {pane.status}
              {pane.cwd ? ` · ${pathFolder(pane.cwd)}` : ''}
              {pane.plan ? ` · plan ${pane.plan.done}/${pane.plan.total}` : ''}
              {pane.backgroundTasks ? ` · ${pane.backgroundTasks} background` : ''}
            </span>
            {agyUsage?.available &&
              agyUsage.summary &&
              (agyUsage.summary.weekly !== null || agyUsage.summary.fiveHour !== null) && (
                <span className="ovisStatusQuota" aria-label="Antigravity usage">
                  {agyUsage.summary.weekly !== null && <span>w: {agyUsage.summary.weekly}%</span>}
                  {agyUsage.summary.fiveHour !== null && (
                    <span>5h: {agyUsage.summary.fiveHour}%</span>
                  )}
                </span>
              )}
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
          {showRunLog ? (
            <div className="ovisRunLog" aria-label="Ovis chronological run log">
              <div className="ovisRunLogBar" role="group" aria-label="Filter run log">
                {(['all', 'tools', 'errors'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={runLogFilter === cat ? 'primary' : 'quiet'}
                    aria-pressed={runLogFilter === cat}
                    onClick={() => setRunLogFilter(cat)}
                  >
                    {cat === 'all' ? 'All' : cat === 'tools' ? 'Tools & Shell' : 'Errors'}
                  </button>
                ))}
                <small style={{ marginLeft: 'auto' }}>
                  {runLogEntries.length} {runLogEntries.length === 1 ? 'entry' : 'entries'}
                </small>
              </div>
              {runLogEntries.length === 0 ? (
                <p className="ovisNotice">No matching run log entries yet.</p>
              ) : (
                <div className="ovisRunLogList">
                  {runLogEntries.map((entry) => (
                    <div key={entry.id} className={'ovisRunLogItem ' + entry.kind}>
                      <div className="ovisRunLogHead">
                        <strong>{entry.title}</strong>
                        <small>{entry.status}{entry.ts ? ' · ' + entry.ts : ''}</small>
                      </div>
                      {entry.detail && <pre className="ovisRunLogDetail">{entry.detail}</pre>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : showTerminal ? (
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
              {codexFallback && (
                <small className="ovisNotice" role="status">
                  {visibleTurns.length ? 'Recent Codex messages · Waiting for full history'
                    : 'Waiting for Codex history. You can still send a message or open the terminal.'}
                </small>
              )}
              {!codexFallback && conversation && !visibleTurns.length && (
                conversation.source === 'scrollback' && read
                  ? <pre className="ovisNotice">{read}</pre>
                  : <p className="ovisNotice">No messages in this conversation yet.</p>
              )}
              {visibleTurns.map((turn, turnIndex) => (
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
          {!showTerminal && (
            <div className="ovisQuickBar" aria-label="Quick actions dashboard">
              <div className="ovisQuickChips">
                {quickActions.map((qa) => (
                  <span key={qa.id} className="ovisQuickChipWrap">
                    <button
                      type="button"
                      className="ovisQuickChip"
                      title="Prefill draft (never auto-runs shell commands)"
                      onClick={() => {
                        setDraft(qa.prompt);
                        if (mode === 'runlog') setMode('chat');
                      }}
                    >
                      {qa.label}
                    </button>
                    {editingQuick && (
                      <button
                        type="button"
                        className="quiet ovisQuickDel"
                        aria-label={'Remove ' + qa.label}
                        onClick={() => setRawQuickActions(removeQuickAction(quickActions, qa.id))}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
                <button
                  type="button"
                  className="quiet ovisQuickToggle"
                  onClick={() => setEditingQuick((v) => !v)}
                >
                  {editingQuick ? 'Done' : 'Customize'}
                </button>
              </div>
              {editingQuick && (
                <div className="ovisQuickEditor">
                  <input
                    type="text"
                    aria-label="Quick action label"
                    placeholder="Button label"
                    value={qaLabel}
                    onChange={(e) => setQaLabel(e.target.value)}
                  />
                  <input
                    type="text"
                    aria-label="Quick action draft prompt"
                    placeholder="Draft text to prefill (never auto-executed)"
                    value={qaPrompt}
                    onChange={(e) => setQaPrompt(e.target.value)}
                  />
                  <button
                    type="button"
                    className="primary"
                    disabled={!qaLabel.trim() || !qaPrompt.trim()}
                    onClick={() => {
                      setRawQuickActions(addQuickAction(quickActions, { label: qaLabel, prompt: qaPrompt }));
                      setQaLabel('');
                      setQaPrompt('');
                    }}
                  >
                    Add
                  </button>
                </div>
              )}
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
            <div className="ovisDraftWrap">
              {!onClose && (
                <div
                  className="ovisResize"
                  role="separator"
                  tabIndex={0}
                  aria-label="Resize prompt"
                  aria-orientation="horizontal"
                  aria-valuemin={42} aria-valuemax={280} aria-valuenow={promptHeight}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    promptDrag.current = { pointer: e.pointerId, y: e.clientY, height: e.currentTarget.parentElement!.clientHeight };
                  }}
                  onPointerMove={(e) => {
                    const start = promptDrag.current;
                    if (start?.pointer === e.pointerId) promptSize(start.height + start.y - e.clientY);
                  }}
                  onLostPointerCapture={() => { promptDrag.current = null; }}
                  onDoubleClick={() => promptSize(52)}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    e.preventDefault();
                    promptSize(promptHeight + (e.key === 'ArrowUp' ? 16 : -16));
                  }}
                />
              )}
              <textarea
                style={onClose ? undefined : { height: promptHeight }}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={
                  showTerminal
                    ? 'Type a command and press Send…'
                    : `Reply to ${pane.agent || 'agent'}…`
                }
                rows={2}
              />
              <Btn
                label="Expand prompt"
                icon="Maximize2"
                size={13}
                cls="ovisDraftExpand"
                run={() => setExpandedDraft(true)}
              />
            </div>
            <button
              type="submit"
              className="primary"
              aria-label={busy ? 'Sending…' : 'Send'}
              title={busy ? 'Sending…' : 'Send'}
              disabled={busy || !draft.trim()}
            >
              <Icon name="Send" />
            </button>
          </form>
          {expandedDraft && (
            <Pop
              title={`${workspace?.label || pane.workspaceId} / ${tab?.label || pane.tabId}`}
              position="ovisDraftPop"
              close={() => setExpandedDraft(false)}
            >
              <form
                className="ovisExpandedComposer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                {notice && (
                  <div className="ovisNotice" role="alert">
                    {notice}
                  </div>
                )}
                <textarea
                  ref={popDraftRef}
                  aria-label="Prompt editor"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={
                    showTerminal
                      ? 'Type a command and press Send…'
                      : `Reply to ${pane.agent || 'agent'}…`
                  }
                />
                <div className="row ovisExpandedFooter">
                  <small>{draft.length ? `${draft.length.toLocaleString()} chars` : ''}</small>
                  <i />
                  <button
                    type="submit"
                    className="primary"
                    aria-label={busy ? 'Sending…' : 'Send'}
                    title={busy ? 'Sending…' : 'Send'}
                    disabled={busy || !draft.trim()}
                  >
                    <Icon name="Send" />
                  </button>
                </div>
              </form>
            </Pop>
          )}
        </>
      )}
    </div>
  );

  const agySummary = agyUsage?.available ? agyUsage.summary : null;
  const codexPrimary = codexUsage?.available ? codexUsage.limits[0] : null;
  const codexBrief = codexPrimary
    ? codexPrimary.windows
        .map((w) => `${w.label === 'Weekly' ? 'w' : w.label.toLowerCase()} ${w.remainingPercent}%`)
        .join(' · ')
    : '';

  const chatGroups = (() => {
    const knownIds = new Set<string>();
    const groups: {
      id: string;
      label: string;
      agentStatus: string;
      panes: OvisPane[];
    }[] = [];
    for (const ws of session?.workspaces || []) {
      const panes = chatPanes.filter((item) => item.workspaceId === ws.id);
      if (panes.length) {
        knownIds.add(ws.id);
        groups.push({
          id: ws.id,
          label: ws.label || ws.id,
          agentStatus: ws.agentStatus,
          panes,
        });
      }
    }
    for (const item of chatPanes) {
      if (knownIds.has(item.workspaceId)) continue;
      knownIds.add(item.workspaceId);
      groups.push({
        id: item.workspaceId,
        label: item.workspaceId,
        agentStatus: item.status,
        panes: chatPanes.filter((candidate) => candidate.workspaceId === item.workspaceId),
      });
    }
    return groups;
  })();

  const chatsPage = (
    <div className="ovisPage stack">
      {notice && (
        <div className="ovisNotice" role="alert">
          {notice}
        </div>
      )}
      <section className="ovisSection">
        <div className="ovisChatsHead">
          <h3>Active chats{selectedMachine ? ` · ${selectedMachine.name}` : ''}</h3>
          {agySummary && (agySummary.weekly !== null || agySummary.fiveHour !== null) ? (
            <button
              type="button"
              className="ovisQuotaPills"
              aria-expanded={agyOpen}
              aria-label={`Antigravity quota: ${agySummary.weekly !== null ? `weekly ${agySummary.weekly}% ` : ''}${agySummary.fiveHour !== null ? `5h ${agySummary.fiveHour}%` : ''}`.trim()}
              onClick={() => setAgyOpen((value) => !value)}
            >
              {agySummary.weekly !== null && (
                <span className="ovisMiniBar">
                  <span>w</span>
                  <span className="ovisBarTrack">
                    <span
                      className="ovisBarFill"
                      data-tone={quotaTone(agySummary.weekly)}
                      style={{ width: `${agySummary.weekly}%` }}
                    />
                  </span>
                  <span>{agySummary.weekly}%</span>
                </span>
              )}
              {agySummary.fiveHour !== null && (
                <span className="ovisMiniBar">
                  <span>5h</span>
                  <span className="ovisBarTrack">
                    <span
                      className="ovisBarFill"
                      data-tone={quotaTone(agySummary.fiveHour)}
                      style={{ width: `${agySummary.fiveHour}%` }}
                    />
                  </span>
                  <span>{agySummary.fiveHour}%</span>
                </span>
              )}
              <Icon name={agyOpen ? 'ChevronDown' : 'ChevronRight'} size={13} />
            </button>
          ) : (
            agyUsage && (
              <button
                type="button"
                className="ovisQuotaPills"
                aria-expanded={agyOpen}
                onClick={() => setAgyOpen((value) => !value)}
              >
                <small>Antigravity</small>
                <Icon name={agyOpen ? 'ChevronDown' : 'ChevronRight'} size={13} />
              </button>
            )
          )}
        </div>
        {agyOpen && (
          <div className="ovisQuotaPanel">
            <div className="ovisQuotaPanelHead">
              <strong>Antigravity usage</strong>
              <Btn
                label="Refresh Antigravity usage"
                icon="RefreshCw"
                size={13}
                disabled={agyBusy}
                run={() => void loadAgyUsage(true)}
              />
            </div>
            {agyUsage?.available ? (
              agyUsage.groups.map((group) => (
                <div className="ovisQuotaGroup" key={group.name}>
                  <small className="ovisQuotaGroupName">{group.name}</small>
                  {group.buckets.map((bucket) => (
                    <QuotaBar
                      key={bucket.id || bucket.name}
                      label={
                        bucket.window === 'weekly'
                          ? 'Weekly'
                          : bucket.window === '5h'
                            ? '5 hour'
                            : bucket.name
                      }
                      percent={bucket.percent}
                      valueText={`${bucket.percent}% remaining`}
                      detail={formatReset(bucket.resetTime)}
                    />
                  ))}
                </div>
              ))
            ) : (
              <small className="ovisNotice">
                {agyUsage?.error || 'Antigravity usage unavailable.'}
              </small>
            )}
          </div>
        )}
        <div className="ovisChatList">
          {chatGroups.map((group) => {
            const open = expandedChatWorkspaces.includes(group.id);
            return (
              <div className="ovisWorkspaceCard" key={group.id}>
                <button
                  type="button"
                  className="ovisChatGroupToggle"
                  aria-expanded={open}
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${group.label} chats`}
                  onClick={() =>
                    setExpandedChatWorkspaces((current) =>
                      open ? current.filter((id) => id !== group.id) : [...current, group.id],
                    )
                  }
                >
                  <Icon name={open ? 'ChevronDown' : 'ChevronRight'} />
                  <i
                    className="ovisStatusDot"
                    data-status={group.agentStatus}
                    title={group.agentStatus}
                  />
                  <strong>{group.label}</strong>
                  <small>
                    {group.panes.length} {group.panes.length === 1 ? 'chat' : 'chats'}
                  </small>
                </button>
                {open && (
                  <div className="ovisPaneList">
                    {group.panes.map((item) => {
                      const itemTab = session?.tabs.find((entry) => entry.id === item.tabId);
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className="ovisPaneItem ovisChatRow"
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
                            {itemTab?.label || item.tabId} · {item.agent}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {!chatPanes.length && <p className="ovisNotice">No active agent chats.</p>}
        </div>
        <div className="ovisCodexCard">
          <div className="ovisCodexHead">
            <button
              type="button"
              className="ovisCodexToggle"
              aria-expanded={codexOpen}
              onClick={() => {
                const next = !codexOpen;
                setCodexOpen(next);
                if (next && !codexUsage && !codexBusy) void loadCodexUsage(false);
              }}
            >
              <Icon name={codexOpen ? 'ChevronDown' : 'ChevronRight'} size={14} />
              <strong>Codex usage</strong>
              {codexBrief && <small>{codexBrief}</small>}
            </button>
            <Btn
              label="Refresh Codex usage"
              icon="RefreshCw"
              size={13}
              disabled={codexBusy}
              run={() => {
                setCodexOpen(true);
                void loadCodexUsage(true);
              }}
            />
          </div>
          {codexOpen && (
            <div className="ovisQuotaPanel">
              {codexBusy && !codexUsage && <small className="ovisNotice">Checking Codex…</small>}
              {codexUsage && !codexUsage.available && (
                <div className="ovisNotice" role="alert">
                  {codexUsage.error || 'Codex usage unavailable.'}
                </div>
              )}
              {codexUsage?.available && (
                <>
                  {codexUsage.planType && (
                    <small className="ovisQuotaGroupName">
                      Plan · {codexUsage.planType}
                      {codexUsage.credits?.hasCredits &&
                        !codexUsage.credits.unlimited &&
                        ` · Credits ${codexUsage.credits.balance}`}
                    </small>
                  )}
                  {codexUsage.limits.map((limit) => (
                    <div className="ovisQuotaGroup" key={limit.id}>
                      {codexUsage.limits.length > 1 && (
                        <small className="ovisQuotaGroupName">
                          {limit.name}
                          {limit.model ? ` · ${limit.model}` : ''}
                        </small>
                      )}
                      {limit.windows.map((w) => (
                        <QuotaBar
                          key={w.label}
                          label={w.label}
                          percent={w.remainingPercent}
                          valueText={`${w.remainingPercent}% left · ${w.usedPercent}% used`}
                          detail={formatReset(w.resetsAt)}
                        />
                      ))}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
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
              void loadAgyUsage(true);
            }}
          />
          {pane?.agent && (
            <Btn
              label={mode === 'runlog' ? 'Show chat' : 'Run log'}
              icon={mode === 'runlog' ? 'MessageCircle' : 'ScrollText'}
              run={() => {
                chatStick.current = true;
                setMode((value) => (value === 'runlog' ? 'chat' : 'runlog'));
              }}
            />
          )}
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
          {onClose && <Btn label="Close Ovis" icon="X" cls="danger" run={onClose} />}
        </>
      }
    >
      {workspacesPage}
      {mainPage}
      {chatsPage}
    </OvisPages>
  );
}
