import { showDiagnostics, timeRequest } from './device-probe.ts';
import { clampSamplerValue, modelProvider, samplerBounds } from '../server/providers.mjs';
import { fallbackContext } from '../server/prompt.mjs';
import type { CustomFont } from './fonts';
import { useState, useEffect } from 'react';
export interface Original {
  palette: Record<'bg' | 'bg2' | 'surface' | 'text' | 'textMuted' | 'accent', string>;
  look: Look;
  fit: 'cover' | 'contain';
  configured: boolean;
  desktop: boolean;
  mobile: boolean;
  live: boolean;
}
export type MemoryProfile = {
  role: 'character' | 'assistant';
  enabled: boolean;
  prompt: string;
  defaultPrompt: string;
  notices: boolean;
  count: number;
};
export type MemoryEntry = {
  id: string;
  room: string;
  content: string;
  sourceChat: string | null;
  sourceTitle: string | null;
  sourceAvailable: boolean;
  createdAt: number;
  updatedAt: number;
};
export type MemoryCall = {
  tool: string;
  query?: string;
  id?: string;
  content?: string;
  duplicate?: boolean;
  status: 'ok' | 'blocked' | 'error';
  error?: string;
  results?: {
    id: string;
    content: string;
    sourceTitle: string | null;
    sourceAvailable: boolean;
  }[];
  at: number;
};
export type ComfyGrant = {
  active?: boolean;
  enabled: boolean;
  confirm: boolean;
  horde?: boolean;
  hordeReady?: boolean;
  comfyReady?: boolean;
};
export type HordeLora = {
  name: string;
  model?: number;
  clip?: number;
  inject_trigger?: string;
  is_version?: boolean;
};
export type HordePreset = {
  id: string;
  name: string;
  values: Record<string, unknown>;
  updatedAt: number;
};
export type HordeConfig = {
  enabled: boolean;
  hasKey: boolean;
  anonymous: boolean;
  baseUrl: string;
  defaultModel: string;
  nsfw: boolean;
  censorNsfw: boolean;
  trustedWorkers: boolean;
  slowWorkers: boolean;
  r2: boolean;
  shared: boolean;
  allowDowngrade: boolean;
  activeBackend: 'comfy' | 'horde';
  updatedAt: number;
};
export type HordeStatus = {
  configured?: boolean;
  ok: boolean;
  baseUrl?: string;
  anonymous?: boolean;
  username?: string;
  userId?: number | null;
  kudos?: number | null;
  trusted?: boolean;
  concurrency?: number | null;
  workerCount?: number;
  error?: string;
};
export type HordeModel = {
  name: string;
  count: number;
  queued: number;
  jobs: number;
  eta: number;
  performance: number;
  type: string;
};
export type HordeStyle = {
  id: string;
  name: string;
  info: string;
  prompt: string;
  models: string[];
  tags: string[];
  nsfw: boolean;
  useCount: number;
  creator: string;
};
export type ComfyBinding = {
  key: string;
  label: string;
  slot: 'prompt' | 'negative' | 'seed' | 'width' | 'height' | 'steps' | 'cfg' | 'image' | 'video' | 'custom';
  nodeId: string;
  input: string;
  type: 'textarea' | 'text' | 'number' | 'slider' | 'select' | 'toggle' | 'image';
  default?: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  section: 'main' | 'advanced';
};
export type ComfyPreset = {
  name: string;
  values: Record<string, unknown>;
};
export type StabilityMatrixPackage = {
  id: string;
  displayName: string;
  packageName: string;
  version: string;
  libraryPath: string;
  isComfy: boolean;
  port?: number;
  url?: string;
};
export type StabilityMatrixModel = {
  filename: string;
  basename: string;
  category: string;
  displayName: string;
  versionName?: string;
  baseModel?: string;
  trainedWords: string[];
  tags?: string[];
  defaultWeight?: number;
  description?: string;
};
export type StabilityMatrixState = {
  path: string;
  detectedPath: string;
  packages: StabilityMatrixPackage[];
  workflowCount: number;
  models: StabilityMatrixModel[];
};
export type ComfyWorkflow = {
  id: string;
  name: string;
  source: 'comfy' | 'import' | 'stability-matrix';
  sourceFile: string | null;
  kind: 'image' | 'video' | 'mixed';
  notes: { title: string; text: string }[];
  bindings: ComfyBinding[];
  presets: ComfyPreset[];
  updatedAt: number;
};
export type ComfyNodeInput = {
  nodeId: string;
  classType: string;
  nodeTitle: string;
  input: string;
  value: unknown;
  rawType: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
};
export type ComfyStudioDraft = {
  id: string;
  room: string;
  backend?: 'comfy' | 'horde';
  workflowId: string;
  workflowName: string;
  values: Record<string, unknown>;
  promptText: string;
  chat: string | null;
  turn: string | null;
  updatedAt: number;
};
export function savedOutputNotice(job: ComfyJob) {
  const count = job.mediaIds.length;
  if (!count || !['failed', 'stopped', 'interrupted'].includes(job.status)) return '';
  return count === 1 ? '1 output saved in Gallery' : count + ' outputs saved in Gallery';
}

