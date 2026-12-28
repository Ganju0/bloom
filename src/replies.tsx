import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Candidate, Comparison, Room, Run, Turn } from './api';
import type { ChatProps } from './chat';
import { ComparisonReplies, comparisonEntry, modelRef } from './compare';
import { useDraftSnippet } from './drafts';
import { alternative, BranchTree, totals, visibleReply } from './history';
import { FindList, usePage } from './menus';
import { prose } from './prose';
import { continuations, type Ending, type ReplyIndex } from './reply-paths';
import { Btn, Icon, Pop } from './ui';
import './replies.css';

export type ReplyPanel = { branches: true } | { parent: string | null; tools?: boolean; focus?: string };
type Greeting = { content: string; greeting: number };

// Keep card order for greetings, then include edited openings and explicit forks.
export function openings(card: Room['card'], siblings: Turn[]) {
  const choices = new Map<string, Turn | Greeting>();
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

const excerpt = (turn?: Turn) => !turn ? '' : turn.bodyDeferred ? turn.preview || ''
  : turn.role === 'user' ? turn.content : alternative(turn.content).text;

function titleOf(p: ChatProps, end: Ending) {
  return p.thread.labels?.[end.turn.id]?.name || excerpt(end.prompt).trim()
    .replace(/\s+/g, ' ').replace(/[.?!。]+$/, '').slice(0, 64) || 'Main';
}

function BranchRow({ p, end, choose }: { p: ChatProps; end: Ending; choose: () => void }) {
  const { chat } = p.thread;
  const draft = useDraftSnippet(p.drafts, chat.id, end.turn.id);
  const active = end.turn.id === (p.originLeaf || chat.leaf);
  return (
    <button className="branchChoice" aria-current={active} onClick={choose}
      disabled={!active && p.job?.status === 'running'}>
      <span className="replyHeading">
        <strong>{end.starred && '★ '}{titleOf(p, end)}</strong>
        {active ? <span>Current</span> : <Icon name="ChevronRight" />}
      </span>
      {(end.turn.id !== end.prompt?.id || p.thread.labels?.[end.turn.id]?.name) &&
        <span className="branchExcerpt">{excerpt(end.turn).slice(0, 180)}</span>}
      {draft && <span className="replyDraft"><b>Draft</b> {draft}</span>}
    </button>
  );
}

// A regenerated sample may be streaming outside the active path. Subscribe
// only while the reply is visible, and update just this reply on each patch.
export function ReplyBody({ p, turn, run }: { p: ChatProps; turn: Turn; run?: Run }) {
  const chat = p.thread.chat;
  const subscribe = useMemo(() => (notify: () => void) => run?.status === 'running'
    ? p.streams.subscribe(chat.id, notify) : () => {}, [chat.id, p.streams, run?.status]);
  const patch = useSyncExternalStore(subscribe, () => {
    const latest = p.streams.latest(chat.id);
    return run?.status === 'running' && latest?.id === turn.id && latest.job === run.id ? latest : undefined;
  });
  const content = patch && patch.content.length >= turn.content.length ? patch.content : turn.content;
  const text = turn.bodyDeferred && !patch ? turn.preview : visibleReply(content)
    .replace(/{{char}}/gi, () => turn.speakerName || p.room.card.name)
    .replace(/{{user}}/gi, () => chat.persona);
  const body = useMemo(() => text && prose(text), [text]);
  return <div className="prose" data-sample-stream={run?.status === 'running' || undefined}>{body || (run?.status === 'running'
    ? (patch?.thought || turn.thought ? 'Thinking…' : 'Writing…') : excerpt(turn))}</div>;
}

export function ReplyPager({ p, turn, index, browse }: {
  p: ChatProps; turn: Turn; index: ReplyIndex; browse: (turn: string, by: number, keyboard: boolean) => void;
}) {
  const siblings = index.replies.get(turn.parent) || [];
  const position = siblings.findIndex(t => t.id === turn.id);
  const busy = p.job?.status === 'running' || p.previewLoading;
  function step(by: number, keyboard = false) {
    const next = siblings[position + by];
    if (next && !busy) browse(next.id, by, keyboard);
  }
  return <div className="replyPager" role="group" aria-label="Replies" aria-busy={p.previewLoading}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', ' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      const previous = event.key === 'ArrowLeft' || (event.key !== 'ArrowRight' &&
        event.target === event.currentTarget.firstElementChild);
      step(previous ? -1 : 1, true);
    }}>
    <Btn icon="ChevronLeft" label="Previous reply" disabled={busy || position <= 0} run={()=>step(-1)} />
    <span aria-live="polite" aria-atomic="true">{position + 1} / {siblings.length}</span>
    <Btn icon="ChevronRight" label="Next reply" disabled={busy || position >= siblings.length - 1} run={()=>step(1)} />
  </div>;
}

