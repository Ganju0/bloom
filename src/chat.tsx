import type { Initiative } from './initiative';
import { useChatDraft, type Attachments, type DraftSource } from './drafts';
import { chatAccept, readAttachments } from './chat-attachments';
import { maxMessageChars } from '../server/validation.mjs';
import { withChatFiles, readChatFiles } from '../server/chat-files.mjs';
import { PresentationPicker, modeLabels, modeIcons, type PresentationMode, type Placement } from './presentation';
import { GpuLabel } from './system-readings';
import { useStreamingThread, type ChatStreams } from './chat-stream';
import { AppActivity } from './activity';
import { ChatExtensions } from './extensions';
import { CompactLiveView, LiveView, ViewSettings, useViewLayout } from './live-view';
import { CharacterReview } from './character-edit';
import { comparisonEntry, laneKey, modelRef, type CompareDraftEntry } from './compare';
import { indexReplies, type ReplyIndex } from './reply-paths';
import { ReplyBody, ReplyPager, ReplySheet, StudioRound, StudioStats, Thinking, dialogueEdges, reasoningText, openings, type ReplyPanel } from './replies';
import { summarySource } from '../server/context.mjs';
import { Summary } from './summary';
import { notesGrant, fileGrant, pausedBuiltins } from '../server/app-tools.mjs';
import { draftPrompt, budgetStatus, promptTools, maxRegens } from '../server/prompt.mjs';
import { GenerationDetails, PromptInspector, type PromptProfile } from './inspector';
import { chatReply, totals, visibleReply } from './history';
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
import { Btn, Icon, Pop, WindowEdges } from './ui';
import { trackDrag } from './window-drag';
import { ReplyCanvas, htmlProposal } from './canvas';
import { GroupCastModal } from './group';
import './chat-mobile.css';
export { Canvas, htmlOf } from './canvas';

