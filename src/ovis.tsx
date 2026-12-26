import { quotaTone, formatReset, QuotaBar } from './usage-bar';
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
import { signalDevice, timeRequest } from './device-probe';
import { usePref } from './api';
import { previewDialogue, rememberDialogue, pruneDialogue } from './ovis-preview';
import { Transcript, type ConversationTurn } from './ovis-transcript';
import { Btn, Icon } from './ui';
import { OvisComposer, createDraft } from './ovis-composer';
import './ovis.css';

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
  codexScope?: string | null;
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
type Conversation = {
  source: string;
  history_id?: string;
  preview?: boolean;
  turns: ConversationTurn[];
  activity?: string;
  screen?: boolean;
  metadata?: {
    model: string | null;
    reasoning_effort: string | null;
    context?: { used: number; window: number | null };
  };
};
type CodexHistory = {
  machineId: string;
  transcript?: Conversation;
  marked?: ConversationTurn[];
};
const historyKey = (machineId: string, pane: OvisPane) =>
  JSON.stringify([machineId, pane.workspaceId, pane.tabId, pane.id, pane.codexScope]);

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

// A terminal read is a moving excerpt. Join excerpts only when they share a
// complete, identical prompt and answer. Never infer a session from one line.
function retainDialogue(previous: ConversationTurn[] | undefined, next: ConversationTurn[]) {
  if (!previous?.length) return next;
  const key = (turn: ConversationTurn) => JSON.stringify([turn.role,turn.parts]);
  const a = previous.map(key), b = next.map(key);
  const contains = (larger:string[],smaller:string[]) => larger.length >= smaller.length &&
    larger.some((value,i)=>value===smaller[0] && smaller.every((v,j)=>v===larger[i+j]));
  if (contains(a,b)) return previous;
  if (contains(b,a)) return next;
  function overlap(left:string[],right:string[],source:ConversationTurn[]) {
    for (let size = Math.min(left.length,right.length); size >= 2; size--) {
      const start = left.length-size;
      if (source[start].role !== 'user' || source[start+1].role !== 'assistant' || left[start] !== right[0]) continue;
      if (left.slice(start).every((value,i)=>value===right[i])) return size;
    }
    return 0;
  }
  const forward = overlap(a,b,previous);
  if (forward) return [...previous,...next.slice(forward)].slice(-200);
  const back = overlap(b,a,next);
  if (back) return [...next,...previous.slice(back)].slice(-200);
  return next;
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

export function Ovis({
  onClose,
  onQuota,
}: {
  onClose?: () => void;
  onQuota?: (summary: string | null) => void;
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
  const [identified, setIdentified] = useState('');
  const [screenOnly, setScreenOnly] = useState(false);
  const [markedTurns, setMarkedTurns] = useState<ConversationTurn[]>();
  const histories = useRef(new Map<string, CodexHistory>());
  const [draftStore] = useState(createDraft);
  const [expandedDraft, setExpandedDraft] = useState(false);
  const [customAnswer, setCustomAnswer] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [refreshStatus, setRefreshStatus] = useState('');
  useEffect(() => {
    if (!refreshStatus || refreshStatus === 'Refreshing…') return;
    const timer = setTimeout(() => setRefreshStatus(''), 2800);
    return () => clearTimeout(timer);
  }, [refreshStatus]);
  const [agyUsage, setAgyUsage] = useState<AgyUsage>();
  const [agyOpen, setAgyOpen] = useState(false);
  const [agyBusy, setAgyBusy] = useState(false);
  const [codexUsage, setCodexUsage] = useState<CodexUsage>();
  const [codexOpen, setCodexOpen] = useState(false);
  const [codexBusy, setCodexBusy] = useState(false);
  const etag = useRef('');
  const terminalOpen = useRef(false);
  const checkAfterSend = useRef(()=>{});
  const tickRef = useRef<(fresh?: boolean, manual?: boolean) => void>(() => {});
  const chatRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<HTMLPreElement>(null);
  const chatStick = useRef(true);
  const termStick = useRef(true);
  const trackRef = useRef<HTMLDivElement>(null);
  const expandedInit = useRef(false);
  const chatExpandedInit = useRef(false);
  const pendingPane = useRef('');
  const pane = session?.panes.find((item) => item.id === paneId);
  const paneKey = pane ? historyKey(machineId, pane) : '';
  const agent = pane?.agent?.toLowerCase();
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
    let sequence = 0;
    const load = async () => {
      const request = ++sequence;
      try {
        const data = await getJson<OvisSession>(
          '/api/ovis/session?machine_id=' + encodeURIComponent(machineId),
        );
        if (!active || request !== sequence) return;
        // Herdr can briefly drop Codex metadata at the end of a turn.
        // Keep local replies on agent.prompt, which checks the foreground
        // process and can refuse a send. Never fall back to typing in a shell.
        setSession((previous) => {
          if (!previous || machineId !== 'local') return data;
          const codex = new Set(previous.panes.filter((p) => p.agent === 'codex')
            .map((p) => historyKey(machineId,p)));
          return { ...data, panes: data.panes.map((p) =>
            !p.agent && codex.has(historyKey(machineId,p))
              ? { ...p, agent: 'codex' } : p) };
        });
        setSessionError('');
        if (!paneKey) setRefreshStatus(s=>s==='Refreshing…' ? 'Workspaces refreshed' : s);
      } catch (error) {
        if (active && request === sequence) {
          setSessionError((error as Error).message);
          if (!paneKey) setRefreshStatus(s=>s==='Refreshing…' ? 'Refresh failed' : s);
        }
      }
    };
    void load();
    const poll=()=>{ if (!document.hidden) void load(); };
    // Give the harness time to report a new turn without waiting a whole
    // polling interval. An acknowledged send by itself never means working.
    let afterSend=0;
    checkAfterSend.current=()=>{
      clearTimeout(afterSend);
      afterSend=window.setTimeout(poll,650);
    };
    const timer = setInterval(poll, 5000);
    document.addEventListener('visibilitychange',poll);
    return () => {
      active = false;
      checkAfterSend.current=()=>{};
      clearTimeout(afterSend);
      document.removeEventListener('visibilitychange',poll);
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
    const timer = setInterval(()=>{ if (!document.hidden) void load(); }, 10000);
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
      } catch (error) {
        setAgyUsage({
          available: false,
          error: (error as Error).message,
          summary: null,
          groups: [],
        });
      } finally {
        setAgyBusy(false);
      }
    },
    [],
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

  const harness = agent === 'codex' ? 'Codex' :
    agent === 'agy' || agent === 'antigravity' ? 'Antigravity' : null;
  const activeUsage = machineId !== 'local' ? null :
    harness === 'Codex' ? loadCodexUsage : harness === 'Antigravity' ? loadAgyUsage : null;
  const agySummary = agyUsage?.available ? agyUsage.summary : null;
  const limits = codexUsage?.available ? codexUsage.limits : [];
  const model = conversation?.metadata?.model;
  const codexPrimary = (model && limits.find((limit) => limit.model === model)) ||
    limits.find((limit) => limit.id === 'codex');
  const codexBrief = codexPrimary?.windows
    .filter((window) => Number.isFinite(window.remainingPercent))
    .map((window) => `${window.label} ${window.remainingPercent}%`).join(' · ');
  const agyBrief = [
    Number.isFinite(agySummary?.fiveHour) && `5h ${agySummary?.fiveHour}%`,
    Number.isFinite(agySummary?.weekly) && `Weekly ${agySummary?.weekly}%`,
  ].filter(Boolean).join(' · ');
  const brief = activeUsage && (harness === 'Codex' ? codexBrief : agyBrief);
  const checking = activeUsage && !(harness === 'Codex' ? codexUsage : agyUsage);
  const quota = harness && `${harness} · ${brief ? brief + ' left' :
    checking ? 'Checking limits…' : 'Limits unavailable'}`;

  useLayoutEffect(() => {
    onQuota?.(quota);
  }, [quota, onQuota]);
  useLayoutEffect(() => () => onQuota?.(null), [onQuota]);

  useEffect(() => {
    if (!activeUsage) return;
    const check = () => { if (!document.hidden) void activeUsage(); };
    check();
    const timer = setInterval(check, 120000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [activeUsage]);

  // Keep the separate local account panels in Chats available on demand.
  useEffect(() => {
    if (page === 2 && activeUsage !== loadAgyUsage) void loadAgyUsage();
  }, [page, activeUsage, loadAgyUsage]);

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

  // Prune both the full in-memory view and the tab's short text preview.
  useLayoutEffect(() => {
    if (!session) return;
    const live = new Set(session.panes
      .filter((item) => !item.agent || item.agent.toLowerCase() === 'codex')
      .map((item) => historyKey(machineId, item)));
    pruneDialogue(machineId,live);
    for (const [key, entry] of histories.current) {
      if (entry.machineId === machineId && !live.has(key)) histories.current.delete(key);
    }
  }, [session, machineId]);

  useLayoutEffect(() => {
    setRefreshStatus('');
    setIdentified('');
    if (!paneKey) return;
    let active = true;
    let running = false;
    let queued = false, queuedManual = false;
    let lastScreen = '';
    let fallback = false;
    let needsExcerpt = true;
    let firstRead = true;
    let codex = agent === 'codex';
    // Remember a live identification in the session so the chat remains selectable
    // even when Herdr omits the agent. Never infer a remote input destination.
    const confirmLocalCodex = () => {
      if (machineId !== 'local' || agent || codex) return;
      codex = true;
      setSession((current) => current && { ...current, panes: current.panes.map((item) =>
        !item.agent && historyKey(machineId, item) === paneKey ? { ...item, agent: 'codex' } : item) });
    };
    const cache = histories.current;
    const scope = pane?.codexScope;
    const history: CodexHistory = cache.get(paneKey) || { machineId };
    if (codex && scope && !history.transcript) {
      history.transcript = previewDialogue(paneKey);
    }
    const remember = () => {
      cache.delete(paneKey);
      cache.set(paneKey, history);
      if (cache.size > 8) cache.delete(cache.keys().next().value!);
    };
    etag.current = '';
    const restored = Boolean(history.transcript || history.marked?.length);
    if (restored) signalDevice('restored',0,'ovis');
    setConversation(history.transcript);
    setMarkedTurns(history.marked);
    setPromptState(undefined);
    setRead('');
    setScreenOnly(restored);
    setNotice('');
    setMode('chat');
    setExpandedDraft(false);
    chatStick.current = true;
    termStick.current = true;
    const tick = async (fresh = false, manual = false) => {
      if (document.hidden && !manual) return;
      if (running) {
        queued ||= fresh;
        queuedManual ||= manual;
        return;
      }
      running = true;
      const finish = timeRequest('ovis/conversation');
      let received = false;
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
        received = res.ok || res.status === 304;
        if (res.status !== 304) {
          if (!res.ok && res.status !== 503) throw Error(await readError(res));
          const data: Conversation = res.ok ? await res.json() : { source: 'scrollback', turns: [] };
          if (!active) return;
          const native = data.source === 'codex-transcript';
          if (native) confirmLocalCodex();
          // A confirmed fresh session has an identity even before its first
          // reply. An unavailable transcript has no such reset authority.
          const emptySession = native && !data.turns.length && !!data.history_id &&
            (!history.transcript?.turns.length || data.history_id !== history.transcript.history_id);
          fallback = data.source === 'scrollback' || (native && !data.turns.length && !emptySession);
          signalDevice(fallback ? 'fallback' : 'transcript',data.turns?.length ?? 0,'ovis');
          if (!fallback) {
            history.marked = undefined;
            setMarkedTurns(undefined);
            lastScreen = '';
            if (native && codex) {
              history.transcript = data;
              if (scope) rememberDialogue(machineId,paneKey,data.turns,data.history_id);
              remember();
            } else {
              history.transcript = undefined;
              if (scope) rememberDialogue(machineId,paneKey,[]);
              cache.delete(paneKey);
            }
          }
          setScreenOnly(fallback);
          if (fallback) setConversation((prior) =>
            prior?.source !== 'scrollback' && prior?.turns.length ? prior : data);
          else setConversation(data);
          etag.current = fallback ? '' : res.headers.get('etag') || '';
        }
        const query = 'pane_id='+encodeURIComponent(paneId)+'&machine_id='+encodeURIComponent(machineId);
        const lines = (manual || needsExcerpt) && fallback && (codex || !agent) ? 1000 : 200;
        const needScreen = firstRead || manual || fallback || !agent || terminalOpen.current;
        // A missing prompt widget must not discard the terminal excerpt.
        const [prompt,terminal] = await Promise.all([
          getJson<PromptState>('/api/ovis/prompt?'+query).catch((error:Error)=>{
            if (active) setNotice(error.message);
            return undefined;
          }),
          needScreen ? getJson<{text?:string}>('/api/ovis/read?'+query+'&lines='+lines) : null,
        ]);
        if (!active) return;
        setPromptState(prompt);
        needsExcerpt = !fallback;
        if (!terminal) return;
        firstRead = false;
        const screen = terminal.text || '';
        if (/^[│ ]*OpenAI Codex \(v[0-9]/m.test(screen) && /^›/m.test(screen))
          confirmLocalCodex();
        if (fallback && codex && screen !== lastScreen) {
          lastScreen = screen;
          const marked = codexScreenTurns(screen);
          if (marked.length) {
            history.marked = retainDialogue(history.marked, marked);
            setMarkedTurns(history.marked);
            remember();
          }
        }
        if (!agent) setIdentified(paneKey);
        setRead(screen);
        if (manual) setRefreshStatus(fallback && codex
          ? (history.marked?.length ? 'Recent pane text refreshed' : 'Full history unavailable')
          : 'Pane refreshed');
      } catch (error) {
        if (active) {
          if (manual) setRefreshStatus('Refresh failed');
          setNotice((error as Error).message);
        }
      } finally {
        finish?.(received);
        running = false;
        if (active && queued) {
          const manualNext = queuedManual;
          queued = queuedManual = false;
          void tick(true, manualNext);
        }
      }
    };
    tickRef.current = (fresh, manual) => void tick(fresh, manual);
    const resume = () => { if (!document.hidden) void tick(true); };
    document.addEventListener('visibilitychange', resume);
    void tick(true);
    const timer = setInterval(() => void tick(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      tickRef.current = () => {};
    };
  }, [paneKey, paneId, machineId, agent]);

  // Transcript availability controls the rendering, never the input transport.
  const identifying = !!paneKey && !pane?.agent && identified !== paneKey;
  const showTerminal = !identifying && (!pane?.agent || mode === 'terminal');
  useLayoutEffect(()=>{
    terminalOpen.current = mode==='terminal';
    if (terminalOpen.current) tickRef.current(true);
  },[mode]);
  const showRunLog = !!pane?.agent && mode === 'runlog';
  const runLogEntries = useMemo(
    () => showRunLog ? buildOvisRunLog(conversation?.turns, runLogFilter) : [],
    [showRunLog, conversation?.turns, runLogFilter],
  );
  const codexFallback = screenOnly && pane?.agent?.toLowerCase() === 'codex';
  const visibleTurns = useMemo(() => {
    const native = conversation?.turns || [];
    if (!codexFallback) return native;
    const screen = markedTurns || [];
    // A non-empty scrollback response can be a single terminal dump. It
    // must never outrank parsed dialogue or a retained native transcript.
    if (conversation?.source === 'scrollback' || !native.length) return screen;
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
  }, [conversation, codexFallback, markedTurns]);
  const chatPanes = (session?.panes || []).filter((item) => item.agent);

  useLayoutEffect(() => {
    const element = chatRef.current;
    if (element && element.clientHeight && chatStick.current) element.scrollTop = element.scrollHeight;
  }, [visibleTurns, showTerminal, showRunLog]);

  // A hidden or resized window can reveal the same cached transcript without
  // new turns. Keep the end visible only if the reader was already there.
  useLayoutEffect(() => {
    const element = chatRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (element.clientHeight && chatStick.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [showTerminal, showRunLog, paneKey]);

  useLayoutEffect(() => {
    const element = termRef.current;
    if (element && termStick.current) element.scrollTop = element.scrollHeight;
  }, [read, showTerminal, paneId]);

  const send = async () => {
    const draft = draftStore.get();
    if (!pane || identifying || !draft.trim() || busy) return;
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
      if (!showTerminal) checkAfterSend.current();
      if (draftStore.get() === draft) {
        draftStore.set('');
        setExpandedDraft(false);
      }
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
  const activity = !screenOnly && conversation?.source==='agy-transcript' ? conversation.activity : undefined;
  const runState = !pane?.agent || sessionError ? null :
    prompt || pane.status==='blocked' ? 'Needs input' :
    activity==='thinking' ? 'Thinking' :
    (activity==='working' || pane.status==='working') ? 'Working' : null;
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
      {identifying && <p role="status">{notice || 'Identifying pane…'}</p>}
      {pane && !identifying && (
        <>
          <div className="ovisStatus">
            {runState && <span className="ovisAgentState" role="status" data-waiting={runState==='Needs input'}>
              <i aria-hidden="true"/><span>{runState}</span>
            </span>}
            {refreshStatus ? <span className="ovisStatusText ovisRefreshInline" role="status" title={refreshStatus}>
              {refreshStatus==='Recent pane text refreshed' ? 'Refreshed' : refreshStatus}
            </span> : <span className="ovisStatusText">
              {workspace?.label || pane.workspaceId} / {tab?.label || pane.tabId} ·{' '}
              {pane.agent || 'shell'}{!runState && ' · '+pane.status}
              {pane.cwd ? ` · ${pathFolder(pane.cwd)}` : ''}
              {pane.plan ? ` · plan ${pane.plan.done}/${pane.plan.total}` : ''}
              {pane.backgroundTasks ? ` · ${pane.backgroundTasks} background` : ''}
            </span>}
            {quota && <span className="ovisStatusQuota">{quota}</span>}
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
              onLoadCapture={e=>{
                if (chatStick.current && e.target instanceof HTMLImageElement) {
                  e.currentTarget.scrollTop = e.currentTarget.scrollHeight;
                }
              }}
              onScroll={(event) => {
                const element = event.currentTarget;
                chatStick.current =
                  element.scrollHeight - element.scrollTop - element.clientHeight < 40;
              }}
            >
              {!conversation && !markedTurns?.length && <p>Reading conversation…</p>}
              {codexFallback && (
                <small className="ovisNotice" role="status">
                  {visibleTurns.length ? (conversation?.source === 'codex-transcript'
                    ? (conversation.preview ? 'Saved dialogue in this tab · Waiting for full history' : 'Last known dialogue · Waiting for full history') : 'Recent terminal text · Waiting for full history')
                    : 'Waiting for Codex history. You can still send a message or open the terminal.'}
                </small>
              )}
              {!codexFallback && conversation && !visibleTurns.length && (
                conversation.source === 'scrollback'
                  ? <p className="ovisNotice">Waiting for chat history. Show terminal opens the raw pane.</p>
                  : <p className="ovisNotice">No messages in this conversation yet.</p>
              )}
              <Transcript key={paneKey} panelRef={chatRef} turns={visibleTurns} paneId={paneId} machineId={machineId} />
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
                        draftStore.set(qa.prompt);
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
          <OvisComposer store={draftStore} mobile={!!onClose} busy={busy}
            title={`${workspace?.label || pane.workspaceId} / ${tab?.label || pane.tabId}`}
            placeholder={showTerminal ? 'Type a command and press Send…' : `Reply to ${pane.agent || 'agent'}…`}
            expandedDraft={expandedDraft} setExpandedDraft={setExpandedDraft}
            notice={notice} send={send} />
        </>
      )}
    </div>
  );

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
            disabled={refreshStatus === 'Refreshing…'}
            run={() => {
              setRefreshStatus('Refreshing…');
              setNotice('');
              setRefresh((value) => value + 1);
              tickRef.current(true, true);
              void activeUsage?.(true);
            }}
          />
          {refreshStatus && (page!==1 || !pane || identifying) && <div className="ovisRefreshStatus" role="status"><span>{refreshStatus}</span></div>}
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
