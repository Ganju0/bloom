import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Connection, type ModelChoice, type VaultLauncher } from './api';
import { useEscapeLayer } from './ui';

type EditValidation = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  scriptCount: number;
  prevLines: number;
  nextLines: number;
  prevBytes: number;
  nextBytes: number;
  deltaBytes: number;
  droppedHooks: string[];
};

type EditStatus = {
  status: 'idle' | 'queued' | 'running' | 'done' | 'cancelled' | 'failed';
  editId?: string;
  step?: string;
  changedFiles?: string[];
  mode?: 'edit' | 'repair';
  errorContext?: string;
  validation?: EditValidation | null;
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
  issue?: string;
  choices: ModelChoice[];
  preferred?: string;
  connections: Connection[];
  close: () => void;
  sync: () => Promise<unknown>;
};

export function EditPanel({ app, issue, choices, preferred, connections, close, sync }: Props) {
  const initialModel = choices.find((c) => c.id === preferred) || choices[0];
  const [selected, choose] = useState(initialModel);
  const [endpoint, setEndpoint] = useState(() => connections.find((c) => c.id === initialModel?.connectionId)?.url);
  const [mode, setMode] = useState<'edit' | 'repair'>(issue ? 'repair' : 'edit');
  const [instruction, setInstruction] = useState(issue ? 'Fix the reported script failure. Preserve the current interface, controls and saved progress.' : '');
  const [errorContext, setErrorContext] = useState(issue ? 'The running app reported a ' + issue + ' failure.' : '');
  const [job, setJob] = useState<EditStatus>({ status: 'idle' });
  const [showPreview, setShowPreview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const [check, setCheck] = useState<'loading' | 'failed' | 'ready'>('loading');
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

  const repair = job.mode === 'repair';
  const preview = job.status === 'done' && !!job.validation?.valid && (repair || showPreview);
  const canApply = !!job.editId && job.validation?.valid && check !== 'failed' && (!preview || check === 'ready');

  useLayoutEffect(() => {
    if (!preview) return;
    setCheck('loading');
    const timer = window.setTimeout(() => setCheck('failed'), 8000);
    function message(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return;
      if (event.data?.type === 'bloom:canvas-issue') setCheck('failed');
      if (event.data?.type === 'bloom:preview-ready') {
        window.clearTimeout(timer);
        setCheck(previous => previous === 'failed' ? previous : 'ready');
      }
    }
    window.addEventListener('message', message);
    return () => {
      window.removeEventListener('message', message);
      window.clearTimeout(timer);
    };
  }, [preview, job.editId]);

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
        if (next.mode && (next.status === 'done' || (next.instruction && !instruction))) {
          setMode(next.mode);
          setInstruction(next.instruction || '');
          setErrorContext(next.errorContext || '');
        }
        if (next.status === 'queued' || next.status === 'running') {
          timer = window.setTimeout(poll, 450);
        }
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 1500);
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
    setCheck('loading');
    try {
      const started = await api<EditStatus>('vaultEditRun', {
        ...scope,
        mode,
        errorContext: mode === 'repair' ? errorContext.trim() : '',
        instruction: instruction.trim(),
        url,
        connection: selected.connectionId,
        model: selected.baseModel,
        provider: selected.provider,
        preset: selected.custom?.id,
        updated: selected.custom?.updated,
      });
      if (!alive.current) return;
      setJob({ ...started, mode, instruction: instruction.trim() });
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
      await api('vaultEditStop', { ...scope, editId: job.editId });
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not stop edit.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  async function applyEdit() {
    if (pending || job.status !== 'done' || !canApply) return;
    setPending(true);
    setError('');
    try {
      await api('vaultEditApply', { ...scope, editId: job.editId });
      if (alive.current) close();
      await sync();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Could not apply update.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  async function discardEdit() {
    setShowPreview(false);
    setError('');
    await api('vaultEditClear', { ...scope, editId: job.editId }).catch(() => {});
    if (alive.current) setJob({ status: 'idle' });
  }

  return (
    <section aria-label="Edit app" className="vaultChat taskPanel vaultEditPanel">
      <div className="row">
        <button type="button" onClick={close}>
          {busy ? 'Back to app' : 'Cancel'}
        </button>
        <strong>
          {mode === 'repair' ? 'Repair' : 'Edit'} {app.title} · v{app.version}
        </strong>
      </div>

      {busy ? (
        <>
          <div role="status">
            {job.status === 'queued'
              ? 'Waiting for model…'
              : job.step === 'webapp_patch_file' ? 'Patching a copy…'
              : job.step ? 'Reading app files…' : 'Preparing changes…'}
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
            {!job.validation?.valid ? 'This change needs revision.'
              : check === 'failed' ? 'The preview failed. Revise the request and try again.'
              : preview && check === 'loading' ? 'Checking the preview…'
              : preview ? 'No startup error detected. Try the controls before applying.'
              : 'Review the change before applying.'}
          </div>
          <small>Changed {job.changedFiles?.join(', ')}</small>
          <div id="vaultEditValidation" className="stack compact">
            {job.validation?.errors.map((err, idx) => <small key={idx} role="alert">{err}</small>)}
            {job.validation?.warnings.map((warn, idx) => <small key={idx}>{warn}</small>)}
          </div>
          {preview && (
            <iframe
              ref={frame}
              className="vaultEditPreview"
              title={'Preview ' + app.title}
              sandbox="allow-scripts"
              src={'/vault-edit-preview?' + new URLSearchParams({
                id: app.id, room: app.room, v: String(app.version), edit: job.editId!,
              })}
            />
          )}
          <div className="row appActions">
            {!repair && job.validation?.valid && (
              <button type="button" onClick={() => setShowPreview(v => !v)}>
                {showPreview ? 'Hide preview' : 'Preview'}
              </button>
            )}
            <button type="button" disabled={pending} onClick={() => void discardEdit()}>
              Revise
            </button>
            <i />
            <button
              type="button"
              className="primary"
              disabled={pending || !canApply}
              aria-describedby={job?.validation?.valid === false ? 'vaultEditValidation' : undefined}
              title={job?.validation?.valid === false ? 'Fix reported validation errors before applying' : undefined}
              onClick={() => void applyEdit()}
            >
              {pending ? 'Applying…' : `Apply v${app.version + 1}`}
            </button>
          </div>
          <small>The preview starts fresh. Applying keeps your save. Restore earlier code in Versions.</small>
        </>
      ) : (
        <>
          <div className="row" role="group" aria-label="Job mode">
            <button
              type="button"
              className={mode === 'edit' ? 'primary' : ''}
              aria-pressed={mode === 'edit'}
              disabled={pending}
              onClick={() => setMode('edit')}
            >
              Edit
            </button>
            <button
              type="button"
              className={mode === 'repair' ? 'primary' : ''}
              aria-pressed={mode === 'repair'}
              disabled={pending}
              onClick={() => setMode('repair')}
            >
              Repair
            </button>
          </div>
          <small>
            {mode === 'repair'
              ? 'The model gets this app’s code and your report. Test a copy before applying.'
              : "The model edits a copy of this app’s code outside your chat."}
          </small>
          {mode === 'repair' && (
            <label className="stack compact">
              <small>What went wrong (optional)</small>
              <textarea
                rows={2}
                value={errorContext}
                maxLength={4000}
                placeholder="Paste console error, stack trace, or what fails when clicked…"
                onChange={(e) => setErrorContext(e.target.value)}
              />
            </label>
          )}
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
                  {pending ? 'Starting…' : mode === 'repair' ? 'Test repair' : 'Generate edit'}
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