export type ComfyJob = {
  id: string;
  room: string;
  backend?: 'comfy' | 'horde';
  chat: string | null;
  turn: string | null;
  workflowId: string;
  workflowName: string;
  status:
    | 'queued'
    | 'running'
    | 'awaiting_approval'
    | 'studio_draft'
    | 'done'
    | 'failed'
    | 'stopped'
    | 'dismissed'
    | 'interrupted';
  promptId: string | null;
  stage: string;
  progress: number | null;
  promptText: string;
  values: Record<string, unknown>;
  rawOverrides: Record<string, unknown>;
  mediaIds: string[];
  setWallpaper?: 'both' | 'desktop' | 'mobile' | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};
export type ComfyCall = {
  tool: string;
  workflow?: string;
  summary?: string;
  prompt?: string;
  status: 'ok' | 'blocked' | 'error';
  error?: string;
  at: number;
};
export type StageReaction = {
  id:string;room:string;asset:string;enabled:boolean;at:number;
  trigger:'idle'|'writing'|'reply';phrase:string;
};
export type MediaAsset = {
  id: string;
  room: string;
  sharedGlobal: boolean;
  kind: 'image' | 'video';
  mime: string;
  filename: string;
  sizeBytes: number;
  prompt: string;
  workflowId: string | null;
  workflowName: string | null;
  params: Record<string, unknown>;
  jobId: string | null;
  chatId: string | null;
  turnId: string | null;
  createdAt: number;
};
export type NoteGrant = {
  revision: string; chat: string | null; scope: 'once' | 'chat' | 'room'; notes: string[]; enabled: boolean;
};
export type FileGrant = {
  htmlRevision?: string;
  revision: string; chat: string | null; scope: 'once' | 'chat' | 'room'; mode: 'read' | 'propose' | 'direct'; files: string[]; enabled: boolean;
};
export type FileProposal = {
  id: string; chat: string; job: string; turn: string; name: string; baseRevision: string;
  summary: string; status: 'pending' | 'applied' | 'rejected' | 'expired'; at: number;
  stale?: boolean; before?: string | null; after?: string;
};
export type ActiveJob = {
  id: string; kind: 'chat' | 'summary' | 'title' | 'compare' | 'helper' | 'comfy' | 'vault';
  status: 'running' | 'queued'; label: string; room: string | null; roomName: string;
  chat: string | null; chatTitle: string | null; model: string; at: number;
};
export type AppCall = {tool:string; status:string; summary:string; at:number};
export type CharacterEdit = {id:string;turn:string;status:'pending'|'applied'|'undone';stale:boolean};
export type PiProposal = {
  id: string;
  sessionId: string;
  jobId?: string | null;
  kind?: 'create' | 'edit';
  room: string;
  appId: string;
  expectedVersion: number;
  title: string;
  description?: string;
  summary: string;
  status: 'pending' | 'applied' | 'discarded' | 'stale' | 'revoked';
  chars: number;
  fileCount?: number;
  files?: { path: string; bytes: number }[];
  sourceChat?: string | null;
  sourceTurn?: string | null;
  stale?: boolean;
  createdAt: number;
};
export type VaultLauncher = Pick<
  VaultApp,
  'id' | 'room' | 'webApp' | 'homeRoom' | 'shared' | 'title' | 'version' | 'sourceTurn' | 'task' | 'branchLinked' | 'worldSaveId' | 'worldSaveName' | 'worldSaveRevision' | 'forkedFrom'