export function StudioStats({ turn, runs }: { turn: Turn; runs: Run[] }) {
  const counts = totals(runs);
  const tokens = counts.output == null ? '~' + Math.ceil((turn.bodyChars ?? turn.content.length) / 3)
    : (counts.estimatedOutput ? '~' : '') + counts.output;
  const rate = alternative('', runs).rate;
  return <small>{tokens}t{rate !== '—' && <> · {rate}</>}</small>;
}

type StudioOption = { key: string; name: string; turn?: Turn; number?: number; item?: Candidate };

// Only the selected answer hosts live message content. Alternatives use the
// read-only renderer, including when a model proposes a Canvas or an app.
function StudioAlternative({ p, index, records, option, picker, group }: {
  p: ChatProps; index: ReplyIndex; records: Map<string,Run[]>;
  option: StudioOption; picker?: ReactNode; group?: Comparison;
}) {
  const { turn, item, name } = option;
  const runs = turn && records.get(turn.id);
  const job = item?.job ? index.runs.get(item.job) : runs?.[0];
  const busy = p.job?.status === 'running' || p.previewLoading;
  const running = job?.status === 'running';
  const queued = group?.status === 'running' && !job && !item?.error;
  const draft = useDraftSnippet(p.drafts, p.thread.chat.id, turn?.id || '');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!turn?.bodyDeferred || !p.hydrateTurns) return;
    let active = true;
    setFailed(false);
    p.hydrateTurns([turn.id]).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [turn?.id, turn?.bodyDeferred, retry, p.thread.chat.leaf]);
  const inBranch = !!turn && index.originPath.has(turn.id);
  return <div className="studioAnswer" data-reply={turn?.id}>
    <div className="studioTitle">
      <div className="studioInfo">
        {picker || <strong title={name}>{name}</strong>}
        {turn && !running && <StudioStats turn={turn} runs={runs || []} />}
      </div>
      {turn && !running && <div className="replyTools">
        <button disabled={busy} onClick={()=>p.previewReply(inBranch ? null : turn.id)}
          aria-label={inBranch ? 'Back to current' : draft ? 'Resume draft' : 'Preview reply'}>
          <Icon name={inBranch ? 'ArrowLeft' : 'ArrowUpRight'} />
          <span>{inBranch ? 'Current' : draft ? 'Resume draft' : 'Preview'}</span>
        </button>
      </div>}
    </div>
    {turn ? <>
      <ReplyBody p={p} turn={turn} run={job} />
      {failed && <button onClick={() => setRetry(retry+1)}>Reload full reply</button>}
      {draft && <span className="replyDraft"><b>Draft</b> {draft}</span>}
    </> : item && <>
      <small>{item.error || job?.error || (queued ? 'Queued' : item.staged ? 'Ready · Tools off' : job?.status || 'Skipped')}</small>
      {!queued && group && modelRef(item) && <div className="replyTools">
        <button disabled={busy} onClick={() => p.testModels([comparisonEntry(item)],group,1)}>
          <Icon name="Play"/>{item.staged ? 'Start' : 'Run again'}
        </button>
      </div>}
    </>}
  </div>;
}

