import { useChatDraft, type DraftSource } from './drafts';
import { GpuLabel } from './system-readings';
import { useStreamingThread, type ChatStreams } from './chat-stream';
import { AppActivity } from './activity';
import { ChatExtensions } from './extensions';
import { CompactLiveView, LiveView, ViewSettings, useViewLayout } from './live-view';
import { CharacterReview } from './character-edit';
import {
  ComparisonReplies,
  laneKey,
  modelRef,
  type CompareDraftEntry,
  type FocusedComparison,
} from './compare';
import { summarySource } from '../server/context.mjs';
import { Summary } from './summary';
import { notesGrant, fileGrant, pausedBuiltins } from '../server/app-tools.mjs';
import { draftPrompt, budgetStatus, promptTools, maxRegens } from '../server/prompt.mjs';
import { GenerationDetails, PromptInspector, type PromptProfile } from './inspector';
import { alternative, totals, visibleReply } from './history';
import { Fragment, memo, useState, useRef, useLayoutEffect, useEffect, useMemo } from 'react';
import {
  api,
  art,
  groupMemberArt,
  portraitUrl,
  branch,
  type Action,
  type Chat,
  type Thread,
  type Comparison,
  type InstalledApp,
  type Job,
  type ModelChoice,
  type MediaAsset,
  type ComfyJob,
  type PiProposal,
  savedOutputNotice,
  thinkingLevelLabel,
  type Run,
  type Turn,
  type Look,
  type Room,
} from './api';
import { ChatContext, FindList, LinkRow } from './menus';
import { prose } from './prose';
import { Btn, Icon, Pop } from './ui';
import { FloatingHtmlWindow, Game, HtmlActions, htmlProposal } from './canvas';
import { GroupCastModal } from './group';
import './chat-mobile.css';
export { Canvas, htmlOf } from './canvas';

export type Sheet = 'peek' | 'compact' | 'half' | 'full';
export type ChatProps = {
  streams: ChatStreams;
  wallpaper: string;
  frame: import('./desktop').ChatFrame;
  owner: string;

  room: Room;
  rooms?: Room[];
  thread: Thread;
  pageSize?: number;
  hydrateTurns?: (ids: string[]) => Promise<void>;
  chats: Chat[];
  media?: MediaAsset[];
  job?: Job;
  thinking?: string;
  thinkingLevels?: string[];
  reasoningEffort?: string;
  supported?: string[];
  installedApps?: InstalledApp[];
  choices: ModelChoice[];
  canSwitch: boolean;
  chatTheme?: { active: boolean; toggle: () => void };
  resetThinking?:()=>void;
  changeThinking: (v: string, effort?: string) => void;
  model: string;
  profile: PromptProfile;
  look: Look;
  act: Action;
  mobile: boolean;
  askOpen?: boolean;
  onAsk?: () => void;
  openSummarySeq?: number;
  sheet: Sheet;
  setSheet: (s: Sheet) => void;
  compact?: boolean;
  setCompact?: (next: boolean) => void;
  hideChat?: () => void;
  sheetHeight?: string | null;
  setSheetHeight?: (h: string | null) => void;
  choose: (id: string) => void;
  tabs: string[];
  closeTab: (id: string) => void;
  open: (id: string) => void;
  openStudioDraft: (job: ComfyJob) => void;
  closePopup: () => void;
  split: boolean;
  secondary?: boolean;
  toggleSplit: () => void;
  drafts: DraftSource;
  attach: (value?: Blob) => void;
  setDraft: (s: string) => void;
  swapStrip?: {
    ready?: boolean;
    loading?: { model: string; since: number; stopping?: boolean; estimated?: boolean };
    error?: { model?: string; message: string };
    onLogs: () => void;
    onStopSwap?: () => void;
    onDismissError?: () => void;
  };
  regens: number;
  setRegens: (value: number) => void;
  models?: string[];
  testModels: (entries: CompareDraftEntry[], add?: Comparison, repeats?: number, speakerId?: string) => Promise<boolean>;
  tweakComparison?: (group: Comparison, item: import('./api').Candidate) => void;
  saveComparisonSetup?: (
    item: import('./api').Candidate,
    mode: 'chat' | 'custom',
    name?: string,
  ) => Promise<boolean>;
  useModel: (id: string, adjust?: boolean) => void;
  send: (
    mode: string,
    id?: string,
    text?: string,
    ref?: string,
    keepComparison?: { comparison: string; turn: string },
    speakerId?: string,
  ) => Promise<boolean>;
};
function Guide({ turn, send, close }: { turn: Turn; send: ChatProps['send']; close: () => void }) {
  const [mode, setMode] = useState('correct');
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        if (await send(mode, turn.id, String(form.get('instruction')))) close();
      }}
    >
      <div className="pageNames">
        <button type="button" aria-pressed={mode === 'correct'} onClick={() => setMode('correct')}>
          Correction
        </button>
        <button type="button" aria-pressed={mode === 'guided'} onClick={() => setMode('guided')}>
          Guided generation
        </button>
      </div>
      <small>
        {mode === 'correct'
          ? 'Rewrite the last reply with your changes.'
          : 'Generate a fresh reply without showing the model its last attempt.'}
      </small>
      <textarea required rows={5} name="instruction" placeholder="What should change?" />
      <button className="primary">{mode === 'correct' ? 'Apply correction' : 'Generate'}</button>
    </form>
  );
}
// Keep card order for greetings, then include edited openings and explicit forks.
function openings(card: Room['card'], siblings: Turn[]) {
  const choices = new Map<string, Turn | { content: string; greeting: number }>();
  [card.first_mes, ...(card.alternate_greetings || [])].forEach((content, greeting) => {
    if (content && !choices.has(content)) choices.set(content, { content, greeting });
  });
  const extra: Turn[] = [];
  for (const t of siblings) {
    const source = t.greetingSource ?? t.content;
    const match = choices.get(source);
    if (match && 'greeting' in match) choices.set(source, t);
    else extra.push(t);
  }
  return [...choices.values(), ...extra];
}

type MessageVersion = Pick<Turn, 'id' | 'content' | 'thought'> & { at: number };

type ComparisonEdit = { comparison: string; candidate?: string; siblingRevision: string | null };

function MessageEditor({
  comparison,
  turn,
  chat,
  act,
  close,
}: {
  turn: Turn;
  comparison?: ComparisonEdit;
  chat: Chat;
  act: Action;
  close: () => void;
}) {
  const [target] = useState({
    ...comparison,
    chat: chat.id,
    leaf: chat.leaf,
    contextId: chat.contextId,
    turn: turn.id,
  });
  const [draft, setDraft] = useState(turn.content);
  const [thought, setThought] = useState(turn.thought);
  const [history, setHistory] = useState<MessageVersion[]>();
  const [index, choose] = useState(0);
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const stale = target.leaf !== chat.leaf || target.contextId !== chat.contextId ||
    target.siblingRevision !== comparison?.siblingRevision;
  const previous = index ? history?.[index] : undefined;
  const override = chat.edits?.[turn.id];
  async function loadHistory() {
    wait(true);
    report('');
    try {
      const versions = await api<MessageVersion[]>('messageHistory', target);
      setHistory(versions);
      choose(versions.length > 1 ? 1 : 0);
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (stale || busy) return;
        wait(true);
        const result = previous
          ? await act('restoreMessage', { ...target, revision: previous.id })
          : await act('edit', { ...target, text: draft, thought });
        wait(false);
        if (result) close();
      }}
    >
      {stale ? (
        <small role="alert">This branch changed. Reopen the message before saving.</small>
      ) : (
        <small>Changes apply to this branch. Later messages stay in place.</small>
      )}
      {history && (
        <label>
          Version history
          <select value={index} onChange={(e) => choose(Number(e.target.value))}>
            {history.map((v, i) => (
              <option key={v.id} value={i}>
                {!i
                  ? 'Current draft'
                  : (i === history.length - 1 ? 'Original' : 'Version ' + (history.length - i)) +
                    ' · ' +
                    new Date(v.at).toLocaleString()}
              </option>
            ))}
          </select>
        </label>
      )}
      {turn.role === 'assistant' && (
        <label>
          Thinking
          <textarea
            name="thought"
            rows={3}
            readOnly={!!previous}
            value={previous?.thought ?? thought}
            onChange={(e) => setThought(e.target.value)}
          />
        </label>
      )}
      <label>
        Message
        <textarea
          name="text"
          rows={8}
          required
          readOnly={!!previous}
          value={previous?.content ?? draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {(override?.text || override?.excluded) && (
        <small>
          Saving puts this message back in context as shown.
          {override.insert && !override.excluded && ' The separate insertion stays.'}
          {override.insert && override.excluded && ' The hidden insertion will be removed.'}
        </small>
      )}
      {error && <small role="alert">{error}</small>}
      <button className="primary" disabled={busy || stale}>
        {previous ? 'Restore version' : 'Save'}
      </button>
      {previous ? (
        <button type="button" onClick={() => choose(0)}>
          Back to draft
        </button>
      ) : (
        turn.revision &&
        !history && (
          <button type="button" disabled={busy || stale} onClick={loadHistory}>
            Version history
          </button>
        )
      )}
    </form>
  );
}