> & {
  chatId?: string;
  linkIcon?: string;
  linkRevision?: string;
  linkCount?: number;
  themeColor?: string;
};
export type GroupMember = {
  id: string;
  room: string;
  sourceRoom: string | null;
  name: string;
  art: boolean;
  position: number;
  active: boolean;
  joinedAt: number;
  arrivalChat: string | null;
  arrivalTurn: string | null;
  allowEarlierHistory: boolean;
  description?: string;
  personality?: string;
  scenario?: string;
  system_prompt?: string;
  modelOverride?: {
    connection: string | null;
    model: string | null;
    preset: string | null;
  } | null;
};
export type GroupTurnOrder = 'manual' | 'round_robin' | 'least_recent';
export type GroupInfo = {
  isGroup: true;
  turnOrder?: GroupTurnOrder;
  members: GroupMember[];
};
export interface Room {
  unlimitedTools?: boolean;
  piWebApps?: boolean;
  piCodingModel?: { connection: string; model: string; url: string; preset?: string } | null;
  piHost?: boolean;
  vaultApps?: VaultLauncher[];
  editRevision?:string;
  backgrounds?:Partial<Record<string,string | null>>;
  characterGrant?:{enabled:boolean;images:boolean;revision:string}|null;
  noteGrants?: NoteGrant[];
  fileGrants?: FileGrant[];
  original?: Original;
  memory?: MemoryProfile;
  comfy?: ComfyGrant;
  diagnosticDisclosures?: DiagnosticDisclosure[];
  group?: GroupInfo;
  id: string;
  art: number;
  png?: number;
  card: { name: string; first_mes: string; alternate_greetings?: string[]; [key: string]: unknown };
}
export type ContextEdit = {
  excluded?: boolean;
  pinned?: boolean;
  role?: 'user' | 'assistant' | 'system';
  order?: number;
  text?: string;
  insert?: { role: 'user' | 'assistant' | 'system'; position: 'before' | 'after'; text: string };
};
export type ContextEdits = Record<string, ContextEdit>;
export type BookInfo = {
  id: string; name: string; size: number; revision: string; global: boolean;
  rooms: string[]; chats: string[];
};
export type Chat = {
  summaries?: { ids: string[]; text: string }[];
  edits?: ContextEdits;
  id: string;
  room: string;
  title: string;
  leaf: string;
  contextId?: string | null;
  note: string;
  system?: string;
  depth?: number;
  updated: number;
  persona: string;
  personaBio?: string;
  personaSettings?: PersonaSettings | null;
  voiceCue?: boolean;
  voiceCueText?: string;
  dialogueBudget?: number | null;
};
export type Turn = {
  at: number;
  revision?: string;
  greetingSource?: string;
  bodyDeferred?: boolean;
  preview?: string;
  bodyChars?: number;
  hasCanvas?: boolean;
  id: string;
  parent: string | null;
  picture?: number;
  chat: string;
  role: 'user' | 'assistant';
  content: string;
  thought: string;
  model: string;
  stats: string | null;
  speakerId?: string;
  speakerName?: string;
};
export type Counts = {
  input: number | null;
  output: number | null;
  estimatedInput: number;
  estimatedOutput: number;
  firstMs: number | null;
};
export type Totals = Omit<Counts, 'firstMs'> & { speed: number | null };
export type Run = Job &
  Counts & {
    at: number;
    mode: string;
    reported: string | null;
    provider: string | null;
    elapsed: number | null;
    archived?: boolean;
    settings?: {
      comparison?: string;
      round?: number;
      candidate?: string;
      cost?: number;
      provider: string;
      context: number;
      contextSource?: 'reported' | 'fallback' | 'manual';
      reserve: number;
      params: Record<string, unknown>;
      extensionEffects?: ExtensionEffect[];
    } | null;
  };
export type ModelStats = Counts &
  Totals & {
    provider: string | null;
    model: string;
    attempts: number;
    completed: number;
    failed: number;
    latest: number;
  };
