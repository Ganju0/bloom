import { replaceCanvasHtml } from '../server/canvas-html.mjs';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api, branch, type Thread, type ContextEdit, type ContextEdits, type Action } from './api';
import { FindList } from './menus';
import type { Prompt, PromptProfile } from './inspector';

type Insert = NonNullable<ContextEdit['insert']>;
type RoleChoice = 'original' | 'user' | 'assistant' | 'system';
type Props = {
  thread: Thread;
  act: Action;
  initial: string;
  draft: { text?: string; image?: boolean; profile: PromptProfile };
  close: () => void;
  preview: (result: Prompt) => ReactNode;
};

function effectiveOrder(path: Thread['turns'], edits: ContextEdits) {
  return path
    .map((turn, index) => ({ turn, index, order: edits[turn.id]?.order }))
    .sort(
      (a, b) =>
        (a.order ?? a.index + 1) - (b.order ?? b.index + 1) ||
        Number(a.order === undefined) - Number(b.order === undefined) ||
        a.index - b.index,
    );
}

function cleanOrder(path: Thread['turns'], edits: ContextEdits) {
  if (!Object.values(edits).some((v) => v.order !== undefined)) return edits;
  const sorted = effectiveOrder(path, edits);
  if (sorted.every((item, i) => item.index === i)) {
    for (const id of Object.keys(edits)) {
      const next = { ...edits[id] };
      delete next.order;
      if (Object.keys(next).length) edits[id] = next;
      else delete edits[id];
    }
  }
  return edits;
}

function applyReorder(path: Thread['turns'], edits: ContextEdits, turnId: string, targetPos: number) {
  const ordered = effectiveOrder(path, edits).map((item) => item.turn.id);
  const currentIdx = ordered.indexOf(turnId);
  if (currentIdx === -1) return edits;
  ordered.splice(currentIdx, 1);
  ordered.splice(Math.max(0, Math.min(ordered.length, targetPos - 1)), 0, turnId);
  const natural = new Map(path.map((t, i) => [t.id, i + 1]));
  const matchesNatural = ordered.every((id, i) => natural.get(id) === i + 1);
  for (const [i, id] of ordered.entries()) {
    const pos = i + 1;
    const entry = edits[id] ? { ...edits[id] } : {};
    if (matchesNatural || natural.get(id) === pos) delete entry.order;
    else entry.order = pos;
    if (Object.keys(entry).length) edits[id] = entry;
    else delete edits[id];
  }
  return edits;
}

function editSummary(entry: ContextEdit | undefined, turnRole: string) {
  if (!entry) return '';
  if (entry.excluded) return 'Excluded';
  const tags = [
    entry.pinned && 'Pinned',
    entry.role && entry.role !== turnRole && 'Role: ' + entry.role,
    entry.order !== undefined && 'Pos #' + entry.order,
    entry.text && 'Replaced',
    entry.insert && 'Inserted',
  ].filter(Boolean);
  return tags.join(' · ');
}

