import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Candidate, Comparison, Room, Run, Tuning, Turn } from './api';
import type { ChatProps } from './chat';
import { ComparisonReplies, modelRef } from './compare';
import { useDraftSnippet } from './drafts';
import { alternative, BranchTree, visibleReply } from './history';
import { FindList, usePage } from './menus';
import { prose } from './prose';
import { continuations, type Ending, type ReplyIndex } from './reply-paths';
import { Btn, Icon, Pop } from './ui';
import './replies.css';

export type ReplyPanel = { branches: true } | { parent: string | null; newest?: boolean };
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
      <span className="branchExcerpt">{excerpt(end.turn).slice(0, 180)}</span>
      {draft && <span className="replyDraft"><b>Draft</b> {draft}</span>}
    </button>
  );
}

// A regenerated sample may be streaming outside the active path. Subscribe
// only while the sheet is visible, and update just this reply on each patch.
function ReplyBody({ p, turn, run }: { p: ChatProps; turn: Turn; run?: Run }) {
  const chat = p.thread.chat;
  const subscribe = useMemo(() => (notify: () => void) => run?.status === 'running'
    ? p.streams.subscribe(chat.id, notify) : () => {}, [chat.id, p.streams, run?.status]);
  const patch = useSyncExternalStore(subscribe, () => {
    const latest = p.streams.latest(chat.id);
    return latest?.id === turn.id && latest.job === run?.id ? latest : undefined;
  });
  const content = patch && patch.content.length >= turn.content.length ? patch.content : turn.content;
  const text = turn.bodyDeferred ? turn.preview : visibleReply(content)
    .replace(/{{char}}/gi, () => turn.speakerName || p.room.card.name)
    .replace(/{{user}}/gi, () => chat.persona);
  const body = useMemo(() => text && prose(text), [text]);
  return <div className="prose">{body || (run?.status === 'running'
    ? (patch?.thought || turn.thought ? 'Thinking…' : 'Writing…') : excerpt(turn))}</div>;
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
      <ReplyBody p={p} turn={turn} run={run} />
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
  const [tools, setTools] = useState(false);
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
  const newest = !branches && panel.newest;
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
  const [returning, setReturning] = useState(false);
  const follow = newest && !returning && !search;
  const start = search ? 0 : follow ? results.length - 1 : current;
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
    const target = follow && lastPage ? el.lastElementChild as HTMLElement | null
      : el.querySelector<HTMLElement>('[data-current]');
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
  }, [page, query, follow, lastPage, tools, items.length, pending.length, missing, current]);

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
  const run = (candidates: Candidate[], count?: number) => {
    void p.testModels(candidates.map(item => ({
      choiceId: modelRef(item), tuning: item.tuning as Tuning | undefined,
      label: item.name, variant: item.variant, extension: item.extension,
    })), group, count);
  };
  const title = branches ? tools ? 'Full tree' : 'Branches'
    : tools ? 'Model tools' : parent ? 'Compare replies' : 'Openings';
  const row = (end: Ending) => <BranchRow key={end.turn.id} p={p} end={end} choose={() => choose(end.turn.id)} />;
  return (
    <Pop owner={tools ? undefined : p.owner} className="replySheet" title={title} close={close} focusOnOpen>
      {tools ? (
        <>
          <Btn label={branches ? 'Back to branches' : 'Back to replies'} icon="ArrowLeft"
            cls="replyBack" run={() => setTools(false)}>{branches ? 'Branches' : 'All replies'}</Btn>
          {branches ? <BranchTree act={p.act} thread={thread} select={choose} /> : group && (
            <div className="replyList">
              <ComparisonReplies owner={p.owner} group={group} thread={thread} runs={index.runs}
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
          {index.endings.length > 10 ?
            <FindList items={index.endings} search="Search branches" row={row}
              extract={end => titleOf(p, end) + ' ' + excerpt(end.turn)} /> :
            <div className="replyList">
              {index.endings.map(row)}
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
              <button onClick={() => { focusCurrent.current = true; setReturning(true); reset(); }}>Back to #{current+1}</button>}
          </div>}
          {controls}
          {newest && job?.mode === 'regen' && job.error && <div role="alert" className="replyLead">{job.error}</div>}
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
