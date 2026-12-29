import { extractCanvasHtml } from '../server/canvas-html.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { chatReply } from '../server/transcript.mjs';
export { chatReply, visibleReply } from '../server/transcript.mjs';
import {
  api,
  type Action,
  type Thread,
  type Turn,
  type Run,
  type Totals,
  type ModelStats,
  branch,
} from './api';
import { FindList, Switch, usePage } from './menus';
import { Btn, Icon, Pop, Star } from './ui';
import { prose } from './prose';
import { providerName } from '../server/providers.mjs';

const number = (n: number | null, estimated?: number) =>
  n == null ? '—' : (estimated ? '~' : '') + n.toLocaleString();
const speed = (rate: number | null, estimated: number) =>
  rate == null ? '—' : (estimated ? '~' : '') + rate.toFixed(1) + ' tok/s';
const time = (ms: number | null) =>
  ms == null ? '—' : ms < 100 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + 's';

function preview(content: string) {
  return (
    chatReply(content) ||
    (extractCanvasHtml(content) ? 'Canvas' : content ? 'No visible text' : 'Writing…')
  );
}

export function alternative(content: string, runs: Run[] = []) {
  const completed = runs.filter((r) => r.status === 'done');
  const counts = totals(completed);
  // A failed continuation with no output did not contribute to this reply.
  const models = new Set(
    runs.filter((r) => r.status === 'done' || r.output).map((r) => r.reported || r.model),
  );
  return {
    text: preview(content),
    model: [...models].reverse().join(' + '),
    rate: speed(counts.speed, counts.estimatedOutput),
  };
}

