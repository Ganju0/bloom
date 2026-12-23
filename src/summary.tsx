import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { planSummaryChunks } from '../server/prompt.mjs';
import { summaryRange, summaryText } from '../server/context.mjs';
import type { Action, Job, Thread, Turn } from './api';
import type { PromptProfile } from './inspector';

type Source = { id: string; number: number; role: string; text: string };

export function Summary({
  thread,
  rows: loadedRows,
  path,
  profile,
  model,
  job,
  act,
  close,
  history,
  limits,
}: {
  thread: Thread;
  rows: Source[];
  path: Turn[];
  profile: PromptProfile;
  model: string;
  job?: Job;
  act: Action;
  close: () => void;
  history: boolean;
  limits: () => void;
}) {
  const { chat, summaryPreview: preview } = thread;
  const [pending, setPending] = useState(false);
  const [text, edit] = useState(preview?.text || '');
  const [expanded, expand] = useState(false);
  const paged = !history && path.some((turn) => turn.bodyDeferred);
  const [source, setSource] = useState<Source[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!paged) return;
    let current = true;
    api<Source[]>('summaryRows', { chat: chat.id, leaf: chat.leaf, contextId: chat.contextId })
      .then((result) => { if (current) setSource(result); })
      .catch(() => { if (current) setError('Could not load the source dialogue. Reopen the summary.'); });
    return () => { current = false; };
  }, [paged, chat.id, chat.leaf, chat.contextId]);
  const rows = paged ? source || [] : loadedRows;
  // Avoid serializing the whole history again on every preview keystroke.
  const original = useMemo(
    () => rows.reduce((n, row) => n + 6 + Math.ceil(row.text.length / 3), 0),
    [rows],
  );
  const running = job?.status === 'running';
  const target = { chat: chat.id, leaf: chat.leaf, contextId: chat.contextId };
  const change = async (type: string, extra: object = {}) => {
    setPending(true);
    const result = await act(type, { ...target, ...extra });
    setPending(false);
    if (result && type !== 'generate') close();
  };
  if (history) {
    const numbers = new Map(path.map((turn, i) => [turn.id, i + 1]));
    const summaries = chat.summaries || [];
    return (
      <div className="inspection recap">
        {summaries.length ? (
          <>
            <p>Undo restores the latest group of messages to this branch’s prompt.</p>
            <button disabled={pending || running} onClick={() => change('undoSummary')}>
              Undo summary
            </button>
            {summaries
              .slice()
              .reverse()
              .map((s, index) => (
                <details className="promptMessage" key={s.ids[0]} open={index === 0}>
                  <summary>
                    <span>Summary of {summaryRange(s.ids.map((id) => numbers.get(id)))}</span>
                  </summary>
                  <div className="recapText">{s.text}</div>
                </details>
              ))}
          </>
        ) : (
          <p>This branch has no summaries.</p>
        )}
      </div>
    );
  }

  if (running)
    return (
      <div className="inspection recap">
        <p role="status">
          {job.mode === 'summary' ? (job.progress ? `Summarizing chunk ${job.progress.current} of ${job.progress.total}` : 'Summarizing') : 'Generating'} · {job.model}
        </p>
        <button onClick={() => act('stop', { job: job.id })}>Stop</button>
      </div>
    );
  if (paged && !source)
    return error ? <p role="alert">{error}</p> : <p role="status">Loading source dialogue…</p>;
  if (!rows.length) return <p>Summaries need at least two eligible dialogue messages.</p>;
  const { pre, system, post, ...requestProfile } = profile;
  const { reserve, context } = profile;
  const plan = preview ? null : planSummaryChunks(rows, profile);
  const input = plan ? plan.input : 0;
  const over = !!plan && !plan.ok;
  const replacement = 6 + Math.ceil(summaryText(text.trim()).length / 3);
  const saving = original - replacement;
  return (
    <div className="inspection recap">
      <div className="promptHeading">
        <strong>
          {rows.length} {rows.length === 1 ? 'message' : 'messages'}
        </strong>
        <small>{preview?.model || model || 'No model selected'}</small>
      </div>
      {preview ? (
        <>
          <label>
            Summary for this branch
            <textarea rows={6} value={text} onChange={(e) => edit(e.target.value)} maxLength={200000} />
          </label>
          <p>
            {text.trim()
              ? (saving > 0
                  ? 'Saves ~' + saving.toLocaleString() + ' tokens'
                  : 'Adds ~' + (-saving).toLocaleString() + ' tokens') + ' · '
              : ''}
            Originals stay in chat.
          </p>
          <div className="row">
            <button disabled={pending} onClick={() => change('discardSummary', { job: preview.job })}>
              Discard
            </button>
            <button
              className="primary"
              disabled={pending || !text.trim()}
              onClick={() => change('applySummary', { job: preview.job, text })}
            >
              Apply summary
            </button>
          </div>
        </>
      ) : (
        <>
          {job?.mode === 'summary' && job.error && <p role="alert">{job.error}</p>}
          <p>
            Only the selected dialogue goes to the model. Review the result before changing this branch.
          </p>
          <div className="budget">
            ~{input.toLocaleString()} input tokens ·{' '}
            {reserve ? reserve.toLocaleString() + ' reserved' : 'Auto reply limit'}
          </div>
          {!model ? (
            <p>Choose a model in the chat menu.</p>
          ) : over ? (
            <>
              <p role="alert">
                {plan?.reason === 'too_many_chunks'
                  ? `The selected dialogue needs more than ${plan.maxChunks} summary chunks. Increase context or switch to a larger-context model.`
                  : reserve
                    ? 'The full selection and reply won’t fit. Increase context or lower the reply limit.'
                    : 'The full selection won’t fit in this context window. Increase context before trying again.'}
              </p>
              <button onClick={limits}>Adjust limits</button>
            </>
          ) : (
            <>
              {plan?.chunked && (
                <p>
                  Will summarize in {plan.chunks.length} sequential chunks to fit this context window.
                </p>
              )}
              <button
                className="primary"
                disabled={pending}
                onClick={() => change('generate', { mode: 'summary', profile: requestProfile })}
              >
                Generate preview
              </button>
            </>
          )}
        </>
      )}
      <details className="promptMessage" onToggle={(e) => expand(e.currentTarget.open)}>
        <summary>
          <span>Source messages · {summaryRange(rows.map((r) => r.number))}</span>
        </summary>
        {expanded &&
          rows.map((row) => (
            <div key={row.id} className="recapText">
              <small>
                #{row.number} · {row.role}
              </small>
              {row.text}
            </div>
          ))}
      </details>
    </div>
  );
}
