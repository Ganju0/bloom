import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, type ActiveJob, type Chat, type Data } from './api';
import { pushEscapeLayer } from './ui';
import { isPhoneViewport } from './viewport';

// On phones the keyboard can resize the visual viewport without changing
// innerHeight. Only the popup depends on crossing this height breakpoint.
function observeHeight(notify: () => void) {
  const viewport = window.visualViewport ?? window;
  viewport.addEventListener('resize', notify);
  return () => viewport.removeEventListener('resize', notify);
}
const shortViewport = () => (window.visualViewport?.height ?? window.innerHeight) < 420;

type Config = NonNullable<Data['assistantConfig']>;
type Model = { connection: string; url: string; model: string; provider: string; server: string };
type Scope = 'visible' | 'context';
type Approval = {
  kind: string;
  chat: string;
  leaf: string | null;
  contextId: string | null;
  params?: Record<string, unknown>;
  turn?: string;
  scope?: Scope;
  revision?: string | null;
};
type Proposal = Approval & {
  id: string;
  title?: string;
  description?: string;
  number?: number;
  before?: string;
  after?: string;
  applied?: boolean;
  undo?: Approval;
  undone?: boolean;
};
type JumpTarget = { app: string; section?: string; label: string };
type Reply = {
  question: string;
  answer: string;
  source: string;
  jumpTarget?: JumpTarget;
  proposals?: Proposal[];
};
type Review = {
  chat: string;
  leaf: string;
  contextId: string | null;
  scope: Scope;
  count: number;
  ticket: string | null;
  rows: { id: string; number: number; role: string; text: string }[];
};
type Props = {
  activeApp: string;
  chat?: Chat;
  model?: Model;
  jobs?: ActiveJob[];
  config?: Config;
  onConfigSaved: (cfg: Config) => void;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onJumpToApp: (app: string, section?: string) => void;
};

const QUICK_QUESTIONS = [
  ['Settings', 'How do Settings work?'],
  ['Shortcuts', 'Show keyboard shortcuts'],
  ['Recent actions', 'Show recent actions'],
  ['Context limits', 'How do context limits and Inspect work?'],
];
const scopeName = (scope?: Scope) => scope === 'context' ? 'Model context' : 'Visible text';
const message = (error: unknown) => error instanceof Error ? error.message : 'Could not reach Ask.';

function Welcome({ choose, busy }: { choose: (choice: string) => void; busy: boolean }) {
  const [lake, setLake] = useState(true);
  return (
    <div className="stack popupAssistantEdit">
      <strong>I’m Sakura. Try a branch with me.</strong>
      At a fork in the trail, where do you go?
      <div className="askOptions" role="group" aria-label="Try a branch">
        <button aria-pressed={lake} onClick={() => setLake(true)}>To the lake</button>
        <button aria-pressed={!lake} onClick={() => setLake(false)}>Up the hill</button>
      </div>
      <div aria-live="polite">
        {lake ? 'You find a boat on the shore.' : 'You spot a castle beyond the hill.'}
        {' '}In Chats → Branches you can return to a choice and try another path.
      </div>
      <div className="askNote">Would you like me to help in Ask? Your chat stays private until you choose messages to share.</div>
      <div className="askOptions">
        <button disabled={busy} onClick={() => choose('anonymous')}>Keep anonymous</button>
        <button disabled={busy} className="primary" onClick={() => choose('sakura')}>Use Sakura</button>
      </div>
    </div>
  );
}

