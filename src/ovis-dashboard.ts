export type OvisRunLogCategory = 'all' | 'tools' | 'errors';

export type OvisRunLogEntry = {
  id: string;
  ts: string | null;
  kind: 'tool' | 'shell' | 'task' | 'notice' | 'error';
  title: string;
  detail: string;
  status: string;
};

export type OvisQuickAction = {
  id: string;
  label: string;
  prompt: string;
  /** Strictly false — quick actions only prefill the composer draft and never auto-execute shell commands. */
  autoExecute: false;
};

export const MAX_OVIS_QUICK_ACTIONS = 12;
let quickActionSeq = 0;

export const DEFAULT_OVIS_QUICK_ACTIONS: OvisQuickAction[] = [
  {
    id: 'qa-status',
    label: 'Status summary',
    prompt: 'Summarize current workspace status, modified files, and any blockers.',
    autoExecute: false,
  },
  {
    id: 'qa-diff',
    label: 'Review diff',
    prompt: 'Review my uncommitted changes and flag bugs or regressions.',
    autoExecute: false,
  },
  {
    id: 'qa-tests',
    label: 'Suggest tests',
    prompt: 'List the targeted tests we should run next to verify our recent edits.',
    autoExecute: false,
  },
  {
    id: 'qa-explain',
    label: 'Explain error',
    prompt: 'Explain the latest error from the run log and propose a minimal fix.',
    autoExecute: false,
  },
];

export function normalizeQuickActions(raw: unknown): OvisQuickAction[] {
  if (!Array.isArray(raw)) return DEFAULT_OVIS_QUICK_ACTIONS.map((a) => ({ ...a }));
  const seen = new Set<string>();
  const out: OvisQuickAction[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_OVIS_QUICK_ACTIONS; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label ?? '').trim().slice(0, 40);
    const prompt = String(item.prompt ?? '').trim().slice(0, 600);
    if (!label || !prompt) continue;
    const id = String(item.id ?? `qa-${i + 1}`).trim().slice(0, 60) || `qa-${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label, prompt, autoExecute: false });
  }
  return out;
}

export function addQuickAction(
  list: OvisQuickAction[],
  draft: { label: string; prompt: string },
): OvisQuickAction[] {
  const clean = normalizeQuickActions(list);
  if (clean.length >= MAX_OVIS_QUICK_ACTIONS) return clean;
  const label = String(draft.label || '').trim().slice(0, 40);
  const prompt = String(draft.prompt || '').trim().slice(0, 600);
  if (!label || !prompt) return clean;
  quickActionSeq += 1;
  const id = `qa-${Date.now().toString(36)}-${quickActionSeq}`;
  return [...clean, { id, label, prompt, autoExecute: false }];
}

export function removeQuickAction(list: OvisQuickAction[], id: string): OvisQuickAction[] {
  return normalizeQuickActions(list).filter((a) => a.id !== id);
}

type LoosePart = {
  kind: string;
  text?: string;
  name?: string;
  summary?: string;
  status?: string;
  error?: boolean;
  command?: string;
  stdout?: string;
  stderr?: string;
  tasks?: { id: string; title: string; status: string; result?: string }[];
  skill?: { name: string; status: string };
};

type LooseTurn = {
  role: 'user' | 'assistant';
  ts: string | null;
  parts: LoosePart[];
};

export function buildOvisRunLog(
  turns: LooseTurn[] | undefined,
  filter: OvisRunLogCategory = 'all',
): OvisRunLogEntry[] {
  if (!Array.isArray(turns) || !turns.length) return [];
  const entries: OvisRunLogEntry[] = [];
  let seq = 0;

  for (const turn of turns) {
    for (const part of turn.parts || []) {
      if (part.kind === 'tool' || part.kind === 'tool_use' || part.kind === 'tool_call') {
        seq += 1;
        const isErr = part.error === true || String(part.status || '').toLowerCase() === 'error';
        entries.push({
          id: `log-${seq}`,
          ts: turn.ts,
          kind: isErr ? 'error' : 'tool',
          title: String(part.name || 'Tool call'),
          detail: String(part.summary || part.text || '').trim().slice(0, 240),
          status: isErr ? 'error' : String(part.status || 'ok'),
        });
      } else if (part.kind === 'shell') {
        seq += 1;
        const hasErr = Boolean(part.stderr && part.stderr.trim());
        entries.push({
          id: `log-${seq}`,
          ts: turn.ts,
          kind: hasErr ? 'error' : 'shell',
          title: String(part.command || 'Shell command').slice(0, 120),
          detail: String((hasErr ? part.stderr : part.stdout) || '').trim().slice(0, 240),
          status: hasErr ? 'stderr' : 'ok',
        });
      } else if (part.kind === 'task_result' && Array.isArray(part.tasks)) {
        for (const task of part.tasks) {
          seq += 1;
          const isErr = /fail|error/i.test(String(task.status || ''));
          entries.push({
            id: `log-${seq}`,
            ts: turn.ts,
            kind: isErr ? 'error' : 'task',
            title: String(task.title || task.id || 'Task'),
            detail: String(task.result || '').trim().slice(0, 240),
            status: String(task.status || 'done'),
          });
        }
      } else if (part.kind === 'notice' || part.kind === 'compact') {
        seq += 1;
        const txt = String(part.text || '').trim();
        const isErr = /\b(error|failed|denied|aborted)\b/i.test(txt);
        entries.push({
          id: `log-${seq}`,
          ts: turn.ts,
          kind: isErr ? 'error' : 'notice',
          title: part.kind === 'compact' ? 'Context compacted' : 'Notice',
          detail: txt.slice(0, 240),
          status: isErr ? 'error' : 'info',
        });
      }
    }
  }

  if (filter === 'tools') {
    return entries.filter((e) => e.kind === 'tool' || e.kind === 'shell' || e.kind === 'task');
  }
  if (filter === 'errors') {
    return entries.filter((e) => e.kind === 'error');
  }
  return entries;
}