function PiWebAppReview({
  prop,
  act,
  open,
}: {
  prop: PiProposal;
  act: Action;
  open: (id: string) => void;
}) {
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const isCreate = prop.kind === 'create';
  const apply = async () => {
    if (busy) return;
    setBusy(true);
    const res = (await act('piApplyProposal', { proposalId: prop.id })) as { app?: { id?: string } } | undefined;
    setBusy(false);
    if (res) {
      setPreview(false);
      if (res.app?.id) open('vault-' + res.app.id);
    }
  };
  const discard = async () => {
    if (busy) return;
    setBusy(true);
    await act('piDiscardProposal', { proposalId: prop.id });
    setBusy(false);
    setPreview(false);
  };
  return (
    <div className="chatMediaJob stack compact" aria-label={`Web app proposal: ${prop.title}`}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <strong>
          {prop.status === 'applied'
            ? `${prop.title} (v${prop.expectedVersion + 1})`
            : isCreate
              ? `New web app: ${prop.title}`
              : `Web app update: ${prop.title} (v${prop.expectedVersion} → v${prop.expectedVersion + 1})`}
        </strong>
        <i />
        <small>
          {prop.status === 'applied' ? 'Installed · Pi Agent' : prop.stale ? 'Outdated' : 'Pi Agent'}
        </small>
      </div>
      {prop.summary && <small>{prop.summary}</small>}
      {prop.files && prop.files.length > 0 && (
        <small>index.html, {prop.files.map((f) => f.path).join(', ')}</small>
      )}
      {preview && (
        <iframe
          title={`Preview ${prop.title}`}
          sandbox="allow-scripts"
          src={`/pi-proposal-preview?id=${encodeURIComponent(prop.id)}`}
          className="piProposalPreview"
        />
      )}
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {prop.status === 'pending' && !prop.stale && (
          <>
            <button type="button" onClick={() => setPreview((v) => !v)}>
              {preview ? 'Hide preview' : 'Preview'}
            </button>
            <button type="button" onClick={() => open('pi')}>
              Open in Pi Agent
            </button>
            <button type="button" disabled={busy} onClick={() => void discard()}>
              Discard
            </button>
            <button type="button" className="primary" style={{ marginLeft: 'auto' }} disabled={busy} onClick={() => void apply()}>
              {isCreate ? 'Install app' : `Apply v${prop.expectedVersion + 1}`}
            </button>
          </>
        )}
        {prop.status === 'applied' && (
          <>
            <button type="button" onClick={() => open('pi')}>
              Open in Pi Agent
            </button>
            <button type="button" className="primary" style={{ marginLeft: 'auto' }} onClick={() => open('vault-' + prop.appId)}>
              Open app
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Message({
  turn,
  index,
  latest,
  p,
  records,
  siblings,
  comparison,
}: {
  comparison?: ComparisonEdit;
  turn: Turn;
  index: number;
  latest: boolean;
  p: ChatProps;
  records: Map<string, Run[]>;
  siblings: Turn[];
}) {
  const { room, thread, act, job, send } = p;
  const { chat } = thread;
  const runs = records.get(turn.id) || [];
  const user = turn.role === 'user',
    opening = !turn.parent;
  const turnMember =
    !user && room.group && turn.speakerId
      ? room.group.members.find((m) => m.id === turn.speakerId)
      : undefined;
  const author = user ? chat.persona : turn.speakerName || turnMember?.name || room.card.name;

  const choices = opening ? openings(room.card, siblings) : siblings;
  const n = choices.length;
  const position = choices.indexOf(turn);
  const [panel, show] = useState('');
  const [inline, setInline] = useState(false);
  const [floatingHtml, setFloatingHtml] = useState(false);
  const [copied, copy] = useState(false);
  const change = (type: string, data = {}) =>
    act(type, { chat: chat.id, leaf: chat.leaf, contextId: chat.contextId, turn: turn.id, ...data });
  const select = (i: number) => {
    const choice = choices[(i + n) % n];
    show('');
    if (choice === turn) return;
    if ('greeting' in choice) void change('greeting', { index: choice.greeting });
    else void change('select', { turn: choice.id, follow: true });
  };
  const pending = job?.status === 'running' && job.target === turn.id;
  const html = useMemo(() => !user && !pending ? htmlProposal(turn.content) : undefined,
    [user, pending, turn.content]);
  const recovery = turn.id === chat.leaf && job && thread.recovery === job.id ? job : undefined;
  const edit = chat.edits?.[turn.id];
  const annotation = [
    turn.revision && 'Edited',
    edit?.excluded ? 'Excluded from context' : edit?.text && 'Model sees different text',
    !edit?.excluded && edit?.pinned && 'Pinned to context',
    !edit?.excluded && edit?.role && edit.role !== turn.role && 'Model role: ' + edit.role,
    !edit?.excluded && edit?.order !== undefined && 'Reordered for model',
    !edit?.excluded && edit?.insert && 'Context added ' + edit.insert.position,
  ]
    .filter(Boolean)
    .join(' · ');
  const counts = totals(runs);
  const thought = turn.thought || turn.content.match(/<think>([\s\S]*?)(?:<\/think>|$)/i)?.[1];
  // Streaming updates replace the thread. Reuse unchanged prose while keeping message actions current.
  const body = useMemo(() => {
    const text = user ? turn.content : visibleReply(turn.content)
      .replace(/{{char}}/gi, () => author)
      .replace(/{{user}}/gi, () => chat.persona);
    return text && <div className="prose">{prose(text)}</div>;
  }, [user, turn.content, author, chat.persona]);
  const actions = (
    <div className="actions">
      <Btn label="Edit message" icon="Pencil" run={() => show('Edit message')} />
      <Btn
        label="Copy message"
        icon={copied ? 'Check' : 'Copy'}
        run={async () => {
          try {
            await navigator.clipboard.writeText(turn.content);
            copy(true);
            setTimeout(() => copy(false), 1300);
          } catch {
            show('Edit message');
          }
        }}
      />
      <Btn label="Branch from here" icon="GitBranch" run={() => change('branch')} />
      {!user && !recovery && (
        <Btn label="Continue" icon="Play" run={() => send('continue', turn.id)} />
      )}
      {!opening && (!user || (turn.id === chat.leaf && !recovery)) && (
        <Btn
          label={user ? 'Retry' : 'Regenerate'}
          icon="RotateCcw"
          hint={!user && p.regens > 1 ? 'Add ' + p.regens + ' replies from this model' : undefined}
          disabled={job?.status === 'running'}
          run={() => send(user ? 'retry' : 'regen', turn.id)}
        >{!user && p.regens > 1 && <span className="regenBadge">+{p.regens}</span>}</Btn>
      )}
      {!user && !opening && (
        <Btn label="Guide or correct" icon="WandSparkles" run={() => show('Guide or correct')} />
      )}
      {!user && !opening && !comparison && (
        <Btn
          label="Compare with another model"
          icon="Columns2"
          disabled={job?.status === 'running'}
          run={() => p.open('compareTurn:' + turn.id)}
        />
      )}
      {!opening && (
        <Btn
          label="Delete message"
          icon="Trash2"
          run={() => {
            if (confirm('Delete this message?')) void change('remove');
          }}
        />
      )}
    </div>
  );
  const mobileCards = p.mobile && p.look.cards;
  const tokenText =
    counts.output != null
      ? (counts.estimatedOutput ? '~' : '') + counts.output
      : '~' + Math.ceil(turn.content.length / 3);
  const portrait = chat.personaSettings?.portrait;
  const avatarUrl = user ? portrait && portraitUrl(portrait) : turnMember?.art ? groupMemberArt(turnMember.id) : art(room);
  const avatar = avatarUrl ? <img src={avatarUrl} alt="" /> : <b>{author[0]}</b>;
  const identityButton = (
    <button
      className="identity"
      aria-label={'Message details #' + (index + 1)}
      title={runs.length ? 'Message details and sent prompt' : 'Message details'}
      onClick={() => show('Message details')}
    >
      {mobileCards ? (
        <>
          {avatar}
          <span className="idText">
            <strong>{author}</strong>
            <small className="idMeta">
              <span>#{index + 1}</span>
              <span>·</span>
              <span className={runs.length ? 'replyTokens' : ''}>
                {tokenText}t{!!runs.length && <Icon name="ChevronDown" size={11} />}
              </span>
            </small>
          </span>
        </>
      ) : (
        <>
          {avatar}
          <small>#{index + 1}</small>
          <small className={runs.length ? 'replyTokens' : ''}>
            {tokenText}t{!!runs.length && <Icon name="ChevronDown" size={11} />}
          </small>
        </>
      )}
    </button>
  );
  const alternates = !user && n > 1 && !runs.some((r) => r.settings?.comparison) && (
    <div className="alternates" data-multiple={n > 1 || undefined}>
      <Btn
        label="Previous alternative"
        icon="ChevronLeft"
        disabled={n < 2}
        run={() => select(position - 1)}
      />
      <button title="Alternatives" onClick={() => show('Alternatives')}>
        {position + 1}/{n}
      </button>
      <Btn
        label="Next alternative"
        disabled={n < 2}
        icon="ChevronRight"
        run={() => select(position + 1)}
      />
    </div>
  );
  return (
    <article
      className={(user ? 'user ' : '') + (p.look.cards ? 'card' : 'bubble')}
      data-latest={latest || undefined}
    >
      {!mobileCards && identityButton}
      <div className="body">
        <div className={mobileCards ? 'row cardHead' : 'row'}>
          {mobileCards ? (
            identityButton
          ) : (
            <>
              <strong>{author}</strong>
              <i />
            </>
          )}
          {alternates}
        </div>
        {annotation && <small className="messageChange">{annotation}</small>}
        {!p.mobile && p.look.cards && !pending && actions}
        {thought && (
          <details className="thinkingBlock">
            <summary>Thinking · ~{Math.ceil(thought.length / 3)} tokens</summary>
            <div className="prose">{thought}</div>
          </details>
        )}
        {!!turn.picture && (
          <a href={'/api/picture?id=' + turn.id} target="_blank" rel="noreferrer">
            <img
              className="sentPhoto"
              alt="Attached image"
              src={'/api/picture?id=' + turn.id}
              loading="lazy"
            />
          </a>
        )}
        {body}
        {pending && !body && !thought && <small>Waiting for the model…</small>}
        {html && (
          <div className="game">
            <div className="row">
              <button className="line" aria-expanded={inline} onClick={() => setInline(!inline)}>
                <Icon name={html.intent==='wallpaper' ? 'Image' : html.intent==='app' ? 'PanelsTopLeft' : 'Gamepad2'} />
                <span>{html.title || (html.intent ? 'HTML' : 'Play inline')}</span>
                {html.intent && <small aria-hidden="true">{inline ? 'Hide' : 'Preview'}</small>}
              </button>
              <Btn
                icon="Maximize2"
                label="Expand canvas"
                run={() => {
                  setInline(false);
                  setFloatingHtml(true);
                }}
              />
            </div>
            {inline && <Game turn={turn} character={room.card.name} thread={thread} act={act} model={p.model} profile={p.profile} busy={job?.status==='running'} installedApps={p.installedApps} />}
            <HtmlActions proposal={html} key={turn.revision || turn.id} turn={turn} room={room} mobile={p.mobile} act={act} open={p.open}/>
            {floatingHtml && (
              <FloatingHtmlWindow
                title={turn.content.match(/<title>(.*?)<\/title>/i)?.[1] || 'HTML view'}
                onClose={() => setFloatingHtml(false)}
                onOpenManager={() => {
                  setFloatingHtml(false);
                  p.open('canvas:' + turn.id);
                }}
              >
                <Game
                  turn={turn}
                  character={room.card.name}
                  thread={thread}
                  act={act}
                  model={p.model}
                  profile={p.profile}
                  busy={job?.status === 'running'}
                  installedApps={p.installedApps}
                />
              </FloatingHtmlWindow>
            )}
          </div>
        )}
        {thread.characterEdits?.filter(d=>d.turn===turn.id).map(edit=>
          <CharacterReview key={edit.id} edit={edit} room={room} chat={thread.chat.id} owner={p.owner} act={act}/>)}
        {(thread.piProposals || [])
          .filter((prop) => prop.sourceTurn === turn.id && !['discarded', 'revoked'].includes(prop.status))
          .map((prop) => (
            <PiWebAppReview key={prop.id} prop={prop} act={act} open={p.open} />
          ))}
        {(thread.comfyJobs || [])
          .filter((cj) => cj.turn === turn.id && cj.status !== 'dismissed')
          .map((cj) => (
            <div className="chatMediaJob" key={cj.id}>
              {cj.status === 'studio_draft' && (
                <>
                  <div className="row">
                    <strong>{cj.workflowName}</strong>
                    <i />
                    <small>Sent to Media Studio</small>
                  </div>
                  {cj.promptText && <small>{cj.promptText.slice(0, 140)}</small>}
                  <div className="row">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => p.openStudioDraft(cj)}
                    >
                      Open in Media Studio
                    </button>
                  </div>
                </>
              )}
              {cj.status === 'awaiting_approval' && (
                <>
                  <div className="row">
                    <strong>{cj.workflowName}</strong>
                    <i />
                    <small>Approval needed</small>
                  </div>
                  {cj.backend==='horde' && (
                    <small>AI Horde workers will receive the prompt{cj.values.sourceImage ? ' and source image' : ''}.</small>
                  )}
                  {cj.promptText && <small>{cj.promptText.slice(0, 140)}</small>}
                  {cj.setWallpaper && (
                    <strong>Also changes {cj.setWallpaper === 'both' ? 'phone and desktop' : cj.setWallpaper === 'mobile' ? 'phone' : 'desktop'} wallpaper</strong>
                  )}
                  <details className="approvalInputs">
                    <summary>Review settings</summary>
                    <pre>{JSON.stringify({ ...cj.values, ...(Object.keys(cj.rawOverrides).length ? { overrides: cj.rawOverrides } : {}) },
                      (_, value) => typeof value === 'string' && value.startsWith('data:') ? 'Attached image' : value, 2)}</pre>
                  </details>
                  <div className="row">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => act('comfyApprove', { id: cj.id })}
                    >
                      Approve & run
                    </button>
                    <button type="button" onClick={() => act('comfyDismiss', { id: cj.id })}>
                      Dismiss
                    </button>
                  </div>
                </>
              )}
              {(cj.status === 'running' || cj.status === 'queued') && (
                <>
                  <div className="row">
                    <strong>
                      {cj.workflowName} · {cj.stage || 'Running'}
                      {cj.progress != null ? ' (' + cj.progress + '%)' : ''}
                    </strong>
                    <i />
                    <button
                      type="button"
                      className="danger"
                      onClick={() => act('comfyStop', { id: cj.id })}
                    >
                      Stop
                    </button>
                  </div>
                  <progress max={100} value={cj.progress ?? undefined} />
                </>
              )}
              {(cj.status === 'failed' || cj.status === 'interrupted') && (
                <small role="alert">
                  {cj.workflowName}: {cj.error || 'Generation failed.'}
                </small>
              )}
              {cj.status === 'stopped' && <small>{cj.workflowName} · Stopped</small>}
              {savedOutputNotice(cj) && <small>{savedOutputNotice(cj)}</small>}
              {(cj.status === 'done' || savedOutputNotice(cj)) && !!cj.mediaIds.length && (
                <div className="chatMediaGrid">
                  {cj.mediaIds.map((mid) => {
                    const asset = p.media?.find((m) => m.id === mid);
                    const url = '/api/media?id=' + encodeURIComponent(mid);
                    return (
                      <div className="chatMediaItem" key={mid}>
                        {asset?.kind === 'video' ? (
                          <video src={url} controls playsInline loop />
                        ) : (
                          <a href={url} target="_blank" rel="noreferrer">
                            <img src={url} alt={cj.promptText || cj.workflowName} loading="lazy" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        {recovery && (
          <div className="row recovery">
            <small role="status">
              {recovery.status === 'stopped' ? 'Reply stopped' : 'Reply interrupted'}
            </small>
            <button onClick={() => send(user ? 'retry' : 'continue', turn.id)}>
              {user ? 'Retry' : 'Continue'}
            </button>
          </div>
        )}
        {(p.mobile || !p.look.cards) && !pending && actions}
      </div>
      {panel && (
        <Pop
          owner={p.owner}
          title={panel === 'Message details' ? panel + ' #' + (index + 1) : panel}
          focusOnOpen={panel === 'Message details'}
          close={() => show('')}
        >
          {panel === 'Edit message' ? (
            <MessageEditor comparison={comparison} turn={turn} chat={chat} act={act} close={() => show('')} />
          ) : panel === 'Guide or correct' ? (
            <Guide send={send} turn={turn} close={() => show('')} />
          ) : panel === 'Alternatives' ? (
            <FindList
              items={choices.map((t) => ({
                ...alternative('bodyDeferred' in t && t.bodyDeferred ? (t.preview || '') : t.content, 'id' in t ? records.get(t.id) : undefined),
                label: 'id' in t ? thread.labels?.[t.id] : undefined,
              }))}
              search="Search alternatives"
              current={{ index: position, number: position + 1 }}
              extract={({ text, model, label }, i) =>
                i + 1 + ' ' + text + ' ' + model + ' ' + (label?.name || '')
              }
              row={({ text, model, rate, label }, i) => (
                <button
                  key={i}
                  className="settingRow"
                  aria-pressed={position === i}
                  onClick={() => select(i)}
                >
                  <span className="alternative">
                    {position === i && <Icon name="Check" size={14} />}
                    {label && (
                      <strong>
                        {label.starred ? '★ ' : ''}
                        {label.name}{' '}
                      </strong>
                    )}
                    {i + 1}. {text.slice(0, 180)}
                    {model && (
                      <small>
                        <span title={model}>{model}</span>
                        {rate}
                      </small>
                    )}
                  </span>
                </button>
              )}
            />
          ) : (
            <>
              {runs.length ? (
                <GenerationDetails chat={chat} runs={runs} />
              ) : (
                <p>
                  {turn.model || author} · ~{Math.ceil(turn.content.length / 3)} tokens
                </p>
              )}
              {turn.stats && !(p.thread.pagedSettings && runs.length) && !runs.some((run) => run.settings) && (
                <details>
                  <summary>Saved message details</summary>
                  <pre>{JSON.stringify(JSON.parse(turn.stats), null, 2)}</pre>
                </details>
              )}
            </>
          )}
        </Pop>
      )}
    </article>
  );
}
// Historical bubbles keep stable props during a stream. A snapshot, menu
// action or changed parent prop still renders them with the current controls.
const ChatMessage = memo(Message);

function RegenCount({ regens, setRegens }: Pick<ChatProps, 'regens' | 'setRegens'>) {
  const [draft, setDraft] = useState<string>();
  const step = (by: number) => {
    setDraft(undefined);
    setRegens(regens + by);
  };
  return (
    <div className="settingRow thinkingRow">
      <Icon name="RotateCcw" size={16} />
      <span className="regenLabel">Number of regens<small>New replies per model</small></span>
      <div className="thinkingSeg regenCount">
        <button aria-label="Fewer regens" disabled={regens <= 1} onClick={() => step(-1)}>−</button>
        <input type="number" inputMode="numeric" min={1} max={maxRegens}
          aria-label="Number of regens" value={draft ?? regens}
          onFocus={e => e.target.select()}
          onChange={e => {
            const value = e.target.valueAsNumber;
            if (!e.target.value) setDraft('');
            else if (Number.isInteger(value) && value >= 1 && value <= maxRegens) {
              setDraft(e.target.value);
              setRegens(value);
            }
          }}
          onBlur={() => setDraft(undefined)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <button aria-label="More regens" disabled={regens >= maxRegens} onClick={() => step(1)}>+</button>
      </div>
    </div>
  );
}

export function ChatPane(props: ChatProps) {
  const base = props.thread;
  const streamed = useStreamingThread(props.streams, base);
  const p = streamed === base ? props : {...props, thread: streamed};
  const { room, thread, model, job, act, open, secondary, mobile, setDraft } = p;
  const localDraft = useChatDraft(p.drafts, base.chat.id);
  const draft = localDraft?.text ?? '';
  const image = localDraft?.image;
  const viewLayout=useViewLayout(thread.chat.id,mobile);
  const scene=thread.liveView?.scene;
  const modelAction = p.canSwitch ? 'switch' : 'models';
  const effort = p.thinking !== 'off' ? p.reasoningEffort : '';
  const modelLabel = p.models ? p.models.length + ' models' : model || (p.canSwitch ? 'Choose model' : 'Connect model');
  // Streaming only replaces the leaf. Leave the branch and sibling indexes
  // intact while text arrives, including on a large, paged transcript.
  const basePath = useMemo(() => branch(base), [base]);
  const path = useMemo(() => {
    if (thread === base) return basePath;
    const updated = thread.turns.find(t => t.id === thread.chat.leaf);
    if (!updated) return basePath;
    const result = basePath.slice();
    result[result.length - 1] = updated;
    return result;
  }, [basePath, base, thread]);
  const pageSize = Math.max(10, p.pageSize || thread.pageSize || 50);
  const [start, setStart] = useState(() => Math.max(0, path.length - pageSize));
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const prevPageSize = useRef(pageSize);
  useEffect(() => {
    if (prevPageSize.current === pageSize) return;
    prevPageSize.current = pageSize;
    prepend.current = null;
    setStart(Math.max(0, path.length - pageSize));
  }, [pageSize, path.length]);
  useEffect(() => {
    if (!p.hydrateTurns) return;
    const firstIdx = Math.max(0, Math.min(start, basePath.length));
    const missing = basePath.slice(firstIdx).filter((t) => t.bodyDeferred).map((t) => t.id);
    if (!missing.length) { setLoadingEarlier(false); return; }
    let cancelled = false;
    setLoadingEarlier(true);
    p.hydrateTurns(missing).catch(() => {}).finally(() => {
      if (!cancelled) setLoadingEarlier(false);
    });
    return () => { cancelled = true; };
  }, [basePath, start]);
  const prepend = useRef<number | null>(null);
  const families = useMemo(() => {
    const groups = new Map<string | null, Turn[]>();
    for (const t of base.turns) {
      const group = groups.get(t.parent);
      if (group) group.push(t);
      else groups.set(t.parent, [t]);
    }
    return groups;
  }, [base.turns]);
  const recent = path.at(-1);
  const compact = !!p.compact && !secondary;
  const compactReplyText = useMemo(() => {
    for (let i = path.length - 1; i >= 0; i--) {
      if (path[i].role === 'assistant') {
        const text = visibleReply(path[i].content);
        if (text) return text;
      }
    }
    return '';
  }, [path]);
  const guideable = recent?.role === 'assistant' && recent.parent;

  const chatPanel = useRef<HTMLElement>(null);
  const compactReplyRef = useRef<HTMLDivElement>(null);
  const stream = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const [stuck, setStuck] = useState(true);
  const sheetRef = useRef(p.sheet);
  const setSheetRef = useRef(p.setSheet);
  const setSheetHeightRef = useRef(p.setSheetHeight);
  sheetRef.current = p.sheet;
  setSheetRef.current = p.setSheet;
  setSheetHeightRef.current = p.setSheetHeight;
  // Clip Home at the moving sheet edge so icons never show through translucent chat.
  useLayoutEffect(() => {
    if (!mobile) return;
    const panel = chatPanel.current || stream.current?.closest<HTMLElement>('.chat') || null;
    const root = panel?.closest('main') || null;
    if (!panel || !root) return;
    const measure = () => root.style.setProperty('--sheet-height', panel.offsetHeight + 'px');
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(panel);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--sheet-height');
    };
  }, [mobile, compact]);

  const compactFollowKeyRef = useRef('');
  useLayoutEffect(() => {
    if (!compact) {
      compactFollowKeyRef.current = '';
      return;
    }
    const el = compactReplyRef.current;
    if (!el) return;
    const key = `${thread.chat.id}:${thread.chat.leaf}`;
    const switched = compactFollowKeyRef.current !== key;
    compactFollowKeyRef.current = key;
    const nearBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 48;
    if (switched || nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [compact, compactReplyText, thread.chat.id, thread.chat.leaf]);
  const [menu, setMenu] = useState('');
  useEffect(() => setMenu(''), [thread.chat.id]);
  const isGroup = !!room.group;
  const groupMembers = room.group?.members || [];
  const activeMembers = useMemo(() => groupMembers.filter((m) => m.active), [room.group]);
  const activeMemberIdsKey = activeMembers.map((m) => m.id).join(',');
  const turnOrder = room.group?.turnOrder || 'manual';
  const suggestedSpeakerId = useMemo(() => {
    if (!isGroup || !activeMembers.length) return '';
    if (turnOrder === 'manual') return activeMembers[0]?.id || '';
    const activeSet = new Set(activeMembers.map((m) => m.id));
    const recentIds: string[] = [];
    for (const t of path) {
      if (t.role === 'assistant' && t.speakerId && activeSet.has(t.speakerId)) {
        recentIds.push(t.speakerId);
      }
    }
    if (turnOrder === 'round_robin') {
      const lastId = recentIds[recentIds.length - 1];
      if (!lastId) return activeMembers[0].id;
      const idx = activeMembers.findIndex((m) => m.id === lastId);
      return activeMembers[(idx + 1) % activeMembers.length].id;
    }
    if (turnOrder === 'least_recent') {
      const lastIndex = new Map<string, number>();
      recentIds.forEach((id, idx) => lastIndex.set(id, idx));
      let best = activeMembers[0];
      let bestIdx = lastIndex.has(best.id) ? lastIndex.get(best.id)! : -1;
      for (let i = 1; i < activeMembers.length; i++) {
        const m = activeMembers[i];
        const idx = lastIndex.has(m.id) ? lastIndex.get(m.id)! : -1;
        if (idx < bestIdx) {
          best = m;
          bestIdx = idx;
        }
      }
      return best.id;
    }
    return activeMembers[0].id;
  }, [isGroup, activeMemberIdsKey, turnOrder, path]);
  const [speakerId, setSpeakerId] = useState<string>(() => suggestedSpeakerId || activeMembers[0]?.id || '');
  useEffect(() => {
    if (!isGroup) {
      setSpeakerId((prev) => (prev ? '' : prev));
      return;
    }
    if (turnOrder !== 'manual' && suggestedSpeakerId) {
      setSpeakerId(suggestedSpeakerId);
      return;
    }
    const ids = activeMemberIdsKey ? activeMemberIdsKey.split(',') : [];
    setSpeakerId((prev) => (ids.includes(prev) ? prev : ids[0] || ''));
  }, [room.id, isGroup, turnOrder, suggestedSpeakerId, thread.chat.leaf, activeMemberIdsKey]);
  const activeSpeaker = activeMembers.find((m) => m.id === speakerId) || activeMembers[0];
  const closeMenu = () => setMenu('');
  const go = (app: string) => {
    closeMenu();
    open(app);
  };
  const [sending, wait] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [imageError, reportImage] = useState('');
  const [imageURL, previewImage] = useState('');
  useLayoutEffect(() => {
    if (!image) {
      previewImage('');
      return;
    }
    const url = URL.createObjectURL(image);
    previewImage(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  const attach = (image: File) => {
    if (
      !['image/png', 'image/webp', 'image/jpeg'].includes(image.type) ||
      image.size > 8 * 1024 * 1024
    ) {
      reportImage('Choose a PNG, JPEG or WebP image up to 8 MB.');
      return;
    }
    p.attach(image);
    reportImage('');
  };
  const running = job?.status === 'running';
  const swapReady = !!p.swapStrip?.ready;
  const loading = p.swapStrip?.loading;
  const swapLoading = loading?.estimated && thread !== base ? undefined : loading;
  const swapError = p.swapStrip?.error;
  const [swapTick, setSwapTick] = useState(() => Date.now());
  useEffect(() => {
    if (!swapLoading) return;
    setSwapTick(Date.now());
    const t = setInterval(() => setSwapTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [swapLoading?.model, swapLoading?.since]);
  const swapElapsed = swapLoading
    ? (() => {
        const s = Math.max(0, Math.floor((swapTick - swapLoading.since) / 1000));
        return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      })()
    : '';
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    if (!draft) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 2 + 'px';
  }, [draft, p.sheet]);
  // A new chat or a different branch starts at its end. An incoming turn on
  // this same path must not pull a reader away from earlier messages.
  const lastLeaf = useRef(thread.chat.leaf);
  const readingTop = useRef(0);
  const lastSize = useRef({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stream.current;
    if (lastLeaf.current !== thread.chat.leaf) {
      const switched = !path.some((turn) => turn.id === lastLeaf.current);
      if (switched) {
        prepend.current = null;
        setStart(Math.max(0, path.length - pageSize));
      }
      if (sending || switched) {
        stick.current = true;
        setStuck(true);
      }
      lastLeaf.current = thread.chat.leaf;
    }
    if (el && prepend.current !== null) {
      el.scrollTop = el.scrollHeight - prepend.current;
      readingTop.current = el.scrollTop;
      prepend.current = null;
    } else if (el && stick.current) {
      el.scrollTop = el.scrollHeight;
      readingTop.current = el.scrollTop;
    } else if (el && el.clientHeight > 60 && el.scrollHeight - el.clientHeight <= 70) {
      stick.current = true;
      setStuck(true);
    }
  }, [thread, path, start, p.sheet, compact, job, sending, draft, imageURL]);
  useLayoutEffect(() => {
    const el = stream.current;
    if (!el) return;
    lastSize.current = { w: el.clientWidth, h: el.clientHeight };
    const observe = new ResizeObserver(() => {
      if (!el.clientHeight || el.closest('.chat.moving')) return;
      // Also covers visualViewport changes, the keyboard and the phone sheet.
      lastSize.current = { w: el.clientWidth, h: el.clientHeight };
      el.scrollTop = stick.current ? el.scrollHeight : readingTop.current;
      if (stick.current) readingTop.current = el.scrollTop;
      if (el.clientHeight > 60 && el.scrollHeight - el.clientHeight <= 70 && !stick.current) {
        stick.current = true;
        setStuck(true);
      }
    });
    observe.observe(el);
    return () => observe.disconnect();
  }, [compact]);
  useEffect(() => {
    const el = stream.current;
    if (!mobile || !el) return;
    const panel = el.closest<HTMLElement>('.chat');
    if (!panel) return;
    type PullState = {
      x: number;
      y: number;
      anchorY: number;
      scrollTop: number;
      startHeight: number;
      available: number;
      time: number;
      mode: 'pending' | 'scroll' | 'sheet';
      raf: number;
      pendingY: number;
    };
    let pull: PullState | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || sheetRef.current === 'peek') return;
      const target = e.target as Element | null;
      if (target?.closest('textarea, input, select, iframe, .testTrack, .thinkingBlock')) return;
      pull = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        anchorY: e.touches[0].clientY,
        scrollTop: el.scrollTop,
        startHeight: panel.offsetHeight,
        available: panel.parentElement!.clientHeight,
        time: performance.now(),
        mode: 'pending',
        raf: 0,
        pendingY: 0,
      };
    };
    const onMove = (e: TouchEvent) => {
      if (!pull || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (pull.mode === 'scroll') return;
      if (pull.mode === 'pending') {
        const dx = touch.clientX - pull.x;
        const dy = touch.clientY - pull.y;
        if (Math.hypot(dx, dy) < 6) return;
        if (Math.abs(dx) > Math.abs(dy) || dy < 0 || pull.scrollTop > 1 || el.scrollTop > 1) {
          pull.mode = 'scroll';
          return;
        }
        if (dy < 8) return;
        pull.mode = 'sheet';
        pull.anchorY = pull.y;
        pull.time = performance.now();
        panel.style.height = pull.available + 'px';
        panel.style.transform = `translate3d(0,${Math.round(pull.available - pull.startHeight)}px,0)`;
        panel.classList.add('moving');
      }
      if (e.cancelable) e.preventDefault();
      const dragDown = touch.clientY - pull.anchorY;
      const targetHeight = Math.min(pull.available, Math.max(24, pull.startHeight - dragDown));
      pull.pendingY = Math.round(pull.available - targetHeight);
      if (!pull.raf) {
        pull.raf = requestAnimationFrame(() => {
          if (!pull) return;
          pull.raf = 0;
          panel.style.transform = `translate3d(0,${pull.pendingY}px,0)`;
        });
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (!pull) return;
      const current = pull;
      pull = null;
      if (current.raf) cancelAnimationFrame(current.raf);
      if (current.mode !== 'sheet') return;
      panel.style.transform = '';
      panel.style.height = '';
      panel.classList.remove('moving');
      if (e.type === 'touchcancel') return;
      const available = current.available;
      const endY = e.changedTouches[0]?.clientY ?? current.anchorY;
      const dist = current.anchorY - endY;
      const ratio = (current.startHeight + dist) / available;
      const elapsed = performance.now() - current.time;
      if (dist < -28 && elapsed < 320) {
        setSheetHeightRef.current?.(null);
        setSheetRef.current('peek');
      } else if (dist > 28 && elapsed < 320) {
        setSheetHeightRef.current?.(null);
        setSheetRef.current('full');
      } else if (ratio < 0.2) {
        setSheetHeightRef.current?.(null);
        setSheetRef.current('peek');
      } else if (ratio > 0.82) {
        setSheetHeightRef.current?.(null);
        setSheetRef.current('full');
      } else {
        setSheetHeightRef.current?.(Math.round(ratio * 100) + '%');
        setSheetRef.current('half');
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      if (pull?.raf) cancelAnimationFrame(pull.raf);
      if (pull?.mode === 'sheet' && panel.closest('.phone')) {
        panel.style.transform = '';
        panel.style.height = '';
      }
      panel.classList.remove('moving');
    };
  }, [mobile, compact]);
  // Estimate with the same assembly rules as the host. Drafts stay on this device.
  const { context, reserve, pre, system, post } = p.profile;
  const imagePending = !!image;
  const budget = useMemo(() => {
    if (
      !model ||
      running ||
      !Number.isSafeInteger(context) ||
      context < 1 ||
      !Number.isSafeInteger(reserve) ||
      reserve < 0
    )
      return;
    const hasBranchCanvas = path.some((t) => t.role === 'assistant' && Boolean(htmlProposal(t.content)));
    const grants = room.group
      ? { memory: false, comfy: false, notes: false, character: false, view: false, files: null, desktop: null, values: null, piWebApps: null, canvas: null }
      : promptTools(room.memory, room.comfy?.active ? room.comfy : null, p.supported, notesGrant(room.noteGrants,thread.chat.id), room.characterGrant, thread.liveView, pausedBuiltins(p.installedApps), fileGrant(room.fileGrants, thread.chat.id), { enabled: true }, thread.displayValues, room.piWebApps ? { enabled: true } : null, hasBranchCanvas ? { enabled: true } : null);
    const report = draftPrompt(
      room.card,
      thread.chat,
      path,
      { model, context, reserve, pre, system, post },
      draft,
      imagePending,
      grants.memory,
      grants.comfy,
      grants.notes,
      grants.character,
      grants.view,
      grants.files,
      room.group && activeSpeaker ? { speaker: activeSpeaker, members: groupMembers } : null,
      grants.desktop,
      grants.values,
      grants.piWebApps,
      grants.canvas,
    );
    return { ...budgetStatus(report), input: report.input };
  }, [
    model,
    running,
    context,
    reserve,
    pre,
    system,
    post,
    room.card,
    thread.chat,
    path,
    draft,
    imagePending,
    room.memory,
    room.comfy,
    room.noteGrants,
    room.fileGrants,
    p.installedApps,
    room.characterGrant,
    room.piWebApps,
    thread.liveView,
    thread.displayValues,
    p.supported,
    room.group,
    activeSpeaker,
  ]);
  const rows = useMemo(() => summarySource(basePath, base.chat), [basePath, base.chat]);
  const canSummarize = !!rows.length || path.some((turn) => turn.bodyDeferred);
  const summaries = thread.chat.summaries || [];
  const covered = new Set(summaries.flatMap((s) => s.ids));
  const divider = covered.size
    ? path
        .slice()
        .reverse()
        .find((t) => covered.has(t.id))?.id
    : undefined;
  const preview = thread.summaryPreview;
  const summaryOpen = menu === 'Summarize first half' || menu === 'Branch summaries';
  const branchLabel = thread.labels?.[thread.chat.leaf];
  const summaryLabel = preview ? 'Review summary' : 'Summarize first half';
  const startSummary = () => setMenu('Summarize first half');
  useEffect(() => {
    if (p.openSummarySeq) setMenu('Summarize first half');
  }, [p.openSummarySeq]);
  const runById = useMemo(() => new Map((thread.runs || []).map(r => [r.id, r])), [thread.runs]);
  const tests = useMemo(() => new Map((thread.comparisons || []).map(g => [g.parent, g])), [thread.comparisons]);
  const turnById = useMemo(() => new Map(tests.size ? thread.turns.map(t => [t.id, t] as const) : []),
    [tests, thread.turns]);
  // A comparison reply is rendered by its parent. Keep the pair together.
  const first = start && tests.has(path[start - 1]?.id) ? start - 1 : start;
  const tooLarge = !p.models && budget?.warning === 'over';
  const stopLabel =
    job?.mode === 'view' ? 'Stop view update' : job?.mode === 'compare' ? 'Stop comparison' : job?.mode === 'summary'
      ? 'Stop summary'
      : job?.mode === 'title'
        ? 'Stop title suggestion'
        : 'Stop reply';
  const focusedComp = useRef<FocusedComparison | null>(null);
  const submit = async () => {
    if ((!draft.trim() && !image) || sending || running || tooLarge) return;
    wait(true);
    try {
      const latestGroup =
        tests.get(path.at(-1)?.id || '') ||
        (path.length >= 2 ? tests.get(path.at(-2)?.id || '') : undefined);
      const focused =
        latestGroup && focusedComp.current?.comparison === latestGroup.id
          ? focusedComp.current
          : null;
      const keep =
        focused?.turn && focused.turn !== thread.chat.leaf
          ? { comparison: focused.comparison, turn: focused.turn }
          : undefined;
      const focusedRef = focused?.item ? modelRef(focused.item) : '';
      if (keep && focusedRef) p.useModel(focusedRef);
      if (p.models) {
        await p.testModels(p.models.map((choiceId) => ({ choiceId })), undefined, 1, activeSpeaker?.id);
      } else {
        await p.send(
          'send',
          undefined,
          draft.trim() ? draft : 'Describe this image.',
          keep && focusedRef ? focusedRef : undefined,
          keep,
          room.group ? activeSpeaker?.id : undefined,
        );
      }
    } finally {
      wait(false);
    }
  };
  const speakNext = async () => {
    if (!room.group || !activeSpeaker || sending || running || tooLarge) return;
    wait(true);
    try {
      await p.send('speak', undefined, undefined, undefined, undefined, activeSpeaker.id);
    } finally {
      wait(false);
    }
  };
  const records = useMemo(() => {
    const byTurn = new Map<string, Run[]>();
    for (const r of thread.runs || []) {
      if (!r.target) continue;
      if (!byTurn.has(r.target)) byTurn.set(r.target, []);
      byTurn.get(r.target)!.push(r);
    }
    return byTurn;
  }, [thread.runs]);
  const tokenEstimate = (
    <span
      className="chatTokens"
      title={
        budget
          ? reserve
            ? 'Estimated input ' +
              budget.input.toLocaleString() +
              ' + ' +
              reserve.toLocaleString() +
              ' reserved / ' +
              context.toLocaleString() +
              ' tokens'
            : 'Estimated input ' +
              budget.input.toLocaleString() +
              ' / ' +
              context.toLocaleString() +
              ' tokens · Auto reply limit'
          : 'Estimated chat tokens'
      }
    >
      {budget
        ? '~' + (budget.input + reserve).toLocaleString() + ' tok · ' + (budget.percent || '<1') + '%'
        : '~' + Math.ceil(path.reduce((a, t) => a + t.content.length, 0) / 3) + ' tok'}
    </span>
  );
  const gripPointer = useRef(false);
  const drag = (e: React.PointerEvent) => {
    if ((e.target as Element).closest('button')) return;
    gripPointer.current = true;
    const el = e.currentTarget.parentElement!;
    const start = el.offsetHeight,
      available = el.parentElement!.clientHeight;
    const from = e.clientY,
      time = performance.now();
    let started = false;
    let raf = 0;
    let pendingY = Math.round(available - start);
    const begin = () => {
      if (started) return;
      started = true;
      el.style.height = available + 'px';
      el.style.transform = `translate3d(0,${Math.round(available - start)}px,0)`;
      el.classList.add('moving');
    };
    const move = (ev: PointerEvent) => {
      const dy = from - ev.clientY;
      if (!started && Math.abs(dy) < 4) return;
      begin();
      const targetHeight = Math.min(available, Math.max(24, start + dy));
      pendingY = Math.round(available - targetHeight);
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          el.style.transform = `translate3d(0,${pendingY}px,0)`;
        });
      }
    };
    const done = (ev: PointerEvent) => {
      if (raf) cancelAnimationFrame(raf);
      el.style.transform = '';
      el.style.height = '';
      el.classList.remove('moving');
      const dist = from - ev.clientY;
      const ratio = (start + dist) / available;
      if (ev.type !== 'pointercancel') {
        if (Math.abs(dist) < 5) {
          p.setSheetHeight?.(null);
          p.setSheet(p.sheet === 'peek' ? 'full' : 'peek');
        } else if (performance.now() - time < 320 && Math.abs(dist) > 28) {
          p.setSheetHeight?.(null);
          p.setSheet(dist > 0 ? 'full' : 'peek');
        } else if (ratio < 0.2) {
          p.setSheetHeight?.(null);
          p.setSheet('peek');
        } else if (ratio > 0.82) {
          p.setSheetHeight?.(null);
          p.setSheet('full');
        } else {
          p.setSheetHeight?.(Math.round(ratio * 100) + '%');
          p.setSheet('half');
        }
      }
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      window.setTimeout(() => {
        gripPointer.current = false;
      }, 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  };
  return (
    <section
      data-pane={p.owner}
      data-compact={compact ? 'true' : undefined}
      style={
        compact
          ? undefined
          : mobile
            ? p.sheet === 'half' && p.sheetHeight
              ? { height: p.sheetHeight }
              : undefined
            : p.frame.style
      }
      onPointerDownCapture={mobile || compact ? undefined : p.frame.focus}
      ref={chatPanel}
      className={'chat ' + (mobile ? p.sheet : '') + (compact ? ' compact' : '')}
      aria-label={secondary ? 'Second chat' : 'Chat'}
    >
      {compact ? (
        <header className="compactHead" data-loading={swapLoading ? 'true' : undefined}>
          <span
            className={
              'dot ' +
              (swapError
                ? 'error'
                : swapLoading
                  ? 'loading'
                  : running
                    ? 'live'
                    : swapReady
                      ? 'ready'
                      : '')
            }
          />
          <strong>{room.card.name}</strong>
          <i />
          <Btn icon="Maximize2" label="Full chat" run={() => p.setCompact?.(false)} />
          <Btn icon="Ellipsis" label="Chat menu" run={() => setMenu('Chat')} />
          <Btn icon="X" label="Hide chat" run={() => p.hideChat?.()} />
        </header>
      ) : mobile ? (
        <header
          className="grip"
          data-loading={swapLoading ? 'true' : undefined}
          onPointerDown={drag}
          onClick={(e) => {
            if (gripPointer.current) {
              gripPointer.current = false;
              return;
            }
            if ((e.target as Element).closest('button')) return;
            p.setSheetHeight?.(null);
            p.setSheet(p.sheet === 'peek' ? 'full' : 'peek');
          }}
        >
          <span
            className={
              'dot ' +
              (swapError
                ? 'error'
                : swapLoading
                  ? 'loading'
                  : running
                    ? 'live'
                    : swapReady
                      ? 'ready'
                      : '')
            }
          />
          <strong>{room.card.name}</strong>
          <b />
          <i />
          {swapLoading ? (
            <button
              type="button"
              className="gripStatus loading"
              title="Open llama-swap logs"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => p.swapStrip?.onLogs()}
            >
              {swapLoading.stopping ? 'Unloading ' : 'Loading '}
              {swapLoading.model} · {swapElapsed}
            </button>
          ) : swapError ? (
            <button
              type="button"
              className="gripStatus error"
              title={swapError.message}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => p.swapStrip?.onLogs()}
            >
              Load failed
            </button>
          ) : (
            tokenEstimate
          )}
          {p.setCompact && p.sheet !== 'peek' && (
            <button
              type="button"
              className="gripCompact"
              aria-label="Compact chat"
              title="Compact chat"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => p.setCompact?.(true)}
            >
              <Icon name="Minimize2" size={13} />
            </button>
          )}
          {p.onAsk && (
            <button
              type="button"
              className="popupAssistantTrigger gripAsk"
              aria-label="Ask assistant (Alt+K)"
              aria-expanded={!!p.askOpen}
              title="Ask assistant (Alt+K)"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={p.onAsk}
            >
              <Icon name="Sparkles" size={13} />
            </button>
          )}
        </header>
      ) : (
        <header
          data-loading={swapLoading ? 'true' : undefined}
          title="Drag to move · Double-click to dock"
          onPointerDown={(e) => p.frame.drag(e)}
          onDoubleClick={(e) => {
            if (!(e.target as Element).closest('button')) p.frame.reset();
          }}
        >
          <Btn icon="PanelLeft" label="Recent chats" run={() => setMenu('Recent chats')} />
          <strong>{room.card.name}</strong>
          <button
            className={'model' + (swapLoading ? ' loading' : swapError ? ' error' : swapReady ? ' ready' : '')}
            title={swapLoading ? 'Open llama-swap logs' : swapError ? swapError.message : modelLabel}
            onClick={() => (swapLoading || swapError ? p.swapStrip?.onLogs() : open(modelAction))}
          >
            {(swapLoading || swapError || swapReady) && (
              <span
                className={
                  'modelTopDot ' + (swapError ? 'error' : swapLoading ? 'loading' : 'ready')
                }
                aria-hidden="true"
              />
            )}
            <span>
              {swapLoading
                ? (swapLoading.stopping ? 'Unloading ' : 'Loading ') + swapLoading.model + ' · ' + swapElapsed
                : swapError
                  ? 'Load failed · ' + modelLabel
                  : modelLabel}
            </span>
          </button>
          <i />
          {tokenEstimate}
          {!secondary && p.setCompact && (
            <Btn icon="Minimize2" label="Compact chat" run={() => p.setCompact?.(true)} />
          )}
          <Btn
            icon={secondary ? 'X' : 'Columns2'}
            label={secondary ? 'Close split' : 'Split chat'}
            active={p.split}
            run={p.toggleSplit}
          />
        </header>
      )}
      {!mobile && !compact && (
        <>
          <div className="chatEdge left" onPointerDown={(e) => p.frame.drag(e, 'left')} />
          <div className="chatEdge corner" onPointerDown={(e) => p.frame.drag(e, 'corner')} />
        </>
      )}
      {!compact && (!mobile || p.tabs.length > 1) && (
        <div className="tabs">
          {p.tabs.map((id) => (
            <div className="tab" key={id} data-active={id === thread.chat.id}>
              <button onClick={() => p.choose(id)}>{p.chats.find((c) => c.id === id)?.title}</button>
              {p.tabs.length > 1 && (
                <Btn label="Close tab" icon="X" size={11} run={() => p.closeTab(id)} />
              )}
            </div>
          ))}
          <Btn label="New chat" icon="Plus" size={13} run={() => act('new', { room: room.id })} />
        </div>
      )}
      {compact ? (
        <>
          {(compactReplyText || running) && (
            <div ref={compactReplyRef} className="compactReply" aria-label="Latest reply">
              <div className="compactReplyBody">
                {compactReplyText ? prose(compactReplyText) : <p className="muted">Waiting for the model…</p>}
              </div>
            </div>
          )}
          {scene && (
            <CompactLiveView
              key={thread.chat.id + scene.id + ':compact'}
              scene={scene}
              wallpaper={p.wallpaper}
              layout={viewLayout}
              room={room}
              values={thread.displayValues?.values}
              open={() => setMenu('Live view')}
              disabled={!localDraft}
              append={(value) => setDraft(draft + (draft && !draft.endsWith('\n') ? '\n' : '') + value)}
            />
          )}
        </>
      ) : (
        <>
      <div className="streamWrap">
        <div
          className="stream"
          ref={stream}
          onScroll={(e) => {
            const el = e.currentTarget;
            // WebKit can deliver the first upward scroll before reporting the
            // status bar resize. Preserve an actual move away from the bottom,
            // while ignoring a keyboard resize that only changes the gap.
            const sameWidth = el.clientWidth === lastSize.current.w;
            const movedUp = stick.current && el.scrollTop < readingTop.current - 70 &&
              el.scrollHeight - el.scrollTop - Math.max(el.clientHeight, lastSize.current.h) > 70;
            if (el.clientHeight > 60 && sameWidth && (el.clientHeight === lastSize.current.h || movedUp)) {
              readingTop.current = el.scrollTop;
              const nextStick = el.scrollHeight - el.clientHeight - el.scrollTop < 70;
              // Following a checkpoint fires scroll too. Only update the button when its state changes.
              if (stick.current !== nextStick) {
                stick.current = nextStick;
                setStuck(nextStick);
              }
            }
          }}
        >
          {first > 0 && (
            <button className="loadEarlier" disabled={loadingEarlier} onClick={async () => {
              const nextStart = Math.max(0, first - pageSize);
              const missing = path.slice(nextStart).filter((t) => t.bodyDeferred).map((t) => t.id);
              if (missing.length && p.hydrateTurns) {
                setLoadingEarlier(true);
                try {
                  await p.hydrateTurns(missing);
                } finally {
                  setLoadingEarlier(false);
                }
              }
              const el = stream.current;
              if (el) prepend.current = el.scrollHeight - el.scrollTop;
              stick.current = false;
              setStuck(false);
              setStart(nextStart);
            }}>
              {loadingEarlier ? 'Loading earlier messages…' : `Load earlier messages · ${first} left`}
            </button>
          )}
          {path.slice(first).map((turn, offset) => {
            const index = first + offset;
            const group = tests.get(turn.id);
            const previous = turn.parent && tests.get(turn.parent);
            const belongs =
              previous &&
              previous.candidates.some(
                (c) =>
                  c.turn === turn.id || (c.job && runById.get(c.job)?.target === turn.id),
              );
            const isLatestComparison = index >= path.length - 2;
            const updating = thread !== base && index === path.length - 1;
            const siblings = families.get(turn.parent)!;
            return (
            <Fragment key={turn.id}>
              {!belongs && <ChatMessage
                records={records}
                siblings={updating ? siblings.map(t => t.id === turn.id ? turn : t) : siblings}
                turn={turn}
                index={index}
                latest={index === path.length - 1}
                p={updating ? p : props}
              />}
              {group && <ComparisonReplies
                key={group.id} owner={p.owner}
                group={group} thread={thread} runs={runById} turns={turnById}
                selected={path[index+1]?.id}
                latest={isLatestComparison}
                busy={running}
                add={() => open('compare:' + group.id)}
                tweak={(item) => p.tweakComparison?.(group, item)}
                saveSetup={p.saveComparisonSetup}
                onFocus={(focused) => {
                  if (isLatestComparison) focusedComp.current = focused;
                }}
                regens={p.regens}
                retry={(items, count) =>
                  void p.testModels(
                    items.map((item) => ({
                      choiceId: modelRef(item),
                      tuning: item.tuning as import('./api').Tuning | undefined,
                      label: item.name,
                      variant: item.variant, extension: item.extension,
                    })),
                    group,
                    count,
                  )
                }
                keep={async ({ item, run, turn: replyTurn }) => {
                  if (await act('keepComparison', {
                    chat: thread.chat.id, leaf: thread.chat.leaf, contextId: thread.chat.contextId,
                    comparison: group.id, job: run?.id, turn: replyTurn?.id, revisit: true,
                  })) {
                    const ref = modelRef(item);
                    if (ref) p.useModel(ref);
                  }
                }}
                message={(reply, item) => (
                  <Message
                    key={reply.id}
                    records={records} siblings={[reply]} turn={reply}
                    index={index + 1} latest={index >= path.length - 2}
                    comparison={{ comparison: group.id, candidate: item.job || laneKey(item), siblingRevision: reply.revision ?? null }}
                    p={{ ...p,
                      send: (mode, target, text) => mode === 'regen'
                        ? p.testModels(
                            [
                              {
                                choiceId: modelRef(item),
                                tuning: item.tuning as import('./api').Tuning | undefined,
                                label: item.name,
                                variant: item.variant, extension: item.extension,
                              },
                            ],
                            group,
                          )
                        : p.send(mode, target, text, modelRef(item) || undefined),
                    }}
                  />
                )}
              />}
              {turn.id === divider && (
                <button className="summaryDivider" onClick={() => setMenu('Branch summaries')}>
                  {covered.size} {covered.size === 1 ? 'message' : 'messages'} summarized · View
                </button>
              )}
            </Fragment>
            );
          })}
        </div>
        {!stuck && (
          <button
            type="button"
            className="jumpBottom"
            aria-label="Scroll to bottom"
            title="Scroll to bottom"
            onClick={() => {
              const el = stream.current;
              if (!el) return;
              stick.current = true;
              setStuck(true);
              el.scrollTo({
                top: el.scrollHeight,
                behavior:
                  el.closest('[data-reduced=true]') ||
                  matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
              });
            }}
          >
            <span aria-hidden="true">↓</span>
          </button>
        )}
      </div>
      {scene && <LiveView key={thread.chat.id+scene.id}
        scene={scene} wallpaper={p.wallpaper} path={path} layout={viewLayout} room={room} mobile={mobile} split={p.split}
        values={thread.displayValues?.values}
        valuesRevision={thread.displayValues?.revision ?? 0}
        onVisualCheck={(snap) => {
          void api('displayVisualCheck', { chat: thread.chat.id, leaf: thread.chat.leaf || '', ...snap }).catch(() => {});
        }}
        frame={p.frame} reply={recent?.role==='assistant'?visibleReply(recent.content):''}
        open={()=>setMenu('Live view')} disabled={!localDraft}
        append={value=>setDraft(draft+(draft && !draft.endsWith('\n')?'\n':'')+value)}
      />}
        </>
      )}
      {swapLoading && !summaryOpen ? (
        <div className="status swapStrip" role="status">
          <span className="swapDot starting" />
          <span className="swapStripText">
            {swapLoading.stopping ? 'Unloading' : 'Loading'} {swapLoading.model} · {swapElapsed}
          </span>
          <GpuLabel />
          <button type="button" onClick={p.swapStrip!.onLogs}>
            Logs
          </button>
          {running ? (
            <button type="button" className="stop" onClick={() => act('stop', { job: job.id })}>
              Stop
            </button>
          ) : (
            p.swapStrip?.onStopSwap && (
              <button type="button" className="stop" onClick={p.swapStrip.onStopSwap}>
                Unload
              </button>
            )
          )}
        </div>
      ) : (
        running &&
        !summaryOpen && (
          <div className="status runningBar" role="status">
            <span className="dot live" />
            {job.queue?.waiting ? (
              <small>Waiting for server · {job.queue.position - 1}/{job.queue.total} finished</small>
            ) : (
              <small>
                {job.queue ? 'Queue' : job.mode === 'view' ? 'Updating view' : job.mode === 'summary'
                  ? (job.progress ? `Summarizing ${job.progress.current}/${job.progress.total}` : 'Summarizing')
                  : job.mode === 'title'
                    ? 'Suggesting title'
                    : 'Generating'}{' '}
                {job.queue && <>{job.queue.position}/{job.queue.total} </>}· {job.model}
              </small>
            )}
          </div>
        )
      )}
      {swapError ? (
        <div className="status error swapStrip" role="alert">
          <span className="swapStripText">{swapError.message}</span>
          <button type="button" onClick={p.swapStrip!.onLogs}>
            Logs
          </button>
          {p.swapStrip?.onDismissError && (
            <Btn icon="X" label="Dismiss swap error" run={p.swapStrip.onDismissError} />
          )}
        </div>
      ) : (
        job?.mode !== 'compare' && job?.error &&
        !(summaryOpen && job.mode === 'summary') &&
        !(
          job.status === 'interrupted' &&
          (job.target || job.mode === 'send' || job.mode === 'retry')
        ) && (
          <div className="status error swapStrip">
            <span className="swapStripText">{job.error}</span>
            {p.swapStrip && (
              <button type="button" onClick={p.swapStrip.onLogs}>
                Logs
              </button>
            )}
          </div>
        )
      )}
      <input
        hidden
        type="file"
        aria-label="Image attachment"
        accept="image/jpeg,image/png,image/webp"
        ref={file}
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) attach(picked);
          e.target.value = '';
        }}
      />
      {localDraft?.warning && (draft || image) && (
        <div role="status" className="status error">
          {localDraft?.warning}
        </div>
      )}
      {imageError && (
        <div className="status error">
          {imageError}
          <Btn icon="X" label="Dismiss image error" run={() => reportImage('')} />
        </div>
      )}
      {image && imageURL && (
        <div className="status">
          {localDraft?.savingImage ? <span>Saving image…</span> : <>
            <img width={50} height={44} src={imageURL} alt="Image preview" />
            <span>Image attached</span>
          </>}
          <i />
          <Btn icon="X" label="Remove image" run={() => p.attach()} />
        </div>
      )}
      {preview && !running && !summaryOpen && !budget?.warning && (
        <div className="status">
          <span>Summary ready</span>
          <i />
          <button onClick={startSummary}>Review summary</button>
        </div>
      )}
      {budget?.warning && !summaryOpen && (
        <div className="status contextWarning" data-level={budget.warning}>
          <span role="status">
            {tooLarge
              ? budget.free < 0
                ? 'Over limit by ~' + Math.abs(budget.free).toLocaleString() + ' tokens'
                : 'Context full'
              : budget.warning === 'trim'
                ? 'Older messages won’t fit'
                : '~' + budget.free.toLocaleString() + ' tokens left'}
          </span>
          {canSummarize && (
            <button className="primary" onClick={startSummary}>
              {summaryLabel}
            </button>
          )}
          <button onClick={() => setMenu('Prompt inspector')}>Prompt</button>
          <button onClick={() => go('limits')}>Limits</button>
        </div>
      )}
      {room.group && (
        <div className="groupSpeakerBar" aria-label="Group speaker controls">
          <label className="groupSpeakerPick">
            <span>Speaking as</span>
            <select
              aria-label="Speaking as"
              value={activeSpeaker?.id || ''}
              disabled={!activeMembers.length || running}
              onChange={(e) => setSpeakerId(e.target.value)}
            >
              {activeMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="quiet"
            disabled={!activeSpeaker || running || sending || tooLarge}
            onClick={speakNext}
            aria-label={activeSpeaker ? `Generate reply as ${activeSpeaker.name}` : 'Generate reply'}
            title={
              turnOrder === 'manual'
                ? 'Have the selected character reply without sending a user message'
                : `Generate reply as ${activeSpeaker?.name || 'selected speaker'} (${turnOrder === 'round_robin' ? 'round-robin' : 'least recent'})`
            }
          >
            {turnOrder === 'manual' ? 'Reply' : 'Generate reply'}
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() => {
              p.closePopup();
              setMenu(menu === 'Group cast' ? '' : 'Group cast');
            }}
          >
            Cast ({activeMembers.length})
          </button>
        </div>
      )}
      <div className="composer">
        <Btn
          label="Chat menu"
          icon="Menu"
          run={() => {
            p.closePopup();
            setMenu(menu === 'Chat' ? '' : 'Chat');
          }}
        />
        <Btn
          disabled={!localDraft}
          label="Attach image"
          icon="Plus"
          size={18}
          run={() => file.current?.click()}
        />
        <textarea
          ref={input}
          disabled={!localDraft}
          onPaste={(e) => {
            const image = e.clipboardData.files[0];
            if (image?.type.startsWith('image/')) {
              e.preventDefault();
              attach(image);
            }
          }}
          rows={1}
          placeholder={
            p.models ? 'Message ' + room.card.name + '…' : mobile && model
              ? 'Message ' + room.card.name + ' · ' + model + '…'
              : 'Message ' + room.card.name + '…'
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (!mobile && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {running ? (
          <button
            type="button"
            className="stop stopCompose"
            aria-label={stopLabel}
            title={stopLabel}
            onClick={() => act('stop', { job: job.id })}
          >
            <Icon name="Square" size={13} />
            Stop
          </button>
        ) : (
          <button
            className="primary"
            disabled={sending || tooLarge || (!draft.trim() && !image)}
            onClick={submit}
          >
            {p.models ? 'Send to ' + p.models.length : 'Send'}
          </button>
        )}
      </div>
      {menu && (
        <Pop
          owner={p.owner}
          key={menu}
          title={menu === 'Summarize first half' ? summaryLabel : menu}
          close={closeMenu}
          position={menu === 'Chat' ? 'bottom' : ''}
          focusOnOpen={menu === 'Chat' || menu === 'Activity' || menu === 'Prompt inspector' || menu === 'Extensions'}
        >
          {summaryOpen ? (
            <Summary
              key={thread.chat.leaf + ':' + thread.chat.contextId + ':' + preview?.job}
              thread={thread}
              path={path}
              rows={rows}
              act={act}
              model={model}
              profile={p.profile}
              job={job}
              close={closeMenu}
              limits={() => go('limits')}
              history={menu === 'Branch summaries'}
            />
          ) : menu === 'Chat' ? (
            <div className="menuRows">
              <LinkRow
                icon="Cpu"
                label="Switch model"
                detail={modelLabel}
                run={() => go(modelAction)}
              />
              {p.chatTheme && (
                <LinkRow icon="Palette" label={p.chatTheme.active ? 'Show room theme' : 'Restore chat theme'}
                  run={() => { p.chatTheme?.toggle(); closeMenu(); }} />
              )}
              {p.thinking && (
                <div className="settingRow thinkingRow" role="group" aria-label="Thinking">
                  {p.resetThinking ? <Btn cls="thinkingReset" icon="RotateCcw" label="Use model thinking default" run={p.resetThinking}/> : <Icon name="Brain" size={18} />}
                  <span>Thinking<small className="thinkingScope">{p.resetThinking?'This branch':'Model default'}</small></span>
                  {p.thinkingLevels?.length || effort ? (
                    <select
                      className="thinkingSelect"
                      aria-label="Thinking level"
                      value={effort ? 'level:' + effort : p.thinking}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v.startsWith('level:')) p.changeThinking('auto', v.slice(6));
                        else p.changeThinking(v, '');
                      }}
                    >
                      <option value="auto">Auto</option>
                      <option value="on">On</option>
                      <option value="off">Off</option>
                      {effort && !p.thinkingLevels?.includes(effort) && (
                        <option value={'level:' + effort} disabled>{thinkingLevelLabel(effort)} · Unverified</option>
                      )}
                      {p.thinkingLevels?.map((lvl) => (
                        <option key={lvl} value={'level:' + lvl}>
                          {thinkingLevelLabel(lvl)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="thinkingSeg">
                      {(
                        [
                          ['auto', 'Auto'],
                          ['on', 'On'],
                          ['off', 'Off'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={p.thinking === val}
                          onClick={() => p.changeThinking(val, '')}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="viewLinks">
                <LinkRow icon="SlidersHorizontal" label="Samplers" run={() => go('quick')} />
                <LinkRow
                  icon="Sparkles"
                  label="Extensions"
                  detail={
                    !p.installedApps?.find((a) => a.id === 'builtin-chat-extensions')?.paused &&
                    thread.extensions?.some((e) => e.active)
                      ? 'Active'
                      : undefined
                  }
                  run={() => setMenu('Extensions')}
                />
              </div>
              <div className="viewLinks inspectionLinks">
                <LinkRow icon="ScrollText" label="Prompt inspector" run={()=>setMenu('Prompt inspector')}/>
                <LinkRow icon="Activity" label="Activity" run={()=>setMenu('Activity')}/>
              </div>
              <div className="viewLinks inspectionLinks">
                <LinkRow
                  icon="GitBranch"
                  label="Chats & branches"
                  detail={branchLabel && (branchLabel.starred ? '★ ' : '') + branchLabel.name}
                  run={() => setMenu('Recent chats')}
                />
                <LinkRow
                  icon="Plus"
                  label="New chat"
                  run={() => {
                    closeMenu();
                    void act('new', { room: room.id });
                  }}
                />
              </div>
              <hr />
              <LinkRow
                icon="WandSparkles"
                label="Correction / Guided generation"
                run={() => setMenu('Message operations')}
              />
              <LinkRow
                icon="ScrollText"
                label="System prompt & author’s note"
                run={() => setMenu('System prompt & author’s note')}
              />
              <RegenCount key={thread.chat.id} regens={p.regens} setRegens={p.setRegens} />
              {scene && viewLayout.mode === 'hidden' ? (
                <div className="viewLinks">
                  <LinkRow icon="PanelsTopLeft" label="Live view" run={() => setMenu('Live view')} />
                  <LinkRow icon="Palette" label="Appearance" run={() => go('appearance')} />
                </div>
              ) : (
                <LinkRow icon="Palette" label="Appearance" run={() => go('appearance')} />
              )}
            </div>
          ) : menu === 'Extensions' ? (
            <ChatExtensions
              key={thread.chat.id}
              thread={thread}
              act={act}
              profile={p.profile}
              model={model}
              running={running}
              installedApps={p.installedApps}
              back={() => setMenu('Chat')}
              close={closeMenu}
            />
          ) : menu === 'Activity' ? (
            <AppActivity key={thread.chat.id} fromChat room={room} thread={thread} back={()=>setMenu('Chat')}
              onManage={()=>go('settings')}
              model={model} supported={p.supported} comparing={!!p.models} installedApps={p.installedApps}
              stop={running ? {label:stopLabel,run:()=>void act('stop',{job:job.id})} : undefined}/>
          ) : menu === 'Live view' ? (
            <ViewSettings choices={p.choices} running={running} thread={thread} act={act} layout={viewLayout} close={closeMenu} supported={p.supported} installedApps={p.installedApps}/>
          ) : menu === 'Prompt inspector' ? (
            <PromptInspector
              installedApps={p.installedApps}
              key={thread.chat.id}
              summaryActions={
                <>
                  {canSummarize && !running && <button onClick={startSummary}>{summaryLabel}</button>}
                  {!!covered.size && (
                    <button onClick={() => setMenu('Branch summaries')}>Branch summaries</button>
                  )}
                </>
              }
              chat={thread.chat}
              thread={thread}
              act={act}
              room={room}
              card={room.card}
              profile={p.profile}
              text={draft}
              image={!!image}
              speakerId={room.group ? activeSpeaker?.id : undefined}
            />
          ) : menu === 'Group cast' && room.group ? (
            <GroupCastModal
              room={room}
              rooms={p.rooms || [room]}
              choices={p.choices || []}
              chatId={thread.chat.id}
              act={act}
              close={closeMenu}
            />
          ) : menu === 'Recent chats' ? (
            <>
              <div className="row">
                <Btn
                  icon="Plus"
                  label="New chat"
                  run={() => {
                    closeMenu();
                    void act('new', { room: room.id });
                  }}
                >
                  New chat
                </Btn>
                <i />
                <Btn icon="GitBranch" label="Open chat manager" run={() => go('chats')}>
                  Chat manager
                </Btn>
              </div>
              <FindList
                items={p.chats}
                search="Search chats"
                extract={(c) => c.title}
                row={(c) => (
                  <button
                    className="settingRow"
                    key={c.id}
                    aria-pressed={thread.chat.id === c.id}
                    onClick={() => {
                      p.choose(c.id);
                      closeMenu();
                    }}
                  >
                    <span>
                      {c.title}
                      <small>{new Date(c.updated).toLocaleString()}</small>
                    </span>
                  </button>
                )}
              />
            </>
          ) : menu === 'Message operations' ? (
            guideable ? (
              <Guide turn={recent} send={p.send} close={closeMenu} />
            ) : (
              <p>Send a message and wait for a reply to guide or correct it.</p>
            )
          ) : (
            <ChatContext chat={thread.chat} act={act} done={closeMenu} />
          )}
        </Pop>
      )}
    </section>
  );
}
