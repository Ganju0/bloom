import { withChatFiles } from '../server/chat-files.mjs';
import { useChatDraft, type DraftSource } from './drafts';
import { useEffect, useState } from 'react';
import { snapshotWorkspace } from './live-frame';
import { api, branch, type InstalledApp, type Thread, type Room, type Tuning, type profile } from './api';
import { parseLogitBias, samplerOrder, templateValues } from '../server/providers.mjs';
import { completionBody } from '../server/inference.mjs';
import { extractCanvasHtml } from '../server/canvas-html.mjs';
import { notesGrant, fileGrant, pausedBuiltins, workspaceTools } from '../server/app-tools.mjs';
import { draftPrompt, providerMessages, promptTools } from '../server/prompt.mjs';
import { Btn } from './ui';

export type Preview = {
  supported?: string[];
  room: Room;
  thread: Thread;
  installedApps?: InstalledApp[];
  drafts: DraftSource;
  requestProfile: ReturnType<typeof profile> & { pre: string; post: string };
};
type PreviewWorkspace = {data: object; proactive: boolean; frames: {actions: string[]}[]};

export function RequestPreview({ preview, params }: { preview: Preview; params: object }) {
  const { thread, room, requestProfile } = preview;
  const draft = useChatDraft(preview.drafts, thread.chat.id, thread.chat.leaf);
  const [include, show] = useState(false);
  const [copied, mark] = useState('');
  const [failed, fail] = useState(false);
  const message = withChatFiles(draft?.text ?? '', draft?.files);
  const ready = Boolean(message.trim() || draft?.image);
  const [checked, setChecked] = useState<{workspace: PreviewWorkspace | null} | {error:string}>();
  const {id, room:roomId, leaf} = thread.chat;
  const {connection, model} = requestProfile;
  useEffect(() => {
    if (!include || !ready) {
      setChecked(undefined);
      return;
    }
    const controller = new AbortController();
    const {signal} = controller;
    const workspace = snapshotWorkspace({id, room:roomId, leaf});
    if (!workspace) {
      setChecked({workspace:null});
      return;
    }
    // Ask only for the filtered workspace. Typing, image contents and the
    // current sampler settings stay in the browser until Send.
    api<{workspace: PreviewWorkspace | null}>('inspect', {
      chat:id, leaf, workspace, workspaceOnly:true, profile:{connection, model},
    }, signal).then(result => {
      if (!signal.aborted) setChecked('workspace' in result ? result : {error:'Update Bloom to preview the workspace.'});
    }, () => {
      if (!signal.aborted) setChecked({error:'Could not check the workspace. Turn Include messages off and on to retry.'});
    });
    return () => controller.abort();
  }, [include, ready, id, roomId, leaf, connection, model]);
  const showingMessages = include && ready;
  const verified = checked && 'workspace' in checked;
  const workspace = showingMessages && verified ? checked.workspace : null;
  const pathTurns = branch(thread);
  const hasBranchCanvas = pathTurns.some((t) => t.role === 'assistant' && Boolean(extractCanvasHtml(t.content)));
  const grants = room.group
    ? { memory: null, comfy: null, notes: null, character: null, view: null, files: null, desktop: null, values: null, pi: null, canvas: { present:false }, tools: null }
    : promptTools(
        room.memory,
        room.comfy?.active ? room.comfy : null,
        preview.supported,
        notesGrant(room.noteGrants, thread.chat.id),
        room.characterGrant,
        thread.liveView,
        pausedBuiltins(preview.installedApps),
        fileGrant(room.fileGrants, thread.chat.id),
        { enabled: true },
        thread.displayValues,
        room,
        hasBranchCanvas ? { enabled: true } : null,
      );
  const report =
    showingMessages && verified
      ? draftPrompt(
          room.card,
          thread.chat,
          pathTurns,
          requestProfile,
          message,
          !!draft?.image,
          grants.memory,
          grants.comfy,
          grants.notes,
          grants.character,
          grants.view,
          grants.files,
          null,
          grants.desktop,
          grants.values,
          grants.pi,
          { ...grants.canvas, workspace },
        )
      : null;
  const messages = report ? providerMessages(report, undefined) : undefined;
  const tools = workspace ? [...(grants.tools || []), ...workspaceTools(workspace)] : grants.tools;
  const body = showingMessages && !verified ? '' : JSON.stringify(completionBody(requestProfile.model, params, messages, false, tools), null, 2);
  return (
    <div className="stack requestPreview">
      <div className="row">
        <strong>Chat request</strong>
        <i />
        <button
          className="primary"
          disabled={!body}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(body);
              mark(body);
              fail(false);
            } catch {
              fail(true);
            }
          }}
        >
          {copied && copied === body ? 'Copied' : 'Copy JSON'}
        </button>
      </div>
      <small>POST · /chat/completions</small>
      <label className="row">
        <input
          type="checkbox"
          disabled={!ready}
          checked={include && ready}
          onChange={(e) => {
            setChecked(undefined);
            show(e.target.checked);
            mark('');
          }}
        />
        Include messages
      </label>
      {showingMessages && !checked && <small role="status">Checking the workspace…</small>}
      {showingMessages && checked && 'error' in checked && <small role="alert">{checked.error}</small>}
      {workspace && <small>Includes the workspace at preview time. Open apps can change before you send.</small>}
      {!ready && <small>Write a draft in chat to include messages.</small>}
      {report &&
        (report.reserve ? report.input + report.reserve > report.context : report.input >= report.context) && (
        <small role="alert">
          Over the context limit. Adjust the reply or context size before sending.
        </small>
      )}
      {report?.messages.some((m: { image?: string }) => m.image) && (
        <small>Image bytes are omitted.</small>
      )}
      {failed && <small role="status">Select the JSON below to copy it manually.</small>}
      {body && <pre tabIndex={0} aria-label="Chat request JSON">{body}</pre>}
    </div>
  );
}

