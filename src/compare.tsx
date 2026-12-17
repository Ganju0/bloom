import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { type Candidate, type Comparison, type ModelChoice, type Run, type Thread, type Turn } from './api';
import { Btn, Pop } from './ui';
import { FindList } from './menus';
import { GenerationDetails } from './inspector';
import './compare.css';

export const modelRef = (item: Candidate) =>
  item.preset ? 'custom:' + item.preset : item.connection + ':' + item.model;

export const lineup = (group: Comparison) => [...new Set(group.candidates.map(modelRef))];

type Props = {
  owner: string;
  thread: Thread;
  choices: ModelChoice[];
  ready: Record<string, { state: string }>;
  stars: Set<string>;
  running: boolean;
  add?: Comparison;
  review: boolean;
  revisit: (turn: string) => void;
  start: (ids: string[], add?: Comparison) => Promise<void>;
  close: () => void;
};

export function Compare({ owner, thread, choices, ready, stars, running,
  add, review, revisit, start, close }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [ids, select] = useState<string[]>([]);
  const { turns, runs = [] } = thread;
  const byId = new Map(turns.map((t) => [t.id, t]));
  if (review) {
    const jobs = new Map(runs.map((r) => [r.id, r]));
    const rows = [...(thread.comparisons || [])].reverse();
    return (
      <Pop owner={owner} title="Comparison history" position="compareSetup" close={close}>
        <FindList items={rows} search="Search prompts or models"
          extract={(g) => [byId.get(g.parent)?.content, ...g.candidates.map((c) => c.name)].join(' ')}
          row={(g) => {
            const turn = byId.get(g.parent);
            const target = g.kept || g.candidates.map((c) => jobs.get(c.job || '')?.target).find(Boolean);
            return (
              <button key={g.id} className="settingRow" disabled={running}
                onClick={() => revisit(target || g.parent)}>
                <span>{turn?.content.slice(0, 140)}
                  <small>{lineup(g).length} models · {g.candidates.length} runs · {turn && new Date(turn.at).toLocaleString()}</small>
                </span>
              </button>
            );
          }} />
      </Pop>
    );
  }
  if (!add) return null;
  const catalog = new Map(choices.map((c) => [c.id, c]));
  const selected = new Set(ids);
  const initial = new Set(lineup(add));
  const rank = (c: ModelChoice) => Number(ready[c.baseRef]?.state === 'ready') * 2 + Number(stars.has(c.id));
  const matching = choices.filter((c) => [c.server, c.name, c.baseModel].join(' ')
    .toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b) => rank(b) - rank(a) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const matches = new Set(matching.map((c) => c.id));
  const visible = matching.filter((c) => !selected.has(c.id));
  const row = (id: string, index = -1) => {
    const choice = catalog.get(id);
    return (
      <button key={id} className="compareChoice" aria-pressed={index >= 0} disabled={pending}
        onClick={() => select(index >= 0 ? ids.filter((x) => x !== id) : [...ids, id])}>
        <b>{index < 0 ? '+' : index + 1}</b>
        <span>{choice?.name || 'Unavailable model'}
          {choice?.custom && <small>{choice.baseModel}</small>}
        </span>
        <small>{initial.has(id) ? 'Run again' : choice?.server}</small>
        {index >= 0 && <span aria-hidden="true">×</span>}
      </button>
    );
  };
  const submit = async () => {
    setPending(true);
    setError('');
    try {
      await start(ids, add);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start comparison.');
    } finally {
      setPending(false);
    }
  };
  return (
    <Pop owner={owner} title="Add models" position="compareSetup" close={close}>
      <div className="comparePrompt">{byId.get(add.parent)?.content}</div>
      {!add.saved && <small>Earlier input expired. New runs will use the current card and saved branch context.</small>}
      <input type="search" placeholder="Search models and presets" aria-label="Search models and presets"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="row">
        <button disabled={pending || !visible.length}
          onClick={() => select([...ids, ...visible.map((c) => c.id)])}>
          {search ? 'Select matches' : 'Select all'}
        </button>
        <button disabled={pending || !ids.length} onClick={() => select([])}>Clear</button>
        <i /><small>{ids.length} selected</small>
      </div>
      <div className="compareChoices">
        {ids.map((id,i) => (!search || matches.has(id)) && row(id,i))}
        {visible.map((c) => row(c.id))}
        {!matching.length && <p>No matching models.</p>}
      </div>
      {error && <small role="alert">{error}</small>}
      <div className="compareFooter">
        <small>Sequential · Tools off</small>
        <button className="primary" onClick={submit}
          disabled={pending || running || !ids.length}>
          {running ? 'Chat busy' : pending ? 'Starting…' : 'Run selected'}
        </button>
      </div>
    </Pop>
  );
}