export function ContextEditor({ thread, act, initial, draft, close, preview }: Props) {
  const [opened] = useState(thread.chat);
  const [path, setPath] = useState(() => branch(thread));
  const [index, choose] = useState(() => path.findIndex((t) => t.id === initial));
  const [onlyChanged, filter] = useState(false);
  const [proposal, propose] = useState<{ edits: ContextEdits; result: Prompt }>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  useEffect(() => {
    if (!path.some((t) => t.bodyDeferred)) return;
    let cancelled = false;
    api<Thread>('thread?id=' + encodeURIComponent(opened.id) + '&leaf=' + encodeURIComponent(opened.leaf))
      .then((full) => {
        if (!cancelled) setPath(branch(full));
      })
      .catch(() => {
        if (!cancelled) report('Could not load full messages.');
      });
    return () => {
      cancelled = true;
    };
  }, [opened.id, opened.leaf]);
  const root = useRef<HTMLDivElement>(null);
  const edits = opened.edits || {};
  const count = Object.keys(edits).length;
  const hasOrder = Object.values(edits).some((e) => e.order !== undefined);
  const turn = path[index];
  const { id, leaf, contextId } = opened;
  const stale =
    thread.chat.leaf !== leaf ||
    thread.chat.contextId !== contextId ||
    thread.turns.find((t) => t.id === leaf)?.content !== path.at(-1)?.content;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    el.closest('.interior')?.scrollTo(0, 0);
    el.focus({ preventScroll: true });
  }, [index, proposal]);
  async function review(next: ContextEdits) {
    wait(true);
    report('');
    try {
      const result = await api<Prompt>('inspect', { chat: id, leaf, contextId, edits: next, ...draft });
      propose({ edits: next, result });
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (!proposal || busy || stale) return;
    wait(true);
    const result = await act('contextEdits', { chat: id, leaf, contextId, edits: proposal.edits });
    if (result) close();
    else report('Changes were not saved. Check the connection and branch.');
    wait(false);
  }
  function resetOrder() {
    const next: ContextEdits = {};
    for (const [turnId, entry] of Object.entries(edits)) {
      const copy = { ...entry };
      delete copy.order;
      if (Object.keys(copy).length) next[turnId] = copy;
    }
    void review(next);
  }
  if (stale && !busy)
    return (
      <div className="stack">
        <p role="alert">The branch changed on another device. Your edits have not been applied.</p>
        <button onClick={close}>Return to prompt inspector</button>
      </div>
    );
  const rows = path
    .map((turn, i) => ({ turn, i }))
    .reverse()
    .filter(({ turn }) => !onlyChanged || edits[turn.id]);
  const name = (i: number) =>
    '#' + (i + 1) + ' · ' + (path[i].role === 'assistant' ? 'Assistant' : opened.persona);
  return (
    <div className="contextEditor" tabIndex={-1} ref={root}>
      {error && <p role="alert">{error}</p>}
      {proposal && (
        <>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                propose(undefined);
                report('');
              }}
            >
              Back
            </button>
            <i />
            <button className="primary" disabled={busy} onClick={save}>
              Save to branch
            </button>
          </div>
          {preview(proposal.result)}
        </>
      )}
      {turn ? (
        <div hidden={!!proposal}>
          <EditTurn
            key={turn.id}
            path={path}
            index={index}
            edits={edits}
            name={name(index)}
            busy={busy}
            review={review}
            back={() => {
              choose(-1);
              report('');
            }}
          />
        </div>
      ) : (
        <div hidden={!!proposal} className="stack">
          <div className="row">
            <button onClick={close}>Back</button>
            <strong>Edit context</strong>
            <i />
            {hasOrder && (
              <button type="button" disabled={busy} onClick={resetOrder}>
                Reset order
              </button>
            )}
            {!!count && (
              <button aria-pressed={onlyChanged} onClick={() => filter(!onlyChanged)}>
                Edited · {count}
              </button>
            )}
          </div>
          <small>
            Choose a message to pin, reorder, change role, replace, insert or exclude. Changes affect
            future requests on this branch. The transcript stays intact.
          </small>
          <FindList
            key={String(onlyChanged)}
            items={rows}
            search="Search text or message number"
            extract={({ turn, i }) =>
              [
                name(i),
                editSummary(edits[turn.id], turn.role),
                turn.content,
                edits[turn.id]?.text,
                edits[turn.id]?.insert?.text,
              ].join(' ')
            }
            row={({ turn, i }) => {
              const entry = edits[turn.id];
              const summary = editSummary(entry, turn.role);
              return (
                <button key={turn.id} className="settingRow" onClick={() => choose(i)}>
                  <span>
                    {name(i)}
                    {summary && <em> · {summary}</em>}
                    <small>{(entry?.text || turn.content).slice(0, 120)}</small>
                  </span>
                </button>
              );
            }}
          />
        </div>
      )}
    </div>
  );
}

