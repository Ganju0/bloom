import { snapshotWorkspace } from './live-frame';
import { useEffect, useMemo, useState } from 'react';
import { ContextEditor } from './context-editor';
import {
  api,
  thinkingLevelLabel,
  type Action,
  type AppCall,
  type ComfyCall,
  type InstalledApp,
  type MemoryCall,
  type Thread,
  type Chat,
  type Room,
  type Run,
} from './api';
import { RunInfo, RunPage } from './history';
import { MemoryPanel } from './memory';
import { ConsistencyPanel } from './consistency';
import { Btn } from './ui';
import './inspector.css';

export type PromptProfile = {
  connection?: string;
  provider?: string;
  model: string;
  autoContext?: boolean;
  params?: Record<string, unknown>;
  preset?: string;
  updated?: number;
  context: number;
  contextSource?: string;
  reserve: number;
  pre: string;
  system: string;
  authorNote?: string;
  post: string;
};
export type Prompt = {
  mode: string;
  reasoningEffort?: string;
  model: string;
  context: number;
  contextSource?: string;
  reserve: number;
  input: number;
  toolTokens?: number;
  historyCalls?: number;
  historyTokens?: number;
  omissions: string[];
  speaker?: { id: string; name: string };
  speakerModelFallback?: boolean;
  rolls?: { expr: string; rolls: number[]; modifier: number; total: number }[];
  viewEnabled?:boolean;
  desktopEnabled?:boolean;
  characterEnabled?:boolean;
  notesEnabled?: boolean;
  voiceCueActive?: boolean;
  dialogueBudget?: number | null;
  dialogueTokens?: number;
  appCalls?: AppCall[];
  extensionEffects?: import('./api').ExtensionEffect[];
  contextRules?: {
    matched: { id: string; name: string; role: string; depth: number; reason: string }[];
    skipped: { id: string; name: string; reason: string }[];
  };
  memoryEnabled?: boolean;
  memoryCalls?: MemoryCall[];
  comfyEnabled?: boolean;
  comfyCalls?: ComfyCall[];
  messages: {
    role: string;
    tokens: number;
    image?: string;
    turn?: string;
    changed?: boolean;
    parts: { source: string; text: string }[];
  }[];
};
export type Inspection = Prompt | { unavailable: true } | { error: string };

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
      {run.settings ? <RunInfo run={run} /> : <RunPage chat={chat.id} rows={[run]} />}
      {run.archived && !run.settings?.comparison ? (
        <small>Original prompt unavailable in a restored copy.</small>
      ) : (
        <PromptInspector key={chat.leaf + run.id} chat={chat} job={run.id} />
      )}
    </>
  );
}

