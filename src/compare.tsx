import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  tuningFor,
  type Candidate,
  type Comparison,
  type ModelChoice,
  type Run,
  type Thread,
  type Tuning,
  type Turn,
} from './api';
import { Btn, Pop } from './ui';
import { FindList } from './menus';
import { GenerationDetails } from './inspector';
import { Samplers } from './samplers';
import './compare.css';

export const modelRef = (item: Candidate) =>
  item.preset ? 'custom:' + item.preset : item.connection ? item.connection + ':' + item.model : '';

export const laneKey = (item: Candidate) =>
  item.variant
    ? 'variant:' + item.variant
    : modelRef(item) || 'orig:' + (item.turn || item.name);

export const lineup = (group: Comparison) => [...new Set(group.candidates.map(laneKey))];

export type CompareDraftEntry = {
  choiceId: string;
  tuning?: Tuning;
  label?: string;
  variant?: string;
  extension?: Candidate['extension'];
};

export type CompareTarget = {
  comparison?: Comparison;
  turn?: Turn;
  seed?: { choiceId?: string; tuning?: Partial<Tuning>; label?: string; extension?: Candidate['extension'] };
};

export type FocusedComparison = {
  comparison: string;
  turn?: string;
  job?: string;
  item: Candidate;
};

const SHORT_LABELS: Partial<Record<keyof Tuning, string>> = {
  temperature: 'T',
  top_p: 'P',
  min_p: 'minP',
  top_k: 'K',
  repeat_penalty: 'rep',
  presence_penalty: 'pres',
  frequency_penalty: 'freq',
  dry_multiplier: 'DRY',
  xtc_probability: 'XTC',
  max_tokens: 'max',
  thinking: 'think',
};

function autoVariantLabel(choice: ModelChoice, base: Tuning, next: Tuning): string {
  const diffs: string[] = [];
  for (const key of Object.keys(next) as (keyof Tuning)[]) {
    if (key === 'system' || key === 'authorNote' || key === 'autoReply' || key === 'autoContext') continue;
    if (JSON.stringify(next[key]) !== JSON.stringify(base[key])) {
      const short = SHORT_LABELS[key] || key;
      const val = next[key];
      diffs.push(typeof val === 'string' || typeof val === 'number' ? `${short}=${val}` : short);
    }
  }
  if ((next.system || '') !== (base.system || '')) diffs.push('sys');
  if ((next.authorNote || '') !== (base.authorNote || '')) diffs.push('note');
  return diffs.length ? choice.name + ' · ' + diffs.slice(0, 3).join(' ') : choice.name;
}

function hasTuningDiff(base: Tuning, next: Tuning) {
  return JSON.stringify(base) !== JSON.stringify(next);
}

type Props = {
  owner: string;
  thread: Thread;
  choices: ModelChoice[];
  currentModel: string;
  tuningOf: (item: ModelChoice) => Tuning;
  ready: Record<string, { state: string }>;
  stars: Set<string>;
  running: boolean;
  target?: CompareTarget;
  review: boolean;
  revisit: (turn: string) => void;
  start: (entries: CompareDraftEntry[], target: CompareTarget, stage?: boolean) => Promise<void>;
  close: () => void;
};

