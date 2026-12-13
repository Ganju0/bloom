import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api, branch, type Thread, type ContextEdit, type ContextEdits, type Action } from './api';
import { FindList } from './menus';
import type { Prompt, PromptProfile } from './inspector';

type Insert = NonNullable<ContextEdit['insert']>;
type Props = {
  thread: Thread;
  act: Action;
  initial: string;
  draft: { text?: string; image?: boolean; profile: PromptProfile };
  close: () => void;
  preview: (result: Prompt) => ReactNode;
};

export function ContextEditor({ thread, act, initial, draft, close, preview }: Props) {
  const [opened] = useState(thread.chat);
  const [path] = useState(() => branch(thread));
  const [index, choose] = useState(() => path.findIndex((t) => t.id === initial));
  const [onlyChanged, filter] = useState(false);
  const [proposal, propose] = useState<{ edits: ContextEdits; result: Prompt }>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const edits = opened.edits || {};
  const count = Object.keys(edits).length;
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
        <>
          <div className="row">
            <button onClick={close}>Back</button>
            <strong>Edit context</strong>
            <i />
            {!!count && (
              <button aria-pressed={onlyChanged} onClick={() => filter(!onlyChanged)}>
                Edited · {count}
              </button>
            )}
          </div>
          <small>
            Choose a message. Changes affect future requests on this branch. The transcript stays
            intact.
          </small>
          <FindList
            key={String(onlyChanged)}
            items={rows}
            search="Search text or message number"
            extract={({ turn, i }) =>
              [name(i), turn.content, edits[turn.id]?.text, edits[turn.id]?.insert?.text].join(' ')
            }
            row={({ turn, i }) => {
              const entry = edits[turn.id];
              return (
                <button key={turn.id} className="settingRow" onClick={() => choose(i)}>
                  <span>
                    {name(i)}
                    {entry && (
                      <em> · {entry.excluded ? 'Excluded' : entry.text ? 'Replaced' : 'Inserted'}</em>
                    )}
                    <small>{(entry?.text || turn.content).slice(0, 120)}</small>
                  </span>
                </button>
              );
            }}
          />
        </>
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
  const [action, setAction] = useState(
    current?.excluded ? 'exclude' : current?.text ? 'replace' : 'original',
  );
  const original =
    turn.role === 'assistant'
      ? turn.content.replace(/```html\s*\n[\s\S]*?```/gi, '[Interactive HTML canvas]')
      : turn.content;
  const [text, change] = useState(current?.text ?? original);
  const [through, setEnd] = useState(String(index + 1));
  const [position, place] = useState<Insert['position'] | 'none'>(current?.insert?.position || 'none');
  const [role, setRole] = useState<Insert['role']>(current?.insert?.role || 'system');
  const [extra, write] = useState(current?.insert?.text || '');
  const range = action === 'exclude' || action === 'include';
  function prepare(reset = false) {
    const next = { ...edits };
    if (reset) delete next[turn.id];
    else if (range) {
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
      if (position !== 'none') value.insert = { position, role, text: extra };
      if (value.text || value.insert) next[turn.id] = value;
      else delete next[turn.id];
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