export function PromptInspector({
  summaryActions,
  chat,
  thread,
  act,
  job,
  room,
  card,
  profile,
  text,
  image,
  installedApps,
  speakerId,
}: {
  chat: Chat;
  summaryActions?: React.ReactNode;
  thread?: Thread;
  act?: Action;
  job?: string;
  room?: Room;
  card?: Room['card'];
  profile?: PromptProfile;
  text?: string;
  image?: boolean;
  installedApps?: InstalledApp[];
  speakerId?: string;
}) {
  const [result, setResult] = useState<Inspection>();
  const [attempt, retry] = useState(0);
  const [editing, edit] = useState<string>();
  const [showMemory, setShowMemory] = useState(false);
  const [showConsistency, setShowConsistency] = useState(false);
  const { id, leaf } = chat;
  // Full thread reads replace chat, including context edits and completed continuations.
  // Streaming checkpoints retain it. Historical inputs belong to the original job.
  const previewChat = job ? undefined : chat;
  // A state refresh can replace the card object without changing any of its fields.
  const cardContent = useMemo(() => card && JSON.stringify(card), [card]);
  const memoryKey = useMemo(() => room?.memory && JSON.stringify(room.memory), [room?.memory]);
  const accessKey = JSON.stringify([room?.noteGrants,room?.characterGrant,thread?.liveView?.revision,installedApps?.map(a=>[a.id,a.paused])]);
  const { connection, model, context, contextSource, reserve, pre, system, post, params } = profile || {};
  const paramsKey = useMemo(() => params && JSON.stringify(params), [params]);
  useEffect(() => {
    let active = true;
    setResult(undefined);
    const input = job
      ? { chat: id, leaf, job }
      : {
          chat: id,
          leaf,
          workspace: snapshotWorkspace(chat),
          text,
          image,
          profile: { connection, model, context, contextSource, reserve, pre, system, post, params },
          ...(speakerId ? { speakerId } : {}),
        };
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
    memoryKey,
    accessKey,
    room?.comfy?.active,
    room?.comfy?.enabled,
    room?.comfy?.confirm,
    room?.comfy?.horde,
    room?.comfy?.comfyReady,
    connection,
    text,
    image,
    model,
    context,
    contextSource,
    paramsKey,
    reserve,
    pre,
    system,
    post,
    speakerId,
    attempt,
  ]);

  if (!job && showConsistency && thread && act && profile)
    return (
      <ConsistencyPanel
        thread={thread}
        act={act}
        room={room}
        initialMemberId={speakerId}
        profile={profile}
        draft={{ text, image }}
        back={() => setShowConsistency(false)}
        preview={(res) => <PromptView result={res} title="Proposed prompt" proposed />}
      />
    );
  if (!job && showMemory && room && act)
    return (
      <div className="stack">
        <div className="row">
          <Btn icon="ArrowLeft" label="Back to prompt" run={() => setShowMemory(false)} />
          <strong>Memory · {room.card.name}</strong>
        </div>
        <MemoryPanel key={room.id} room={room} act={act} />
      </div>
    );
  if (!job && thread && act && profile && editing !== undefined)
    return (
      <ContextEditor
        thread={thread}
        act={act}
        initial={editing}
        draft={{ text, image, profile }}
        close={() => edit(undefined)}
        preview={(result) => <PromptView result={result} title="Proposed context" proposed />}
      />
    );
  if (!result) return <p role="status">Loading prompt…</p>;
  if ('error' in result)
    return (
      <div className="stack">
        <p role="alert">{result.error}</p>
        <button onClick={() => retry(attempt + 1)}>Try again</button>
      </div>
    );
  if ('unavailable' in result)
    return <p>Original prompt unavailable. Older tests and ordinary chat prompts may have expired.</p>;

  const baseTitle = job ? 'Sent prompt' : result.mode === 'context' ? 'Current context' : 'Draft preview';
  const title = result.speaker?.name ? `${baseTitle} · ${result.speaker.name}` : baseTitle;
  return (
    <PromptView
      result={result}
      sent={!!job}
      title={title}
      edit={!job && thread && act && profile ? edit : undefined}
      openMemory={!job && room && act ? () => setShowMemory(true) : undefined}
      memoryLabel={room?.memory?.enabled ? 'Memory · On' : 'Memory · Off'}
      openConsistency={!job && thread && act && profile ? () => setShowConsistency(true) : undefined}
      consistencyLabel={
        (room?.group
          ? room.group.members.some((m) => m.active && thread?.consistencyTrials?.[m.id])
          : !!thread?.consistencyTrial)
          ? 'Voice · Trial'
          : 'Voice & continuity'
      }
      summaryActions={summaryActions}
      changes={Object.keys(chat.edits || {}).length}
    />
  );
}