export type Candidate = {
  round?: number;
  seed?: number;
  name: string;
  model: string;
  server: string;
  connection?: string;
  preset?: string;
  variant?: string;
  job?: string;
  turn?: string;
  original?: boolean;
  staged?: boolean;
  tuning?: Partial<Tuning>;
  cost?: number;
  error?: string;
  extension?: { id: string; config: Record<string, number | string> };
  extensionEffects?: ExtensionEffect[];
};
export type ExtensionEffect = {
  id: string;
  name: string;
  version: string;
  scope: string;
  field: string;
  range?: [number, number];
  step?: number;
  value: number | string | null;
  replaced: number | string | null;
  reason: string;
};
export type ChatExtension = {
  id: string;
  name: string;
  version: string;
  description: string;
  parameter: string;
  scope: 'off' | 'branch' | 'chat';
  active: boolean;
  anchorTurn: string | null;
  config: Record<string, number | string>;
  lastEffect: {
    field: string;
    value: number | string;
    replaced: number | string | null;
    range: [number, number] | null;
    job: string | null;
    mode: string;
    at: number;
  } | null;
  updated: number | null;
};
export type Comparison = {
  id: string;
  parent: string;
  kept?: string | null;
  saved: number;
  status: string;
  candidates: Candidate[];
};
export type ViewBlock = {
  id:string;
  type:'text'|'stat'|'meter'|'field'|'image'|'list'|'choices'|'map';
  points?:{name:string;x:number;y:number}[];
  label?:string; text?:string; value?:number; max?:number; items?:string[];
  source?:'portrait'|'wallpaper'; wide?:boolean; bind?:string;
};
export type Scene = {
  id:string;revision:number;title:string;theme:string;layout:'stack'|'columns';blocks:ViewBlock[];
};
export type ConsistencyTrial = {
  id: string;
  request: string;
  refinements?: string[];
  control: 'note' | 'system';
  proposedText: string;
  proposedDepth: number | null;
  previousText: string;
  previousDepth: number;
  explanation: string;
  affectedParts: string[];
  trialText: string | null;
  trialThought?: string | null;
  trialModel: string | null;
  targetMemberId?: string | null;
  targetMemberName?: string | null;
  comparedTurnId?: string | null;
  model: string;
  at: number;
};
export type BranchThinking = Pick<Tuning,'thinking'|'reasoning_effort'|'reasoning_budget'>;
export type Thread = {
  canvasCopies?: Record<string,string>;
  thinking?: Record<string,{revision:string;value:BranchThinking}>;
  pagedSettings?: boolean;
  pagedBodies?: boolean;
  pageSize?: number;
  liveView?:{enabled:true;revision:string;scene:Scene|null}|null;
  displayValues?:{revision:number;values:Record<string,string|number>;bindings:{decoration:string[];view:string[]}};
  canvasVersion?:string;
  characterEdits?:CharacterEdit[];
  fileProposals?: FileProposal[];
  piProposals?: PiProposal[];
  recentActions?: (AppCall & {job:string;turn:string;receipt:number;reply:string|null})[];
  appActivity?: (AppCall & {job:string;turn:string;receipt:number})[];
  comparison?: Comparison;
  comparisons?: Comparison[];
  replyTips?: string[];
  recovery?: string;
  labels?: Record<string, { name: string; starred: boolean }>;
  summaryPreview?: { job: string; model: string; text: string };
  consistencyTrial?: ConsistencyTrial | null;
  consistencyTrials?: Record<string, ConsistencyTrial> | null;
  backups?: { id: string; at: number; size: number }[];
  runs?: Run[];
  comfyJobs?: ComfyJob[];
  extensions?: ChatExtension[];
  chat: Chat;
  turns: Turn[];
};
export type LlamaSwapModel = {
  id: string;
  name?: string;
  description?: string;
  state: 'ready' | 'starting' | 'stopping' | 'stopped' | 'unknown';
  unlisted?: boolean;
  engine?: string | null;
  ttl?: number | null;
  cmd?: string;
  proxy?: string;
  since?: number | null;
};
export type LlamaSwapError = {
  model?: string;
  message: string;
  at: number;
};
export type LlamaSwapSummaryConn = {
  id: string;
  name: string;
  connected: boolean;
  error: string | null;
  models: LlamaSwapModel[];
  lastError: LlamaSwapError | null;
};
export type LlamaSwapSummary = {
  configured: boolean;
  connections: LlamaSwapSummaryConn[];
};
export type LlamaSwapInflight = {
  id: string;
  model: string;
  path?: string;
  startedAt: number;
};
export type LlamaSwapActivity = {
  id: number | string;
  timestamp?: string;
  model: string;
  req_path?: string;
  resp_status_code?: number;
  duration_ms?: number;
  tokens?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_tokens?: number;
    prompt_per_second?: number;
    tokens_per_second?: number;
  };
};
export type LlamaSwapStats = {
  total_requests?: number;
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_cache_tokens?: number;
  prompt_histogram?: { p50?: number; p95?: number };
  gen_histogram?: { p50?: number; p95?: number };
};
export type LlamaSwapState = {
  configured: boolean;
  connections: { id: string; name: string; url: string }[];
  selected: string | null;
  connected?: boolean;
  version?: string | null;
  error?: string | null;
  models?: LlamaSwapModel[];
  inflight?: LlamaSwapInflight[];
  profiles?: { active: string | null; list: string[] };
  activity?: LlamaSwapActivity[];
  stats?: LlamaSwapStats | null;
  logs?: {
    upstream: string[];
    proxy: string[];
    timeline?: { source: 'upstream' | 'proxy'; line: string; at: number }[];
  };
  lastError?: LlamaSwapError | null;
};
export type ThinkingSupport = {
  levels: string[];
  source: 'discovered' | 'probed' | 'fallback';
  checkedAt: number;
};
export const THINKING_LEVEL_LABELS: Record<string, string> = {
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};
export function thinkingLevelLabel(level: string): string {
  return THINKING_LEVEL_LABELS[level] || (level ? level[0].toUpperCase() + level.slice(1) : '');
}
export type Connection = {
  id: string;
  name: string;
  url: string;
  provider: string;
  hasKey?: boolean;
  router?: string;
  models: string[];
  limits?: Record<string, number>;
  capabilities?: Record<string, string[]>;
  engines?: Record<string, string>;
  thinkingLevels?: Record<string, ThinkingSupport>;
};
export type CustomModel = {
  id: string;
  name: string;
  connection: string;
  model: string;
  tuning: Partial<Tuning>;
  updated: number;
};
export type ModelChoice = {
  id: string;
  name: string;
  baseRef: string;
  baseModel: string;
  connectionId: string;
  server: string;
  provider: string;
  router?: string;
  shared: boolean;
  automatic?: boolean;
  supported?: string[];
  capacity?: number;
  thinkingSupport?: ThinkingSupport;
  custom?: CustomModel;
};
export function modelChoices(connections: Connection[], customModels: CustomModel[] = []): ModelChoice[] {
  const counts = new Map<string, number>();
  for (const api of connections) for (const id of api.models) counts.set(id, (counts.get(id) || 0) + 1);
  const byConn = new Map(connections.map((c) => [c.id, c]));
  const duplicateName = (api: Connection) =>
    connections.some((other) => other.id !== api.id && other.name === api.name);
  const serverOf = (api: Connection) => (duplicateName(api) ? api.name + ' · ' + api.url : api.name);
  const baseChoices: ModelChoice[] = connections.flatMap((api) => {
    const server = serverOf(api);
    return api.models.map((name) => ({
      id: api.id + ':' + name,
      name,
      baseRef: api.id + ':' + name,
      baseModel: name,
      connectionId: api.id,
      server,
      provider: modelProvider(api, name),
      automatic: api.provider === 'auto',
      router: api.router,
      shared: counts.get(name)! > 1,
      supported:
        api.capabilities && Object.hasOwn(api.capabilities, name) ? api.capabilities[name] : undefined,
      capacity: api.limits && Object.hasOwn(api.limits, name) ? api.limits[name] : undefined,
      thinkingSupport:
        api.thinkingLevels && Object.hasOwn(api.thinkingLevels, name)
          ? api.thinkingLevels[name]
          : undefined,
    }));
  });
  const customChoices: ModelChoice[] = [];
  for (const cm of customModels || []) {
    const api = byConn.get(cm.connection);
    if (!api || !api.models.includes(cm.model)) continue;
    customChoices.push({
      id: 'custom:' + cm.id,
      name: cm.name,
      baseRef: cm.connection + ':' + cm.model,
      baseModel: cm.model,
      connectionId: cm.connection,
      server: serverOf(api),
      provider: modelProvider(api, cm.model),
      automatic: api.provider === 'auto',
      router: api.router,
      shared: false,
      supported:
        api.capabilities && Object.hasOwn(api.capabilities, cm.model)
          ? api.capabilities[cm.model]
          : undefined,
      capacity:
        api.limits && Object.hasOwn(api.limits, cm.model) ? api.limits[cm.model] : undefined,
      thinkingSupport:
        api.thinkingLevels && Object.hasOwn(api.thinkingLevels, cm.model)
          ? api.thinkingLevels[cm.model]
          : undefined,
      custom: cm,
    });
  }
  return [...customChoices, ...baseChoices];
}
export type Note = { id: string; room: string; title: string; body: string };
export type Job = {
  queue?: { position: number; total: number; waiting?: boolean };
  progress?: { current: number; total: number };
  connection?: string | null;
  preset?: string | null;
  mode: string;
  id: string;
  chat: string;
  status: string;
  error: string | null;
  target: string | null;
  model: string;
};
export type PersonaSettings = {
  portrait: string | null;
  position: 'before_char' | 'after_char' | 'at_depth';
  role: 'system' | 'user' | 'assistant';
  depth: number;
};
export type Persona = PersonaSettings & {
  id: string;
  revision: string | null;
  name: string;
  description: string;
  isDefault: number;
};
export const portraitUrl = (id: string) => '/api/portrait?id=' + encodeURIComponent(id);
export type InstalledAppRule = {
  trigger: string;
  condition?: string;
  effect: string;
};