function EditTurn({
  path,
  index,
  edits,
  name,
  busy,
  review,
  back,
}: {
  path: Thread['turns'];
  index: number;
  edits: ContextEdits;
  name: string;
  busy: boolean;
  review: (edits: ContextEdits) => void;
  back: () => void;
}) {
  const turn = path[index];
  const current = edits[turn.id];
  const currentPos = effectiveOrder(path, edits).findIndex((item) => item.turn.id === turn.id) + 1;
  const [action, setAction] = useState(
    current?.excluded ? 'exclude' : current?.text ? 'replace' : 'original',
  );
  const original =
    turn.role === 'assistant'
      ? replaceCanvasHtml(turn.content)
      : turn.content;
  const [text, change] = useState(current?.text ?? original);
  const [through, setEnd] = useState(String(index + 1));
  const [pinned, setPinned] = useState(!!current?.pinned);
  const [msgRole, setMsgRole] = useState<RoleChoice>(current?.role || 'original');
  const [targetPos, setTargetPos] = useState(currentPos);
  const [position, place] = useState<Insert['position'] | 'none'>(current?.insert?.position || 'none');
  const [role, setRole] = useState<Insert['role']>(current?.insert?.role || 'system');
  const [extra, write] = useState(current?.insert?.text || '');
  const range = action === 'exclude' || action === 'include';
  function prepare(reset = false) {
    const next: ContextEdits = { ...edits };
    if (reset) {
      delete next[turn.id];
      cleanOrder(path, next);
    } else if (range) {
      for (let i = index; i < Number(through); i++) {
        const id = path[i].id;
        const value = { ...edits[id] };
        if (action === 'exclude') value.excluded = true;
        else delete value.excluded;
        if (Object.keys(value).length) next[id] = value;
        else delete next[id];
      }
    } else {
      const value: ContextEdit = {};
      if (action === 'replace') value.text = text;
      if (pinned) value.pinned = true;
      if (msgRole !== 'original' && msgRole !== turn.role) value.role = msgRole;
      if (current?.order !== undefined) value.order = current.order;
      if (position !== 'none') value.insert = { position, role, text: extra };
      if (Object.keys(value).length) next[turn.id] = value;
      else delete next[turn.id];
      if (targetPos !== currentPos) applyReorder(path, next, turn.id, targetPos);
      cleanOrder(path, next);
    }
    review(next);
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        prepare();
      }}
    >
      <div className="row">
        <button type="button" onClick={back} disabled={busy}>
          Back
        </button>
        <strong>{name}</strong>
      </div>
      <div className="contextOriginal">{original}</div>
      <label>
        Send to the model
        <select value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="original">Original message</option>
          <option value="replace">Replace text</option>
          <option value="exclude">Exclude message</option>
          {current?.excluded && <option value="include">Re-include message</option>}
        </select>
      </label>
      {range ? (
        <>
          {index + 1 < path.length && (
            <label>
              {action === 'exclude' ? 'Exclude' : 'Re-include'} through message
              <input
                type="number"
                required
                min={index + 1}
                max={path.length}
                value={through}
                onChange={(e) => setEnd(e.target.value)}
              />
              <small>
                #{index + 1} to #{path.length} · includes images and insertions
              </small>
            </label>
          )}
        </>
      ) : (
        <>
          {action === 'replace' && (
            <label>
              Replacement text
              <textarea
                required
                rows={4}
                maxLength={200000}
                value={text}
                onChange={(e) => change(e.target.value)}
              />
            </label>
          )}
          {turn.picture === 1 && <small>The original image stays attached.</small>}
          <label className="checkRow">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(e) => setPinned(e.target.checked)}
            />
            <span>Pin to context (keep when older messages are trimmed)</span>
          </label>
          <label>
            Role for model
            <select value={msgRole} onChange={(e) => setMsgRole(e.target.value as RoleChoice)}>
              <option value="original">
                Original ({turn.role === 'assistant' ? 'Assistant' : 'User'})
              </option>
              <option value="user">User</option>
              <option value="assistant">Assistant</option>
              <option value="system">System</option>
            </select>
          </label>
          {path.length > 1 && (
            <label>
              Context position
              <select
                value={String(targetPos)}
                onChange={(e) => setTargetPos(Number(e.target.value))}
              >
                {path.map((_, idx) => {
                  const pos = idx + 1;
                  return (
                    <option key={pos} value={String(pos)}>
                      #{pos}
                      {pos === index + 1
                        ? ' (default)'
                        : pos === 1
                          ? ' (earliest)'
                          : pos === path.length
                            ? ' (latest)'
                            : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          <label>
            Insert a message
            <select value={position} onChange={(e) => place(e.target.value as typeof position)}>
              <option value="none">None</option>
              <option value="before">Before this message</option>
              <option value="after">After this message</option>
            </select>
          </label>
          {position !== 'none' && (
            <>
              <label>
                Role
                <select value={role} onChange={(e) => setRole(e.target.value as Insert['role'])}>
                  <option value="system">System</option>
                  <option value="user">User</option>
                  <option value="assistant">Assistant</option>
                </select>
              </label>
              <label>
                Inserted text
                <textarea
                  required
                  rows={3}
                  maxLength={200000}
                  value={extra}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
            </>
          )}
        </>
      )}
      <small>Only the model input changes. Your chat stays intact.</small>
      <div className="row">
        {current && (
          <button disabled={busy} type="button" onClick={() => prepare(true)}>
            Reset message
          </button>
        )}
        <i />
        <button className="primary" disabled={busy}>
          Preview
        </button>
      </div>
    </form>
  );
}