export type Sheet = 'peek' | 'compact' | 'half' | 'full';
export type ChatProps = {
  layout: PresentationMode;
  nativeGlass: boolean;
  overApp?:boolean;
  setLayout:(value:PresentationMode)=>void;
  placement: Placement;
  moveChat:(side:Placement)=>void;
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
  initiative?:{level:Initiative;pending:string;change:(value:Initiative)=>void};
  resetThinking?:()=>void;
  changeThinking: (v: string, effort?: string) => void;
  model: string;
  profile: PromptProfile;
  look: Look;
  iosInputs: boolean;
  act: Action;
  mobile: boolean;
  openSummarySeq?: number;
  sheet: Sheet;
  peekTask?: React.ReactNode;
  setSheet: (s: Sheet) => void;
  compact?: boolean;
  hideChat?: () => void;
  onHideDialogue?: () => void;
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
  previewReply: (turn: string | null) => void;
  previewLoading?: boolean;
  previewing?: boolean;
  originLeaf?: string;
  attach: (changes: Attachments) => void;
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

type MessageVersion = Pick<Turn, 'id' | 'content' | 'thought'> & { at: number };

type ComparisonEdit = { comparison: string; candidate?: string; siblingRevision: string | null };
type ReplyRequest = ReplyPanel | { sample: string } | { browse: string; by: number; keyboard: boolean };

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
  const [attached] = useState(() => turn.role === 'user' ? readChatFiles(turn.content) : undefined);
  const [draft, setDraft] = useState(attached?.text ?? turn.content);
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
          : await act('edit', { ...target, text: withChatFiles(draft, attached?.files), thought });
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
          required={!attached}
          readOnly={!!previous}
          value={previous?.content ?? draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {!previous && attached && <small>Attached · {attached.files.map(file => file.name).join(', ')}</small>}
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
    <div className="chatMediaJob stack compact" aria-label={`HTML app proposal: ${prop.title}`}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <strong>
          {prop.status === 'applied'
            ? `${prop.title} (v${prop.expectedVersion + 1})`
            : isCreate
              ? `New HTML app: ${prop.title}`
              : `HTML app update: ${prop.title} (v${prop.expectedVersion} → v${prop.expectedVersion + 1})`}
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

function RunCounts({ stats }: { stats: string }) {
  let data;
  try {
    data = JSON.parse(stats);
  } catch {
    return null;
  }
  const usage = data?.usage;
  const calls = data?.timings?.calls;
  const count = usage?.completion_tokens_details?.reasoning_tokens ?? usage?.output_tokens_details?.reasoning_tokens;
  return <>
    {Number.isSafeInteger(count) && count >= 0 &&
      <small>Provider reported {count.toLocaleString()} reasoning {count === 1 ? 'token' : 'tokens'}.</small>}
    {Number.isSafeInteger(calls) && calls >= 0 &&
      <small>Bloom recorded {calls.toLocaleString()} tool {calls === 1 ? 'call' : 'calls'}.</small>}
  </>;
}

function Message({
  turn,
  index,
  latest,
  p,
  records,
  replies,
  openReplies,
  comparison,
  sampling,
}: {
  comparison?: ComparisonEdit;
  sampling?: Turn;
  turn: Turn;
  index: number;
  latest: boolean;
  p: ChatProps;
  records: Map<string, Run[]>;
  replies: ReplyIndex;
  openReplies: (panel: ReplyRequest) => void;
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
  const activity=user && turn.model==='bloom:activity';
  const author = activity ? 'Desktop' : user ? chat.persona : turn.speakerName || turnMember?.name || room.card.name;

  const parent = user ? turn.id : turn.parent;
  const siblings = replies.replies.get(parent) || [];
  const count = !parent ? openings(room.card, siblings).length : siblings.length;
  const group = parent ? replies.groups.get(parent) : undefined;
  const busy = job?.status === 'running' || p.previewLoading;
  const candidate = replies.candidates.get(turn.id);
  const displayModel = candidate?.name || runs.at(-1)?.reported || turn.model;
  const [panel, show] = useState('');
  const [copied, copy] = useState(false);
  const change = (type: string, data = {}) =>
    act(type, { chat: chat.id, leaf: chat.leaf, contextId: chat.contextId, turn: turn.id, ...data });
  const regenerate = async () => {
    show('');
    // Rerun a Studio candidate with its own preset, prompt and tool restrictions.
    if (p.layout === 'studio' && !comparison && group && candidate) {
      await p.testModels([comparisonEntry(candidate)],group);
      return;
    }
    if (await send(user ? 'retry' : 'regen', turn.id) && !user && !comparison && p.layout === 'chat')
      openReplies({ sample: parent! });
  };
  const pending = job?.status === 'running' && job.target === turn.id;
  const html = useMemo(() => !user && !pending ? htmlProposal(turn.content) : undefined,
    [user, pending, turn.content]);
  const recovery = turn.id === chat.leaf && job && thread.recovery === job.id ? job : undefined;
  const loopNotice = recovery?.status === 'stopped' && recovery.error;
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
  const thought = user ? '' : reasoningText(turn);
  // Streaming updates replace the thread. Reuse unchanged prose while keeping message actions current.
  const body = useMemo(() => {
    if(activity) return <div className="prose">{turn.content.replace(/^\[(?:Desktop · )?|\]$/g,'')}</div>;
    const attached = user ? readChatFiles(turn.content) : undefined;
    const text = user ? (attached?.text ?? turn.content) : chatReply(turn.content)
      .replace(/{{char}}/gi, () => author)
      .replace(/{{user}}/gi, () => chat.persona);
    return <>
      {text && <div className="prose">{prose(text)}</div>}
      {attached?.files.map((file,i) => <details className="sentDocument" key={i}>
        <summary><Icon name="FileText" size={15}/> {file.name}</summary>
        <pre>{file.content}</pre>
      </details>)}
    </>;
  }, [user, activity, turn.content, author, chat.persona]);
  const canRegenerate = !opening && (!user || (turn.id === chat.leaf && !recovery));
  const retryLabel = user ? 'Retry' : 'Regenerate';
  const quickRegen = canRegenerate && (latest || p.layout === 'studio' || comparison);
  const studio = p.layout === 'studio' && !comparison;
  const studioAnswer = studio && !user && !opening;
  const showChoices = !comparison && !user && count > 1 && (!parent || !studio);
  const compareLabel = 'Openings · ' + count;
  const moreButton = <Btn label="Message actions" icon="Ellipsis" cls="replyMore" run={() => show('Message actions')} />;
  const actions = (showChoices || quickRegen) && (
    <div className="replyTools">
      {showChoices && (parent ? <ReplyPager index={replies} turn={turn} p={p}
        browse={(browse,by,keyboard)=>openReplies({browse,by,keyboard})}/> :
        <Btn label={compareLabel} icon="Columns2" cls="replyCompare"
          run={() => openReplies({ parent })}>{compareLabel}</Btn>)}
      {quickRegen && <Btn label={retryLabel} icon="RotateCcw" disabled={busy}
        hint={!user && p.regens > 1 ? 'Add ' + p.regens + ' replies from this model' : undefined}
        run={regenerate}>
        <span>{retryLabel}</span>{!user && p.regens > 1 && <b>+{p.regens}</b>}
      </Btn>}
      {moreButton}
    </div>
  );
  const more = panel === 'Message actions' && (
    <div className="messageMenu">
      <LinkRow icon="ScrollText" label="Message details" run={() => show('Message details')} />
      {p.previewing && turn.id === chat.leaf && !comparison &&
        <Btn label="Use reply" icon="Check" disabled={busy} run={async () => {
          if (await change('select')) show('');
        }}>Use reply</Btn>}
      {!p.previewing && <LinkRow icon="Pencil" label="Edit message" run={() => show('Edit message')} />}
      <LinkRow icon={copied ? 'Check' : 'Copy'} label={copied ? 'Copied' : 'Copy message'} run={async () => {
        try {
          await navigator.clipboard.writeText(turn.content);
          copy(true);
          setTimeout(() => copy(false), 1300);
        } catch { show('Edit message'); }
      }} />
      {!user && !opening && !comparison && <LinkRow icon="Columns2" label="Compare with another model"
        run={() => { show(''); p.setLayout('studio'); p.open(group ? 'compare:' + group.id : 'compareTurn:' + turn.id); }} />}
      {!user && !opening && !studio && !comparison && (count > 1 || group) &&
        <LinkRow icon="Layers" label="Compare in Studio" run={() => {
          show('');
          p.setLayout('studio');
          openReplies({ parent });
        }} />}
      {!quickRegen && canRegenerate &&
        <Btn icon="RotateCcw" label={retryLabel} run={regenerate} disabled={busy}>{retryLabel}</Btn>}
      {!p.previewing && !user && !opening &&
        <LinkRow label="Guide or correct" icon="WandSparkles" run={() => show('Guide or correct')} />}
      {!p.previewing && !user && !recovery && <Btn icon="Play" label="Continue" disabled={busy}
        run={() => { show(''); void send('continue', turn.id); }}>Continue reply</Btn>}
      {!comparison && !user && turn.id !== chat.leaf && <Btn icon="ArrowUpRight" label="Reply from here"
        disabled={busy} run={() => { show(''); p.previewReply(turn.id); }}>Reply from here</Btn>}
      {!p.previewing && <Btn icon="GitBranch" label="Branch from here" disabled={busy}
        run={() => { show(''); void change('branch'); }}>Branch from here</Btn>}
      {!p.previewing && !opening && <Btn icon="Trash2" label="Delete message" cls="danger" disabled={busy} run={() => {
        if (confirm('Delete this message?')) { show(''); void change('remove'); }
      }}>Delete message</Btn>}
    </div>
  );
  const plain = p.nativeGlass && p.layout === 'chat' && !comparison;
  const prompt = plain && p.look.cards && user && !activity;
  const solo = plain && p.look.cards && !user && !room.group && author === room.card.name;
  const inlineIdentity = p.look.cards && (p.mobile || (p.nativeGlass && p.layout === 'chat'));
  const tokenText =
    counts.output != null
      ? (counts.estimatedOutput ? '~' : '') + counts.output
      : '~' + Math.ceil(turn.content.length / 3);
  const portrait = chat.personaSettings?.portrait;
  const avatarUrl = user ? portrait && portraitUrl(portrait) : turnMember?.art ? groupMemberArt(turnMember.id) : art(room);
  const avatar = activity ? <Icon name="Sun" /> : avatarUrl ? <img src={avatarUrl} alt="" /> : <b>{author[0]}</b>;
  const identityButton = (
    <button
      className="identity"
      aria-label={'Message details #' + (index + 1)}
      title={runs.length ? 'Message details and sent prompt' : 'Message details'}
      onClick={() => show('Message details')}
    >
      {inlineIdentity ? (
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
  if (sampling) return (
    <article className="card" data-latest={latest || undefined}>
      <div className="body">
        {(!plain || room.group) && <div className="row"><strong>{author}</strong>
          {!plain && <small className="replyModel">{sampling.model}</small>}</div>}
        <ReplyBody p={p} turn={sampling} run={records.get(sampling.id)?.[0]} />
      </div>
    </article>
  );
  const message = (sample?: React.ReactNode) => (
    <article
      className={studioAnswer ? 'studioAnswer' : studio ? 'studioPrompt' :
        (user ? 'user ' : '') + (p.look.cards ? 'card' : 'bubble')}
      data-latest={latest || undefined}
      data-turn={turn.id}
      data-prompt={prompt || undefined}
      data-solo={solo || undefined}
      aria-label={prompt || solo ? author : undefined}
      data-reply={studioAnswer ? turn.id : undefined}
    >
      {prompt && !actions && moreButton}
      {!inlineIdentity && !studio && identityButton}
      <div className="body">
        {studio ? <div className="studioTitle">
          <button className="studioInfo" aria-label={'Message details #' + (index+1)}
            onClick={()=>show('Message details')}>
            <strong title={studioAnswer ? displayModel || author : author}>
              {studioAnswer ? displayModel || author : user && !activity ? 'Prompt' : author}
            </strong>
            {studioAnswer ? <span className="studioMeta">
              {(count > 1 || group) && <small className="studioCurrent">
                <Icon name="Check" size={12}/>{p.previewing && latest ? 'Preview' : 'Current'}
              </small>}
              <StudioStats turn={turn} runs={runs}/>
            </span> : <small>#{index+1} · {tokenText}t</small>}
          </button>
          {studioAnswer && !pending && actions}
          {!actions && moreButton}
        </div> : !prompt && !solo && <div className={inlineIdentity ? 'row cardHead' : 'row'}>
          {inlineIdentity ? (
            identityButton
          ) : (
            <>
              <strong>{author}</strong>
              <i />
            </>
          )}
          {!plain && !user && displayModel && <small className="replyModel" title={displayModel}>{displayModel}</small>}
          {!pending && !actions && moreButton}
        </div>}
        {solo && !pending && !actions && moreButton}
        {annotation && <small className="messageChange">{annotation}</small>}
        {!user && <Thinking turn={turn} text={thought} concise={plain && !pending} />}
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
        {sample ?? body}
        {pending && !body && !thought && <small>Waiting for the model…</small>}
        {html && <ReplyCanvas
          readOnly={p.previewing}
          key={turn.revision || turn.id} proposal={html} turn={turn} room={room}
          mobile={p.mobile} open={p.open} act={act} thread={thread} character={room.card.name}
          model={p.model} profile={p.profile} busy={job?.status==='running'} installedApps={p.installedApps}
        />}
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
              {loopNotice || (recovery.status === 'stopped' ? 'Reply stopped' : 'Reply interrupted')}
            </small>
            {(user || !loopNotice) && <button onClick={() => send(user ? 'retry' : 'continue', turn.id)}>
              {user ? 'Retry' : 'Continue'}
            </button>}
          </div>
        )}
        {!studioAnswer && (!pending || showChoices) && actions}
      </div>
      {panel && (
        <Pop
          owner={p.owner}
          title={panel === 'Message details' ? panel + ' #' + (index + 1) : panel}
          focusOnOpen={panel === 'Message details' || panel === 'Message actions'}
          close={() => show('')}
        >
          {more || (panel === 'Edit message' ? (
            <MessageEditor comparison={comparison} turn={turn} chat={chat} act={act} close={() => show('')} />
          ) : panel === 'Guide or correct' ? (
            <Guide send={send} turn={turn} close={() => show('')} />
          ) : (
            <>
              {/* A continuation replaces turn stats, so never attach them to an earlier run. */}
              {turn.stats && runs.length === 1 && runs[0].status === 'done' && (
                <RunCounts stats={turn.stats} />
              )}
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
          ))}
        </Pop>
      )}
    </article>
  );
  if (studioAnswer) return <StudioRound parent={turn.parent!} p={p} index={replies} records={records}
    selected={turn} open={openReplies}>{message}</StudioRound>;
  if (studio && user && latest && group) return <>
    {message()}
    <StudioRound parent={turn.id} p={p} index={replies} records={records} open={openReplies}/>
  </>;
  return message();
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
      <span className="regenLabel">Regenerate<small>Replies per model</small></span>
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

// File-style labels can crowd out the action beside them. Never shorten two
// models to the same name, or rewrite a name the user chose for a preset.
function chatModelName(label: string, choices: ModelChoice[]) {
  const short = (name: string) => name.replace(/\.gguf$/i, '')
    .replace(/[-_](?:MTP|vLLM)$/i, '')
    .replace(/[-_](?:I?Q[0-9][A-Z0-9_]*|EXL[0-9]+|INT[48]|FP(?:8|16)|BF16)$/i, '')
    .replace(/[-_]Instruct(?:[-_]\d{4})?$/i, '');
  const brief = short(label);
  if (!brief || brief === label) return label;
  const matches = choices.filter(m => short(m.name) === brief || m.server + ' · ' + short(m.name) === brief);
  const selected = matches[0];
  return matches.length === 1 && !selected.custom &&
    (selected.name === label || selected.server + ' · ' + selected.name === label) ? brief : label;
}

export function ChatPane(props: ChatProps) {
  const base = props.thread;
  const streamed = useStreamingThread(props.streams, base);
  const p = streamed === base ? props : {...props, thread: streamed};
  const { room, thread, model, job, act, open, secondary, mobile, setDraft } = p;
  const localDraft = useChatDraft(p.drafts, base.chat.id, base.chat.leaf);
  const draft = localDraft?.text ?? '';
  const files = localDraft?.files;
  const message = useMemo(() => withChatFiles(draft,files), [draft,files]);
  const image = localDraft?.image;
  const viewLayout=useViewLayout(thread.chat.id,mobile);
  const scene=thread.liveView?.scene;
  const modelAction = p.canSwitch ? 'switch' : 'models';
  const effort = p.thinking !== 'off' ? p.reasoningEffort : '';
  const modelLabel = p.models ? p.models.length + ' models' : model || (p.canSwitch ? 'Choose model' : 'Connect model');
  const modelCaption = useMemo(() => p.layout === 'chat' && !p.models
    ? chatModelName(modelLabel, p.choices) : modelLabel, [modelLabel, p.choices, p.layout, p.models]);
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
  const originLeaf = p.originLeaf || base.chat.leaf;
  const replies = useMemo(() => indexReplies(base, originLeaf), [base, originLeaf]);
  const [replyPanel, setReplyPanel] = useState<ReplyPanel>();
  const [sample, setSample] = useState<{parent:string; leaf:string; count:number; previousJob?:string}>();
  const arrowFocus = useRef<{turn:string; by:number} | undefined>(undefined);
  // Regeneration can be accepted after a tab or branch switch.
  const activeLeaf = useRef({leaf:base.chat.leaf, layout:p.layout});
  activeLeaf.current = {leaf:base.chat.leaf, layout:p.layout};
  const openReplies = useMemo(() => (panel: ReplyRequest) => {
    if (base.chat.leaf !== activeLeaf.current.leaf) return;
    if ('browse' in panel) {
      if (panel.keyboard)
        arrowFocus.current = {turn:panel.browse,by:panel.by};
      props.previewReply(replies.originPath.has(panel.browse) ? null : panel.browse);
    } else if ('sample' in panel) {
      if (activeLeaf.current.layout === 'chat') setSample({
        parent:panel.sample, leaf:base.chat.leaf, previousJob:job?.id,
        count:replies.replies.get(panel.sample)?.length || 0,
      });
    } else setReplyPanel(panel);
  }, [base.chat.leaf, replies, props.previewReply, job?.id]);
  const sampling = sample && sample.leaf === base.chat.leaf && p.layout === 'chat' ? sample : undefined;
  const family = sampling && replies.replies.get(sampling.parent);
  const newest = sampling && family && family.length > sampling.count ? family.at(-1) : undefined;
  // The server keeps the shared branch pinned during regeneration. Show the
  // stream inline, then open a local preview of the newest completed reply.
  useEffect(() => {
    if (!sample) return;
    // The job list and transcript refresh independently. A completed batch
    // may still have only its first sample in this pane's earlier snapshot.
    if (sampling && (!job || job.id === sampling.previousJob || job.status === 'running')) return;
    if (sampling && job?.mode === 'regen' && job.status === 'done' && job.target) {
      const run = replies.runs.get(job.id);
      if (!run || run.status === 'running') return;
      if (newest?.id === job.target) p.previewReply(newest.id);
    }
    setSample(undefined);
  }, [sample, sampling, newest, job, replies.runs]);
  const branchCount = replies.endings.length;
  const openBranches = () => setReplyPanel(prev => prev && 'branches' in prev ? undefined : { branches: true });
  const previousGroups = useRef(replies.groups);
  useEffect(() => {
    const old = previousGroups.current;
    previousGroups.current = replies.groups;
    if (p.layout !== 'studio' || !base.comparisons?.length) return;
    // A staged model has no reply yet. Expose Start immediately after adding it.
    for (const group of base.comparisons) {
      const before = old.get(group.parent)?.candidates.length || 0;
      if (group.candidates.length > before && group.candidates.at(-1)?.staged &&
          basePath.some(t => t.id === group.parent)) {
        stream.current?.querySelector<HTMLElement>('[data-parent="' + CSS.escape(group.parent) + '"]')
          ?.scrollIntoView({ block:'nearest' });
        break;
      }
    }
  }, [basePath, replies.groups, base.comparisons, p.layout]);
  useEffect(() => { setReplyPanel(undefined); }, [base.chat.id, base.chat.leaf]);
  const recent = path.at(-1);
  const compact = !!p.compact && !secondary;
  const dialogue = useMemo(() => {
    if (!compact) return;
    for (let i = path.length - 1; i >= 0; i--) {
      const turn = path[i];
      if (turn.role !== 'assistant') continue;
      const writing = job?.status==='running' && job.target===turn.id;
      const text = visibleReply(turn.content);
      const thought = reasoningText(turn);
      if (text || writing) return { text, turn, thought };
      const canvas = htmlProposal(turn.content);
      if (canvas || thought) return { text:canvas ? canvas.title || 'Canvas' : '', turn, thought };
    }
  }, [compact, path, job?.target, job?.status]);
  const speaker = room.group?.members.find(m => m.id === dialogue?.turn.speakerId);
  const dialogueName = dialogue?.turn.speakerName || speaker?.name || room.card.name;
  const [menu, setMenu] = useState('');
  const normal = p.layout === 'chat' && !compact;
  const reading = p.nativeGlass && normal;
  // The keyboard, half sheet or a custom surface can hide the entire footer.
  // Keep a single menu trigger and put its missing shortcuts back in that case.
  const footer = useRef<HTMLDivElement>(null);
  const [footerVisible, setFooterVisible] = useState(false);
  useLayoutEffect(() => {
    const el = footer.current;
    // A tap can dismiss the keyboard. Keep the open menu stable until it closes.
    if (!reading || !el || menu === 'Chat') return;
    const sync = () => setFooterVisible(el.offsetHeight > 0);
    sync();
    const resize = new ResizeObserver(sync);
    resize.observe(el);
    return () => resize.disconnect();
  }, [reading, menu]);
  const toolsBelow = reading && footerVisible;
  const singleTab = reading && p.tabs.length === 1 &&
    (!mobile || p.sheet === 'full') && !secondary && (!p.chatTheme || p.chatTheme.active);
  const headerName = compact ? dialogueName : room.card.name;
  const headerArt = speaker ? (speaker.art ? groupMemberArt(speaker.id) : '') : art(room);
  const compactReplyText = dialogue?.text.replace(/{{char}}/gi, () => dialogueName)
    .replace(/{{user}}/gi, () => thread.chat.persona);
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
  const editor = useRef<HTMLDialogElement>(null);
  const writing = useRef<HTMLTextAreaElement>(null);
  const [expanded, setExpanded] = useState(false);
  function focusDraft(from: HTMLTextAreaElement, to: HTMLTextAreaElement) {
    const {selectionStart, selectionEnd, selectionDirection} = from;
    to.focus({preventScroll:true});
    to.setSelectionRange(selectionStart,selectionEnd,selectionDirection);
  }
  function collapseDraft() {
    editor.current?.close();
    if (writing.current && input.current) focusDraft(writing.current,input.current);
    setExpanded(false);
  }
  useLayoutEffect(() => {
    if (!expanded || !editor.current || !writing.current || !input.current) return;
    editor.current.showModal();
    focusDraft(input.current,writing.current);
  }, [expanded]);
  // A different chat must never inherit the open editor.
  useLayoutEffect(() => { setExpanded(false); }, [base.chat.id]);
  const pickingFor = useRef<{update: ChatProps['attach']; files: typeof files} | undefined>(undefined);
  const [fileError, reportFile] = useState('');
  const [readingFiles, setReadingFiles] = useState(false);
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
  const attach = async (selection: File[], target = {update:p.attach, files}) => {
    if (!selection.length || readingFiles) return;
    reportFile('');
    setReadingFiles(true);
    try {
      target.update(await readAttachments(selection,target.files));
    } catch (error) {
      reportFile(error instanceof Error ? error.message : 'Could not read this file.');
    } finally {
      setReadingFiles(false);
    }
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
    const row = el.parentElement!;
    if (!draft) {
      row.style.removeProperty('--draft-height');
      return;
    }
    // Measure wrapped text without padding or the previous height.
    // Watch width only so changing the height cannot start a resize loop.
    const measure = () => {
      // Keep the row in place while measuring. A transiently shorter row
      // makes WebKit scroll a restored transcript away from the last turn.
      row.style.height = row.offsetHeight + 'px';
      el.dataset.measuring = '';
      row.style.setProperty('--draft-height', el.scrollHeight + 'px');
      delete el.dataset.measuring;
      row.style.removeProperty('height');
    };
    measure();
    let width = el.offsetWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(el);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [draft, p.sheet, p.layout, compact, mobile, normal, innerWidth, p.frame.style.width, p.look.font, p.look.size, p.iosInputs]);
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
        const anchor = arrowFocus.current && path.findIndex(t=>t.id===arrowFocus.current?.turn);
        const startPage = Math.max(0, path.length - pageSize);
        setStart(anchor != null && anchor >= 0 ? Math.min(startPage,anchor) : startPage);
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
  }, [thread, path, start, p.sheet, compact, job, sending, draft, files, imageURL]);
  // A sibling replaces its message element. Restore keyboard focus to the
  // same arrow, or the other arrow when the reader reaches an endpoint.
  useLayoutEffect(() => {
    const move = arrowFocus.current;
    if (!move || p.previewLoading) return;
    const target = stream.current?.querySelector('[data-turn="' + CSS.escape(move.turn) + '"] .replyPager');
    if (!target && path.some((t,i)=>i<start && t.id===move.turn)) return;
    arrowFocus.current = undefined;
    if (!target || (document.activeElement !== document.body && !document.activeElement?.closest('.replyPager'))) return;
    const buttons = target.querySelectorAll('button');
    const next = buttons[move.by < 0 ? 0 : 1];
    const focus = next.disabled ? buttons[move.by < 0 ? 1 : 0] : next;
    focus.focus({preventScroll:true});
    focus.scrollIntoView({block:'nearest'});
  }, [path,start,p.previewLoading]);
  // An alternative subscribes to its own stream. Its text can grow without a
  // ChatPane render or any change to the scrollport's dimensions.
  useLayoutEffect(() => {
    const el = stream.current;
    if (!el || !running || (!sampling && p.layout !== 'studio')) return;
    const sample = el.querySelector('[data-sample-stream]');
    if (!sample) return;
    const observer = new ResizeObserver(() => {
      if (!stick.current || !el.clientHeight) return;
      el.scrollTop = el.scrollHeight;
      readingTop.current = el.scrollTop;
    });
    observer.observe(sample);
    return () => observer.disconnect();
  }, [running, sampling, p.layout, base]);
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
  const selection = fileGrant(room.fileGrants,thread.chat.id);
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
      ? { memory: false, comfy: false, notes: false, character: false, view: false, files: null, desktop: null, values: null, pi: null, canvas: { present:false } }
      : promptTools(room.memory, room.comfy?.active ? room.comfy : null, p.supported, notesGrant(room.noteGrants,thread.chat.id), room.characterGrant, thread.liveView, pausedBuiltins(p.installedApps), fileGrant(room.fileGrants, thread.chat.id), { enabled: true }, thread.displayValues, room, hasBranchCanvas ? { enabled: true } : null);
    const report = draftPrompt(
      room.card,
      thread.chat,
      path,
      { model, context, reserve, pre, system, post },
      message,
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
      grants.pi,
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
    message,
    imagePending,
    room.memory,
    room.comfy,
    room.noteGrants,
    room.fileGrants,
    p.installedApps,
    room.characterGrant,
    room.piWebApps,
    room.piHost,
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
  const branchTitle = branchLabel?.name || (!reading && branchCount > 1 && !p.previewing
    ? replies.endings.find(e=>e.turn.id===originLeaf)?.prompt?.content.trim().slice(0,80)
    : '');

  const chatMenu = <Btn label="Chat menu" icon="Menu" cls="chatMenuButton"
    run={() => {
      p.closePopup();
      setMenu(menu === 'Chat' ? '' : 'Chat');
    }} />;
  const summaryLabel = preview ? 'Review summary' : 'Summarize first half';
  const startSummary = () => setMenu('Summarize first half');
  useEffect(() => {
    if (p.openSummarySeq) setMenu('Summarize first half');
  }, [p.openSummarySeq]);
  const first = start;
  const tooLarge = !p.models && budget?.warning === 'over';
  const modelInFooter = toolsBelow && !p.models && job?.model === p.profile.model &&
    job?.connection === p.profile.connection && (job?.preset || '') === (p.profile.preset || '');
  const showProgress = !modelInFooter || job?.queue || ['summary','view','title','compare'].includes(job?.mode || '');
  const stopLabel =
    job?.mode === 'view' ? 'Stop view update' : job?.mode === 'compare' ? 'Stop comparison' : job?.mode === 'summary'
      ? 'Stop summary'
      : job?.mode === 'title'
        ? 'Stop title suggestion'
        : 'Stop reply';
  const oversized = message.length > maxMessageChars;
  const cannotSend = readingFiles || oversized || (!message.trim() && !image) || sending || tooLarge || p.previewLoading;
  const submit = async () => {
    if (cannotSend || running) return;
    wait(true);
    try {
      if (p.models) {
        await p.testModels(p.models.map((choiceId) => ({ choiceId })), undefined, 1, activeSpeaker?.id);
      } else {
        await p.send(
          'send',
          undefined,
          message.trim() ? message : 'Describe this image.',
          undefined,
          undefined,
          room.group ? activeSpeaker?.id : undefined,
        );
      }
    } finally {
      wait(false);
    }
  };
  const pasteFiles = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      void attach(Array.from(e.clipboardData.files));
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
  const estimate = budget
    ? '~' + (budget.input + reserve).toLocaleString() + ' tok · ' + (budget.percent || '<1') + '%'
    : '~' + Math.ceil(path.reduce((a, t) => a + t.content.length, 0) / 3) + ' tok';
  const estimateDetail = budget
    ? 'Estimated input ' + budget.input.toLocaleString() +
      (reserve ? ' + ' + reserve.toLocaleString() + ' reserved' : '') +
      ' / ' + context.toLocaleString() + ' tokens' + (reserve ? '' : ' · Auto reply limit')
    : 'Estimated chat tokens';
  const showEstimate = p.layout === 'studio' || !!budget?.warning || (budget?.percent ?? 0) >= 75;
  const gripPointer = useRef(false);
  const drag = (e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || (p.sheet !== 'peek' && (e.target as Element).closest('button'))) return;
    gripPointer.current = true;
    const el = e.currentTarget.parentElement!;
    const originalHeight = el.style.height;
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
      const targetHeight = Math.min(available, Math.max(44, start + dy));
      pendingY = Math.round(available - targetHeight);
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          el.style.transform = `translate3d(0,${pendingY}px,0)`;
        });
      }
    };
    const done = (ev?: PointerEvent) => {
      if (raf) cancelAnimationFrame(raf);
      el.style.transform = '';
      el.style.height = originalHeight;
      el.classList.remove('moving');
      if (ev) {
        const dist = from - ev.clientY;
        const ratio = (start + dist) / available;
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
      window.setTimeout(() => {
        gripPointer.current = false;
      }, 0);
    };
    trackDrag(e, move, done);
  };
  const addFile = (
    <Btn
      disabled={!localDraft || readingFiles}
      label="Attach file"
      hint="Attach an image, text file or HTML source"
      icon="Plus"
      size={20}
      run={() => {
        // A device sync can change the selected reply while the OS picker is open.
        pickingFor.current = {update:p.attach, files};
        file.current?.click();
      }}
    />
  );
  const sendControl = running ? (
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
      className="primary bSend"
      aria-label={p.models ? 'Send to ' + p.models.length : 'Send'}
      title={p.models ? 'Send to ' + p.models.length+' models' : 'Send'}
      disabled={cannotSend}
      onClick={() => {
        if (expanded) setExpanded(false);
        void submit();
      }}
    >
      <Icon name="ArrowUp" size={20}/>{p.models&&<span>{p.models.length}</span>}
    </button>
  );
  const attachments = (
    <>
      {fileError && (
        <div className="status error" role="alert">
          {fileError}
          <Btn icon="X" label="Dismiss file error" run={() => reportFile('')} />
        </div>
      )}
      {oversized && <div className="status error" role="alert">Message and files exceed 200,000 characters.</div>}
      {(readingFiles || files?.length || (image && imageURL)) ? (
        <div className="status attachedFiles" role="group" aria-label="Attachments">
          {image && imageURL && <div>
            {localDraft?.savingImage ? <span>Saving image…</span> :
              <img width={34} height={34} src={imageURL} alt="Image preview" />}
            <Btn icon="X" label="Remove image" run={() => p.attach({image:undefined})} />
          </div>}
          {files?.map(({name},i) => <div key={i}>
            <Icon name="FileText"/><span title={name}>{name}</span>
            <Btn icon="X" label={'Remove '+name} disabled={readingFiles}
              run={() => p.attach({files:files.filter((_,index) => index !== i)})} />
          </div>)}
          {readingFiles && <span role="status">Reading files…</span>}
        </div>
      ) : null}
    </>
  );
  const jump = !stuck && (
    <button
      type="button"
      className={reading ? 'jumpLatest' : 'jumpBottom'}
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
  );
  return (
    <section
      data-pane={p.owner}
      data-layout={p.layout}
      data-reading={reading ? p.look.cards ? 'cards' : 'bubbles' : undefined}
      data-preview={p.previewing || undefined}
      data-app-active={p.overApp || undefined}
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
      <header
        className={compact ? 'compactHead bChatHead' : mobile ? 'grip bChatHead' : 'bChatHead'}
        data-loading={swapLoading ? 'true' : undefined}
        onPointerDown={compact ? undefined : mobile ? drag : (e) => p.frame.drag(e)}
        title={mobile || compact ? undefined : 'Drag to move · Double-click to dock'}
        onDoubleClick={e=>{if(!mobile&&!compact&&!(e.target as Element).closest('button'))p.frame.reset()}}
        onClick={e=>{
          if(!mobile||compact)return;
          if(gripPointer.current){gripPointer.current=false;return}
          if ((e.target as Element).closest('button')) return;
          p.setSheetHeight?.(null);p.setSheet(p.sheet==='peek'?'full':'peek');
        }}
      >
        {p.peekTask || <>
        {mobile && !compact && <b className="bGrip" aria-hidden="true"/>}
        <button className="bWho" aria-label={mobile&&p.sheet==='peek'?'Open chat':'Recent chats'}
          title={reading ? 'Recent chats' : room.card.name} onClick={()=>{
            if(mobile&&p.sheet==='peek'){if(!gripPointer.current)p.setSheet('full');return}
            p.closePopup();setMenu('Recent chats')
          }}>
          {headerArt ? <img className="bMark" alt="" draggable={false} src={headerArt}/> :
            <span className="bMark" aria-hidden="true">{Array.from(headerName.trim())[0]}</span>}
          {singleTab ? <span className="chatTitle"><strong>{headerName}</strong>
            <small>{thread.chat.title}</small></span> : <strong>{headerName}</strong>}
          {reading && (!mobile || p.sheet !== 'peek') && <Icon name="ChevronDown" size={14}/>}
        </button>
        <i/>
        {mobile && p.sheet==='peek' ?
          <button className="bPeekTitle" onClick={()=>{if(!gripPointer.current)p.setSheet('full')}}><span>{running?'Generating…':thread.chat.title}</span><Icon name="ChevronDown"/></button>
        : (branchCount>1 || (reading && branchTitle)) && <button type="button" className="bBranches" title={branchTitle || 'Branches'} aria-label={'Branches · '+branchCount}
          onClick={()=>{p.closePopup();closeMenu();openBranches()}}>
            <Icon name="GitBranch"/><span>{reading && branchTitle || 'Branches'}</span> {branchCount}
          </button>}
        </>}
        {p.chatTheme && !p.chatTheme.active && !compact && (!mobile || p.sheet!=='peek') &&
          <Btn label="Resume saved appearance" hint="Restore chat theme" icon="Palette" cls="restoreB" run={()=>p.chatTheme?.toggle()}/>}
        {reading && (!mobile || p.sheet !== 'peek') && jump}
        {singleTab && <Btn label="New chat" icon="Plus" size={17} run={() => act('new', { room: room.id })} />}
        {p.onHideDialogue && <span className="sceneChatName">{thread.chat.title}</span>}
        {p.onHideDialogue ? <Btn label="Hide dialogue" icon="X" run={p.onHideDialogue}/> :
        <button className="bMode" aria-label="Chat layout" title="Chat layout" aria-expanded={menu==='Chat layout'}
          onClick={()=>{p.closePopup();setMenu(menu==='Chat layout'?'':'Chat layout')}}>
          <Icon name={reading ? 'PanelsTopLeft' : modeIcons[p.layout]}/>
          <span>{reading ? 'Layout' : modeLabels[p.layout]}</span><Icon name="ChevronDown" size={14}/>
        </button>}
        {(!mobile || p.sheet !== 'peek' || compact) && chatMenu}
        {secondary&&<Btn label="Close split" icon="X" run={p.toggleSplit}/>}
        {compact&&!p.onHideDialogue&&<Btn label="Full chat" icon="Maximize2" run={()=>p.setLayout('chat')}/>}
        {!secondary&&!mobile&&!compact&&<Btn label="Hide chat" icon="Minus" run={p.hideChat}/>}
      </header>
      {!mobile && !compact && (p.frame.dockSize ? (
        <div className="chatEdge left" data-dock-side={p.frame.dockSize.side}
          role="separator" tabIndex={0} aria-label="Chat width" aria-orientation="vertical"
          aria-valuenow={p.frame.dockSize.width} aria-valuemin={326} aria-valuemax={p.frame.dockSize.max}
          onKeyDown={event => {
            if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            p.frame.dockSize?.adjust(event.key==='ArrowLeft'?-20:20);
          }}
          onPointerDown={e => p.frame.drag(e, p.frame.dockSize?.side==='left' ? 'r' : 'l')} />
      ) : <WindowEdges chat drag={p.frame.drag}/>)}
      {!compact && !singleTab && (
        <div className="tabs">
          {p.tabs.map((id) => (
            <div className="tab" key={id} data-active={id === thread.chat.id}>
              <button onClick={() => p.choose(id)}>{p.chats.find((c) => c.id === id)?.title}</button>
              {p.tabs.length > 1 && id===thread.chat.id && (
                <Btn label="Close tab" icon="X" size={11} run={() => p.closeTab(id)} />
              )}
            </div>
          ))}
          <Btn label="New chat" icon="Plus" size={13} run={() => act('new', { room: room.id })} />
        </div>
      )}
      {p.layout==='studio' && !compact && (
        <div className="bStudio" role="toolbar" aria-label="Model studio">
          <Btn icon="Columns2" label="Compare models" run={()=>go('lineup')}>Compare models</Btn>
          <Btn icon="SlidersHorizontal" label="Samplers" run={()=>go('quick')}><span>Samplers</span></Btn>
          <Btn icon="ScrollText" label="Prompt" run={()=>setMenu('Prompt inspector')}><span>Prompt</span></Btn>
          <Btn icon="RotateCcw" label={'Regens · '+p.regens} run={()=>setMenu('Regenerations')}><span>Regens</span>{p.regens}</Btn>
          <Btn icon="Activity" label="Activity" run={()=>setMenu('Activity')}><span>Activity</span></Btn>
        </div>
      )}
      {compact ? (
        <>
          {dialogue && <Thinking key={dialogue.turn.id} turn={dialogue.turn} text={dialogue.thought} />}
          {(compactReplyText || (running && !dialogue?.thought)) && (
            <div ref={compactReplyRef} className="compactReply" aria-label="Latest reply" tabIndex={0}>
              <div className="compactReplyBody" ref={dialogueEdges}>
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
            // WebKit can scroll before ResizeObserver runs. A taller viewport can
            // reduce scrollTop while a growing Canvas also adds a gap below it.
            // Count only upward movement beyond what the resize explains.
            const sameWidth = el.clientWidth === lastSize.current.w;
            const bottom = el.scrollTop + Math.max(el.clientHeight, lastSize.current.h);
            const movedUp = stick.current && bottom < readingTop.current + lastSize.current.h - 70 &&
              bottom < el.scrollHeight - 70;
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
            const updating = thread !== base && index === path.length - 1;
            return (
            <Fragment key={turn.id}>
              <ChatMessage
                records={records}
                replies={replies}
                openReplies={openReplies}
                turn={turn}
                sampling={turn.role === 'assistant' && turn.parent === sampling?.parent ? newest : undefined}
                index={index}
                latest={index === path.length - 1}
                p={updating ? p : props}
              />
              {turn.id === divider && (
                <button className="summaryDivider" onClick={() => setMenu('Branch summaries')}>
                  {covered.size} {covered.size === 1 ? 'message' : 'messages'} summarized · View
                </button>
              )}
            </Fragment>
            );
          })}
        </div>
        {!reading && jump}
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
          {running && !reading && (
            <button type="button" className="stop" onClick={() => act('stop', { job: job.id })}>
              Stop
            </button>
          )}
          {!running && p.swapStrip?.onStopSwap && (
            <button type="button" className="stop" onClick={p.swapStrip.onStopSwap}>
              Unload
            </button>
          )}
        </div>
      ) : (
        running && showProgress && !summaryOpen && (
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
                {job.queue && <>{job.queue.position}/{job.queue.total} </>}
                {!modelInFooter && <>· {job.model}</>}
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
        !(job.status === 'stopped' && !compact && thread.recovery === job.id) &&
        !(summaryOpen && job.mode === 'summary') &&
        !(
          job.status === 'interrupted' &&
          (job.target || job.mode === 'send' || job.mode === 'retry')
        ) && (
          <div className="status error swapStrip">
            <span className={job.status === 'stopped' ? '' : 'swapStripText'}>{job.error}</span>
            {p.swapStrip && job.status !== 'stopped' && (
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
        aria-label="File attachment"
        accept={chatAccept}
        multiple
        ref={file}
        onChange={(e) => {
          void attach(Array.from(e.target.files ?? []), pickingFor.current);
          pickingFor.current = undefined;
          e.target.value = '';
        }}
      />
      {localDraft?.warning && (message || image) && (
        <div role="status" className="status error">
          {localDraft?.warning}
        </div>
      )}
      {!expanded && attachments}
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
          {!toolsBelow && <button onClick={() => setMenu('Prompt inspector')}>Prompt</button>}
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
      {p.previewing && <div className="bPreview">
        <button type="button" onClick={()=>p.previewReply(null)}><Icon name="ArrowLeft"/>Return to branch</button>
        <span>Preview · Send to continue here</span>
      </div>}
      {selection?.htmlRevision && selection.enabled && <div className="bPreview fileSelection">
        <span>{pausedBuiltins(p.installedApps).files ? 'Sharing paused' : 'Next reply'} · {selection.files[0]}</span>
        <button type="button" onClick={()=>void act('fileAccess',{
          room:room.id,chat:thread.chat.id,scope:'off',files:selection.files,
          expected:room.fileGrants?.map(g=>g.revision),
        })}>Cancel sharing</button>
      </div>}
      {expanded && <dialog className="draftEditor" aria-label="Expanded message" ref={editor}
        onCancel={e => {e.preventDefault(); collapseDraft()}}
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.stopPropagation();
            e.preventDefault();
            collapseDraft();
          }
        }}>
        <header>
          <Btn icon="Minimize2" label="Collapse editor" run={collapseDraft}/>
          <strong>Message {room.card.name}</strong>
          {addFile}
          {sendControl}
        </header>
        <textarea ref={writing} aria-label="Expanded draft" value={draft} onPaste={pasteFiles}
          onChange={e => setDraft(e.target.value)} disabled={!localDraft}/>
        {attachments}
        {tooLarge && <small role="alert">Context full</small>}
      </dialog>}
      <div className="composer">
        <Btn icon="Maximize2" cls="expandDraft" label="Expand editor" disabled={!localDraft}
          run={() => setExpanded(true)}/>
        {addFile}
        <textarea
          ref={input}
          disabled={!localDraft}
          onPaste={pasteFiles}
          rows={1}
          placeholder={'Message ' + room.card.name + '…'}
          aria-label={'Message '+room.card.name}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (!mobile && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {sendControl}
      </div>
      <div className="bInputMeta" ref={footer}>
        <button type="button" className={'model'+(swapReady?' ready':'')}
          aria-label={'Switch model · '+modelLabel}
          onClick={()=>go(p.models?'lineup':modelAction)} title={modelLabel}>
          {swapReady && <span className="dot live" aria-hidden="true"/>}
          <span>{modelCaption}</span><Icon name="ChevronDown" size={14}/>
        </button>
        <i/>
        {!reading && branchTitle && <button className="bTarget" title={'Branch · '+branchTitle} onClick={openBranches}>
          <Icon name="GitBranch" size={14}/><span>{branchTitle}</span></button>}
        <button type="button" className="bBudget" aria-label="Inspect prompt"
          aria-description={estimateDetail} title={estimate + ' · ' + estimateDetail}
          onClick={()=>setMenu('Prompt inspector')}>
          <span className="chatTokens">{showEstimate ? estimate : 'Inspect prompt'}</span>
        </button>
      </div>
      {replyPanel && <ReplySheet key={'branches' in replyPanel ? 'branches' : replyPanel.parent}
        panel={replyPanel} index={replies} path={path} p={p} records={records}
        close={() => setReplyPanel(undefined)}
        message={(group, reply, item, index) => (
          <Message key={reply.id} records={records} replies={replies} openReplies={openReplies}
            turn={reply} index={index} latest={index === path.length - 1}
            comparison={{ comparison: group.id, candidate: item.job || laneKey(item), siblingRevision: reply.revision ?? null }}
            p={{ ...p,
              send: (mode, target, text) => mode === 'regen'
                ? p.testModels([comparisonEntry(item)], group)
                : p.send(mode, target, text, modelRef(item) || undefined),
            }}
          />
        )}
      />}
      {menu && (
        <Pop
          owner={p.owner}
          key={menu}
          title={menu === 'Summarize first half' ? summaryLabel : menu}
          close={closeMenu}
          position={menu === 'Chat' ? 'bottom' : ''}
          focusOnOpen={menu === 'Chat layout' || menu === 'Chat' || menu === 'Activity' || menu === 'Prompt inspector' || menu === 'Extensions'}
        >
          {menu==='Chat layout' ? (
            <PresentationPicker value={p.layout} change={v=>{closeMenu();p.setLayout(v)}} placement={p.placement}
              move={side=>{closeMenu();p.moveChat(side)}} split={p.split} toggleSplit={()=>{closeMenu();p.toggleSplit()}}
              mobile={mobile} secondary={secondary} hide={p.hideChat?()=>{closeMenu();p.hideChat?.()}:undefined}/>
          ) : menu==='Regenerations'? <RegenCount regens={p.regens} setRegens={p.setRegens}/> : summaryOpen ? (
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
              {(!toolsBelow || p.models) && <LinkRow
                icon="Cpu"
                label="Switch model"
                detail={modelLabel}
                run={() => go(modelAction)}
              />}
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
              {p.initiative && (
                <label className="settingRow thinkingRow">
                  <Icon name="Sun" />
                  <span>Initiative<small className="thinkingScope">
                    {p.initiative.pending || ({
                      interactive:'Replies to you and your app choices',
                      reactive:'Also reacts when you open apps',
                      proactive:'Can also check back once',
                    })[p.initiative.level]}
                  </small></span>
                  <select className="thinkingSelect initiative" aria-label="Initiative" value={p.initiative.level}
                    onChange={e=>p.initiative!.change(e.target.value as Initiative)}>
                    <option value="interactive">Interactive</option>
                    <option value="reactive">Reactive</option>
                    <option value="proactive">Proactive</option>
                  </select>
                </label>
              )}
              <div className="viewLinks">
                <LinkRow icon="SlidersHorizontal" label="Samplers" detail={reading ? 'Randomness and limits' : undefined} run={() => go('quick')} />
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
              <div className={toolsBelow ? undefined : 'viewLinks inspectionLinks'}>
                {!toolsBelow && <LinkRow icon="ScrollText" label="Prompt inspector" run={()=>setMenu('Prompt inspector')}/>}
                <LinkRow icon="Activity" label="Activity" run={()=>setMenu('Activity')}/>
              </div>
              {!reading && <div className="viewLinks inspectionLinks">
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
              </div>}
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
            <ViewSettings previewing={p.previewing} choices={p.choices} running={running} thread={thread} act={act} layout={viewLayout} close={closeMenu} supported={p.supported} installedApps={p.installedApps}/>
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
              text={message}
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