export type InstalledApp = {
  id: string;
  name: string;
  kind: 'window' | 'background' | 'hybrid';
  builtin: boolean;
  version: string;
  author: string;
  description: string;
  rules: InstalledAppRule[];
  access: string[];
  paused: boolean;
  lastRunAt: number | null;
  installedAt: number;
  updatedAt: number;
};

export type EventRule = {
  id: string;
  room: string | null;
  name: string;
  author: string;
  trigger: 'phrase_match' | 'timer' | 'app_event';
  pattern: string;
  condition: Record<string, unknown>;
  effect: 'add_note' | 'queue_notice';
  effectConfig: { title?: string; body?: string; notice?: string };
  cooldownMs: number;
  maxReplies: number;
  callBudget: number;
  callsUsed: number;
  repliesUsed: number;
  paused: boolean;
  lastTriggeredAt: number | null;
  createdAt: number;
  updatedAt: number;
  disclosure: { startsBy: string; leavesBloom: string; canChange: string };
};

export type EventRuleRun = {
  id: string;
  ruleId: string;
  room: string | null;
  chat: string | null;
  triggerType: string;
  status: string;
  reason: string;
  modelCalls: number;
  output: { effect?: string; noteId?: string; title?: string; notice?: string } | null;
  at: number;
  eventId?: string | null;
};