// Keep one answer fixed while browsing the rest, even with hundreds of runs.
// A new run replaces just the comparison side. Picking it never selects a branch.
export function StudioRound({ p, index, parent, selected, records, open, children }: {
  p: ChatProps; index: ReplyIndex; parent: string; selected?: Turn;
  records: Map<string,Run[]>; open: (panel: ReplyPanel) => void; children?: ReactNode;
}) {
  const group = index.groups.get(parent);
  const turns = index.replies.get(parent) || [];
  const pending = index.pending.get(parent) || [];
  const options: StudioOption[] = [];
  for (const [i,turn] of turns.entries()) {
    if (turn.id === selected?.id) continue;
    const item = index.candidates.get(turn.id);
    const run = records.get(turn.id)?.[0];
    const name = item?.name || run?.reported || turn.model || turn.speakerName || p.room.card.name;
    options.push({ key:turn.id, turn, number:i+1, name, item });
  }
  pending.forEach((item,i) => options.push({ key:item.job || 'pending-' + i, item, name:item.name }));
  const [picked, setPicked] = useState<{key:string; count:number}>();
  const first = !selected ? options.shift() : undefined;
  const count = turns.length + pending.length;
  const newestReply = options[options.length - pending.length - 1];
  const current = (picked?.count === count && options.find(o=>o.key === picked.key)) ||
    (p.job?.status === 'running' && options.find(o=>o.turn && o.turn.id === p.job?.target)) ||
    options.find(o=>o.item?.staged) || newestReply || options.at(-1);
  const picker = current && options.length > 1 &&
    <select aria-label="Compare against" value={current.key}
      onChange={e=>setPicked({key:e.target.value,count})}>
      {options.map((o,i) => <option key={o.key} value={o.key}>
        {o.name} · {o.turn ? 'Reply ' + o.number : o.item?.staged ? 'Ready' : 'Pending ' + (i+1)}
      </option>)}
    </select>;
  const busy = p.job?.status === 'running' || p.previewLoading;
  return <section className="studioRound" aria-label="Compare answers" data-parent={parent}>
    <div className="studioGrid">
      {children}
      {first && <StudioAlternative p={p} index={index} records={records} group={group} option={first}/>}
      {current && <StudioAlternative p={p} index={index} records={records} group={group} option={current} picker={picker}/>}
    </div>
    <div className="studioActions">
      {(count > 1 || group) && <Btn icon="Layers" label={turns.length > 1 ? 'Compare ' + turns.length + ' replies' : 'All replies'}
        run={()=>open({parent})}>{turns.length > 1 ? turns.length + ' replies' : 'All replies'}</Btn>}
      {group && <Btn icon="SlidersHorizontal" label="Model tools"
        run={()=>open({parent,tools:true,focus:current?.turn?.id})}>Model tools</Btn>}
      {(group || selected) && <Btn icon="Plus" label="Add model" disabled={busy}
        run={()=>p.open(group ? 'compare:' + group.id : 'compareTurn:' + selected!.id)}>Add model</Btn>}
    </div>
  </section>;
}

type RowProps = {
  p: ChatProps;
  turn: Turn;
  number: number;
  runs: Run[];
  candidate?: Candidate;
  selected: boolean;
  endings?: Ending[];
  choose: (turn: string) => void;
  preview: (turn: string) => void;
};

function ReplyRow({ p, turn, number, runs, candidate, selected, endings, choose, preview }: RowProps) {
  const { chat, labels } = p.thread;
  const [expanded, expand] = useState(false);
  const sample = excerpt(turn);
  const long = sample.length > 180 || sample.split('\n', 4).length > 3;
  const draft = useDraftSnippet(p.drafts, chat.id, turn.id);
  const run = runs[0];
  const busy = p.job?.status === 'running';
  const label = labels?.[turn.id];
  const stats = useMemo(() => alternative('', runs), [runs]);
  const model = candidate?.name || stats.model || turn.model || run?.model;
  const name = [turn.speakerName, model].filter(Boolean).join(' · ') || p.room.card.name;
  const active = selected && p.previewing && turn.id === chat.leaf;
  const canChoose = !selected || active;
  const regenerated = run?.mode === 'regen' || (candidate?.round ?? 0) > 1;
  return (
    <div className="replyChoice" data-reply={turn.id} data-current={selected || undefined} tabIndex={-1}>
      <div className="replyHeading">
        <strong title={name}>{name}</strong>
        <small>{turn.parent ? 'Reply' : 'Opening'} {number}{regenerated && ' · Regenerated'}</small>
      </div>
      {label && <small>{label.starred && '★ '}{label.name}</small>}
      {long && run?.status !== 'running' ? <>
        {expanded ? <ReplyBody p={p} turn={turn} run={run}/> : <div className="sampleSnippet">{sample.slice(0, 300)}</div>}
        <button className="readSample" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? 'Show less' : 'Read full reply'} <Icon name={expanded ? 'ChevronUp' : 'ChevronDown'} size={14}/>
        </button>
      </> : <ReplyBody p={p} turn={turn} run={run} />}
      {stats.rate !== '—' && <small className="replyRate">{stats.rate}</small>}
      {draft && <span className="replyDraft"><b>Draft</b> {draft}</span>}
      <div className="replyMoves">
        {selected && <span><Icon name="Check" />{active ? 'In preview' : 'In this conversation'}</span>}
        {endings?.filter(e => e.turn.id !== chat.leaf).map(end =>
          <button key={end.turn.id} disabled={busy} onClick={() => choose(end.turn.id)}>
            <Icon name="GitBranch" /><span>Resume “{titleOf(p, end)}”</span><Icon name="ArrowUpRight" />
          </button>)}
        {canChoose && !endings?.length && run?.status !== 'running' &&
          <button disabled={busy} onClick={() => choose(turn.id)}>Use reply</button>}
        {turn.id !== chat.leaf && ((!selected && !endings?.length) || draft) &&
          <button disabled={busy} onClick={() => preview(turn.id)}>
            {draft ? 'Resume draft' : 'Preview reply'}<Icon name="ArrowUpRight" />
          </button>}
      </div>
    </div>
  );
}