type Entry = { item: Candidate; run?: Run; turn?: Turn };
type ReaderProps = {
  owner: string;
  group: Comparison;
  thread: Thread;
  runs: Map<string, Run>;
  turns: Map<string, Turn>;
  selected?: string;
  busy: boolean;
  add: () => void;
  tune: (ref: string) => void;
  keep: (entry: Entry) => void;
  regens: number;
  retry: (refs: string[]) => void;
  message: (reply: Turn, item: Candidate) => ReactNode;
};

// Keep one lane per model/preset. Earlier retries remain selectable in that
// lane. Only the current card and its neighbors need a mounted message body.
export function ComparisonReplies({ owner, group, thread, runs, turns, selected, busy, add, tune, keep,
  regens, retry, message }: ReaderProps) {
  const track = useRef<HTMLDivElement>(null);
  const [picked, pick] = useState('');
  const [versions, version] = useState<Record<string, number>>({});
  const [details, inspect] = useState<Run>();
  const lanes = new Map<string, Entry[]>();
  const running = group.status === 'running';
  let active = '';
  let chosen = '';
  let newest = '';
  for (const item of group.candidates) {
    const run = item.job ? runs.get(item.job) : undefined;
    const turn = run?.target ? turns.get(run.target) : undefined;
    const ref = modelRef(item);
    if (run?.status === 'running') active = ref;
    if (turn && turn.id === selected) chosen = ref;
    if (!lanes.has(ref)) lanes.set(ref, []);
    lanes.get(ref)!.push({ item, run, turn });
    newest = ref;
  }
  const keys = [...lanes.keys()];
  const [seen, setSeen] = useState(group.candidates.length);
  // Follow a requested addition once, then let the reader swipe during the queue.
  useLayoutEffect(() => {
    if (seen === group.candidates.length) return;
    setSeen(group.candidates.length);
    pick(active || newest);
    version({});
  }, [seen, group.candidates.length, active, newest]);
  const id = lanes.has(picked) ? picked : active || chosen || keys[0];
  const index = keys.indexOf(id);
  const entryFor = (key: string) => {
    const items = lanes.get(key)!;
    const kept = items.find((x) => x.turn?.id === selected);
    // Repeats are queued up front. Follow the live run, never a future
    // placeholder, unless the reader explicitly picked an earlier version.
    const live = items.find(x => x.run?.status === 'running');
    return items[versions[key]] ?? live ?? (!picked && kept ? kept : items[items.length - 1]);
  };
  const entries = lanes.get(id)!;
  function showRun(index: number) {
    const round = entries[index].item.round;
    const next = { ...versions, [id]: index };
    if (round != null) {
      for (const [key, options] of lanes) {
        const match = options.findIndex(x => x.item.round === round);
        if (match >= 0) next[key] = match;
      }
    }
    version(next);
  }
  const entry = entryFor(id);
  const { turn, run, item } = entry;
  useLayoutEffect(() => {
    const el = track.current!;
    const align = () => { el.scrollLeft = el.clientWidth * index; };
    align();
    const resize = new ResizeObserver(align);
    resize.observe(el);
    return () => resize.disconnect();
  }, [index]);
  const isActive = turn && turn.id === selected;
  const earlier = !!selected && selected !== thread.chat.leaf;
  // Selecting an answer here or on another device should also end the preview.
  useLayoutEffect(() => {
    pick('');
    version({});
  }, [group.kept]);
  return (
    <section className="comparison" aria-label="Model replies" data-comparison={group.id}>
      <div className="testBar">
        <Btn label="Previous model" icon="ChevronLeft" disabled={!index} run={() => pick(keys[index-1])} />
        <select value={id} aria-label="Compared model" onChange={(e) => pick(e.target.value)}>
          {keys.map((k,i) => {
            const option = entryFor(k);
            const failed = option.item.error || option.run?.status === 'failed';
            const state = failed ? 'Failed · ' : option.run?.status === 'running' ? 'Running · ' :
              !option.run ? (running ? 'Queued · ' : 'Skipped · ') : '';
            return <option key={k} value={k}>{i + 1}/{keys.length} · {state}{option.item.name}{option.item.server && ' · ' + option.item.server}</option>;
          })}
        </select>
        <Btn label="Next model" icon="ChevronRight" disabled={index === keys.length - 1}
          run={() => pick(keys[index+1])} />
        <Btn label="Tune this model" icon="SlidersHorizontal" disabled={busy} run={() => tune(id)} />
        <Btn label="Add models" icon="Plus" cls="testAdd" disabled={busy} run={add}>Model</Btn>
      </div>
      {!running && chosen && !isActive && (
        <small className="testPreview">
          Preview · Current branch follows {lanes.get(chosen)!.find((e) => e.turn?.id === selected)?.item.name}
          {chosen === id && ' · Run ' + (entries.find(e=>e.turn?.id===selected)?.item.round ?? entries.findIndex((e) => e.turn?.id === selected) + 1)}
        </small>
      )}
      {run?.status === 'done' && run.settings?.round && run.settings.params.seed == null &&
        <small className="testPreview">Seed unavailable for this model</small>}
      <div className="testTrack" ref={track}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (!el.clientWidth) return;
          const slot = Math.round(el.scrollLeft / el.clientWidth);
          if (slot !== index && keys[slot] && Math.abs(el.scrollLeft - slot * el.clientWidth) < 1)
            pick(keys[slot]);
        }}>
        {keys.map((key, i) => {
          const card = entryFor(key);
          return (
            <div key={key} className="testSlide" inert={i !== index}>
              {Math.abs(i - index) <= 1 && (card.turn ? message(card.turn, card.item) :
                <p>{card.item.error || card.run?.error ||
                 (running ? 'Queued' : card.run ? 'Reply removed' : 'Skipped')}</p>)}
            </div>
          );
        })}
      </div>
      <div className="testFoot">
        {entries.length > 1 &&
          <select aria-label="Model run" value={entries.indexOf(entry)}
            onChange={(e) => showRun(Number(e.target.value))}>
            {entries.map((x,i) => <option value={i} key={i}>Run {x.item.round ?? i+1}{x.run?.status === 'done' ? '' : ' · ' + (x.run?.status || (running && !x.item.error ? 'Queued' : 'Skipped'))}</option>)}
          </select>}
        {run && <Btn label="Prompt & settings" icon="ScrollText" cls="testInfo" run={() => inspect(run)}>
          {entries.length === 1 && <span>Prompt</span>}
        </Btn>}
        <i />
        {!running && keys.length > 1 && (
          <button className="regenAll" disabled={busy} aria-label="Regenerate all"
            aria-description={regens + ' per model, ' + keys.length * regens + ' new replies'}
            title={'Regenerate all · ' + keys.length + ' models × ' + regens + ' runs'}
            onClick={() => retry(keys)}>
            Regen all<small>+{regens} per model</small>
          </button>
        )}
        {!running && (turn && run?.status === 'done' ?
            <button disabled={busy || group.kept === turn.id && isActive && thread.chat.leaf === turn.id}
              className={isActive && group.kept === turn.id ? '' : 'primary'} onClick={() => keep(entry)}>
              {isActive && group.kept === turn.id && thread.chat.leaf === turn.id ? 'Selected' : earlier ? 'Branch here' : 'Use reply'}
            </button>
          : <button disabled={busy} onClick={() => retry([id])}>Run again</button>)}
      </div>
      {details && <Pop owner={owner} title={item.name} close={() => inspect(undefined)}>
        <GenerationDetails chat={thread.chat} runs={[details]} />
      </Pop>}
    </section>
  );
}
