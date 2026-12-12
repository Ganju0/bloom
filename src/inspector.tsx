import { useEffect, useMemo, useState } from 'react';
import { api, type Chat, type Room, type Run } from './api';
import { RunInfo } from './history';
import './inspector.css';

export type PromptProfile = {
  model: string;
  context: number;
  reserve: number;
  pre: string;
  system: string;
  post: string;
};
type Prompt = {
  mode: string;
  model: string;
  context: number;
  reserve: number;
  input: number;
  omissions: string[];
  messages: {
    role: string;
    tokens: number;
    image?: string;
    parts: { source: string; text: string }[];
  }[];
};
type Inspection = Prompt | { unavailable: true } | { error: string };

export function GenerationDetails({ chat, runs }: { chat: Chat; runs: Run[] }) {
  const [job, select] = useState(runs[0].id);
  const run = runs.find((r) => r.id === job) || runs[0];
  return (
    <>
      {runs.length > 1 && (
        <label>
          Generation
          <select value={run.id} onChange={(e) => select(e.target.value)}>
            {runs.map((r, i) => (
              <option key={r.id} value={r.id}>
                #{runs.length - i} · {r.mode} · {r.model}
              </option>
            ))}
          </select>
        </label>
      )}
      <RunInfo run={run} />
      <PromptInspector key={chat.leaf + run.id} chat={chat} job={run.id} />
    </>
  );
}

export function PromptInspector({
  chat,
  job,
  card,
  profile,
  text,
  image,
}: {
  chat: Chat;
  job?: string;
  card?: Room['card'];
  profile?: PromptProfile;
  text?: string;
  image?: boolean;
}) {
  const [result, setResult] = useState<Inspection>();
  const [attempt, retry] = useState(0);
  const { id, leaf } = chat;
  // Full thread reads replace chat, including context edits and completed continuations.
  // Streaming checkpoints retain it. Historical inputs belong to the original job.
  const previewChat = job ? undefined : chat;
  // A state refresh can replace the card object without changing any of its fields.
  const cardContent = useMemo(() => card && JSON.stringify(card), [card]);
  const { model, context, reserve, pre, system, post } = profile || {};
  useEffect(() => {
    let active = true;
    setResult(undefined);
    const input = job
      ? { chat: id, leaf, job }
      : { chat: id, leaf, text, image, profile: { model, context, reserve, pre, system, post } };
    api<Inspection>('inspect', input).then(
      (data) => active && setResult(data),
      (e) => active && setResult({ error: e.message }),
    );
    return () => {
      active = false;
    };
  }, [
    id,
    leaf,
    job,
    previewChat,
    cardContent,
    text,
    image,
    model,
    context,
    reserve,
    pre,
    system,
    post,
    attempt,
  ]);

  if (!result) return <p role="status">Loading prompt…</p>;
  if ('error' in result)
    return (
      <div className="stack">
        <p role="alert">{result.error}</p>
        <button onClick={() => retry(attempt + 1)}>Try again</button>
      </div>
    );
  if ('unavailable' in result)
    return <p>Prompt unavailable. Bloom keeps only recent prompts until the server restarts.</p>;

  const { input, messages, omissions, mode } = result;
  const left = result.context - input - result.reserve;
  const title = job ? 'Sent prompt' : mode === 'context' ? 'Current context' : 'Draft preview';
  return (
    <section className="inspection" aria-label={title}>
      <div className="promptHeading">
        <strong>{title}</strong>
        {!job && <small>{result.model || 'No model selected'}</small>}
      </div>
      <div className="budget">
        <small>Context window · {result.context.toLocaleString()} tokens</small>
        <div className="budgetBar" aria-hidden="true">
          <span style={{ flexGrow: input }} />
          <span style={{ flexGrow: result.reserve }} />
          {left > 0 && <span style={{ flexGrow: left }} />}
        </div>
        <div className="budgetLabels">
          <span>
            Input <strong>~{input.toLocaleString()}</strong>
          </span>
          <span>
            Reply limit <strong>{result.reserve.toLocaleString()}</strong>
          </span>
          <span>
            {left < 0 ? 'Over limit' : 'Free'} <strong>~{Math.abs(left).toLocaleString()}</strong>
          </span>
        </div>
        <small>Estimates include 6 tokens per message for formatting.</small>
      </div>
      {left < 0 && (
        <p role="alert">Increase the context or lower the reply limit before sending.</p>
      )}
      {omissions.map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
      {mode === 'continue' && <p>Text continuation · System instructions come first.</p>}
      {messages.map(({ role, parts, tokens, image }, index) => (
        <details className="promptMessage" key={index} data-role={role}>
          <summary>
            <span>
              <strong>{parts.length > 1 ? 'System instructions' : parts[0].source}</strong>
              <small>
                {role} {parts.length > 1 && '· ' + parts.length + ' sources'} {image && '· image'}
              </small>
            </span>
            <small>~{tokens.toLocaleString()} tok</small>
          </summary>
          {parts.map((part, i) => (
            <div key={i} className="promptPart">
              {parts.length > 1 && <strong>{part.source}</strong>}
              <div className="promptText">{part.text}</div>
            </div>
          ))}
          {image && <p>Image included · ~1,024 tokens</p>}
        </details>
      ))}
    </section>
  );
}