function ProposalRow({ proposal, busy, approve }: {
  proposal: Proposal;
  busy: boolean;
  approve: () => void;
}) {
  const { applied, undo, undone } = proposal;
  const correction = proposal.kind === 'correct_message';
  if (undone) return <small>{scopeName(proposal.scope)} restored for message #{proposal.number}.</small>;
  return (
    <div className="stack compact askProposal">
      {correction ? <>
        <strong>{scopeName(proposal.scope)} · Message #{proposal.number}</strong>
        <small>Before</small>
        <div className="askProse">{proposal.before}</div>
        <small>After</small>
        <div className="askProse">{proposal.after}</div>
        <small>{applied ? 'Applied. You can undo here for up to 15 minutes on this unchanged branch.' :
          proposal.scope === 'context'
            ? 'Only future model input changes. The conversation stays as written.'
            : 'This changes the message and future input on this branch unless an override is in place.'}</small>
      </> : <>
        <strong>{proposal.title}</strong>
        <small>{proposal.description}</small>
      </>}
      <button disabled={busy || (applied && !undo)} onClick={approve}>
        {undo ? 'Undo' : applied ? 'Applied' : proposal.kind === 'open_summary' ? 'Open tool'
          : correction ? 'Apply correction' : 'Approve & apply'}
      </button>
    </div>
  );
}

function Running({ queued }: { queued: boolean }) {
  const [start] = useState(Date.now);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(tick);
  }, [start]);
  return <span role="status">{queued ? 'Queued' : 'Asking…'} <span aria-hidden="true">{elapsed}s</span></span>;
}

