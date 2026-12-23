import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Connection, type ModelChoice, type VaultLauncher } from './api';
import { useEscapeLayer } from './ui';

type EditStatus = {
  status: 'idle' | 'queued' | 'running' | 'done' | 'cancelled' | 'failed';
  chars?: number;
  label?: string;
  instruction?: string;
  title?: string;
  html?: string;
  error?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  version?: number;
};

type Props = {
  app: VaultLauncher;
  choices: ModelChoice[];
  preferred?: string;
  connections: Connection[];
  close: () => void;
  sync: () => Promise<unknown>;
};

export function EditPanel({ app, choices, preferred, connections, close, sync }: Props) {
  const initialModel = choices.find((c) => c.id === preferred) || choices[0];
  const [selected, choose] = useState(initialModel);
  const [endpoint, setEndpoint] = useState(() => connections.find((c) => c.id === initialModel?.connectionId)?.url);
  const [instruction, setInstruction] = useState('');
  const [job, setJob] = useState<EditStatus>({ status: 'idle' });
  const [showPreview, setShowPreview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);

  const scope = { appId: app.id, room: app.room, version: app.version };
  const current = choices.find((c) => c.id === selected?.id);
  const url = connections.find((c) => c.id === selected?.connectionId)?.url;
  const stale =
    !selected ||
    !url ||
    url !== endpoint ||
    !current ||
    current.custom?.updated !== selected.custom?.updated ||
    current.provider !== selected.provider ||
    current.server !== selected.server;
  const busy = job.status === 'queued' || job.status === 'running';

  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEscapeLayer(close);

  useEffect(() => {
    let timer = 0;
    let cancelled = false;
    async function poll() {
      try {
        const next = await api<EditStatus>('vaultEditStatus', scope);
        if (cancelled || !alive.current) return;
        setJob(next);
        if (next.instruction && !instruction) setInstruction(next.instruction);
        if (next.status === 'queued' || next.status === 'running') {
          timer = window.setTimeout(poll, 450);
        }
      } catch {
        // Keep current status on transient poll failure
      }
    }
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [app.id, app.room, app.version, job.status === 'queued' || job.status === 'running']);

  async function runEdit() {
    if (pending || busy || stale || !instruction.trim()) return;
    setPending(true);
    setError('');
    setShowPreview(false);
    try {
      const started = await api<{ status: EditStatus['status']; label: string }>('vaultEditRun', {
        ...scope,
        instruction: instruction.trim(),
        url,
        connection: selected.connectionId,
        model: selected.baseModel,
        provider: selected.provider,
        preset: selected.custom?.id,
        updated: selected.custom?.updated,
      });
      if (!alive.current) return;
      setJob({ status: started.status, label: started.label, chars: 0, instruction: instruction.trim() });
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not start app edit.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  async function stopEdit() {
    if (pending) return;
    setPending(true);
    try {
      await api('vaultEditStop', scope);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not stop edit.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  async function applyEdit() {
    if (pending || job.status !== 'done' || !job.html) return;
    setPending(true);
    setError('');
    try {
      await api('vaultSaveApp', {
        room: app.room,
        appId: app.id,
        title: job.title || app.title,
        html: job.html,
        note: (job.instruction || instruction).trim().slice(0, 140),
        expectedVersion: app.version,
      });
      await api('vaultEditClear', scope).catch(() => {});
      await sync();
      if (alive.current) close();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not apply update.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  async function discardEdit() {
    setShowPreview(false);
    setError('');
    await api('vaultEditClear', scope).catch(() => {});
    if (alive.current) setJob({ status: 'idle' });
  }

  return (
    <section aria-label="Edit app" className="vaultChat taskPanel vaultEditPanel">
      <div className="row">
        <button type="button" onClick={close}>
          {busy ? 'Back to app' : 'Cancel'}
        </button>
        <strong>
          Edit {app.title} (v{app.version})
        </strong>
      </div>

      {busy ? (
        <>
          <div role="status">
            {job.status === 'queued'
              ? 'Waiting for model…'
              : `Writing updated HTML… ${(job.chars || 0).toLocaleString()} chars`}
          </div>
          {job.label && <small>{job.label}</small>}
          <div className="row">
            <small>Runs outside your chat history. Leaving keeps it running.</small>
            <i />
            <button type="button" disabled={pending} onClick={() => void stopEdit()}>
              Stop
            </button>
          </div>
        </>
      ) : job.status === 'done' && job.html ? (
        <>
          <div role="status">
            Ready to apply as v{app.version + 1} · {Math.round(job.html.length / 1024)} KB
            {job.outputTokens ? ` · ${job.outputTokens} out tokens` : ''}
          </div>
          {showPreview && (
            <iframe
              className="vaultEditPreview"
              title={'Preview ' + app.title}
              sandbox="allow-scripts"
              src={
                '/vault-edit-preview?id=' +
                encodeURIComponent(app.id) +
                '&room=' +
                encodeURIComponent(app.room) +
                '&v=' +
                app.version
              }
            />
          )}
          <div className="row appActions">
            <button type="button" onClick={() => setShowPreview((v) => !v)}>
              {showPreview ? 'Hide preview' : 'Preview'}
            </button>
            <button type="button" disabled={pending} onClick={() => void discardEdit()}>
              Revise
            </button>
            <i />
            <button
              type="button"
              className="primary"
              disabled={pending}
              onClick={() => void applyEdit()}
            >
              {pending ? 'Applying…' : `Apply v${app.version + 1}`}
            </button>
          </div>
          <small>Previous versions stay saved in ☰ → Versions for instant rollback.</small>
        </>
      ) : (
        <>
          <small>
            Edits this app&apos;s HTML outside your chat history. Your saved state and chat messages stay untouched.
          </small>
          <textarea
            aria-label="Edit instruction"
            placeholder="Describe what to change (e.g. make the text box shorter, resume from last saved line on reopen…)"
            rows={3}
            maxLength={8000}
            disabled={pending}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          {!choices.length ? (
            <div>Add a connection in Models to edit apps.</div>
          ) : (
            <>
              <select
                aria-label="Edit model"
                value={stale ? '' : selected.id}
                disabled={pending}
                onChange={(e) => {
                  const next = choices.find((c) => c.id === e.target.value)!;
                  choose(next);
                  setEndpoint(connections.find((c) => c.id === next.connectionId)?.url);
                }}
              >
                {stale && (
                  <option value="" disabled>
                    Choose an available model
                  </option>
                )}
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.server}
                  </option>
                ))}
              </select>
              <div className="row">
                <small>{job.status === 'cancelled' ? 'Cancelled.' : ''}</small>
                <i />
                <button
                  type="button"
                  className="primary"
                  disabled={pending || stale || !instruction.trim()}
                  onClick={() => void runEdit()}
                >
                  {pending ? 'Starting…' : 'Generate edit'}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {(error || job.error) && <div role="alert">{error || job.error}</div>}
    </section>
  );
}