export type DesktopScope = 'chat' | 'room' | 'global';
export type DesktopPresentation = {
  mode: import('./presentation').PresentationMode;
  desktopApp: `vault-${string}` | null;
  missing?: boolean;
};
export type SavedWindowRect = { id: string; rect: { x: number; y: number; w: number; h: number }; hidden?: boolean };
export type DesktopConfig = {
  id: string;
  room: string;
  name: string;
  scope?: 'room' | 'chat';
  appearanceOnly?: boolean;
  windows: SavedWindowRect[];
  presentation?: DesktopPresentation;
  hasDecoration?: boolean;
  updatedAt: number;
};
export type DesktopAppearanceEntry = {
  data: { look?: Partial<Look>; theme?: Record<string, unknown> };
  revision: string;
  updated: number;
};
export type AppVisibility = { hidden: AppId[]; revision: string };
export type DesktopAppearancesState = {
  global: DesktopAppearanceEntry | null;
  rooms: Record<string, DesktopAppearanceEntry>;
  chats: Record<string, DesktopAppearanceEntry>;
};
export type ScopedWallpaper = {
  scopeType: 'global' | 'chat';
  scopeId: string;
  room: string | null;
  view: 'desktop' | 'mobile';
  revision: string;
  live?: number;
};
export type DesktopDecorationMeta = {
  scopeType: 'room' | 'chat';
  scopeId: string;
  room: string;
  revision: string;
  updated: number;
  bindings?: string[];
};
export type DesktopHistoryEntry = {
  id: string;
  scopeType: 'room' | 'chat';
  scopeId: string;
  room: string;
  actor: string;
  actorKind: 'user' | 'ai';
  action: string;
  summary: string;
  chatTurn?: string | null;
  created: number;
};
export type Data = {
  assistantConfig?: { name: string; instructions: string; operatorPrivileges: boolean; welcomed: boolean };
  fonts?: CustomFont[];
  wallpapers?: { room: string; view: string; revision: string; live?: number }[];
  desktopAppearances?: DesktopAppearancesState;
  appVisibility?: { rooms: Record<string, AppVisibility>; chats: Record<string, AppVisibility> };
  desktopConfigs?: Record<string, DesktopConfig[]>;
  scopedWallpapers?: ScopedWallpaper[];
  desktopDecorations?: DesktopDecorationMeta[];
  desktopHistoryVersion?: string;
  modelStats?: ModelStats[];
  personas?: Persona[];
  basePersona?: string;
  comfy?: {
    url: string;
    workflows: ComfyWorkflow[];
    jobs: ComfyJob[];
    studioDrafts?: Record<string, ComfyStudioDraft>;
    stabilityMatrix?: StabilityMatrixState;
    horde?: HordeConfig & { presets: HordePreset[] };
  diagnostics?: DiagnosticState;
  };
  media?: MediaAsset[];
  reactions?:StageReaction[];
  diagnostics?: DiagnosticState;
  rooms: Room[];
  trashedChats?: { id: string; room: string; title: string; token: string; at: number }[];
  trashedRooms: { id: string; token: string; at: number; name: string; chats: number }[];
  chats: Chat[];
  connections: Connection[];
  customModels?: CustomModel[];
  favoriteModels?: string[];
  jobs: Job[];
  filesRevision: string;
  activeJobs?: ActiveJob[];
  installedApps?: InstalledApp[];
  eventRules?: EventRule[];
  eventRuleRuns?: EventRuleRun[];
  notes: Note[];
  trashedNotes?: { token:string; room:string; title:string; at:number }[];
  lorebooks?: BookInfo[];
};
export type DiagnosticReport = {
  schema: string;
  jobKind: string;
  workflowKind: 'image' | 'video';
  jobStatus: 'failed' | 'interrupted';
  stage: string;
  nodeType: string | null;
  errorCode: string;
  reason: string;
  expectedType: string | null;
  actualType: string | null;
  timing: { durationMs: number };
  retryStatus: { attempted: number; retried: boolean; cancelled: boolean };
  httpStatus?: number;
};
export type DiagnosticPreview = {
  approvalId: string;
  jobId: string;
  jobRevision: string;
  settingsRevision: string;
  expiresAt: number;
  destination: {
    connectionId: string;
    connectionName: string;
    modelId: string;
    remote: boolean;
    label: string;
  };
  report: DiagnosticReport;
  systemPrompt: string;
};
export type DiagnosticDisclosure = {
  id: string;
  room: string;
  chat: string | null;
  jobId: string;
  workflowName: string;
  destinationLabel: string;
  destinationRemote: boolean;
  status: string;
  summary: string;
  payloadHash: string;
  createdAt: number;
};
export type DiagnosticState = {
  enabled: boolean;
  revision: string;
  updatedAt: number;
  disclosures: DiagnosticDisclosure[];
};
export type SystemInfo = {
  cpu: string;
  load: number;
  free: number;
  total: number;
  uptime: number;
  gpu: string[][];
};
export type Result = {
  leaf?: string;
  suggestion?: string;
  chat?: string;
  deleted?: string;
  room?: string;
  connection?: string;
  model?: string;
  modelCount?: number;
  modelWarning?: string;
  id?: string;
  memory?: MemoryProfile;
  entry?: MemoryEntry;
  comfy?: ComfyGrant;
  workflow?: ComfyWorkflow;
  job?: ComfyJob;
  asset?: MediaAsset;
  count?: number;
  url?: string;
  customModel?: CustomModel;
  stabilityMatrix?: StabilityMatrixState;
  trial?: ConsistencyTrial;
  kept?: boolean;
  discarded?: boolean;
  control?: 'note' | 'system';
  member?: GroupMember;
  members?: GroupMember[];
};
export type Action = (type: string, input?: object) => Promise<Result | undefined>;
export async function api<T = Result>(type: string, input?: object, signal?: AbortSignal): Promise<T> {
  const finish = timeRequest(type);
  if (!finish) return requestApi<T>(type, input, signal);
  try {
    const response = await requestApi<T>(type, input, signal);
    finish(true);
    return response;
  } catch (error) {
    finish(false);
    throw error;
  }
}
async function requestApi<T>(type: string, input?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch(
    '/api/' + type,
    input === undefined
      ? { signal }
      : {
          signal,
          method: 'POST',
          headers: { 'X-Bloom': '1' },
          body: input instanceof File ? input : JSON.stringify(input),
        },
  );
  const data = await res.json();
  if (!res.ok && data.ownerRequired) location.reload();
  if (!res.ok) throw Object.assign(Error(data.error), { status:res.status });
  return data;
}
export function readPref<T>(key: string, initial: T): T {
  try {
    return JSON.parse(localStorage.getItem('bloom-a.' + key) ?? 'null') ?? initial;
  } catch {
    return initial;
  }
}
export function usePref<T>(key: string, initial: T) {
  const name = 'bloom-a.' + key;
  const state = useState<T>(() => readPref(key,initial));
  useEffect(() => {
    try {
      localStorage.setItem(name, JSON.stringify(state[0]));
    } catch {}
  }, [name, state[0]]);
  return state;
}
export const groupMemberArt = (memberId: string) => '/api/group-member-art?id=' + encodeURIComponent(memberId);
export const art = (room: Room) => (room.art ? '/api/art?id=' + room.id + '&v=' + (room.editRevision || 'initial') : '');
export function branch(thread: Thread) {
  const map = new Map(thread.turns.map((t) => [t.id, t]));
  const path: Turn[] = [];
  let node = map.get(thread.chat.leaf);
  while (node) {
    path.push(node);
    node = node.parent ? map.get(node.parent) : undefined;
  }
  return path.reverse();
}
export const tuningDefaults = {
  temperature: 0.8 as number | '',
  top_p: 0.95 as number | '',
  max_tokens: '' as number | '',
  autoReply: true,
  context: fallbackContext,
  autoContext: true,
  top_k: '',
  min_p: '',
  repeat_penalty: '',
  seed: '',
  presence_penalty: '',
  frequency_penalty: '',
  nsigma: '',
  adaptive_target: '',
  adaptive_decay: '',
  dry_multiplier: '',
  dry_base: '',
  dry_allowed_length: '',
  dry_penalty_last_n: '',
  xtc_probability: '',
  xtc_threshold: '',
  repeat_last_n: '',
  dynatemp_range: '',
  dynatemp_exponent: '',
  mirostat: '',
  mirostat_tau: '',
  mirostat_eta: '',
  stop: [] as string[],
  dry_sequence_breakers: [] as string[],
  samplers: [] as string[],
  cache_prompt: '',
  grammar: '',
  json_schema: '',
  logit_bias: {} as Record<string, number>,
  banned_strings: [] as string[],
  chat_template: '',
  template_values: {} as Record<string, string | boolean | number>,
  reasoning_effort: '',
  route_order: [] as string[],
  allow_fallbacks: '',
  reasoning_budget: '' as number | '',
  reasoning_budget_message: '',
  thinking: 'auto',
  system: '',
  authorNote: '',
};
export type Tuning = typeof tuningDefaults;
export function defaultsFor(engine: string): Tuning {
  // Let OpenAI choose sampling defaults for models that restrict these settings.
  return engine === 'openai' ? { ...tuningDefaults, temperature: '', top_p: '' } : tuningDefaults;
}
export function tuningFor(engine: string, saved?: Tuning, capacity?: number): Tuning {
  const baseDefaults = defaultsFor(engine);
  const tune = { ...baseDefaults, ...saved };
  if (capacity && (!saved || (saved.autoContext == null && saved.context === fallbackContext)))
    tune.context = capacity;
  // Preserve a deliberate manual window from before the Auto checkbox.
  if (saved && saved.autoContext == null && saved.context && saved.context !== fallbackContext)
    tune.autoContext = false;
  // Migrate the legacy 2,048 default reply limit to Auto while keeping deliberate manual caps.
  if (saved && saved.autoReply == null) {
    if (saved.max_tokens === 2048 || saved.max_tokens === '') {
      tune.max_tokens = '';
      tune.autoReply = true;
    } else if (saved.max_tokens) {
      tune.autoReply = false;
    }
  }
  // Older presets may pair Thinking On with a zero OpenRouter budget.
  // Consume the zero so the next explicit On starts without a conflicting limit.
  if (engine === 'openrouter' && tune.reasoning_budget !== '' && Number(tune.reasoning_budget) === 0) {
    tune.thinking = 'off';
    tune.reasoning_budget = '';
  } else if (engine === 'openrouter' && tune.reasoning_budget !== '' && Number(tune.reasoning_budget) > 0) {
    tune.reasoning_effort = '';
  }
  const record = tune as Record<string, unknown>;
  const fallbackRecord = baseDefaults as Record<string, unknown>;
  for (const key of Object.keys(samplerBounds)) {
    const raw = record[key];
    if (raw === '' || raw == null) continue;
    const clamped = clampSamplerValue(engine, key, raw);
    record[key] = clamped === undefined ? fallbackRecord[key] : clamped;
  }
  const minContext = capacity && capacity < 512 ? Math.max(1, Math.round(capacity)) : 512;
  const maxContext = Math.max(2097152, capacity ?? 0);
  const ctxNum = Number(tune.context);
  tune.context = Number.isFinite(ctxNum)
    ? Math.min(maxContext, Math.max(minContext, Math.round(ctxNum)))
    : (capacity ?? fallbackContext);
  return tune;
}
export function profile(ref: string, t: Tuning, capacity?: number) {
  const [connection, ...rest] = ref.split(':');
  const { context, autoContext, autoReply, system, authorNote, thinking, ...values } = t;
  const params: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(values)) {
    if (v === '' || v == null) continue;
    if (key === 'cache_prompt' || key === 'allow_fallbacks') params[key] = v === 'on';
    else if (typeof v === 'object') {
      if (Object.keys(v).length) params[key] = v;
    } else if (
      ['reasoning_budget_message', 'reasoning_effort', 'grammar', 'json_schema', 'chat_template'].includes(key)
    )
      params[key] = v;
    else if (Object.hasOwn(samplerBounds, key)) {
      const clamped = clampSamplerValue('', key, v);
      if (clamped !== undefined) params[key] = clamped;
    } else {
      const num = Number(v);
      if (Number.isFinite(num)) params[key] = num;
    }
  }
  if (thinking !== 'auto') params.chat_template_kwargs = { enable_thinking: thinking === 'on' };
  const maxContext = Math.max(2097152, capacity ?? 0);
  const ctxNum = Number(context);
  const manualContext = Number.isFinite(ctxNum)
    ? Math.min(maxContext, Math.max(512, Math.round(ctxNum)))
    : fallbackContext;
  const reserve =
    t.max_tokens === '' ? 0 : (clampSamplerValue('', 'max_tokens', t.max_tokens) ?? 0);
  return {
    connection,
    model: rest.join(':'),
    params,
    context: autoContext ? (capacity ?? fallbackContext) : manualContext,
    autoContext,
    contextSource: autoContext ? (capacity ? 'reported' : 'fallback') : 'manual',
    reserve,
    system,
    authorNote: authorNote || '',
  };
}
export const appList = {
  rooms: ['Characters', 'Users', '#ffb951'],
  models: ['Models', 'Cpu', '#61cafa'],
  llamaswap: ['llama-swap', 'RefreshCw', '#4ade80'],
  chats: ['Chats', 'GitBranch', '#ce8dfc'],
  media: ['Media Studio', 'Images', '#f0a868'],
  canvas: ['Canvas', 'PanelsTopLeft', '#50c9ef'],
  lorebooks: ['Lorebooks', 'BookMarked', '#d7b1ff'],
  files: ['Files', 'Folder', '#f1c073'],
  notes: ['Notes', 'FileText', '#5be1ad'],
  system: ['System', 'Activity', '#73d7cb'],
  agents: ['Agents', 'Terminal', '#ff9874'],
  ovis: ['Ovis', 'CodeXml', '#ff9874'],
  pi: ['Pi Agent', 'Brain', '#9ce6ff'],
  plan: ['Project Plan', 'BookOpen', '#a6d9bf'],
  themes: ['Themes', 'Palette', '#75dfd9'],
  settings: ['Settings', 'Settings', '#ff9aba'],
  diagnostics: ['Diagnostics', 'ChartNoAxesColumn', '#80dbd1'],
} as const;
export type AppId = keyof typeof appList | `vault-${string}` | `canvas-${string}`;
export const ids = (Object.keys(appList) as (keyof typeof appList)[])
  .filter(id => id !== 'ovis' || (typeof document!=='undefined' && document.querySelector('meta[name=bloom-legacy-ovis]')))
  .filter(id => id !== 'diagnostics' || showDiagnostics);