export function Compare({
  owner,
  thread,
  choices,
  currentModel,
  tuningOf,
  ready,
  stars,
  running,
  target,
  review,
  revisit,
  start,
  close,
}: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const catalog = new Map(choices.map((c) => [c.id, c]));
  const defaultChoiceId =
    (target?.seed?.choiceId && catalog.has(target.seed.choiceId) ? target.seed.choiceId : '') ||
    (currentModel && catalog.has(currentModel) ? currentModel : '') ||
    choices[0]?.id ||
    '';
  const [selectedId, setSelectedId] = useState(defaultChoiceId);
  const selectedChoice = catalog.get(selectedId) || choices[0];
  const baseTuning = selectedChoice
    ? tuningOf(selectedChoice)
    : tuningFor('compatible');
  const [draftTuning, setDraftTuning] = useState<Tuning>(() =>
    selectedChoice
      ? {
          ...tuningOf(selectedChoice),
          ...(target?.seed?.tuning || {}),
        }
      : tuningFor('compatible'),
  );
  const [section, setSection] = useState<'samplers' | 'prompts'>('samplers');
  const [customLabel, setCustomLabel] = useState(target?.seed?.label || '');
  const { turns, runs = [] } = thread;
  const byId = new Map(turns.map((t) => [t.id, t]));

  if (review) {
    const jobs = new Map(runs.map((r) => [r.id, r]));
    const rows = [...(thread.comparisons || [])].reverse();
    return (
      <Pop owner={owner} title="Comparison history" position="compareSetup" close={close}>
        <FindList
          items={rows}
          search="Search prompts or models"
          extract={(g) =>
            [byId.get(g.parent)?.content, ...g.candidates.map((c) => c.name)].join(' ')
          }
          row={(g) => {
            const turn = byId.get(g.parent);
            const targetTurn =
              g.kept ||
              g.candidates
                .map((c) => (c.job ? jobs.get(c.job)?.target : c.turn))
                .find(Boolean);
            return (
              <button
                key={g.id}
                className="settingRow"
                disabled={running}
                onClick={() => revisit(targetTurn || g.parent)}
              >
                <span>
                  {turn?.content.slice(0, 140)}
                  <small>
                    {lineup(g).length} models · {g.candidates.length} runs ·{' '}
                    {turn && new Date(turn.at).toLocaleString()}
                  </small>
                </span>
              </button>
            );
          }}
        />
      </Pop>
    );
  }
  if (!target?.comparison && !target?.turn) return null;

  const parentTurn = target.comparison
    ? byId.get(target.comparison.parent)
    : target.turn?.parent
      ? byId.get(target.turn.parent)
      : undefined;

  const rank = (c: ModelChoice) =>
    Number(ready[c.baseRef]?.state === 'ready') * 2 + Number(stars.has(c.id));
  const ordered = [...choices].sort(
    (a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  const multiServer = new Set(choices.map((c) => c.server)).size > 1;

  const pickModel = (id: string) => {
    const choice = catalog.get(id);
    if (!choice) return;
    setSelectedId(choice.id);
    setDraftTuning(tuningOf(choice));
  };

  const modified = selectedChoice ? hasTuningDiff(baseTuning, draftTuning) : false;
  const promptsModified =
    (draftTuning.system || '') !== (baseTuning.system || '') ||
    (draftTuning.authorNote || '') !== (baseTuning.authorNote || '');
  const existingLanes = new Set(target.comparison ? lineup(target.comparison) : []);
  const sameAsOriginal =
    !!target.turn &&
    !!selectedChoice &&
    !modified &&
    selectedChoice.id === currentModel;
  const needsVariant =
    !!selectedChoice &&
    (modified || existingLanes.has(selectedChoice.id) || sameAsOriginal || !!target.seed?.extension);
  const effectiveLabel =
    customLabel.trim() ||
    (selectedChoice ? autoVariantLabel(selectedChoice, baseTuning, draftTuning) : '');

  const submit = async () => {
    if (!selectedChoice) return;
    setPending(true);
    setError('');
    try {
      const variant = needsVariant
        ? 'v-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
        : undefined;
      await start(
        [
          {
            choiceId: selectedChoice.id,
            tuning: modified ? draftTuning : undefined,
            label: customLabel.trim() || (modified ? effectiveLabel : undefined),
            variant,
            ...(target.seed?.extension ? { extension: target.seed.extension } : {}),
          },
        ],
        target,
        true,
      );
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start comparison.');
    } finally {
      setPending(false);
    }
  };

  return (
    <Pop
      owner={owner}
      title={target.seed ? 'Tweak & compare' : 'Add model to compare'}
      position="compareSetup"
      close={close}
    >
      {parentTurn?.content && <div className="comparePrompt">{parentTurn.content}</div>}
      {target.comparison && !target.comparison.saved && (
        <small>Earlier input expired. New runs will use the current card and saved branch context.</small>
      )}
      <div className="compareModelRow">
        <select
          aria-label="Model to compare"
          value={selectedChoice?.id || ''}
          disabled={pending}
          onChange={(e) => pickModel(e.target.value)}
        >
          {ordered.map((choice) => {
            const warm = ready[choice.baseRef]?.state === 'ready';
            const star = stars.has(choice.id);
            const prefix = (warm ? '● ' : '') + (star ? '★ ' : '');
            const suffix =
              (choice.custom ? ' [Custom]' : '') + (multiServer ? ' · ' + choice.server : '');
            return (
              <option key={choice.id} value={choice.id}>
                {prefix + choice.name + suffix}
              </option>
            );
          })}
        </select>
        {modified && (
          <button
            type="button"
            onClick={() => {
              setDraftTuning(baseTuning);
              setCustomLabel('');
            }}
          >
            Reset
          </button>
        )}
      </div>

      {selectedChoice && (
        <>
          <div className="compareTweakTabs" role="tablist" aria-label="Comparison settings">
            <button
              type="button"
              role="tab"
              aria-selected={section === 'samplers'}
              aria-pressed={section === 'samplers'}
              onClick={() => setSection('samplers')}
            >
              Samplers{modified && !promptsModified ? ' · Edited' : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'prompts'}
              aria-pressed={section === 'prompts'}
              onClick={() => setSection('prompts')}
            >
              System &amp; note{promptsModified ? ' · Edited' : ''}
            </button>
          </div>

          <div className="compareBody">
            {section === 'samplers' ? (
              <Samplers
                key={selectedChoice.id}
                model={selectedChoice.baseRef}
                engine={selectedChoice.provider}
                automatic={selectedChoice.automatic}
                server={selectedChoice.server}
                capacity={selectedChoice.capacity}
                supported={selectedChoice.supported}
                thinkingSupport={selectedChoice.thinkingSupport}
                sheetMode="quick"
                tune={draftTuning}
                save={setDraftTuning}
              />
            ) : (
              <div className="stack comparePromptFields">
                <label>
                  <span>Model system prompt</span>
                  <textarea
                    rows={5}
                    value={draftTuning.system}
                    placeholder="Optional system prompt for this run"
                    onChange={(e) => setDraftTuning({ ...draftTuning, system: e.target.value })}
                  />
                </label>
                <label>
                  <span>Author’s note</span>
                  <textarea
                    rows={4}
                    value={draftTuning.authorNote || ''}
                    placeholder="Optional author’s note for this run"
                    onChange={(e) => setDraftTuning({ ...draftTuning, authorNote: e.target.value })}
                  />
                </label>
                <label>
                  <span>Lane label (optional)</span>
                  <input
                    type="text"
                    maxLength={100}
                    aria-label="Variant label"
                    placeholder={effectiveLabel}
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                  />
                </label>
              </div>
            )}
          </div>
        </>
      )}

      {error && <small role="alert">{error}</small>}
      <div className="compareFooter">
        <small>Won’t load or run until you press Start</small>
        <button
          type="button"
          className="primary"
          onClick={() => void submit()}
          disabled={pending || running || !selectedChoice}
        >
          {running ? 'Chat busy' : pending ? 'Adding…' : 'Add to comparison'}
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
  latest: boolean;
  busy: boolean;
  add: () => void;
  tweak: (item: Candidate) => void;
  saveSetup?: (item: Candidate, mode: 'chat' | 'custom', name?: string) => Promise<boolean>;
  keep: (entry: Entry) => void;
  onFocus?: (focused: FocusedComparison) => void;
  regens: number;
  retry: (items: Candidate[], count?: number) => void;
  message: (reply: Turn, item: Candidate) => ReactNode;
};

// Keep one lane per model/variant. Focusing a lane at the latest turn selects it
// automatically when you send your next message — no extra "Use reply" click needed.
export function ComparisonReplies({
  owner,
  group,
  thread,
  runs,
  turns,
  selected,
  latest,
  busy,
  add,
  tweak,
  saveSetup,
  keep,
  onFocus,
  regens,
  retry,
  message,
}: ReaderProps) {
  const track = useRef<HTMLDivElement>(null);
  const scrollTimer = useRef<number | null>(null);
  const lastTrackWidth = useRef(0);
  const swipeRef = useRef<{
    x: number;
    y: number;
    scrollLeft: number;
    axis: 'pending' | 'x' | 'y';
  } | null>(null);
  const [picked, pick] = useState('');
  const [versions, version] = useState<Record<string, number>>({});
  const [details, inspect] = useState<Run>();
  const [savingLane, setSavingLane] = useState<Candidate>();
  const [customName, setCustomName] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveDone, setSaveDone] = useState('');

  const lanes = new Map<string, Entry[]>();
  const running = group.status === 'running';
  let active = '';
  let chosen = '';
  let newest = '';
  for (const item of group.candidates) {
    const run = item.job ? runs.get(item.job) : undefined;
    const turn = (run?.target ? turns.get(run.target) : undefined) || (item.turn ? turns.get(item.turn) : undefined);
    const ref = laneKey(item);
    if (run?.status === 'running') active = ref;
    if (turn && turn.id === selected) chosen = ref;
    if (!lanes.has(ref)) lanes.set(ref, []);
    lanes.get(ref)!.push({ item, run, turn });
    newest = ref;
  }
  const keys = [...lanes.keys()];
  const [seen, setSeen] = useState(group.candidates.length);
  const wasRunning = useRef(running);
  // Follow a requested addition once (and stay on a lane that just finished streaming
  // instead of snapping back to Lane 1).
  useLayoutEffect(() => {
    if (active && !picked) pick(active);
  }, [active, picked]);
  useLayoutEffect(() => {
    if (seen === group.candidates.length) return;
    setSeen(group.candidates.length);
    pick(active || newest);
    version({});
  }, [seen, group.candidates.length, active, newest]);
  useLayoutEffect(() => {
    if (wasRunning.current && !running && !picked && newest) pick(newest);
    wasRunning.current = running;
  }, [running, picked, newest]);
  const id =
    lanes.has(picked)
      ? picked
      : active ||
        (group.candidates[0]?.original && keys.length > 1 ? newest : chosen) ||
        keys[0];
  const index = keys.indexOf(id);
  const entryFor = (key: string) => {
    const items = lanes.get(key)!;
    const kept = items.find((x) => x.turn?.id === selected);
    const live = items.find((x) => x.run?.status === 'running');
    return items[versions[key]] ?? live ?? (!picked && kept ? kept : items[items.length - 1]);
  };
  const entries = lanes.get(id)!;
  function showRun(idx: number) {
    const round = entries[idx].item.round;
    const next = { ...versions, [id]: idx };
    if (round != null) {
      for (const [key, options] of lanes) {
        const match = options.findIndex((x) => x.item.round === round);
        if (match >= 0) next[key] = match;
      }
    }
    version(next);
  }
  const entry = entryFor(id);
  const { turn, run, item } = entry;

  useEffect(() => {
    if (onFocus) {
      onFocus({ comparison: group.id, turn: turn?.id, job: run?.id, item });
    }
  }, [group.id, turn?.id, run?.id, item.name, item.variant]);

  useLayoutEffect(() => {
    const el = track.current!;
    const align = () => {
      const target = el.clientWidth * index;
      if (Math.abs(el.scrollLeft - target) > 3) el.scrollLeft = target;
      lastTrackWidth.current = el.clientWidth;
    };
    align();
    const resize = new ResizeObserver(() => {
      if (el.clientWidth !== lastTrackWidth.current) {
        lastTrackWidth.current = el.clientWidth;
        el.scrollLeft = el.clientWidth * index;
      }
    });
    resize.observe(el);
    return () => {
      resize.disconnect();
      if (scrollTimer.current != null) {
        window.clearTimeout(scrollTimer.current);
        scrollTimer.current = null;
      }
    };
  }, [index]);

  const isActive = turn && turn.id === selected;
  const earlier = !latest && !!selected && selected !== thread.chat.leaf;

  // Selecting an answer on another device resets local preview.
  useLayoutEffect(() => {
    pick('');
    version({});
  }, [group.kept]);

  const canSave = !!(saveSetup && item.connection && item.model);
  const isFinished = !!(turn && (!run || run.status === 'done'));

  const onChromeTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || keys.length < 2 || !track.current) return;
    swipeRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      scrollLeft: track.current.scrollLeft,
      axis: 'pending',
    };
  };
  const onChromeTouchMove = (e: React.TouchEvent) => {
    const s = swipeRef.current;
    const el = track.current;
    if (!s || !el || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    if (s.axis === 'pending') {
      if (Math.hypot(dx, dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        s.axis = 'x';
      } else {
        s.axis = 'y';
        return;
      }
    }
    if (s.axis !== 'x') return;
    const maxScroll = Math.max(0, (keys.length - 1) * el.clientWidth);
    el.scrollLeft = Math.max(0, Math.min(maxScroll, s.scrollLeft - dx));
  };
  const onChromeTouchEnd = (e: React.TouchEvent) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    const el = track.current;
    if (!s || s.axis !== 'x' || !el || !el.clientWidth) return;
    const endX = e.changedTouches[0]?.clientX ?? s.x;
    const dx = endX - s.x;
    const threshold = Math.min(56, el.clientWidth * 0.16);
    let nextIdx = index;
    if (dx <= -threshold && index < keys.length - 1) nextIdx = index + 1;
    else if (dx >= threshold && index > 0) nextIdx = index - 1;
    if (nextIdx !== index && keys[nextIdx]) {
      pick(keys[nextIdx]);
    } else {
      el.scrollTo({ left: el.clientWidth * index, behavior: 'smooth' });
    }
  };
  const chromeSwipe = {
    onTouchStart: onChromeTouchStart,
    onTouchMove: onChromeTouchMove,
    onTouchEnd: onChromeTouchEnd,
    onTouchCancel: onChromeTouchEnd,
  };

  return (
    <section className="comparison" aria-label="Model replies" data-comparison={group.id}>
      <div className="testBar" {...chromeSwipe}>
        <Btn
          label="Previous model"
          icon="ChevronLeft"
          disabled={!index}
          run={() => pick(keys[index - 1])}
        />
        <select value={id} aria-label="Compared model" onChange={(e) => pick(e.target.value)}>
          {keys.map((k, i) => {
            const option = entryFor(k);
            const failed = option.item.error || option.run?.status === 'failed';
            const state = failed
              ? 'Failed · '
              : option.run?.status === 'running'
                ? 'Running · '
                : !option.run && !option.turn
                  ? running
                    ? 'Queued · '
                    : option.item.staged
                      ? 'Ready · '
                      : 'Skipped · '
                  : '';
            return (
              <option key={k} value={k}>
                {i + 1}/{keys.length} · {state}
                {option.item.name}
                {option.item.server && ' · ' + option.item.server}
              </option>
            );
          })}
        </select>
        <Btn
          label="Next model"
          icon="ChevronRight"
          disabled={index === keys.length - 1}
          run={() => pick(keys[index + 1])}
        />
        <Btn
          label="Tweak & compare"
          icon="SlidersHorizontal"
          disabled={busy || !item.connection}
          run={() => tweak(item)}
        />
        <Btn label="Add models" icon="Plus" cls="testAdd" disabled={busy} run={add}>
          Model
        </Btn>
      </div>
      {!running && earlier && chosen && !isActive && (
        <small className="testPreview">
          Preview · Current branch follows{' '}
          {lanes.get(chosen)!.find((e) => e.turn?.id === selected)?.item.name}
        </small>
      )}
      {run?.status === 'done' && run.settings?.round && run.settings.params.seed == null && (
        <small className="testPreview">Seed unavailable for this model</small>
      )}
      <div
        className="testTrack"
        ref={track}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (!el.clientWidth) return;
          const slot = Math.max(0, Math.min(keys.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
          if (slot !== index && keys[slot] && Math.abs(el.scrollLeft - slot * el.clientWidth) <= 3) {
            if (scrollTimer.current != null) {
              window.clearTimeout(scrollTimer.current);
              scrollTimer.current = null;
            }
            pick(keys[slot]);
            return;
          }
          if (scrollTimer.current != null) window.clearTimeout(scrollTimer.current);
          scrollTimer.current = window.setTimeout(() => {
            scrollTimer.current = null;
            if (!track.current || !track.current.clientWidth) return;
            const settled = Math.max(
              0,
              Math.min(keys.length - 1, Math.round(track.current.scrollLeft / track.current.clientWidth)),
            );
            if (settled !== index && keys[settled]) pick(keys[settled]);
          }, 140);
        }}
      >
        {keys.map((key, i) => {
          const card = entryFor(key);
          const canStart = !card.turn && !card.run && !running && !card.item.error && !!card.item.connection && !!card.item.model;
          return (
            <div key={key} className="testSlide" inert={i !== index}>
              {Math.abs(i - index) <= 1 &&
                (card.turn ? (
                  message(card.turn, card.item)
                ) : canStart ? (
                  <div className="stagedLane">
                    <div className="stagedLaneMeta">
                      <strong>{card.item.name}</strong>
                      <small>
                        {card.item.server ? card.item.server + ' · ' : ''}
                        Not run yet · Tools off
                      </small>
                    </div>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => retry([card.item], 1)}
                    >
                      Start
                    </button>
                  </div>
                ) : (
                  <p>
                    {card.item.error ||
                      card.run?.error ||
                      (running ? 'Queued' : card.run ? 'Reply removed' : 'Skipped')}
                  </p>
                ))}
            </div>
          );
        })}
      </div>
      <div className="testFoot" {...chromeSwipe}>
        {entries.length > 1 && (
          <select
            aria-label="Model run"
            value={entries.indexOf(entry)}
            onChange={(e) => showRun(Number(e.target.value))}
          >
            {entries.map((x, i) => (
              <option value={i} key={i}>
                Run {x.item.round ?? i + 1}
                {x.turn && (!x.run || x.run.status === 'done')
                  ? ''
                  : ' · ' + (x.run?.status || (running && !x.item.error ? 'Queued' : 'Skipped'))}
              </option>
            ))}
          </select>
        )}
        {run && (
          <Btn label="Prompt & settings" icon="ScrollText" cls="testInfo" run={() => inspect(run)}>
            {entries.length === 1 && <span>Prompt</span>}
          </Btn>
        )}
        {canSave && !running && (
          <Btn
            label="Save setup"
            icon="Save"
            cls="testInfo"
            run={() => {
              setCustomName(item.name);
              setSaveDone('');
              setSavingLane(item);
            }}
          >
            <span>Save</span>
          </Btn>
        )}
        <i />
        {!running && keys.length > 1 && (
          <button
            type="button"
            className="regenAll"
            disabled={busy}
            aria-label="Regenerate all"
            aria-description={regens + ' per model, ' + keys.length * regens + ' new replies'}
            title={'Regenerate all · ' + keys.length + ' models × ' + regens + ' runs'}
            onClick={() =>
              retry(
                keys
                  .map((k) => entryFor(k).item)
                  .filter((c) => !!c.connection && !!c.model),
              )
            }
          >
            Regen all<small>+{regens} per model</small>
          </button>
        )}
        {!running && earlier && isFinished && !isActive && (
          <button type="button" className="primary" disabled={busy} onClick={() => keep(entry)}>
            Branch here
          </button>
        )}
        {!running && !isFinished && !item.staged && item.connection && item.model && (
          <button type="button" disabled={busy} onClick={() => retry([item])}>
            Run again
          </button>
        )}
      </div>
      {details && (
        <Pop owner={owner} title={item.name} close={() => inspect(undefined)}>
          <GenerationDetails chat={thread.chat} runs={[details]} />
        </Pop>
      )}
      {savingLane && saveSetup && (
        <Pop
          owner={owner}
          title={'Save · ' + savingLane.name}
          close={() => setSavingLane(undefined)}
        >
          <div className="stack">
            <small>
              Base model: <strong>{savingLane.model}</strong>
              {savingLane.server ? ' · ' + savingLane.server : ''}
            </small>
            <button
              type="button"
              disabled={saveBusy}
              onClick={async () => {
                setSaveBusy(true);
                setSaveDone('');
                try {
                  if (await saveSetup(savingLane, 'chat')) setSaveDone('Applied to this chat.');
                } finally {
                  setSaveBusy(false);
                }
              }}
            >
              Apply model &amp; settings to this chat
            </button>
            <hr />
            <label>
              Save as custom model
              <input
                maxLength={100}
                value={customName}
                placeholder={savingLane.model + ' · Custom'}
                onChange={(e) => setCustomName(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="primary"
              disabled={saveBusy || !customName.trim()}
              onClick={async () => {
                setSaveBusy(true);
                setSaveDone('');
                try {
                  if (await saveSetup(savingLane, 'custom', customName.trim()))
                    setSaveDone('Saved as custom model “' + customName.trim() + '”.');
                } finally {
                  setSaveBusy(false);
                }
              }}
            >
              {saveBusy ? 'Saving…' : 'Save as custom model'}
            </button>
            {saveDone && <small role="status">{saveDone}</small>}
          </div>
        </Pop>
      )}
    </section>
  );
}
