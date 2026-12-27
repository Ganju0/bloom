import { PlanDocuments, type LabProps } from './plan-documents';
import { useState, useEffect, useRef, useCallback } from 'react';
import { api, usePref } from './api';
import { Btn, Icon } from './ui';
import './plan.css';

type Topic = {
  id: string;
  group: string;
  title: string;
  status: string;
  source: string;
  goal: string;
  today: string;
  next: string;
};
declare const BLOOM_PLAN: Topic[];
type Comment = {
  id: string;
  topic: string;
  title: string;
  body: string;
  created: number;
  revision: number;
  resolved: number;
};
const topics = BLOOM_PLAN;
const groups = [...new Set(topics.map((t) => t.group))];
const name = (id: string) => topics.find((t) => t.id === id)?.title;
const folio = (i: number) => String(i + 1).padStart(2, '0');

export function ProjectPlan(lab: LabProps) {
  const [current, select] = usePref('planTopic', 'vision');
  const [browse, setBrowse] = useState(false);
  const [query, search] = useState(''),
    [filter, choose] = useState('All topics');
  const [comments, receive] = useState<Comment[]>([]);
  const [loading, load] = useState(true),
    [network, report] = useState(''),
    [issue, warn] = useState('');
  const [saving, save] = useState(false);
  const [drafts, setDrafts] = usePref<Record<string, string>>('planDrafts', {});
  const [editing, edit] = useState<Comment>();
  const pane = useRef<HTMLElement>(null),
    compose = useRef<HTMLTextAreaElement>(null);
  const serial = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++serial.current;
    try {
      const rows = await api<Comment[]>('plan-comments');
      if (!Array.isArray(rows)) throw Error();
      if (n === serial.current) {
        receive(rows);
        report('');
      }
    } catch {
      if (n === serial.current)
        report(
          'Comments unavailable. Drafts stay on this device. Check the connection or restart the updated server.',
        );
    } finally {
      if (n === serial.current) load(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener('bloom-plan-change', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      serial.current++;
      window.removeEventListener('bloom-plan-change', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);
  const sections = topics.filter((t) => {
    const rows = comments.filter((c) => c.topic === t.id);
    const matches = [t.title, t.group, t.goal, t.today, t.next, t.source, ...rows.map((c) => c.body)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
    if (filter === 'Open comments') return matches && rows.some((c) => !c.resolved);
    if (filter === 'All comments') return matches && rows.length > 0;
    return matches && (filter === 'All topics' || t.status === filter);
  });
  const topic = topics.find((t) => t.id === current) || topics[0];
  const index = topics.indexOf(topic);
  const entries = comments.filter((c) => c.topic === topic.id);
  const draftKey = editing ? 'edit.' + editing.id : topic.id;
  const draft = drafts[draftKey] || '';
  function change(value: string) {
    setDrafts((prev) => ({ ...prev, [draftKey]: value }));
  }
  function go(id: string) {
    if (saving) return;
    edit(undefined);
    warn('');
    select(id);
    setBrowse(false);
    pane.current?.scrollTo(0, 0);
  }
  async function write(operation: string, comment?: Comment) {
    if (saving) return;
    save(true);
    warn('');
    try {
      await api('plan-comment', {
        operation,
        topic: topic.id,
        id: comment?.id,
        revision: comment?.revision,
        body: draft,
        resolved: !comment?.resolved,
      });
      if (operation === 'add' || operation === 'edit') {
        change('');
        edit(undefined);
      }
      await refresh();
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Comment could not be saved.');
      await refresh();
    } finally {
      save(false);
    }
  }
  function begin(c: Comment) {
    edit(c);
    warn('');
    setDrafts((prev) => ({ ...prev, ['edit.' + c.id]: prev['edit.' + c.id] ?? c.body }));
    requestAnimationFrame(() => compose.current?.focus());
  }
  function commentView(c: Comment) {
    return (
      <div key={c.id} className="planEntry">
        <div className="row">
          <small>
            {new Date(c.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
          </small>
          <i />
          <small>{c.resolved ? 'Resolved' : 'Open'}</small>
        </div>
        <p>{c.body}</p>
        <div className="row">
          {name(c.topic) && (
            <button disabled={saving} onClick={() => begin(c)}>
              Edit
            </button>
          )}
          <button disabled={saving} onClick={() => write('resolve', c)}>
            {c.resolved ? 'Reopen' : 'Resolve'}
          </button>
          <i />
          <Btn
            label="Delete comment"
            disabled={saving}
            icon="Trash2"
            run={() => {
              if (confirm('Delete this comment?')) void write('delete', c);
            }}
          />
        </div>
      </div>
    );
  }
  const removed = comments.filter((c) => !name(c.topic));
  return (
    <PlanDocuments {...lab}>
      <div className="planBook" data-browse={browse}>
        <aside aria-label="Project contents">
          <div className="planTools">
            <div className="row">
              <input
                type="search"
                aria-label="Search plan"
                placeholder="Search plan & comments"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <Btn label="Return to topic" icon="X" cls="planBack" run={() => setBrowse(false)} />
            </div>
            <div className="row">
              <select aria-label="Filter plan" value={filter} onChange={(e) => choose(e.target.value)}>
                {[
                  'All topics',
                  'Open comments',
                  'All comments',
                  ...new Set(topics.map((t) => t.status)),
                ].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <small>
                {sections.length} of {topics.length}
              </small>
            </div>
          </div>
          <div className="planIndex">
            {!sections.length && (
              <div className="planEmpty">
                <p>
                  {filter.includes('comments') && !query
                    ? 'No matching comments yet.'
                    : 'No matching topics.'}
                </p>
                <button
                  onClick={() => {
                    search('');
                    choose('All topics');
                  }}
                >
                  Show all topics
                </button>
              </div>
            )}
            {groups.map((group) => {
              const list = sections.filter((t) => t.group === group);
              if (!list.length) return null;
              return (
                <div key={group}>
                  <h3>{group}</h3>
                  {list.map((t) => {
                    const count = comments.filter((c) => c.topic === t.id && !c.resolved).length;
                    return (
                      <button
                        key={t.id}
                        aria-current={t === topic ? 'page' : undefined}
                        disabled={saving}
                        onClick={() => go(t.id)}
                      >
                        <small>{folio(topics.indexOf(t))}</small>
                        <span>{t.title}</span>
                        {count > 0 && (
                          <small aria-label={count + ' open comments'}>
                            {count} <Icon name="MessageCircle" size={12} />
                          </small>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {!!removed.length && (
              <div>
                <h3>Archived topics</h3>
                {removed.map((c) => (
                  <div key={c.id}>
                    <strong>{c.title}</strong>
                    {commentView(c)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
        <div className="planSheet">
          <div className="planTop row">
            <Btn label="Contents" cls="planBack" icon="PanelLeft" run={() => setBrowse(true)}>
              Contents
            </Btn>
            <small>
              {folio(index)} / {topics.length}
            </small>
            <i />
            <a
              href="/project-plan.html"
              target="_blank"
              rel="noreferrer"
              aria-label="Open complete HTML plan"
            >
              Full plan <Icon name="ExternalLink" size={14} />
            </a>
            <Btn label="Jump to comments" icon="MessageCircle" run={() => compose.current?.focus()}>
              {entries.length || null}
            </Btn>
          </div>
          <article ref={pane} aria-label="Plan topic">
            <div className="planPage">
              <div className="planChapter">
                <span>{topic.group}</span>
                <span>{topic.status}</span>
              </div>
              <h1>{topic.title}</h1>
              <p className="planLead">{topic.goal}</p>
              <h2>Today</h2>
              <p>{topic.today}</p>
              <h2>Next</h2>
              <p>{topic.next}</p>
              <small>{topic.source}</small>
              <div className="planStep row">
                <Btn
                  icon="ChevronLeft"
                  disabled={!index || saving}
                  label="Previous topic"
                  run={() => go(topics[index - 1].id)}
                >
                  Previous
                </Btn>
                <i />
                {index + 1 < topics.length ? (
                  <button
                    disabled={saving}
                    aria-label="Next topic"
                    onClick={() => go(topics[index + 1].id)}
                  >
                    <span>{topics[index + 1].title}</span>
                    <Icon name="ChevronRight" />
                  </button>
                ) : (
                  <button onClick={() => go(topics[0].id)}>First topic</button>
                )}
              </div>
              <div className="planThread">
                <h2>Comments {entries.length > 0 && '· ' + entries.length}</h2>
                {loading && <p role="status">Loading comments…</p>}
                {network && (
                  <div role="alert">
                    {network} <button onClick={refresh}>Retry</button>
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void write(editing ? 'edit' : 'add', editing);
                  }}
                >
                  <textarea
                    ref={compose}
                    maxLength={5000}
                    rows={3}
                    aria-label="Plan comment"
                    value={draft}
                    disabled={saving}
                    placeholder="What should change here?"
                    onChange={(e) => change(e.target.value)}
                  />
                  <div className="row">
                    {editing ? (
                      <button
                        type="button"
                        onClick={() => {
                          change('');
                          edit(undefined);
                          warn('');
                        }}
                      >
                        Cancel
                      </button>
                    ) : (
                      <small>{draft ? 'Local draft' : 'Shared across rooms'}</small>
                    )}
                    <i />
                    <button
                      disabled={!draft.trim() || saving || loading || !!network}
                      className="primary"
                    >
                      {saving ? 'Saving…' : editing ? 'Save edit' : 'Add comment'}
                    </button>
                  </div>
                </form>
                {issue && <p role="alert">{issue}</p>}
                {entries.map(commentView)}
              </div>
            </div>
          </article>
        </div>
      </div>
    </PlanDocuments>
  );
}