export type WallFit = '' | 'cover' | 'contain';
export type WallFrame = {
  x: number;
  y: number;
  zoom: number;
  fit: WallFit;
};
export const lookDefaults = {
  adaptive: true,
  autoTint: true,
  opacity: 72,
  mobile: 22,
  blur: 16,
  bubble: 48,
  frost: 10,
  size: 14,
  font: '',
  x: 50,
  y: 42,
  zoom: 100,
  fit: '' as WallFit,
  frames: {} as Partial<Record<'desktop' | 'mobile', Partial<WallFrame>>>,
  accent: '#aab8d4',
  icons: false,
  cards: true,
  scene: '' as '' | 'vignette' | 'hearth' | 'paper' | 'crt',
  sceneStrength: 55,
};
export type Look = typeof lookDefaults;

export type CanvasLibraryEntry = {
  turnId: string;
  chatId: string;
  chatTitle: string;
  title: string;
  createdAt: number;
  hasSave: boolean;
  versionCount: number;
};

export type CanvasSaveVersion = {
  id: string;
  kind: 'save' | 'restore' | 'clear';
  summary: string;
  bytes: number;
  fileCount?: number;
  hasState: boolean;
  branchLinked?: boolean;
  createdAt: number;
  current: boolean;
};

export type VaultTask = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
  label: string;
  created: number;
  finished: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  available: number;
};
export type VaultWorldSave = {
  id: string;
  name: string;
  revision: number;
  hasState: boolean;
  stateBytes: number;
  linkedAppCount: number;
  rooms: string[];
  createdAt: number;
  updatedAt: number;
};
export type VaultApp = {
  webApp?: {id:string; version:string};
  task?: VaultTask;
  branchLinked?: boolean;
  homeRoom?: string;
  shared?: boolean;
  sharedRooms?: string[];
  id: string;
  room: string;
  title: string;
  description: string;
  version: number;
  bytes: number;
  hasState: boolean;
  worldSaveId?: string;
  worldSaveName?: string;
  worldSaveRevision?: number;
  forkedFrom?: string;
  sourceChat?: string;
  sourceTurn?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
};

export type VaultAppVersion = {
  id: string;
  version: number;
  title: string;
  note: string;
  chars: number;
  fileCount?: number;
  createdAt: number;
  current: boolean;
};

export type CanvasLibrary = {
  chatCanvases: CanvasLibraryEntry[];
  roomCanvases: CanvasLibraryEntry[];
  hiddenCanvases: CanvasLibraryEntry[];
  vaultApps: VaultApp[];
  trashedApps: VaultApp[];
};