export function PopupAssistant({
  activeApp, chat, model, jobs, config, onConfigSaved, open, onOpenChange, onJumpToApp,
}: Props) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<{ id: string; destination: string }>();
  const [err, setErr] = useState('');
  const [replies, setReplies] = useState<Reply[]>([]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [useModel, setUseModel] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [scope, setScope] = useState<Scope>('visible');
  const [count, setCount] = useState(4);
  const [review, setReview] = useState<Review>();
  const reviewRequest = useRef(0);
  const [target, setTarget] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const running = useRef('');
  const welcome = config?.welcomed === false;
  const destination = model ? model.server + ' · ' + model.model : '';
  const version = { chat: chat?.id, leaf: chat?.leaf, contextId: chat?.contextId ?? null };

  function clearReview() {
    reviewRequest.current++;
    setReview(undefined);
    setTarget('');
  }
  function back() {
    setEditing(false);
    setReviewing(false);
    clearReview();
    setErr('');
  }

  useEffect(() => {
    if (!open) back();
  }, [open]);
  useEffect(() => {
    if (reviewing) back();
  }, [model?.connection, model?.url, model?.model]);
  useEffect(() => () => {
    if (running.current) void api('stop', { job: running.current }).catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    const unreg = pushEscapeLayer(() => onOpenChange(false));
    const timer = !isPhoneViewport() ? window.setTimeout(() => input.current?.focus(), 0) : undefined;
    return () => {
      unreg();
      clearTimeout(timer);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    const node = feed.current;
    const last = node?.lastElementChild;
    if (!node || !last || reviewing) return;
    node.scrollTop += last.getBoundingClientRect().top - node.getBoundingClientRect().top;
  }, [replies.length, open, reviewing, editing]);

  function jump({ app, section }: JumpTarget) {
    onOpenChange(false);
    onJumpToApp(app, section);
  }

  async function request<T>(action: string, data: object) {
    setBusy(true);
    setErr('');
    try {
      return await api<T>(action, data);
    } catch (error) {
      setErr(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function save(choice?: string) {
    const saved = await request<Config>(choice ? 'assistantWelcome' : 'assistantConfig',
      choice ? { choice } : { name, instructions });
    if (saved) {
      onConfigSaved(saved);
      back();
    }
  }

  async function previewMessages() {
    clearReview();
    const sequence = reviewRequest.current;
    const preview = await request<Review>('assistantReview', { ...version, ...model, scope, count });
    if (preview && sequence === reviewRequest.current) setReview(preview);
  }

  async function ask(text: string, quick = false) {
    const trimmed = text.trim();
    if (!trimmed || busy || (useModel && !model) || (reviewing && !review?.ticket)) return;
    const id = useModel ? 'ask-' + crypto.randomUUID() : '';
    running.current = id;
    if (id) setJob({ id, destination });
    const source = !useModel ? 'Local help' : destination + (reviewing && !target ? ' · ' + scopeName(scope) : '');
    const sharing = reviewing && review ? {
      ticket: review.ticket, approveHistory: true, target: target || undefined,
      chat: review.chat, leaf: review.leaf, contextId: review.contextId,
    } : {};
    if (reviewing) back();
    const result = await request<Pick<Reply, 'answer' | 'jumpTarget' | 'proposals'>>('assistantAsk', {
      question: trimmed, activeApp,
      ...(useModel ? { ...model, mode: 'model', job: id, ...sharing } : { chat: chat?.id }),
    });
    running.current = '';
    setJob(undefined);
    if (!result) return;
    const { answer, jumpTarget, proposals } = result;
    setReplies(prev => [...prev, { question: trimmed, source, answer, jumpTarget, proposals }]);
    if (!quick) setQuestion('');
  }

  async function approve(proposal: Proposal) {
    const { kind, chat, leaf, contextId, turn, revision, scope, params } = proposal.undo ?? proposal;
    const result = await request<{ applied?: boolean; undo?: Approval; jumpTarget?: JumpTarget }>(
      'assistantApplyProposal', { proposalKind: kind, chat, leaf, contextId, turn, revision, scope, params });
    if (result?.jumpTarget) jump(result.jumpTarget);
    if (result?.applied) setReplies(previous => previous.map(reply => ({
      ...reply, proposals: reply.proposals?.map(p => p === proposal
        ? { ...p, applied: true, undone: !!p.undo, undo: result.undo } : p),
    })));
  }

  const short = useSyncExternalStore(observeHeight, shortViewport);
  if (!open) return null;
  const ready = !useModel || !!model || !!job;
  return (
    <section role="dialog" aria-label="Popup Assistant" data-short={short} className="glass popupAssistantDialog">
      <div className="popupAssistantHead">
        <strong>{reviewing ? 'Review messages' : editing ? 'Customize' : config?.name || 'Bloom Assistant'}</strong>
        {!welcome && (editing || reviewing ? (
          <button onClick={back}>Back</button>
        ) : (
          <button disabled={busy} onClick={() => {
            setName(config?.name || '');
            setInstructions(config?.instructions || '');
            setEditing(true);
            setErr('');
          }}>Customize</button>
        ))}
        <button aria-label="Close assistant" onClick={() => onOpenChange(false)}>Close</button>
      </div>

      {welcome ? <Welcome busy={busy} choose={save} /> : editing ? (
        <div className="stack popupAssistantEdit">
          <label>Assistant name
            <input maxLength={60} value={name} onChange={e => setName(e.target.value)} />
          </label>
          <label>Model instructions
            <textarea rows={4} maxLength={600} value={instructions} onChange={e => setInstructions(e.target.value)} />
          </label>
          <small>Ask sends your saved name and instructions with each model question. Local help uses Bloom’s built-in answers.</small>
          <button className="primary" disabled={busy} onClick={() => save()}>Save assistant settings</button>
        </div>
      ) : (
        <>
          {!reviewing && (
            <div className="askOptions" role="group" aria-label="Answer with">
              <button disabled={busy} aria-pressed={!useModel} onClick={() => { back(); setUseModel(false); }}>Local help</button>
              <button disabled={busy} aria-pressed={useModel} onClick={() => { back(); setUseModel(true); }}>Model</button>
            </div>
          )}
          {useModel && ready && (
            <div className="row askDestination">
              <small title={job?.destination ?? destination}>{job?.destination ?? destination}</small>
              {!reviewing && chat && !job && (
                <button disabled={busy} onClick={() => { clearReview(); setReviewing(true); setErr(''); }}>Review messages</button>
              )}
              {job && <Running queued={jobs?.some(j => j.id === job.id && j.status === 'queued') ?? false} />}
            </div>
          )}

          <div ref={feed} className="popupAssistantFeed" aria-live="polite">
            {reviewing ? (
              <div className="stack">
                {review?.rows.length ? (
                  <button onClick={clearReview}>{scopeName(scope)} · Last {count} · Change</button>
                ) : <>
                  <strong>Chat · {chat?.title || 'Current chat'}</strong>
                  <div className="askOptions">
                    <label>Source
                      <select disabled={busy} value={scope} onChange={e => { setScope(e.target.value as Scope); clearReview(); }}>
                        <option value="visible">Visible text</option>
                        <option value="context">Model context</option>
                      </select>
                    </label>
                    <label>Range
                      <select disabled={busy} value={count} onChange={e => { setCount(Number(e.target.value)); clearReview(); }}>
                        {[1, 2, 4, 8].map(n => <option key={n} value={n}>Last {n}</option>)}
                      </select>
                    </label>
                  </div>
                  <small>
                    {scope === 'context'
                      ? 'Model context follows replacements, order and exclusions.'
                      : 'Visible text includes messages excluded from model context.'}
                    {' '}Ask skips openings, images, summaries, Canvas and messages over 4,000 characters.
                  </small>
                  {!review ? <button className="primary" disabled={busy} onClick={previewMessages}>Preview messages</button>
                    : <span>No eligible messages in this range.</span>}
                </>}
                {!!review?.rows.length && <>
                  {review.rows.map(row => <div key={row.id} className="askProse">
                    <strong>#{row.number} · {row.role === 'user' ? 'You' : 'Assistant'}</strong>
                    <div>{row.text}</div>
                  </div>)}
                  <small>Share once sends the messages above with this question.</small>
                </>}
              </div>
            ) : !ready ? (
              <div className="stack">
                <span>Select a model to use your saved instructions.</span>
                <button onClick={() => jump({ app: 'models', label: 'Open Models' })}>Open Models</button>
              </div>
            ) : (
              <>
                {!useModel ? (
                  <div className="askOptions" role="group" aria-label="Quick questions">
                    {QUICK_QUESTIONS.map(([title, q]) => (
                      <button key={q} aria-label={q} disabled={busy} onClick={() => ask(q, true)}>{title}</button>
                    ))}
                  </div>
                ) : (
                  <small>Each question uses your saved instructions and Bloom’s guide. Chat messages require your approval.</small>
                )}
                {replies.length === 0 && !useModel && <small>Local help uses built-in answers without calling a model or reading your chat.</small>}
                {replies.map((r, i) => (
                  <div key={i} className="popupAssistantTurn stack compact">
                    {r.source !== (useModel ? destination : 'Local help') && <small>{r.source}</small>}
                    <strong>{r.question}</strong>
                    {r.answer && <div className="askProse">{r.answer}</div>}
                    {r.jumpTarget && <button onClick={() => jump(r.jumpTarget!)}>{r.jumpTarget.label}</button>}
                    {r.proposals?.map(proposal => (
                      <ProposalRow key={proposal.id} proposal={proposal} busy={busy} approve={() => approve(proposal)} />
                    ))}
                  </div>
                ))}
              </>
            )}
          </div>

          {reviewing && !!review?.rows.length && (
            <select aria-label="Ask for" value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Answer only</option>
              {review.rows.map(row => <option key={row.id} value={row.id}>Suggest a correction to #{row.number}</option>)}
            </select>
          )}
        </>
      )}
      {err && <small role="alert">{err}</small>}
      {!welcome && !editing && ready && (!reviewing || !!review?.ticket) && (
        <form className="popupAssistantForm" onSubmit={e => { e.preventDefault(); void ask(question); }}>
          <input ref={input} type="text" aria-label="Ask Bloom assistant" maxLength={4000}
            placeholder={target ? 'What should change?' : 'Ask about Bloom…'} value={question}
            readOnly={busy} onChange={e => setQuestion(e.target.value)} />
          {job ? <button type="button" className="primary" onClick={() => {
            void api('stop', { job: job.id }).catch(error => setErr(message(error)));
          }}>Stop</button> : (
            <button type="submit" className="primary" disabled={busy || !question.trim()}>
              {reviewing ? 'Share once' : 'Send'}
            </button>
          )}
        </form>
      )}
    </section>
  );
}