type SheetProps = {
  p: ChatProps;
  index: ReplyIndex;
  path: Turn[];
  records: Map<string,Run[]>;
  panel: ReplyPanel;
  close: () => void;
  message: (group: Comparison, turn: Turn, item: Candidate, position: number) => ReactNode;
};

export function ReplySheet({ p, index, path, records, panel, close, message }: SheetProps) {
  const { thread, job } = p;
  const { chat } = thread;
  const [tools, setTools] = useState('tools' in panel && !!panel.tools);
  const [query, setQuery] = useState('');
  const [switching, setSwitching] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const focusCurrent = useRef(false);
  const busy = job?.status === 'running';
  const branches = 'branches' in panel;
  const parent = branches ? null : panel.parent;
  const group = parent ? index.groups.get(parent) : undefined;
  const prompt = parent ? index.turns.get(parent) : undefined;
  const position = path.findIndex(t => t.parent === parent && t.role === 'assistant');
  const selected = path[position]?.id;
  const pending = parent ? index.pending.get(parent) || [] : [];
  const items = useMemo(() => {
    if (branches) return [];
    const siblings = index.replies.get(parent) ?? [];
    const choices = parent ? siblings : openings(p.room.card, siblings);
    return choices.map((turn, i) => ({ turn, number: i + 1 }));
  }, [branches, parent, index, p.room.card]);
  const paths = useMemo(() => branches ? null : continuations(index, parent), [branches, parent, index]);
  const search = query.trim().toLowerCase();
  const results = !search ? items : items.filter(({ turn, number }) => {
    const title = 'id' in turn ? [turn.model, turn.speakerName, thread.labels?.[turn.id]?.name,
      index.candidates.get(turn.id)?.name, records.get(turn.id)?.map(r => r.reported || r.model).join(' ')] : [];
    return [number, ...title, 'id' in turn ? excerpt(turn) : turn.content].join(' ').toLowerCase().includes(search);
  });
  const current = items.findIndex(({turn}) => 'id' in turn && turn.id === selected);
  const start = search ? 0 : current;
  const pageSize = 20;
  const { rows, controls, page, reset } = usePage(results, pageSize, start);
  const lastPage = page === Math.max(0, Math.ceil(results.length / pageSize) - 1);
  const missing = JSON.stringify(rows.flatMap(({ turn }) => 'id' in turn && turn.bodyDeferred ? [turn.id] : []));
  const [retryPage, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (missing === '[]' || !p.hydrateTurns) return;
    let active = true;
    p.hydrateTurns(JSON.parse(missing)).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [missing, retryPage, chat.leaf]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const target = el.querySelector<HTMLElement>('[data-current]');
    if (focusCurrent.current && target) {
      target.focus({preventScroll:true});
      focusCurrent.current = false;
    }
    const reveal = () => {
      el.scrollTop = !query && target && target.offsetTop + target.offsetHeight > el.clientHeight
        ? target.offsetTop : 0;
    };
    reveal();
    if (!target || query) return;
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [page, query, tools, items.length, pending.length, missing, current]);

  const choose = async (id: string) => {
    if (switching) return;
    if (id === (p.originLeaf || chat.leaf)) {
      if (p.previewing) p.previewReply(null);
      close();
      return;
    }
    setSwitching(true);
    try {
      if (await p.act('select', { chat: chat.id, turn: id, leaf: chat.leaf, contextId: chat.contextId })) close();
    } finally { setSwitching(false); }
  };
  const preview = (id: string) => {
    p.previewReply(id === p.originLeaf ? null : id);
    close();
  };
  const add = () => {
    close();
    p.open(group ? 'compare:' + group.id : 'compareTurn:' + selected);
  };
  const run = (candidates: Candidate[], count?: number) =>
    void p.testModels(candidates.map(comparisonEntry), group, count);
  const title = branches ? tools ? 'Full tree' : 'Branches'
    : tools ? 'Model tools' : parent ? 'Compare replies' : 'Openings';
  const recent = useMemo(() => branches ? [...index.endings].sort((a,b) =>
    b.turn.at - a.turn.at) : [], [branches, index.endings]);
  const row = (end: Ending) => <BranchRow key={end.turn.id} p={p} end={end} choose={() => choose(end.turn.id)} />;
  return (
    <Pop owner={tools ? undefined : p.owner} className="replySheet" title={title} close={close} focusOnOpen>
      {tools ? (
        <>
          <Btn label={branches ? 'Back to branches' : 'Back to replies'} icon="ArrowLeft"
            cls="replyBack" run={() => setTools(false)}>{branches ? 'Branches' : 'All replies'}</Btn>
          {branches ? <BranchTree busy={busy} act={p.act} thread={thread} select={choose} /> : group && (
            <div className="replyList">
              <ComparisonReplies owner={p.owner} group={group} thread={thread} runs={index.runs}
                initialTurn={'focus' in panel ? panel.focus : undefined}
                turns={index.turns} selected={selected} busy={busy} add={add}
                tweak={item => { close(); p.tweakComparison?.(group, item); }}
                saveSetup={p.saveComparisonSetup} regens={p.regens} retry={run}
                preview={preview}
                message={(turn, item) => message(group, turn, item, position >= 0 ? position : path.length)} />
            </div>
          )}
        </>
      ) : branches ? (
        <>
          <div className="replyLead">{chat.title}</div>
          {recent.length > 10 ?
            <FindList items={recent} continuous search="Search branches" row={row}
              extract={end => titleOf(p, end) + ' ' + excerpt(end.turn)} /> :
            <div className="replyList">
              {recent.map(row)}
              {!index.endings.length && <p>This chat has no messages yet.</p>}
            </div>}
        </>
      ) : (
        <>
          {prompt && <div className="replyLead">{excerpt(prompt) || (prompt.picture ? 'Image' : '')}</div>}
          {(items.length > 6 || query) && <div className="row replySearch">
            <input type="search" aria-label="Search replies" placeholder="Search replies or models" value={query}
              onChange={e => { reset(); setQuery(e.target.value); }} />
            {!query && current >= 0 && page !== Math.floor(current/pageSize) &&
              <button onClick={() => { focusCurrent.current = true; reset(); }}>Back to #{current+1}</button>}
          </div>}
          {controls}
          {failed && <button onClick={() => retry(retryPage + 1)}>Reload full replies</button>}
          <div className="replyList" ref={list}>
            {rows.map(({ turn, number }) => 'greeting' in turn ? (
              <div className="replyChoice" key={'opening-' + turn.greeting}>
                <strong>Opening {number}</strong>
                <div className="prose">{prose(turn.content)}</div>
                <div className="replyMoves">
                  <button disabled={busy} onClick={async () => {
                    if (await p.act('greeting', { chat: chat.id, turn: selected, index: turn.greeting })) close();
                  }}>Use opening</button>
                </div>
              </div>
            ) : <ReplyRow key={turn.id} p={p} turn={turn} number={number} runs={records.get(turn.id) || []}
              candidate={index.candidates.get(turn.id)} selected={turn.id === selected}
              endings={paths?.get(turn.id)} choose={choose} preview={preview} />)}
            {!search && lastPage && pending.map((item, i) => {
              const job = item.job ? index.runs.get(item.job) : undefined;
              const queued = group?.status === 'running';
              return (
                <div className="replyChoice" key={item.job || i}>
                  <div className="replyHeading"><strong>{item.name}</strong>
                    <small>{item.staged ? 'Ready · Tools off' : queued ? 'Queued' : job?.status || 'Skipped'}</small>
                  </div>
                  {item.error || job?.error}
                  {!queued && modelRef(item) && <div className="replyMoves">
                    <button disabled={busy} onClick={() => run([item], 1)}>{item.staged ? 'Start' : 'Run again'}</button>
                  </div>}
                </div>
              );
            })}
            {!rows.length && (search || !pending.length) && <p>{search ? 'No matching replies' : 'No replies yet'}</p>}
          </div>
        </>
      )}
      {(!tools || busy) && <div className="replyFoot">
        {branches ? !tools && <Btn icon="GitBranch" label="Full tree" run={() => setTools(true)}>Full tree</Btn> :
          !tools && <>
            {group && <Btn icon="SlidersHorizontal" label="Model tools" run={() => setTools(true)}>Model tools</Btn>}
            {parent && (group || selected) && <Btn icon="Plus" label="Add model" disabled={busy} run={add}>Add model</Btn>}
          </>}
        {busy && <button className="stop" onClick={() => p.act('stop', { job: job.id })}>Stop</button>}
      </div>}
    </Pop>
  );
}