export function Strings({
  label,
  values,
  change,
  limit = 4,
}: {
  label: string;
  values: string[];
  change: (values: string[]) => void;
  limit?: number;
}) {
  const [text, edit] = useState('');
  const value = text.replaceAll('\\n', '\n');
  return (
    <div className="stack compact">
      <strong>{label}</strong>
      {values.map((s, i) => (
        <div key={s} className="row stringItem">
          <code>{JSON.stringify(s)}</code>
          <i />
          <Btn
            icon="X"
            label={'Remove ' + label + ' ' + (i + 1)}
            run={() => change(values.filter((v) => v !== s))}
          />
        </div>
      ))}
      {values.length < limit && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (value && !values.includes(value)) {
              change([...values, value]);
              edit('');
            }
          }}
        >
          <input
            aria-label={label}
            maxLength={limit === 16 ? 100 : 512}
            placeholder={limit === 16 ? 'Provider slug' : 'Use \\n for a line break'}
            value={text}
            onChange={(e) => edit(e.target.value)}
          />
          <button disabled={!value || values.includes(value)}>Add</button>
        </form>
      )}
    </div>
  );
}

export function Order({ values, change }: { values: string[]; change: (v: string[]) => void }) {
  function move(i: number, j: number) {
    if (i === j || j < 0 || j >= values.length) return;
    const next = values.slice();
    next.splice(j, 0, ...next.splice(i, 1));
    change(next);
  }
  return (
    <div className="stack compact">
      <div className="row">
        <strong>Sampler order</strong>
        <i />
        <button onClick={() => change(values.length ? [] : [...samplerOrder])}>
          {values.length ? 'Use server order' : 'Set order'}
        </button>
      </div>
      {!!values.length && (
        <div className="group">
          {values.map((key, i) => (
            <div className="row orderRow" data-position={i} key={key}>
              <span
                className="grip"
                aria-hidden="true"
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const row = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>('.orderRow');
                  if (row && row.parentElement === e.currentTarget.parentElement?.parentElement)
                    move(i, Number(row.dataset.position));
                }}
              >
                ☰
              </span>
              <code>{key}</code>
              <i />
              <button disabled={!i} aria-label={'Move ' + key + ' up'} onClick={() => move(i, i - 1)}>
                ↑
              </button>
              <button
                disabled={i === values.length - 1}
                aria-label={'Move ' + key + ' down'}
                onClick={() => move(i, i + 1)}
              >
                ↓
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Templates({
  tune,
  save,
  file,
  variables,
}: {
  tune: Tuning;
  save: (t: Tuning) => void;
  file: boolean;
  variables: boolean;
}) {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [error, report] = useState('');
  const vars = tune.template_values;
  const name = key.trim();
  const valid = Object.hasOwn(templateValues({ [name]: value }), name);
  return (
    <>
      {file && (
        <>
          <label>
            Import Jinja template
            <input
              type="file"
              accept=".jinja,.jinja2,.j2,.txt"
              onChange={async (e) => {
                const input = e.currentTarget;
                const selected = input.files?.[0];
                if (!selected) return;
                if (selected.size > 65536) {
                  input.value = '';
                  report('Choose a template up to 64 KB.');
                  return;
                }
                try {
                  const text = await selected.text();
                  if (!input.isConnected || input.files?.[0] !== selected) return;
                  save({ ...tune, chat_template: text });
                  report('');
                } catch {
                  report('Could not read that file.');
                }
              }}
            />
          </label>
          {error && <small role="alert">{error}</small>}
          <label>
            Chat template
            <textarea
              rows={6}
              maxLength={65536}
              placeholder="Use model template"
              spellCheck={false}
              value={tune.chat_template}
              onChange={(e) => save({ ...tune, chat_template: e.target.value })}
            />
          </label>
        </>
      )}
      {variables && (
        <div className="stack compact">
          <strong>Template variables</strong>
          {Object.entries(vars).map(([k, v]) => (
            <div className="row stringItem" key={k}>
              <code>
                {k} = {JSON.stringify(v)}
              </code>
              <i />
              <Btn
                label={'Remove ' + k}
                icon="X"
                run={() => {
                  const next = { ...vars };
                  delete next[k];
                  save({ ...tune, template_values: next });
                }}
              />
            </div>
          ))}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid || !value) return;
              let parsed: string | boolean | number = value;
              try {
                const scalar = JSON.parse(value);
                if (
                  typeof scalar === 'boolean' ||
                  typeof scalar === 'number' ||
                  typeof scalar === 'string'
                )
                  parsed = scalar;
              } catch {}
              save({ ...tune, template_values: { ...vars, [name]: parsed } });
              setKey('');
              setValue('');
            }}
          >
            <input
              aria-label="Variable name"
              placeholder="Name"
              maxLength={64}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <input
              aria-label="Variable value"
              placeholder="Value"
              maxLength={2048}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <button
              disabled={
                !valid || !value || (!Object.hasOwn(vars, name) && Object.keys(vars).length >= 32)
              }
            >
              {Object.hasOwn(vars, name) ? 'Update' : 'Add'}
            </button>
          </form>
          {name && !valid && (
            <small role="status">Use an unreserved name starting with a letter.</small>
          )}
        </div>
      )}
    </>
  );
}

export function LogitBias({
  values,
  change,
}: {
  values: Record<string, number>;
  change: (values: Record<string, number>) => void;
}) {
  const [tokenId, setTokenId] = useState('');
  const [bias, setBias] = useState('');
  const clean = parseLogitBias(values);
  const id = tokenId.trim();
  const num = bias.trim() === '' ? NaN : Number(bias);
  const validId = /^\d{1,10}$/.test(id);
  const validBias = Number.isFinite(num) && num >= -100 && num <= 100;
  const entries = Object.entries(clean);
  return (
    <div className="stack compact">
      <strong>Logit bias</strong>
      <small>Token ID (integer) and bias (-100 to 100).</small>
      {entries.map(([k, v]) => (
        <div key={k} className="row stringItem">
          <code>
            {k}: {v}
          </code>
          <i />
          <Btn
            icon="X"
            label={'Remove token bias ' + k}
            run={() => {
              const next = { ...clean };
              delete next[k];
              change(next);
            }}
          />
        </div>
      ))}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validId || !validBias) return;
          if (!Object.hasOwn(clean, id) && entries.length >= 64) return;
          change({ ...clean, [id]: num });
          setTokenId('');
          setBias('');
        }}
      >
        <input
          aria-label="Token ID"
          placeholder="Token ID"
          inputMode="numeric"
          maxLength={10}
          value={tokenId}
          onChange={(e) => setTokenId(e.target.value)}
        />
        <input
          aria-label="Token bias"
          placeholder="-100 to 100"
          type="number"
          min={-100}
          max={100}
          step="any"
          value={bias}
          onChange={(e) => setBias(e.target.value)}
        />
        <button
          disabled={
            !validId || !validBias || (!Object.hasOwn(clean, id) && entries.length >= 64)
          }
        >
          {Object.hasOwn(clean, id) ? 'Update' : 'Add'}
        </button>
      </form>
      {(id && !validId) || (bias.trim() !== '' && !validBias) ? (
        <small role="status">Enter an integer token ID and a bias between -100 and 100.</small>
      ) : null}
    </div>
  );
}