function PromptView({
  sent,
  summaryActions,
  result,
  title,
  edit,
  openMemory,
  memoryLabel,
  openConsistency,
  consistencyLabel,
  changes,
  proposed,
}: {
  proposed?: boolean;
  summaryActions?: React.ReactNode;
  sent?:boolean;
  result: Prompt;
  title: string;
  edit?: (id: string) => void;
  openMemory?: () => void;
  memoryLabel?: string;
  openConsistency?: () => void;
  consistencyLabel?: string;
  changes?: number;
}) {
  const { input, messages, omissions, mode, memoryCalls, memoryEnabled, comfyCalls } = result;
  const left = result.context - input - result.reserve;
  const over = result.reserve ? left < 0 : left <= 0;
  return (
    <section className="inspection" aria-label={title}>
      <div className="promptHeading">
        <strong>{title}</strong>
        {(edit || proposed) && <small>{result.model || 'No model selected'}</small>}
      </div>
      <div className="budget">
        <small>
          Context window · {result.context.toLocaleString()} tokens
          {result.contextSource && ' · ' + result.contextSource}
        </small>
        {result.reasoningEffort && (
          <div><small>Reasoning effort · {thinkingLevelLabel(result.reasoningEffort)}</small></div>
        )}
        <div className="budgetBar" aria-hidden="true">
          <span style={{ flexGrow: input }} />
          <span style={result.reserve ? { flexGrow: result.reserve } : { display: 'none' }} />
          {left > 0 && <span style={{ flexGrow: left }} />}
        </div>
        <div className="budgetLabels">
          <span>
            Input <strong>~{input.toLocaleString()}</strong>
          </span>
          <span>
            Reply limit <strong>{result.reserve ? result.reserve.toLocaleString() : 'Auto'}</strong>
          </span>
          <span>
            {over ? 'Over limit' : 'Free'} <strong>~{Math.abs(left).toLocaleString()}</strong>
          </span>
        </div>
        <small>Estimates include 6 tokens per message for formatting.{result.toolTokens ? ' Tool definitions add ~' + result.toolTokens.toLocaleString() + ' tokens.' : ''}</small>
        {!!result.historyCalls && <small>
          {result.historyCalls} earlier tool {result.historyCalls === 1 ? 'call and result' : 'calls and results'} ·
          {' ~' + result.historyTokens?.toLocaleString()} tokens included. Tool output stays hidden here.
        </small>}
      </div>
      {edit && (
        <div className="row editContext">
          <button onClick={() => edit('')}>Edit context</button>
          {summaryActions}
          {openMemory && <button onClick={openMemory}>{memoryLabel || 'Memory'}</button>}
          {openConsistency && <button onClick={openConsistency}>{consistencyLabel || 'Voice & continuity'}</button>}
          <small>
            {changes
              ? changes + (changes === 1 ? ' edited message' : ' edited messages')
              : 'This branch only'}
          </small>
        </div>
      )}
      {result.speakerModelFallback && (
        <small>Saved speaker model unavailable — using chat default.</small>
      )}
      {left < 0 && <p role="alert">Increase the context or lower the reply limit before sending.</p>}
      {sent && result.desktopEnabled && !result.appCalls?.some(c=>c.tool==='desktop_update' || c.tool==='desktop_config') &&
        <small>This reply made no desktop update request.</small>}
      {result.viewEnabled && !result.appCalls?.some(c=>c.tool.startsWith('view_')) &&
        <small>Live view enabled. No view tools used.</small>}
      {result.characterEnabled && !result.appCalls?.some(c=>c.tool.startsWith('character_')) &&
        <small>Character proposals enabled. No character tools used.</small>}
      {(result.voiceCueActive || result.dialogueBudget != null) && (
        <small aria-label="Voice reminder and dialogue budget status">
          {[
            result.voiceCueActive ? 'Voice reminder active near generation' : '',
            result.dialogueBudget != null
              ? `Dialogue budget: ${result.dialogueTokens ?? 0} / ${result.dialogueBudget} tokens`
              : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      )}
      {result.notesEnabled && !result.appCalls?.some(c=>c.tool.startsWith('notes_')) &&
        <small>Notes access enabled. No notes retrieved.</small>}
      {!!result.extensionEffects?.length && (
        <div className="stack compact" aria-label="Chat extensions">
          <strong>Chat extensions</strong>
          {result.extensionEffects.map((eff, i) => (
            <small key={i}>
              {eff.name} (v{eff.version} · {eff.scope}) — {eff.reason}
            </small>
          ))}
        </div>
      )}
      {!!result.appCalls?.length && <div className="stack compact">
        <strong>{result.appCalls.some(c=>!c.tool.startsWith('notes_'))?'App activity':'Notes activity'}</strong>
        {result.appCalls.map((call,i)=><small key={i}>{call.tool} · {call.summary || call.status}</small>)}
      </div>}
      {result.contextRules && (result.contextRules.matched.length > 0 || result.contextRules.skipped.length > 0) && (
        <div className="stack compact" aria-label="Conditional context rules">
          <strong>
            Conditional rules · {result.contextRules.matched.length} matched, {result.contextRules.skipped.length} skipped
          </strong>
          {result.contextRules.matched.map((rule) => (
            <small key={'m-' + rule.id}>
              Included · {rule.name} ({rule.role} @ depth {rule.depth}) — {rule.reason}
            </small>
          ))}
          {result.contextRules.skipped.map((rule) => (
            <small key={'s-' + rule.id}>
              Skipped · {rule.name} — {rule.reason}
            </small>
          ))}
        </div>
      )}
      {memoryEnabled && !memoryCalls?.length && (
        <p>Model-directed memory is on · no saved entries are preloaded.</p>
      )}
      {!!memoryCalls?.length && (
        <section className="memoryActivity" aria-label="Memory activity">
          <strong>
            Memory activity · {memoryCalls.length} {memoryCalls.length === 1 ? 'call' : 'calls'}
          </strong>
          {memoryCalls.map((call, i) => (
            <div className="memoryCall" key={i} data-status={call.status}>
              <div className="row">
                <strong>
                  {call.tool === 'memory_search'
                    ? 'Searched “' + (call.query || '') + '”'
                    : call.tool === 'memory_save'
                      ? call.duplicate
                        ? 'Memory already saved'
                        : 'Saved memory'
                      : call.tool === 'memory_update'
                        ? 'Updated memory'
                        : call.tool === 'memory_delete'
                          ? 'Deleted memory'
                          : call.tool}
                </strong>
                {call.status !== 'ok' && <small>{call.status}</small>}
              </div>
              {call.error && <small role="alert">{call.error}</small>}
              {call.content && <div className="promptText">{call.content}</div>}
              {call.tool === 'memory_search' && call.status === 'ok' && (
                <div className="memoryResults">
                  {call.results?.length ? (
                    call.results.map((r) => (
                      <div className="memoryResult" key={r.id}>
                        <div>{r.content}</div>
                        <small>
                          {!r.sourceAvailable
                            ? 'Original chat deleted'
                            : r.sourceTitle
                              ? 'From ' + r.sourceTitle
                              : 'Added manually'}
                        </small>
                      </div>
                    ))
                  ) : (
                    <small>No matching memories.</small>
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {!!comfyCalls?.length && (
        <section className="memoryActivity" aria-label="Media Studio activity">
          <strong>
            Media Studio activity · {comfyCalls.length} {comfyCalls.length === 1 ? 'call' : 'calls'}
          </strong>
          {comfyCalls.map((call, i) => (
            <div className="memoryCall" key={i} data-status={call.status}>
              <div className="row">
                <strong>
                  {call.tool === 'comfy_list_workflows'
                    ? 'Listed workflows'
                    : call.tool === 'comfy_list_models'
                      ? 'Searched models'
                    : call.tool === 'comfy_list_media'
                      ? 'Listed Gallery media'
                    : call.tool === 'comfy_send_to_studio'
                      ? 'Sent to Media Studio · ' + (call.workflow || 'workflow')
                    : call.tool === 'comfy_set_wallpaper'
                      ? 'Updated wallpaper'
                    : call.tool === 'comfy_inspect_workflow'
                      ? 'Inspected ' + (call.workflow || 'workflow')
                      : call.tool === 'comfy_import_workflow'
                        ? 'Imported ' + (call.workflow || 'workflow')
                        : call.tool === 'comfy_configure_ui'
                          ? 'Configured UI · ' + (call.workflow || 'workflow')
                          : call.tool === 'comfy_generate'
                            ? 'Generated · ' + (call.workflow || 'workflow')
                            : call.tool === 'horde_list_models'
                              ? 'Listed AI Horde models'
                              : call.tool === 'horde_list_styles'
                                ? 'Listed AI Horde styles'
                                : call.tool === 'horde_send_to_studio'
                                  ? 'Sent AI Horde draft · ' + (call.workflow || 'AI Horde')
                                  : call.tool === 'horde_generate'
                                    ? 'AI Horde request · ' + (call.workflow || 'AI Horde')
                                    : call.tool}
                </strong>
                {call.summary && <small>{call.summary}</small>}
              </div>
              {call.error && <small role="alert">{call.error}</small>}
              {call.prompt && <div className="promptText">{call.prompt}</div>}
            </div>
          ))}
        </section>
      )}
      {!!result.rolls?.length && (
        <div className="promptWarn" role="status">
          <small>
            Recorded rolls:{' '}
            {result.rolls
              .map(
                (r) =>
                  `${r.expr} = ${r.total} ([${r.rolls.join(', ')}]${
                    r.modifier > 0 ? ' + ' + r.modifier : r.modifier < 0 ? ' - ' + Math.abs(r.modifier) : ''
                  })`,
              )
              .join(' · ')}
          </small>
        </div>
      )}
      {omissions.map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
      {mode === 'continue' && <p>Text continuation · System instructions come first.</p>}
      {messages.map(({ role, parts, tokens, image, turn, changed }, index) => (
        <details
          className="promptMessage"
          key={index}
          data-role={role}
          open={(proposed && changed) || undefined}
        >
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
          {edit && turn && <button onClick={() => edit(turn)}>Edit for model</button>}
        </details>
      ))}
    </section>
  );
}
