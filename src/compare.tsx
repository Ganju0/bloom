import { useState } from 'react';
import { api, profile, tuningFor, type Thread, type ModelChoice, type Tuning } from './api';
import { imageData } from './drafts';
import { Pages } from './menus';
import { Pop } from './ui';
import { RunInfo } from './history';
import './compare.css';

type Draft = { text: string; image?: Blob };
type Props = {
  thread: Thread;
  draft?: Draft;
  update: (text: string) => void;
  accepted: (draft: Draft) => void;
  choices: ModelChoice[];
  current: string;
  profiles: Record<string, Tuning>;
  ready: Record<string, { state: string }>;
  stars: Set<string>;
  pre: string;
  post: string;
  running: boolean;
  mobile: boolean;
  review: boolean;
  reload: () => Promise<unknown>;
  close: () => void;
};

export function Compare({
  thread,
  draft,
  update,
  accepted,
  choices,
  current,
  profiles,
  ready,
  stars,
  pre,
  post,
  running,
  mobile,
  review,
  reload,
  close,
}: Props) {
  const { chat, comparison: group, runs = [], turns } = thread;
  const [show, setShow] = useState(review);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [ids, select] = useState(() => (choices.some((c) => c.id === current) ? [current] : []));
  const selected = ids.map((id) => choices.find((c) => c.id === id));
  const active = group?.status === 'running';
  const results = group && (show || active);
  const context = { chat: chat.id, leaf: chat.leaf, contextId: chat.contextId };

  async function perform(operation: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await operation();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach Bloom.');
    } finally {
      setPending(false);
    }
  }

  async function start() {
    if (!draft) return;
    const candidates = selected.map((choice) => {
      if (!choice) throw Error('A selected model is unavailable. Choose another.');
      const tuning = tuningFor(
        choice.provider,
        (choice.custom?.tuning as Tuning) ?? profiles[choice.baseRef],
        choice.capacity,
      );
      return {
        ...profile(choice.baseRef, tuning, choice.capacity),
        provider: choice.provider,
        preset: choice.custom?.id,
        updated: choice.custom?.updated,
        pre,
        post,
      };
    });
    await api('compare', {
      ...context,
      text: draft.text,
      profiles: candidates,
      image: draft.image ? await imageData(draft.image) : undefined,
    });
    accepted(draft);
    setShow(true);
  }

  const rank = (c: ModelChoice) =>
    Number(ready[c.baseRef]?.state === 'ready') * 2 + Number(stars.has(c.id));
  const available = choices
    .filter(
      (c) =>
        !ids.includes(c.id) &&
        [c.server, c.name, c.baseModel]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort(
      (a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
  const prompt = turns.find((t) => t.id === group?.parent);
  const row = (id: string, choice?: ModelChoice, index = -1) => (
    <button
      key={id}
      className="compareChoice"
      aria-pressed={index >= 0}
      disabled={pending || (index < 0 && ids.length >= 4)}
      onClick={() => {
        select(index >= 0 ? ids.filter((x) => x !== id) : [...ids, id]);
        setSearch('');
      }}
    >
      <b>{index < 0 ? '+' : index + 1}</b>
      <span>
        {choice?.name || 'Unavailable model'}
        {choice?.custom && <small>{choice.baseModel}</small>}
      </span>
      <small>{choice?.server}</small>
      {index >= 0 && <span aria-hidden="true">×</span>}
    </button>
  );
  const currentIndex =
    group?.candidates.findIndex((c) =>
      runs.some((r) => r.id === c.job && r.status === 'running'),
    ) ?? -1;
  const cards = results
    ? group.candidates.map((candidate, index) => {
        const run = runs.find((r) => r.id === candidate.job);
        const reply = turns.find((t) => t.id === run?.target);
        const status =
          candidate.error ||
          (run?.error?.startsWith('Model returned HTTP 503')
            ? 'Model unavailable. Try again later.'
            : run?.error) ||
          (!run
            ? active
              ? 'Queued'
              : 'Skipped'
            : run.status === 'running'
              ? reply?.content
                ? ''
                : 'Generating…'
              : run.status === 'done'
                ? reply
                  ? ''
                  : 'Reply removed'
                : run.status === 'stopped'
                  ? 'Stopped'
                  : 'Interrupted');
        const canKeep =
          !running &&
          !active &&
          run?.status === 'done' &&
          reply &&
          (group.parent === chat.leaf ||
            group.candidates.some((c) =>
              runs.some((r) => r.id === c.job && r.target === chat.leaf),
            ));
        const kept = !!reply && group.kept === reply.id && reply.id === chat.leaf;
        return (
          <article className="compareCard" key={index}>
            <div className="compareName">
              <strong>{candidate.name}</strong>
              <small>
                {[candidate.server, candidate.name !== candidate.model && candidate.model]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
            <div className="compareText">
              {status && <small role="status">{status}</small>}
              {reply?.thought && (
                <details>
                  <summary>Thinking</summary>
                  <p>{reply.thought}</p>
                </details>
              )}
              {reply?.content && <p>{reply.content}</p>}
            </div>
            {run && run.status !== 'running' && (
              <details className="compareStats">
                <summary>
                  {[
                    run.output != null
                      ? (run.estimatedOutput ? '~' : '') + run.output + ' tokens'
                      : 'Run details',
                    run.output && run.elapsed
                      ? ((1000 * run.output) / run.elapsed).toFixed(1) + ' tok/s'
                      : '',
                    candidate.cost != null
                      ? 'Reported $' + Number(candidate.cost.toPrecision(4))
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </summary>
                <RunInfo run={run} />
              </details>
            )}
            {canKeep && (
              <button
                className={kept ? '' : 'primary'}
                disabled={kept || pending}
                onClick={() =>
                  void perform(async () => {
                    await api('keepComparison', { ...context, comparison: group.id, job: run.id });
                    close();
                  })
                }
              >
                {kept ? 'Kept' : 'Keep this reply'}
              </button>
            )}
          </article>
        );
      })
    : [];

  return (
    <Pop
      title={results ? 'Compare replies' : 'Compare models'}
      close={close}
      position={
        results ? 'compareResults' + (cards.length === 2 ? ' comparePair' : '') : 'compareSetup'
      }
      focusOnOpen
    >
      {error && <div role="alert">{error}</div>}
      {results ? (
        <>
          <div className="comparePrompt">{prompt?.content}</div>
          {mobile ? (
            <Pages key={group.id} labels={group.candidates.map((c, i) => i + 1 + ' · ' + c.name)}>
              {cards}
            </Pages>
          ) : (
            <div className="compareColumns">{cards}</div>
          )}
          <div className="compareFooter">
            {active ? (
              <>
                <small role="status">
                  {currentIndex < 0
                    ? 'Finishing…'
                    : 'Running ' + (currentIndex + 1) + ' of ' + cards.length}
                </small>
                <button
                  className="stop"
                  disabled={pending}
                  onClick={() =>
                    void perform(async () => {
                      await api('stop', { job: group.id });
                    })
                  }
                >
                  Stop comparison
                </button>
              </>
            ) : (
              <>
                <small>
                  {group.status === 'done'
                    ? 'Find replies in Branches'
                    : group.status === 'stopped'
                      ? 'Comparison stopped'
                      : group.status === 'failed'
                        ? 'No finished replies'
                        : 'Comparison interrupted'}
                </small>
                <button disabled={pending} onClick={() => setShow(false)}>
                  New comparison
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <input
            type="search"
            placeholder="Search models and presets"
            aria-label="Search models and presets"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="compareChoices">
            {selected.map((c, i) => row(ids[i], c, i))}
            {available.map((c) => row(c.id, c))}
            {choices.length < 2 ? (
              <p>Add a second model or a custom preset in Models.</p>
            ) : (
              !available.length && search && <p>No matching models.</p>
            )}
          </div>
          <textarea
            rows={2}
            aria-label="Comparison message"
            placeholder="Message"
            disabled={!draft || pending}
            value={draft?.text || ''}
            onChange={(e) => update(e.target.value)}
          />
          <div className="compareFooter">
            <small>{draft?.image && 'Image attached · '}2–4 models · Tools off</small>
            <button
              className="primary"
              onClick={() => void perform(start)}
              disabled={
                pending ||
                running ||
                !draft?.text.trim() ||
                ids.length < 2 ||
                selected.includes(undefined)
              }
            >
              {running ? 'Chat busy' : pending ? 'Starting…' : 'Compare'}
            </button>
          </div>
        </>
      )}
    </Pop>
  );
}