function Counts({ item }: { item: Totals }) {
  return (
    <div className="counts">
      <span>{number(item.input, item.estimatedInput)} in</span>
      <span>{number(item.output, item.estimatedOutput)} out</span>
      <span>{speed(item.speed, item.estimatedOutput)}</span>
    </div>
  );
}
export function RunInfo({ run: r }: { run: Run }) {
  return (
    <div className="reading">
      <strong>{r.reported || r.model}</strong>
      <small>
        {[
          r.provider,
          r.reported && r.reported !== r.model ? 'Requested ' + r.model : '',
          r.mode,
          r.status,
          r.archived && 'Restored',
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
      <Counts
        item={{ ...r, speed: r.output != null && r.elapsed ? (1000 * r.output) / r.elapsed : null }}
      />
      <small>
        {new Date(r.at).toLocaleString()} · {time(r.firstMs)} first · {time(r.elapsed)} total
      </small>
      {r.settings?.round != null && <small>
        Run {r.settings.round} · {typeof r.settings.params.seed === 'number'
          ? 'Seed ' + r.settings.params.seed : 'Seed unavailable for this model'}
      </small>}
      {r.settings ? (
        <details className="runSettings" key={r.id}>
          <summary>Generation settings</summary>
          <dl>
            {r.settings.candidate && (
              <>
                <dt>Candidate</dt>
                <dd>{r.settings.candidate}</dd>
              </>
            )}
            {r.settings.cost != null && (
              <>
                <dt>Reported cost</dt>
                <dd>${r.settings.cost}</dd>
              </>
            )}
            <dt>API type</dt>
            <dd>{r.settings.provider}</dd>
            <dt>Context</dt>
            <dd>
              {r.settings.context.toLocaleString()}
              {r.settings.contextSource && ' · ' + r.settings.contextSource}
            </dd>
            <dt>Reply limit</dt>
            <dd>{r.settings.reserve ? r.settings.reserve.toLocaleString() : 'Auto'}</dd>
            {!!r.settings.extensionEffects?.length && (
              <>
                <dt>Extensions</dt>
                <dd>{r.settings.extensionEffects.map((e) => e.reason).join('; ')}</dd>
              </>
            )}
          </dl>
          <pre>{JSON.stringify(r.settings.params, null, 2)}</pre>
        </details>
      ) : (
        <small>Settings unavailable for this run</small>
      )}
    </div>
  );
}
const legend = (
  <small>
    ~ estimated · — unavailable · Speed includes prompt time. First measures time to the first content
    or reasoning.
  </small>
);
export function ModelHistory({ items }: { items: ModelStats[] }) {
  return (
    <div className="stack">
      <h3>Lifetime usage · all characters</h3>
      <FindList
        continuous
        items={items}
        search="Filter model history"
        extract={(m) => m.model + ' ' + (m.provider || '') + ' ' + providerName(m.provider)}
        row={(m) => (
          <div className="reading" key={JSON.stringify([m.model, m.provider])}>
            <strong>{m.model}</strong>
            <small>
              {providerName(m.provider, 'Previous API')} · {m.completed}/{m.attempts} complete · {m.failed} failed
            </small>
            <Counts item={m} />
            <small>
              {time(m.firstMs)} avg first · Last used {new Date(m.latest).toLocaleDateString()}
            </small>
          </div>
        )}
      />
      <small>
        Counts include partial generations; speed uses completed runs. ~ estimated · — unavailable ·
        Speed includes prompt time. First measures time to the first content or reasoning.
      </small>
    </div>
  );
}
export function totals(runs: Run[]) {
  let input: number | null = null,
    output: number | null = null,
    estimatedInput = 0,
    estimatedOutput = 0,
    ms = 0,
    tokens = 0;
  for (const r of runs) {
    if (r.input != null) input = (input ?? 0) + r.input;
    if (r.output != null) output = (output ?? 0) + r.output;
    estimatedInput ||= r.estimatedInput;
    estimatedOutput ||= r.estimatedOutput;
    if (r.status === 'done' && r.elapsed && r.output != null) {
      ms += r.elapsed;
      tokens += r.output;
    }
  }
  return { input, output, estimatedInput, estimatedOutput, speed: ms ? (1000 * tokens) / ms : null };
}
// Search the complete run index before requesting the visible settings.
export function RunPage({ chat, rows, numbers }: {
  chat: string;
  rows: Run[];
  numbers?: Map<string, number>;
}) {
  const [loaded, setLoaded] = useState<{ key: string; records?: Run[] }>();
  const [attempt, retry] = useState(0);
  const key = JSON.stringify([chat, rows.map(r => [r.id, r.status])]);
  useEffect(() => {
    if (!rows.length) return;
    let current = true;
    api<Run[]>('runPage', { chat, ids: rows.map(r => r.id) }).then(
      records => { if (current) setLoaded({ key, records }); },
      () => { if (current) setLoaded({ key }); },
    );
    return () => { current = false; };
  }, [key, attempt]);
  if (!rows.length) return null;
  if (loaded?.key !== key) return <small role="status">Loading generations…</small>;
  if (!loaded.records) return (
    <button onClick={() => { setLoaded(undefined); retry(attempt + 1); }}>Retry loading generations</button>
  );
  const records = new Map(loaded.records.map(r => [r.id, r]));
  return <>{rows.map(r => (
    <div key={r.id}>
      {numbers && <small>
        {r.mode === 'view' ? 'Live view update' : r.mode === 'title' ? 'Title suggestion' : r.mode === 'summary' ? 'Context summary'
          : r.target && numbers.has(r.target) ? 'Message #' + numbers.get(r.target)
          : r.target ? 'Other branch' : 'No saved reply'}
      </small>}
      {records.has(r.id) ? <RunInfo run={records.get(r.id)!} /> : <small>Generation unavailable</small>}
    </div>
  ))}</>;
}

export function ChatHistory({ thread, active }: { thread: Thread; active: boolean }) {
  const [all, show] = useState(true);
  const path = branch(thread);
  const numbers = new Map(path.map((t, i) => [t.id, i + 1]));
  const runs = (thread.runs || []).filter((r) => all || (r.target && numbers.has(r.target)));
  const [query, search] = useState('');
  const matches = runs.filter(r => !query || [r.model, r.reported, r.provider, r.status, r.mode]
    .join(' ').toLowerCase().includes(query.toLowerCase()));
  const { rows, controls, reset, page } = usePage(matches, 20);
  const models = new Set(runs.map((r) => r.reported || r.model)).size;
  return (
    <>
      <Switch label="Include all branches" checked={all} change={value => { reset(); show(value); }} />
      <div className="reading">
        <strong>
          {runs.length} generation{runs.length === 1 ? '' : 's'} · {models} model
          {models === 1 ? '' : 's'}
        </strong>
        <Counts item={totals(runs)} />
      </div>
      <div className="findList generationPages">
        <div className="tools">
          <div className="row">
            <input type="search" aria-label="Search generation history" placeholder="Search generation history"
              value={query} onChange={e => { reset(); search(e.target.value); }} />
          </div>
          {controls}
        </div>
        <div className="results" key={page}>
          {rows.length ? active && <RunPage chat={thread.chat.id} rows={rows} numbers={numbers} /> :
            <p>{query ? 'No matches' : 'Nothing here yet'}</p>}
        </div>
      </div>
      {legend}
    </>
  );
}
type SearchHit = {id:string; snippet:string};
type SearchIndex = {key:string; entries:Map<string,string>};

function ExcerptPage({ request, ids, apply }: {
  request:string; ids:string; apply:React.Dispatch<React.SetStateAction<SearchIndex | null>>;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (ids === '[]') return;
    const controller = new AbortController();
    const {chat,leaf,query}=JSON.parse(request);
    const selected:string[]=JSON.parse(ids);
    setFailed(false);
    api<{matches:SearchHit[]}>('searchTurns',{chat,leaf,query,ids:selected},controller.signal)
      .then(({matches}) => {
        if (controller.signal.aborted) return;
        apply(current => {
          if (current?.key !== request) return current;
          const entries = new Map(current.entries);
          for (const {id,snippet} of matches) entries.set(id,snippet);
          return {key:request,entries};
        });
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [request,ids,apply]);
  return failed && ids !== '[]' ? <small role="status">Excerpts unavailable</small> : null;
}

// Only fetch a deferred body when the reader asks to see it. Never execute
// an old canvas or include model reasoning while browsing saved messages.
function MessageText({ turn, leaf, snippet, number }: {
  turn: Turn; leaf: string; snippet?: string; number: number;
}) {
  const [expanded, expand] = useState(false);
  const snippetRef = useRef<HTMLDivElement>(null);
  const [clipped, clip] = useState(false);
  const [full, setFull] = useState<Turn>();
  const [failed, fail] = useState(false);
  const body = !turn.bodyDeferred ? turn : full?.revision === turn.revision ? full : undefined;
  const visible = body ? body.role === 'user' ? body.content : preview(body.content) : turn.preview;
  const text = visible || (turn.picture ? 'Image' : 'Empty message');
  useEffect(() => {
    if (!expanded || body) return;
    const controller = new AbortController();
    fail(false);
    void api<Turn[]>('turnPage', { chat: turn.chat, leaf, ids: [turn.id] }, controller.signal)
      .then(([next]) => {
        if (controller.signal.aborted) return;
        if (next?.id === turn.id && next.revision === turn.revision) setFull(next);
        else fail(true);
      }).catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  }, [expanded, body, turn.chat, turn.id, turn.revision, leaf]);
  useEffect(() => {
    const el = snippetRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => clip(el.scrollHeight > el.clientHeight + 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, snippet, text]);
  return <>
    {!expanded && <div ref={snippetRef} className="treeSnippet">{(snippet || text).slice(0, 460)}</div>}
    {expanded && (body ? <div className="prose">{prose(text)}</div>
      : <small role="status">{failed ? 'Message unavailable. Close and reopen to retry.' : 'Loading…'}</small>)}
    {(expanded || clipped || (!body && (turn.bodyChars ?? Infinity) > text.length) || text.length > 460 || (snippet && snippet !== text)) && <button className="readTurn" aria-expanded={expanded}
      aria-label={(expanded ? 'Collapse message #' : 'Read full message #') + number}
      onClick={() => expand(!expanded)}>
      {expanded ? 'Show less' : 'Read full message'} <Icon name={expanded ? 'ChevronUp' : 'ChevronDown'} size={13}/>
    </button>}
  </>;
}

export function BranchTree({
  thread,
  select,
  openSplit,
  act,
  back, active: live = true, busy,
}: {
  back?: () => void;
  active?: boolean;
  busy?: boolean;
  thread: Thread;
  act: Action;
  select: (id: string) => void;
  openSplit?: (id: string) => void;
}) {
  const labels = thread.labels || {};
  const [stars, filterStars] = useState(false);
  const [editing, rename] = useState<{ turn: string; name: string }>();
  const update = (turn: string, change: object) =>
    act('branchLabel', { chat: thread.chat.id, turn, ...change });
  const [query, setQuery] = useState('');
  const searching = !!query.trim();
  const [index, setIndex] = useState<SearchIndex | null>(null);
  const key = searching && thread.pagedBodies ? JSON.stringify({
    chat:thread.chat.id, leaf:thread.chat.leaf, query:query.trim(), contextId:thread.chat.contextId,
    length:thread.turns.length,
  }) : '';
  const serverMatches = index?.key === key ? index.entries : null;
  useEffect(() => {
    if (!key) { setIndex(null); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<{ matches:SearchHit[]; remaining?:string[] }>('searchTurns', {
        ...JSON.parse(key), index:true,
      },controller.signal)
        .then(({matches,remaining}) => {
          if (controller.signal.aborted) return;
          const entries = new Map(matches.map(m => [m.id,m.snippet]));
          for (const id of remaining || []) entries.set(id,'');
          setIndex({key,entries});
        })
        .catch(() => { if (!controller.signal.aborted) setIndex(null); });
    }, 150);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key]);
  const hold = useRef<() => void>(null);
  const [folded, fold] = useState(() => {
    // Show the first message of side paths. Keep the saved path open.
    const path = new Set(branch(thread).map(t => t.id));
    const parents = new Map<string | null, number>();
    for (const t of thread.turns) parents.set(t.parent, (parents.get(t.parent) || 0) + 1);
    return new Set(thread.turns.filter(t => parents.has(t.id) && !path.has(t.id)
      && (parents.get(t.parent) || 0) > 1).map(t => t.id));
  });
  const [versions, revealVersions] = useState(new Set<string>());
  const [leaves, only] = useState(false);
  const [tools, setTools] = useState('');
  const [jumping, setJumping] = useState(false);
  const active = useMemo(() => new Set(branch(thread).map(t => t.id)), [thread.turns,thread.chat.leaf]);
  const text = (t: Turn) =>
    t.bodyDeferred ? (t.preview || '') : t.role === 'user' ? t.content : preview(t.content);
  const {rows,ids} = useMemo(() => {
    const map = new Map<string | null, Turn[]>();
    const ids = new Map<string, number>();
    thread.turns.forEach((t, i) => {
      ids.set(t.id, i + 1);
      if (!map.has(t.parent)) map.set(t.parent, []);
      map.get(t.parent)!.push(t);
    });
    const rows = [];
    const stack = (map.get(null) || []).map(t => ({ t, depth: 0, fork: false })).reverse();
    const remembered = new Set(thread.replyTips);
    while (stack.length) {
      const node = stack.pop()!;
      const { t, depth } = node;
      const children = map.get(t.id) || [];
      // Separate unused answers to one prompt from paths someone continued.
      // Keep every continued fork, the selected answer and any named/starred turn.
      const primary = children.find(c => active.has(c.id)) || children.find(c => remembered.has(c.id))
        || children.find(c => map.has(c.id)) || children[0];
      const extras = children.filter(c => c !== primary && c.role === 'assistant' &&
        !map.has(c.id) && !labels[c.id]?.name && !labels[c.id]?.starred);
      const count = children.length - extras.length;
      if (stars ? labels[t.id]?.starred : !leaves || !children.length || t.id === thread.chat.leaf)
        rows.push({ ...node, count, other: extras.length });
      const all = searching || leaves || stars;
      if (all || !folded.has(t.id)) {
        const hidden = new Set(all || versions.has(t.id) ? [] : extras);
        // Place the saved path last so its descendants never separate
        // the first lines of two alternative continuations.
        const ordered = !all && count > 1 && !versions.has(t.id) && active.has(primary.id)
          ? [...children.filter(c => c !== primary), primary] : children;
        for (let i = ordered.length - 1; i >= 0; i--) {
          const child = ordered[i];
          if (hidden.has(child)) continue;
          const fork = count > 1 || (extras.length > 0 && versions.has(t.id));
          stack.push({ t: child, depth: depth + Number(fork), fork });
        }
      }
    }
    if (leaves)
      rows.sort((a, b) => Number(!!labels[b.t.id]?.starred) - Number(!!labels[a.t.id]?.starred) || b.t.at - a.t.at);
    return {rows,ids};
  }, [thread.turns,thread.chat.leaf,thread.labels,thread.replyTips,active,folded,versions,leaves,stars,searching]);
  const toggle = (set: Set<string>, id: string) => {
    hold.current?.();
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const flat = leaves || stars;
  const currentIndex = rows.findIndex((n) => n.t.id === thread.chat.leaf);
  return (
    <div className="stack branchBrowser">
      {back && <div className="treeHeader">
        <Btn label="Back to chats" icon="ArrowLeft" run={back}/>
        <strong title={thread.chat.title}>{thread.chat.title}</strong>
        <small>{live ? 'Active chat' : 'Preview'}</small>
      </div>}
      {editing && (
        <Pop title={'Name branch #' + ids.get(editing.turn)} close={() => rename(undefined)}>
          <form
            className="stack branchName"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get('name') || '');
              if (await update(editing.turn, { name, previous: editing.name })) rename(undefined);
            }}
          >
            <label>
              Branch name
              <input
                autoFocus
                name="name"
                maxLength={100}
                defaultValue={editing.name}
                placeholder="Leave blank to clear the name"
              />
            </label>
            <button className="primary">Save name</button>
          </form>
        </Pop>
      )}
      <div className="row branchFilters">
        <Switch
          label="Endings only"
          checked={leaves}
          change={(v) => {
            only(v);
            filterStars(false);
            setQuery('');
          }}
        />
        <Switch
          label="Starred"
          checked={stars}
          change={(v) => {
            filterStars(v);
            only(false);
            setQuery('');
          }}
        />
        {!flat && !!folded.size && (
          <Btn label="Expand all" icon="ChevronDown" run={() => fold(new Set())} />
        )}
      </div>
      <FindList
        outline={hold}
        onQuery={(q) => setQuery(q)}
        key={String(leaves) + stars}
        items={rows}
        current={
          stars && currentIndex < 0
            ? undefined
            : {
                index: currentIndex,
                number: ids.get(thread.chat.leaf)!,
                reveal: () => fold(new Set([...folded].filter((id) => !active.has(id)))),
              }
        }
        search="Search branches"
        pageStatus={visible => serverMatches && <ExcerptPage
          request={key} apply={setIndex}
          ids={JSON.stringify(visible.map(row=>row.t.id).filter(id=>serverMatches.get(id)===''))}
        />}
        extract={({ t }) =>
          serverMatches?.has(t.id) ? query : ids.get(t.id) +
          ' ' +
          (labels[t.id]?.name || '') +
          ' ' +
          text(t) +
          ' ' +
          (t.model || '')
        }
        row={({ t, depth, count, other, fork }) => {
          const n = ids.get(t.id)!;
          const name = labels[t.id]?.name;
          const here = thread.chat.leaf === t.id;
          const open = !folded.has(t.id);
          const options = tools === t.id;
          const canFold = !flat && !searching && count > 0;
          return (
            <div className="treeRow" key={t.id} data-path={active.has(t.id)} data-fork={!flat && fork || undefined}
              style={{ marginLeft: flat ? 0 : Math.min(depth, 5) * 10 }}>
              <div className="treeLine">
                {canFold ? <button className="foldTurn" aria-expanded={open}
                  aria-label={(open ? 'Collapse' : 'Expand') + ' #' + n}
                  onClick={() => fold(toggle(folded, t.id))}>
                  <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={16}/>
                </button> : <span className="twig" aria-hidden="true"/>}
                <strong>{t.role === 'user' ? 'You' : t.speakerName || 'Assistant'}</strong>
                <small>#{n}{here ? live ? ' · Current' : ' · Saved' : ''}</small>
                <i/>
                <button className="jumpTurn" aria-pressed={here}
                  aria-label={'Jump to message #' + n} title="Open Chat at this message"
                  disabled={jumping || (busy && !here)}
                  onClick={async () => {
                    setJumping(true);
                    try { await select(t.id); } finally { setJumping(false); }
                  }}>Jump <Icon name="ArrowUpRight" size={15}/></button>
                <button className="treeOptions" aria-expanded={options} aria-label={'Options for #' + n}
                  onClick={() => setTools(options ? '' : t.id)}>
                  <Icon name="Ellipsis" size={17}/>
                </button>
              </div>
              <div className="treeText">
                {(name || labels[t.id]?.starred) && <strong>{labels[t.id]?.starred && '★ '}{name && <span>{name}</span>}</strong>}
                {options && <div className="treeActions">
                  <Btn icon="Pencil" size={14} label={'Name branch #' + n}
                    run={() => rename({ turn: t.id, name: name || '' })}>Name</Btn>
                  <button className="branchStar" role="switch" aria-label={'Star branch #' + n}
                    aria-checked={!!labels[t.id]?.starred}
                    onClick={() => update(t.id, { starred: !labels[t.id]?.starred })}>
                    <Star favorite={!!labels[t.id]?.starred} /> Star
                  </button>
                  {openSplit && <Btn icon="Columns2" size={14} label={'Open branch #' + n + ' in split'}
                    run={() => openSplit(t.id)}>Split</Btn>}
                </div>}
                {!t.parent && thread.turns[0]?.id !== t.id && <small>Alternate opening</small>}
                {(fork || flat || searching) && t.parent && <small>From #{ids.get(t.parent)}{t.model && ' · ' + t.model}</small>}
                <MessageText turn={t} number={n} snippet={serverMatches?.get(t.id)} leaf={thread.chat.leaf} />
                {canFold && (count > 1 || !open) && <button className="forkCount" onClick={() => fold(toggle(folded, t.id))}>
                  <Icon name="GitBranch" size={14}/>{count === 1 ? 'Show next' : count + ' branches'}
                </button>}
                {canFold && other > 0 && <button className="otherReplies" aria-expanded={open && versions.has(t.id)}
                  onClick={() => {
                    if (!open) fold(toggle(folded, t.id));
                    if (open || !versions.has(t.id)) revealVersions(toggle(versions, t.id));
                  }}>
                  <Icon name="RotateCcw" size={13}/>{open && versions.has(t.id) ? 'Hide' : other} {other === 1 ? 'regen' : 'regens'}
                </button>}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}
