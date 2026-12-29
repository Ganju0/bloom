import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  api,
  type Action,
  type ComfyBinding,
  type ComfyJob,
  savedOutputNotice,
  type ComfyNodeInput,
  type ComfyStudioDraft,
  type ComfyWorkflow,
  type Connection,
  type HordeConfig,
  type HordeModel,
  type HordePreset,
  type HordeStatus,
  type HordeStyle,
  type DiagnosticDisclosure,
  type DiagnosticPreview,
  type DiagnosticState,
  type MediaAsset,
  type StageReaction,
  type Room,
  type StabilityMatrixModel,
  type StabilityMatrixState,
} from './api';
import { Pages, Switch } from './menus';
import { Btn, Icon, Pop } from './ui';
import { isPhoneViewport } from './viewport';
import {
  applyDraftToHordeForm,
  defaultHordeForm,
  HordeCreatePanel,
  HordeModelsTab,
  type HordeFormState,
} from './horde-studio';
import { Reactions } from './stage';
import { modelProvider } from '../server/providers.mjs';
import './media.css';

type DetailedWorkflow = ComfyWorkflow & { nodes: ComfyNodeInput[]; nodeCount: number };

const mediaUrl = (id: string) => '/api/media?id=' + encodeURIComponent(id);
const thumbUrl = (id: string) => '/api/media?id=' + encodeURIComponent(id) + '&thumb=1';

function assetMetadataItems(asset: MediaAsset): [string, string][] {
  const p = (asset.params || {}) as Record<string, unknown>;
  const items: [string, string][] = [];
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const backendRaw = text(p.backend);
  const backendLabel =
    backendRaw === 'horde' || asset.workflowId === 'horde'
      ? 'AI Horde'
      : backendRaw === 'comfy'
        ? 'ComfyUI'
        : backendRaw || (asset.workflowId && Object.keys(p).length ? 'ComfyUI' : '');
  if (backendLabel) items.push(['Backend', backendLabel]);
  const isHordeAsset = backendRaw === 'horde' || asset.workflowId === 'horde';
  // Do not present a ComfyUI/legacy workflow name as a "Model" unless a real model field exists.
  const model = text(p.resolvedModel) || text(p.model) || (isHordeAsset ? text(asset.workflowName) : '');
  if (model) items.push(['Model', model]);
  const seedRaw = p.seed;
  if (
    seedRaw !== undefined &&
    seedRaw !== null &&
    String(seedRaw) !== '' &&
    String(seedRaw) !== '-1' &&
    String(seedRaw).toLowerCase() !== 'random'
  ) {
    items.push(['Seed', String(seedRaw)]);
  }
  const worker = text(p.worker);
  if (worker) items.push(['Worker', worker]);
  const kudos = num(p.kudos);
  if (kudos !== null) items.push(['Kudos', String(Math.round(kudos))]);
  const w = num(p.width);
  const h = num(p.height);
  if (w !== null && h !== null) items.push(['Size', `${w}×${h}`]);
  else if (w !== null) items.push(['Width', String(w)]);
  else if (h !== null) items.push(['Height', String(h)]);
  const steps = num(p.steps);
  if (steps !== null) items.push(['Steps', String(steps)]);
  const sampler = text(p.sampler) || text(p.sampler_name);
  if (sampler) items.push(['Sampler', sampler]);
  const cfg = num(p.cfg);
  if (cfg !== null) items.push(['CFG', String(cfg)]);
  const scheduler = text(p.scheduler);
  if (scheduler) items.push(['Scheduler', scheduler]);
  else if (typeof p.karras === 'boolean') items.push(['Scheduler', p.karras ? 'Karras' : 'Default']);
  const negative = text(p.negative);
  if (negative) items.push(['Negative prompt', negative]);
  const style = text(p.style);
  if (style) items.push(['Style', style]);
  if (Array.isArray(p.loras)) {
    const loras = p.loras
      .map((l) => {
        if (typeof l === 'string') return l;
        if (l && typeof l === 'object' && typeof (l as Record<string, unknown>).name === 'string') {
          const rec = l as Record<string, unknown>;
          return String(rec.name) + (rec.is_version === true ? ' (version)' : '');
        }
        return '';
      })
      .filter(Boolean);
    if (loras.length) items.push(['LoRAs', loras.join(', ')]);
  }
  if (Array.isArray(p.postProcessing)) {
    const post = (p.postProcessing as unknown[]).map((v) => String(v)).filter(Boolean);
    if (post.length) items.push(['Post-processing', post.join(', ')]);
  }
  if (p.censored === true) items.push(['Censored', 'Yes']);
  return items;
}

function findModelMeta(value: unknown, models: StabilityMatrixModel[]) {
  const s = String(value || '').trim();
  if (!s || !models.length) return undefined;
  const norm = s.replaceAll('\\', '/');
  return models.find((m) => m.filename === norm || m.basename === norm || norm.endsWith('/' + m.basename));
}

function ControlField({
  binding,
  value,
  onChange,
  room,
  galleryImages,
  smModels,
  onAddTrigger,
  onUpload,
  uploadError,
}: {
  binding: ComfyBinding;
  value: unknown;
  onChange: (v: unknown) => void;
  room: Room;
  galleryImages: MediaAsset[];
  smModels: StabilityMatrixModel[];
  onAddTrigger: (word: string) => void;
  onUpload: (file: File) => Promise<MediaAsset | undefined>;
  uploadError?: string;
}) {
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (binding.type === 'toggle') {
    return (
      <Switch
        label={binding.label}
        checked={Boolean(value)}
        change={(v) => onChange(v)}
      />
    );
  }

  if (binding.type === 'image') {
    const str = String(value ?? '');
    const assetId = str.startsWith('media:') ? str.slice(6) : '';
    const previewSrc = assetId ? thumbUrl(assetId) : str.startsWith('data:image/') ? str : '';
    return (
      <div className="stack compact mediaSlot">
        <div className="row">
          <strong>{binding.label}</strong>
          <i />
          <input
            hidden
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setUploading(true);
              try {
                const saved = await onUpload(file);
                if (saved) onChange('media:' + saved.id);
              } finally {
                setUploading(false);
              }
            }}
          />
          <Btn
            icon="Upload"
            label={'Upload ' + binding.label}
            disabled={uploading}
            run={() => fileRef.current?.click()}
          >
            {uploading ? 'Uploading…' : 'Upload'}
          </Btn>
          {!!galleryImages.length && (
            <button type="button" onClick={() => setPicking((v) => !v)}>
              {picking ? 'Hide gallery' : 'Gallery'}
            </button>
          )}
          {str && (
            <Btn icon="X" label={'Clear ' + binding.label} run={() => onChange('')} />
          )}
        </div>
        {uploadError && <p role="alert">{uploadError}</p>}
        {previewSrc ? (
          <img className="slotThumb" src={previewSrc} alt={binding.label} />
        ) : (
          <small>{str || 'Using workflow default (' + room.card.name + ')'}</small>
        )}
        {picking && (
          <div className="slotPicker">
            {galleryImages.slice(0, 24).map((img) => (
              <button
                type="button"
                key={img.id}
                className="slotPick"
                aria-pressed={assetId === img.id}
                onClick={() => {
                  onChange('media:' + img.id);
                  setPicking(false);
                }}
              >
                <img src={thumbUrl(img.id)} alt={img.prompt || 'Gallery image'} loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (binding.slot === 'seed') {
    const isRandom = value === -1 || value === '' || value === 'random' || value == null;
    return (
      <div className="stack compact">
        <div className="row mediaSeed">
          <label style={{ flex: 1 }}>
            {binding.label}
            <input
              type="number"
              value={isRandom ? '' : Number(value)}
              placeholder="Random"
              onChange={(e) => onChange(e.target.value === '' ? -1 : Number(e.target.value))}
            />
          </label>
          <button
            type="button"
            aria-pressed={isRandom}
            onClick={() =>
              onChange(isRandom ? Math.floor(Math.random() * 0xffffffffffff) : -1)
            }
          >
            {isRandom ? 'Random' : 'Fixed'}
          </button>
        </div>
      </div>
    );
  }

  if (binding.type === 'textarea') {
    return (
      <label>
        {binding.label}
        <textarea
          rows={binding.slot === 'prompt' ? 4 : 2}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    );
  }

  if (binding.type === 'select' && binding.options?.length) {
    const meta = findModelMeta(value, smModels);
    return (
      <div className="stack compact">
        <label>
          {binding.label}
          <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
            {!binding.options.includes(String(value ?? '')) && value != null && value !== '' && (
              <option value={String(value)}>{String(value)}</option>
            )}
            {binding.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
        {meta && (meta.baseModel || meta.trainedWords.length > 0 || meta.defaultWeight != null) && (
          <div className="modelHint">
            <small>
              {[
                meta.displayName !== meta.basename ? meta.displayName : '',
                meta.baseModel,
                meta.defaultWeight != null ? 'weight ' + meta.defaultWeight : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {!!meta.trainedWords.length && (
              <div className="triggerPills">
                {meta.trainedWords.slice(0, 10).map((word) => (
                  <button
                    type="button"
                    key={word}
                    className="triggerPill"
                    onClick={() => onAddTrigger(word)}
                  >
                    + {word}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (binding.type === 'slider' && typeof binding.min === 'number' && typeof binding.max === 'number') {
    const num = Number(value ?? binding.default ?? binding.min);
    const step = binding.step ?? (binding.max - binding.min <= 10 ? 0.05 : 1);
    return (
      <div className="mediaSlider">
        <span>{binding.label}</span>
        <input
          type="range"
          aria-label={binding.label + ' slider'}
          min={binding.min}
          max={binding.max}
          step={step}
          value={Number.isFinite(num) ? num : binding.min}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <input
          type="number"
          aria-label={binding.label + ' value'}
          min={binding.min}
          max={binding.max}
          step={step}
          value={Number.isFinite(num) ? num : binding.min}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    );
  }

  if (binding.type === 'number') {
    return (
      <label>
        {binding.label}
        <input
          type="number"
          min={binding.min}
          max={binding.max}
          step={binding.step}
          value={value === '' || value == null ? '' : Number(value)}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        />
      </label>
    );
  }

  return (
    <label>
      {binding.label}
      <input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function WorkflowMapper({
  workflowId,
  act,
  close,
}: {
  workflowId: string;
  act: Action;
  close: () => void;
}) {
  const [detail, setDetail] = useState<DetailedWorkflow>();
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [bindings, setBindings] = useState<ComfyBinding[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [nodeFilter, setNodeFilter] = useState('');

  useEffect(() => {
    let active = true;
    api<DetailedWorkflow>('comfy-workflow?id=' + encodeURIComponent(workflowId)).then(
      (wf) => {
        if (!active) return;
        setDetail(wf);
        setName(wf.name);
        setBindings(wf.bindings);
        setDirty(false);
      },
      (e) => active && setError(e instanceof Error ? e.message : 'Could not load workflow.'),
    );
    return () => {
      active = false;
    };
  }, [workflowId]);

  const dialog = (body: ReactNode) => (
    <Pop title="Edit workflow UI" focusOnOpen className="mediaInspector" close={() => {
      if (!saving && (!dirty || confirm('Discard your workflow changes?'))) close();
    }}>{body}</Pop>
  );
  if (error) return dialog(<p role="alert">{error}</p>);
  if (!detail) return dialog(<p role="status">Loading workflow…</p>);

  const mappedTargets = new Set(bindings.map((b) => b.nodeId + ':' + b.input));
  const availableInputs = detail.nodes.filter(
    (n) =>
      !mappedTargets.has(n.nodeId + ':' + n.input) &&
      (!nodeFilter.trim() ||
        (n.nodeTitle + ' ' + n.classType + ' ' + n.input)
          .toLowerCase()
          .includes(nodeFilter.trim().toLowerCase())),
  );

  const patchBinding = (index: number, patch: Partial<ComfyBinding>) => {
    setBindings((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));
    setDirty(true);
  };

  const move = (index: number, delta: number) => {
    const next = index + delta;
    if (next < 0 || next >= bindings.length) return;
    setBindings((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(next, 0, item);
      return copy;
    });
    setDirty(true);
  };

  const addNodeInput = (node: ComfyNodeInput) => {
    const isImage = node.classType === 'LoadImage' && node.input === 'image';
    const type: ComfyBinding['type'] = isImage
      ? 'image'
      : node.options?.length
        ? 'select'
        : node.rawType === 'BOOLEAN' || typeof node.value === 'boolean'
          ? 'toggle'
          : node.rawType === 'INT' || node.rawType === 'FLOAT' || typeof node.value === 'number'
            ? typeof node.min === 'number' && typeof node.max === 'number' && node.max - node.min <= 100
              ? 'slider'
              : 'number'
            : typeof node.value === 'string' && node.value.length > 60
              ? 'textarea'
              : 'text';
    const next: ComfyBinding = {
      key: node.input.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      label: node.input.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      slot: isImage ? 'image' : 'custom',
      nodeId: node.nodeId,
      input: node.input,
      type,
      default: node.value,
      ...(typeof node.min === 'number' ? { min: node.min } : {}),
      ...(typeof node.max === 'number' ? { max: node.max } : {}),
      ...(typeof node.step === 'number' ? { step: node.step } : {}),
      ...(node.options?.length ? { options: node.options } : {}),
      section: 'main',
    };
    setBindings((prev) => [...prev, next]);
    setDirty(true);
    setPickerOpen(false);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await act('comfyConfigure', { id: detail.id, name, bindings });
      if (res?.workflow) {
        setBindings(res.workflow.bindings);
        setName(res.workflow.name);
        setDirty(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return dialog(
    <div className="stack workflowMapper">
      <div className="row workflowName">
        <label>
          Workflow name
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        <button
          type="button"
          className={dirty ? 'primary' : undefined}
          disabled={saving || !dirty}
          onClick={save}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div className="row">
        <strong>Mapped controls · {bindings.length}</strong>
        <i />
        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            if (dirty && !confirm('Replace your changes with automatically mapped controls?')) return;
            setSaving(true);
            try {
              const res = await act('comfyConfigure', { id: detail.id, autoMap: true });
              if (res?.workflow) {
                setBindings(res.workflow.bindings);
                setName(res.workflow.name);
                setDirty(false);
              }
            } finally {
              setSaving(false);
            }
          }}
        >
          Auto-map
        </button>
        <Btn icon="Plus" label="Map node input" run={() => setPickerOpen((v) => !v)}>
          Add field
        </Btn>
      </div>

      {pickerOpen && (
        <div className="stack compact memoryForm">
          <input
            type="search"
            placeholder="Filter node inputs (e.g. lora, seed, cfg)"
            value={nodeFilter}
            onChange={(e) => setNodeFilter(e.target.value)}
          />
          <div className="nodePickerList">
            {availableInputs.slice(0, 40).map((n) => (
              <button
                type="button"
                className="settingRow"
                key={n.nodeId + ':' + n.input}
                onClick={() => addNodeInput(n)}
              >
                <span>
                  {n.nodeTitle} · {n.input}
                  <small>
                    #{n.nodeId} ({n.classType}) · {String(n.value ?? '').slice(0, 42)}
                  </small>
                </span>
                <i />
                <Icon name="Plus" size={15} />
              </button>
            ))}
            {!availableInputs.length && <small>No unmapped literal inputs match.</small>}
          </div>
        </div>
      )}

      <div className="stack compact">
        {bindings.map((b, i) => (
          <div className="memoryItem" key={b.nodeId + ':' + b.input + ':' + i}>
            <div className="mapperRow">
              <input
                aria-label="Field label"
                value={b.label}
                onChange={(e) => patchBinding(i, { label: e.target.value })}
              />
              <select
                aria-label="Field section"
                value={b.section}
                onChange={(e) =>
                  patchBinding(i, { section: e.target.value === 'advanced' ? 'advanced' : 'main' })
                }
              >
                <option value="main">Main</option>
                <option value="advanced">More</option>
              </select>
            </div>
            <div className="row memoryMeta">
              <small>
                #{b.nodeId}.{b.input} · {b.type}
              </small>
              <i />
              <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                ↑
              </button>
              <button
                type="button"
                disabled={i === bindings.length - 1}
                onClick={() => move(i, 1)}
                aria-label="Move down"
              >
                ↓
              </button>
              <Btn
                icon="Trash2"
                label={'Remove ' + b.label}
                run={() => {
                  setBindings((prev) => prev.filter((_, idx) => idx !== i));
                  setDirty(true);
                }}
              />
            </div>
          </div>
        ))}
      </div>

      {!!detail.notes.length && (
        <details className="group samplerSection">
          <summary>Workflow notes · {detail.notes.length}</summary>
          <div className="stack compact">
            {detail.notes.map((n, i) => (
              <div key={i} className="memoryItem">
                <strong>{n.title}</strong>
                <div className="memoryText">{n.text}</div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}


function JobFailureDiagnostic({
  job,
  roomId,
  connections,
  diagnostics,
  defaultModel,
  refresh,
}: {
  job: ComfyJob;
  roomId: string;
  connections: Connection[];
  diagnostics?: DiagnosticState;
  defaultModel?: { connectionId: string; modelId: string };
  refresh?: () => Promise<void>;
}) {
  const options = useMemo(
    () =>
      connections.flatMap((c) =>
        (c.models || []).map((m) => ({
          key: c.id + '\0' + m,
          connectionId: c.id,
          modelId: m,
          label: `${c.name || c.provider} · ${m}`,
        })),
      ),
    [connections],
  );
  const initialDest =
    (defaultModel &&
      options.find(
        (o) => o.connectionId === defaultModel.connectionId && o.modelId === defaultModel.modelId,
      )) ||
    options[0];

  const [open, setOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState(initialDest?.key || '');
  const [preview, setPreview] = useState<DiagnosticPreview | null>(null);
  const [explanation, setExplanation] = useState<{ text: string; label: string; remote: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!selectedKey && initialDest) setSelectedKey(initialDest.key);
  }, [initialDest, selectedKey]);

  useEffect(() => {
    if (!diagnostics?.enabled && preview) {
      setPreview(null);
    }
  }, [diagnostics?.enabled, diagnostics?.revision]);

  async function loadPreview(keyOverride?: string) {
    setErr('');
    if (!diagnostics?.enabled) {
      setOpen(true);
      setPreview(null);
      return;
    }
    const target = options.find((o) => o.key === (keyOverride || selectedKey)) || initialDest;
    if (!target) {
      setOpen(true);
      setErr('Connect a model API before explaining a failed job.');
      return;
    }
    setSelectedKey(target.key);
    setBusy(true);
    setOpen(true);
    try {
      const next = await api<DiagnosticPreview>('diagnosticPreview', {
        room: roomId,
        jobId: job.id,
        connectionId: target.connectionId,
        modelId: target.modelId,
      });
      setPreview(next);
    } catch (e) {
      setPreview(null);
      setErr(e instanceof Error ? e.message : 'Could not prepare diagnostic preview.');
    } finally {
      setBusy(false);
    }
  }

  async function sendOnce() {
    if (!preview) return;
    setBusy(true);
    setErr('');
    try {
      const res = await api<{ explanation: string; disclosure: DiagnosticDisclosure }>('diagnosticExplain', {
        approvalId: preview.approvalId,
        room: roomId,
        jobId: job.id,
        connectionId: preview.destination.connectionId,
        modelId: preview.destination.modelId,
      });
      setExplanation({
        text: res.explanation,
        label: preview.destination.label,
        remote: preview.destination.remote,
      });
      setPreview(null);
      setOpen(false);
      await refresh?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not explain this failure.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack compact diagWrap">
      {!open && (
        <div className="row diagActions">
          <button type="button" disabled={busy} onClick={() => loadPreview()}>
            Explain this failure
          </button>
        </div>
      )}

      {open && (
        <div className="stack compact diagCard" aria-label="Diagnostic preview">
          <div className="row">
            <strong>Explain this failure</strong>
            <i />
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setPreview(null);
                setErr('');
              }}
            >
              Cancel
            </button>
          </div>

          {!diagnostics?.enabled ? (
            <small role="status">
              Job diagnostics are off by default. Enable them in Settings → Apps &amp; Jobs → Job diagnostics to
              preview and send a redacted report for this job.
            </small>
          ) : (
            <>
              {!!options.length && (
                <label className="diagDestLabel">
                  <span>Destination model</span>
                  <select
                    aria-label="Diagnostic destination model"
                    value={selectedKey}
                    disabled={busy}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      setSelectedKey(nextKey);
                      loadPreview(nextKey);
                    }}
                  >
                    {options.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {preview && (
                <>
                  <div className="row diagMetaRow">
                    <span className={preview.destination.remote ? 'diagBadge remote' : 'diagBadge local'}>
                      {preview.destination.remote ? 'Remote provider' : 'Local / LAN'}
                    </span>
                    <small className="diagDestText">{preview.destination.label}</small>
                  </div>
                  <small>
                    Exact redacted payload that will be sent once (excludes raw logs, stack traces,
                    arbitrary error text, prompts, attachments, paths, URLs, credentials and other jobs):
                  </small>
                  <pre className="diagPreview">{JSON.stringify(preview.report, null, 2)}</pre>
                  <small>
                    One-time request scoped to this job and destination. Grants no workflow edit, retry
                    or host access.
                  </small>
                  <div className="row diagActions">
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={sendOnce}
                    >
                      {busy ? 'Sending…' : 'Send diagnostic once'}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
          {busy && !preview && <small>Preparing redacted report…</small>}
          {err && <small role="alert">{err}</small>}
        </div>
      )}

      {explanation && (
        <div className="stack compact diagResult" aria-label="Failure explanation">
          <div className="row">
            <strong>Failure explanation</strong>
            <i />
            <span className={explanation.remote ? 'diagBadge remote' : 'diagBadge local'}>
              {explanation.remote ? 'Remote' : 'Local'}
            </span>
          </div>
          <small>{explanation.label}</small>
          <div className="diagAnswer">{explanation.text}</div>
          <div className="row">
            <button type="button" onClick={() => setExplanation(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function MediaStudio({
  reactions=[],reduced=false,
  header,
  room,
  comfy,
  media,
  connections = [],
  diagnostics,
  defaultModel,
  refresh,
  act,
  requestedDraft,
}: {
  reactions?:StageReaction[];reduced?:boolean;
  header: HTMLSpanElement | null;
  room: Room;
  comfy: {
    url: string;
    workflows: ComfyWorkflow[];
    jobs: ComfyJob[];
    studioDrafts?: Record<string, ComfyStudioDraft>;
    stabilityMatrix?: StabilityMatrixState;
    horde?: HordeConfig & { presets: HordePreset[] };
  };
  media: MediaAsset[];
  connections?: Connection[];
  diagnostics?: DiagnosticState;
  defaultModel?: { connectionId: string; modelId: string };
  refresh?: () => Promise<void>;
  act: Action;
  requestedDraft?: ComfyStudioDraft;
}) {
  const workflows = comfy.workflows || [];
  const jobs = (comfy.jobs || []).filter((j) => j.status !== 'studio_draft' && j.room === room.id);
  const roomMedia = media.filter((item) => item.room === room.id || item.sharedGlobal);
  const studioDraft = comfy.studioDrafts?.[room.id];
  const lastRequest = useRef<ComfyStudioDraft | undefined>(undefined);
  const lastLiveDraft = useRef(studioDraft?.id);
  const [appliedDraft, setAppliedDraft] = useState<ComfyStudioDraft>();
  const [createView, showCreate] = useState(0);
  const navigate = useRef<(index: number) => void>(null);
  const dirtyRef = useRef(false);
  const [focusCreateTick, setFocusCreateTick] = useState(0);
  const sm = comfy.stabilityMatrix || { path: '', detectedPath: '', packages: [], workflowCount: 0, models: [] };
  const [selectedId, setSelectedId] = useState(workflows[0]?.id || '');
  const workflow = workflows.find((w) => w.id === selectedId) || workflows[0];
  const [formValues, setFormValues] = useState<Record<string, Record<string, unknown>>>({});
  const [urlInput, setUrlInput] = useState(comfy.url || 'http://127.0.0.1:8189');
  const [smInput, setSmInput] = useState(sm.path || sm.detectedPath || '');
  const [smStatus, setSmStatus] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [workflowQuery, setWorkflowQuery] = useState('');
  const [mapperPop, setMapperPop] = useState('');
  const [importing, setImporting] = useState(false);
  const [importName, setImportName] = useState('');
  const [importJson, setImportJson] = useState('');
  const [presetName, setPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [roomOnly, setRoomOnly] = useState(true);
  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'video'>('all');
  const [inspectAsset, setInspectAsset] = useState<MediaAsset>();
  const [clipError,setClipError]=useState('');
  const [reaction,editReaction]=useState<MediaAsset|'list'>();
  const clipUpload=useRef<HTMLInputElement>(null);
  const connection=connections.find(c=>c.id===defaultModel?.connectionId);
  const promptField=workflow?.bindings.find(b=>b.slot==='prompt');
  const [confirmDeleteMedia, setConfirmDeleteMedia] = useState(false);
  const [galleryItems, setGalleryItems] = useState<MediaAsset[]>([]);
  const [galleryCursor, setGalleryCursor] = useState<string | null>(null);
  const [galleryError, setGalleryError] = useState('');
  const galleryRequest = useRef(0);
  const [retry, setRetry] = useState(0);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [confirmDeleteWf, setConfirmDeleteWf] = useState('');
  const importFileRef = useRef<HTMLInputElement>(null);
  const horde: HordeConfig & { presets: HordePreset[] } = comfy.horde || {
    enabled: false,
    hasKey: false,
    anonymous: true,
    baseUrl: 'https://aihorde.net/api/v2',
    defaultModel: '',
    nsfw: false,
    censorNsfw: false,
    trustedWorkers: false,
    slowWorkers: true,
    r2: true,
    shared: false,
    allowDowngrade: true,
    activeBackend: 'comfy',
    updatedAt: 0,
    presets: [],
  };
  const [backend, setBackend] = useState<'comfy' | 'horde'>(horde.activeBackend || 'comfy');
  const [switchingBackend, setSwitchingBackend] = useState(false);
  const [hordeForm, setHordeForm] = useState<HordeFormState>(() => defaultHordeForm(horde));
  const [hordeModels, setHordeModels] = useState<HordeModel[]>([]);
  const [hordeStyles, setHordeStyles] = useState<HordeStyle[]>([]);
  const [hordeStatus, setHordeStatus] = useState<HordeStatus>();
  const [loadingHordeCatalog, setLoadingHordeCatalog] = useState(false);
  const [hordeCatalogError, setHordeCatalogError] = useState('');
  const hordeCatalogSeq = useRef(0);
  const [uploadError, setUploadError] = useState('');

  useEffect(() => {
    if (horde.activeBackend) setBackend(horde.activeBackend);
  }, [horde.activeBackend]);

  useEffect(() => () => { hordeCatalogSeq.current += 1; }, []);

  const refreshHordeCatalog = (force = false) => {
    if (!horde.enabled && !force) return;
    const seq = ++hordeCatalogSeq.current;
    setLoadingHordeCatalog(true);
    const qs = force ? '?force=1' : '';
    Promise.allSettled([
      api<HordeStatus>('horde-status'),
      api<{ models: HordeModel[] }>('horde-models' + qs),
      api<{ styles: HordeStyle[] }>('horde-styles' + qs),
    ])
      .then(([stRes, modRes, styRes]) => {
        if (seq !== hordeCatalogSeq.current) return;
        let statusProblem = false;
        if (stRes.status === 'fulfilled') {
          setHordeStatus(stRes.value);
          if (stRes.value?.ok === false) statusProblem = true;
        } else {
          statusProblem = true;
          setHordeStatus({
            configured: true,
            ok: false,
            anonymous: horde.anonymous,
            baseUrl: horde.baseUrl,
            error: 'Could not reach AI Horde.',
          });
        }
        if (modRes.status === 'fulfilled') setHordeModels(modRes.value.models || []);
        if (styRes.status === 'fulfilled') setHordeStyles(styRes.value.styles || []);
        const catalogFailed = modRes.status !== 'fulfilled' || styRes.status !== 'fulfilled';
        setHordeCatalogError(
          catalogFailed
            ? "Couldn't load AI Horde models or styles. Check your connection and tap Refresh."
            : statusProblem
              ? "Couldn't reach AI Horde. Check your connection and tap Refresh."
              : '',
        );
      })
      .finally(() => {
        if (seq === hordeCatalogSeq.current) setLoadingHordeCatalog(false);
      });
  };

  useEffect(() => {
    if (horde.enabled && backend === 'horde') {
      refreshHordeCatalog(false);
    }
  }, [horde.enabled, backend]);

  useEffect(() => {
    if (!focusCreateTick) return;
    const timer = window.setTimeout(() => {
      const page = document.querySelector('.mediaStudio .page:not([inert])');
      const target =
        page?.querySelector<HTMLElement>('button[aria-label="Clear input image"]') ||
        page?.querySelector<HTMLElement>('textarea[aria-label="Prompt"]') ||
        page?.querySelector<HTMLElement>('button, input, select, textarea');
      target?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusCreateTick]);

  const switchBackend = async (next: 'comfy' | 'horde') => {
    // A late response to a previous choice must not swap the queue back.
    if (switchingBackend || next === backend) return;
    setSwitchingBackend(true);
    setBackend(next);
    setUploadError('');
    try {
      if (!await act('hordeBackend', { backend: next })) setBackend(backend);
    } finally {
      setSwitchingBackend(false);
    }
  };

  useEffect(() => {
    if (comfy.url) setUrlInput(comfy.url);
  }, [comfy.url]);

  useEffect(() => {
    if (sm.path) setSmInput(sm.path);
    else if (!smInput && sm.detectedPath) setSmInput(sm.detectedPath);
  }, [sm.path, sm.detectedPath]);

  useEffect(() => {
    if (!selectedId && workflows[0]?.id) setSelectedId(workflows[0].id);
  }, [selectedId, workflows]);

  useEffect(() => {
    // A click on a historical chat card is a one-time request. Don't let it
    // mask later drafts from this room, or carry over unrelated form inputs.
    const requested = requestedDraft && requestedDraft !== lastRequest.current;
    lastRequest.current = requestedDraft;
    const draft = requested ? requestedDraft : studioDraft;
    if (!draft) {
      if (appliedDraft && appliedDraft.id === lastLiveDraft.current) setAppliedDraft(undefined);
      return;
    }
    lastLiveDraft.current = studioDraft?.id;
    if (!requested && draft.id === appliedDraft?.id) return;
    if (dirtyRef.current && !window.confirm('Replace your unsaved Studio changes with this chat draft?')) return;
    setAppliedDraft(draft);
    dirtyRef.current = false;
    if (draft.backend === 'horde' || draft.workflowId === 'horde') {
      setBackend('horde');
      setHordeForm((prev) => applyDraftToHordeForm(prev, draft.values || {}, defaultHordeForm(horde)));
    } else {
      setBackend('comfy');
      setSelectedId(draft.workflowId);
      setFormValues((prev) => ({ ...prev, [draft.workflowId]: { ...draft.values } }));
    }
    showCreate((n) => n + 1);
  }, [requestedDraft, studioDraft?.id]);

  useEffect(() => {
    let live = true;
    ++galleryRequest.current;
    setGalleryError('');
    setGalleryItems([]);
    setGalleryCursor(null);
    setGalleryBusy(true);
    const qs = new URLSearchParams({ room: roomOnly ? room.id : '', kind: kindFilter });
    void api<{ items: MediaAsset[]; next: string | null }>('gallery?' + qs)
      .then((page) => { if (live) { setGalleryItems(page.items); setGalleryCursor(page.next); } })
      .catch(() => { if (live) setGalleryError('Couldn’t load the gallery.'); })
      .finally(() => { if (live) setGalleryBusy(false); });
    return () => { live = false; };
  }, [room.id, roomOnly, kindFilter, retry, media.length, media[0]?.id, media.map((a) => a.sharedGlobal ? a.id : '').join()]);

  async function loadMoreGallery() {
    if (!galleryCursor || galleryBusy) return;
    const request = ++galleryRequest.current;
    setGalleryError('');
    setGalleryBusy(true);
    try {
      const qs = new URLSearchParams({ room: roomOnly ? room.id : '', kind: kindFilter, before: galleryCursor });
      const page = await api<{ items: MediaAsset[]; next: string | null }>('gallery?' + qs);
      if (request !== galleryRequest.current) return;
      setGalleryItems((prev) => [...prev, ...page.items]);
      setGalleryCursor(page.next);
    } catch {
      if (request === galleryRequest.current) setGalleryError('Couldn’t load more media.');
    } finally {
      if (request === galleryRequest.current) setGalleryBusy(false);
    }
  }

  const currentValues = useMemo(() => {
    if (!workflow) return {};
    const defaults: Record<string, unknown> = {};
    for (const b of workflow.bindings) defaults[b.key] = b.slot === 'seed' ? -1 : b.default;
    return { ...defaults, ...(formValues[workflow.id] || {}) };
  }, [workflow, formValues]);

  const setField = (key: string, val: unknown) => {
    if (!workflow) return;
    dirtyRef.current = true;
    setFormValues((prev) => ({
      ...prev,
      [workflow.id]: { ...(prev[workflow.id] || {}), [key]: val },
    }));
  };

  const appendTriggerWord = (word: string) => {
    if (!workflow) return;
    const target =
      workflow.bindings.find((b) => /trigger/i.test(b.key) || /trigger/i.test(b.label)) ||
      workflow.bindings.find((b) => b.slot === 'prompt');
    if (!target) return;
    const cur = String(currentValues[target.key] ?? '').trim();
    if (cur.toLowerCase().includes(word.toLowerCase())) return;
    setField(target.key, cur ? cur + ', ' + word : word);
  };

  const connectStabilityMatrix = async () => {
    setBusy(true);
    setSmStatus('');
    try {
      const cfg = await act('smConfig', { path: smInput });
      if (!cfg) return;
      const synced = await act('smSyncWorkflows', {});
      if (synced) {
        setSmStatus(
          'Synced ' +
            (synced.count ?? 0) +
            ' workflows · ' +
            (cfg.stabilityMatrix?.models.length ?? sm.models.length) +
            ' models indexed.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const uploadToGallery = async (file: File): Promise<MediaAsset | undefined> => {
    setUploadError('');
    try {
      return await api<MediaAsset>(
        'media-upload?room=' + encodeURIComponent(room.id) + '&name=' + encodeURIComponent(file.name),
        file,
      );
    } catch (e) {
      setUploadError(
        e instanceof Error
          ? 'Couldn’t upload image: ' + e.message
          : 'Couldn’t upload image. Check the file and try again.',
      );
      return undefined;
    }
  };

  const syncWorkflows = async (connect = false) => {
    setBusy(true);
    setStatusMsg('');
    try {
      if (connect && !await act('comfyConfig', { url: urlInput })) return;
      const synced = await act('comfySync', {});
      if (synced) setStatusMsg('Synced ' + (synced.count ?? 0) + ' workflows from ComfyUI.');
    } finally {
      setBusy(false);
    }
  };

  const backendJobs = useMemo(
    () => jobs.filter((j) => (j.backend || 'comfy') === backend),
    [jobs, backend],
  );
  const activeJob = backendJobs.find((j) => j.status === 'running' || j.status === 'queued');
  const inQueue = (job: ComfyJob) => job.status === 'running' || job.status === 'queued' || job.status === 'awaiting_approval';
  const queue = [...backendJobs.filter(inQueue), ...backendJobs.filter(job => !inQueue(job))];
  const latestDone = backendJobs.find((j) => j.status === 'done' && j.mediaIds.length > 0);
  const latestAssets = useMemo(
    () =>
      (latestDone?.mediaIds || [])
        .map((id) => roomMedia.find((m) => m.id === id))
        .filter((m): m is MediaAsset => !!m),
    [latestDone, roomMedia],
  );

  const galleryImages = useMemo(
    () => roomMedia.filter((m) => m.kind === 'image'),
    [roomMedia],
  );

  const mainBindings = workflow?.bindings.filter((b) => b.section === 'main') || [];
  const matches = workflows.filter((w) => w.name.toLowerCase().includes(workflowQuery.trim().toLowerCase()));
  const advBindings = workflow?.bindings.filter((b) => b.section === 'advanced') || [];
  const inspectMeta = inspectAsset ? assetMetadataItems(inspectAsset) : [];

  function renderCreate() {
    const ready = backend === 'horde' ? horde.enabled : comfy.url && workflow;
    const previous = backendJobs[0]?.id !== latestDone?.id;
    return (
      <div className="stack mediaCreate">
        <div className="stack mediaControls">
          {backend === 'horde' ? (
            <HordeCreatePanel
              room={room}
              horde={horde}
              form={hordeForm}
              setForm={(updater) => {
                dirtyRef.current = true;
                setHordeForm(updater);
              }}
              models={hordeModels}
              styles={hordeStyles}
              status={hordeStatus}
              loadingCatalog={loadingHordeCatalog}
              catalogError={hordeCatalogError}
              onRefreshCatalog={refreshHordeCatalog}
              galleryImages={galleryImages}
              onUpload={uploadToGallery}
              uploadError={uploadError}
              activeJob={activeJob}
              lastJob={backendJobs[0]}
              appliedDraft={appliedDraft}
              onDismissDraft={() => {
                if (appliedDraft?.id === studioDraft?.id)
                  void act('comfyClearDraft', { room: room.id, id: appliedDraft?.id });
                else setAppliedDraft(undefined);
              }}
              onRunSuccess={() => {
                dirtyRef.current = false;
              }}
              act={act}
            />
          ) : !comfy.url ? (
            <form className="comfyConnect" onSubmit={e => {
              e.preventDefault();
              if (!busy && urlInput.trim()) void syncWorkflows(true);
            }}>
              <label>
                ComfyUI URL
                <input
                  value={urlInput}
                  placeholder="http://127.0.0.1:8189"
                  onChange={(e) => setUrlInput(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="primary"
                disabled={busy || !urlInput.trim()}
              >
                {busy ? 'Connecting…' : 'Connect'}
              </button>
            </form>
          ) : !workflow ? (
            <div className="libraryEmpty">
              <strong>No workflows yet</strong>
              <div className="row mediaActions">
                <button type="button" className="primary" disabled={busy} onClick={() => syncWorkflows()}>
                  {busy ? 'Syncing…' : 'Sync from ComfyUI'}
                </button>
                <button type="button" onClick={() => {setImporting(true); navigate.current?.(2);}}>Import JSON</button>
              </div>
              {statusMsg && <small role="status">{statusMsg}</small>}
            </div>
          ) : (
            <>
              {appliedDraft && appliedDraft.workflowId === workflow.id && (
                <div className="row memoryForm">
                  <small>Draft sent from {room.card.name}</small>
                  <i />
                  <Btn
                    icon="X"
                    label="Dismiss studio draft"
                    run={() => {
                      if (appliedDraft.id === studioDraft?.id)
                        void act('comfyClearDraft', { room: room.id, id: appliedDraft.id });
                      else setAppliedDraft(undefined);
                    }}
                  />
                </div>
              )}
              <div className="row">
                <select
                  aria-label="Workflow"
                  style={{ flex: 1 }}
                  value={workflow.id}
                  onChange={(e) => setSelectedId(e.target.value)}
                >
                  {workflows.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · {w.kind}
                    </option>
                  ))}
                </select>
                <Btn icon="Save" label="Save preset" run={() => setSavingPreset((v) => !v)} />
                <Btn
                  icon="SlidersHorizontal"
                  label="Edit workflow UI"
                  run={() => setMapperPop(workflow.id)}
                />
              </div>

              {!!workflow.presets.length && (
                  <select
                    aria-label="Preset"
                    defaultValue=""
                    onChange={(e) => {
                      const found = workflow.presets.find((pr) => pr.name === e.target.value);
                      if (found) {
                        dirtyRef.current = true;
                        setFormValues((prev) => ({
                          ...prev,
                          [workflow.id]: { ...(prev[workflow.id] || {}), ...found.values },
                        }));
                      }
                      e.target.value = '';
                    }}
                  >
                    <option value="">Apply preset…</option>
                    {workflow.presets.map((pr) => (
                      <option key={pr.name} value={pr.name}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                )}

              {savingPreset && (
                <div className="row memoryForm">
                  <input
                    style={{ flex: 1 }}
                    placeholder="Preset name"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={!presetName.trim() || busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const next = [
                          ...workflow.presets.filter(
                            (pr) => pr.name.toLowerCase() !== presetName.trim().toLowerCase(),
                          ),
                          { name: presetName.trim(), values: currentValues },
                        ];
                        if (await act('comfyConfigure', { id: workflow.id, presets: next })) {
                          setPresetName('');
                          setSavingPreset(false);
                        }
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Save
                  </button>
                </div>
              )}

              <div className="mediaFields">
                {mainBindings.map((b) => (
                  <div key={b.key} className={b.slot === 'width' || b.slot === 'height' ? 'dimension' : undefined}>
                  <ControlField
                    binding={b}
                    value={currentValues[b.key]}
                    onChange={(v) => setField(b.key, v)}
                    room={room}
                    galleryImages={galleryImages}
                    smModels={sm.models}
                    onAddTrigger={appendTriggerWord}
                    onUpload={uploadToGallery}
                    uploadError={uploadError}
                  />
                  </div>
                ))}
              </div>

              {!!advBindings.length && (
                <details className="group samplerSection">
                  <summary>More settings · {advBindings.length}</summary>
                  <div className="stack compact">
                    {advBindings.map((b) => (
                      <ControlField
                        key={b.key}
                        binding={b}
                        value={currentValues[b.key]}
                        onChange={(v) => setField(b.key, v)}
                        room={room}
                        galleryImages={galleryImages}
                        smModels={sm.models}
                        onAddTrigger={appendTriggerWord}
                        onUpload={uploadToGallery}
                        uploadError={uploadError}
                      />
                    ))}
                  </div>
                </details>
              )}

              <div className="hordeActionBar">
                {activeJob ? (
                  <div className="stack compact hordeProgressCard">
                    <div className="row">
                      <strong role="status" aria-live="polite">
                        {activeJob.workflowName} · {activeJob.stage || 'Running'}
                        {activeJob.progress != null ? ' (' + activeJob.progress + '%)' : ''}
                      </strong>
                      <i />
                      <button
                        type="button"
                        className="danger"
                        onClick={() => act('comfyStop', { id: activeJob.id })}
                      >
                        Stop
                      </button>
                    </div>
                    <progress
                      max={100}
                      value={activeJob.progress ?? undefined}
                      aria-label="Generation progress"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="primary mediaGenerate"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const result = await act('comfyRun', {
                          room: room.id,
                          workflowId: workflow.id,
                          values: currentValues,
                        });
                        if (result) dirtyRef.current = false;
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Generate
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {ready && !!latestAssets.length && (
          <div className="stack compact hordePreview">
            <small>
              {previous ? 'Previous output' : 'Latest output'}
              {latestDone?.workflowName ? ' · ' + latestDone.workflowName : ''}
            </small>
            <div className="mediaPreviewGrid">
              {latestAssets.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className="mediaTile"
                  onClick={() => {
                    setInspectAsset(a);
                    setConfirmDeleteMedia(false);
                  }}
                >
                  {a.kind === 'video' ? (
                    <video src={mediaUrl(a.id)} muted playsInline loop autoPlay={!reduced && !matchMedia('(prefers-reduced-motion: reduce)').matches} />
                  ) : (
                    <img src={thumbUrl(a.id)} alt={a.prompt || 'Generated image'} loading="lazy" />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mediaStudio">
      {header && createPortal(
        <select aria-label="Image generation backend" value={backend} disabled={switchingBackend}
          title="Provider for Create and Queue"
          onChange={event => switchBackend(event.target.value === 'horde' ? 'horde' : 'comfy')}>
          <option value="comfy">ComfyUI</option>
          <option value="horde">AI Horde</option>
        </select>, header)}
      <Pages key={createView} navigate={navigate} labels={['Create', 'Gallery', backend === 'horde' ? 'Models' : 'Workflows', 'Queue']}>
        {renderCreate()}

        <div className="stack mediaGallery">
          <div className="galleryTools">
            <div className="row libraryActions galleryFilter">
              <select aria-label="Gallery room" value={roomOnly ? 'room' : 'all'}
                onChange={e => setRoomOnly(e.target.value === 'room')}>
                <option value="room">{room.card.name}</option>
                <option value="all">All rooms</option>
              </select>
              {(['all', 'image', 'video'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kindFilter === k}
                  onClick={() => setKindFilter(k)}
                >
                  {k === 'all' ? 'All' : k === 'image' ? 'Images' : 'Videos'}
                </button>
              ))}
            </div>
            <div className="row libraryActions">
              <button onClick={()=>editReaction('list')}>Reactions</button>
              <button disabled={busy} onClick={()=>clipUpload.current?.click()}>Import video</button>
              <input hidden ref={clipUpload} aria-label="Import reaction video" type="file" accept="video/webm,video/mp4,video/quicktime"
                onChange={async e=>{
                  const file=e.target.files?.[0];e.target.value='';
                  if (!file) return;
                  if (!file.type.startsWith('video/')) {setClipError('Choose a video file.');return;}
                  setBusy(true);setClipError('');
                  try {
                    const saved=await api<MediaAsset>('media-upload?room='+encodeURIComponent(room.id)+'&name='+encodeURIComponent(file.name),file);
                    setRetry(n=>n+1);setKindFilter('video');editReaction(saved);
                  } catch(err){setClipError((err as Error).message);}
                  finally{setBusy(false);}
                }}/>
            </div>
          </div>
          {clipError && <small role="alert">{clipError}</small>}
          {galleryError && <p role="alert">{galleryError} <button onClick={() =>
            galleryCursor ? void loadMoreGallery() : setRetry((n) => n + 1)}>Retry</button></p>}
          {galleryError && !galleryItems.length ? null : galleryBusy && !galleryItems.length ? <p>Loading gallery…</p> : !galleryItems.length ? (
            <div className="libraryEmpty">
              <Icon name="Images" size={28} />
              <strong>{kindFilter === 'all' ? 'No saved media yet' : kindFilter === 'image' ? 'No images yet' : 'No videos yet'}</strong>
              {kindFilter === 'all' ?
                <button onClick={() => navigate.current?.(0)}>Create media</button> :
                <button onClick={() => setKindFilter('all')}>Show all media</button>}
            </div>
          ) : (
            <div className="mediaMasonry">
              {galleryItems.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className="mediaTile"
                  onClick={() => {
                    setInspectAsset(a);
                    setConfirmDeleteMedia(false);
                  }}
                >
                  {a.kind === 'video' ? (
                    <video src={mediaUrl(a.id)} muted playsInline preload="metadata" />
                  ) : (
                    <img src={thumbUrl(a.id)} alt={a.prompt || 'Media asset'} loading="lazy" />
                  )}
                  <small className="mediaTileCap">
                    {a.kind === 'video' ? 'Video · ' : ''}
                    {a.workflowName || 'Upload'}
                  </small>
                </button>
              ))}
            </div>
          )}
          {!galleryError && galleryCursor && <button type="button" disabled={galleryBusy} onClick={() => void loadMoreGallery()}>{galleryBusy ? 'Loading…' : 'Load more'}</button>}
        </div>

        <div className="stack">
          {backend === 'horde' ? (
            <HordeModelsTab
              horde={horde}
              models={hordeModels}
              styles={hordeStyles}
              status={hordeStatus}
              loadingCatalog={loadingHordeCatalog}
              catalogError={hordeCatalogError}
              onRefreshCatalog={refreshHordeCatalog}
              onSelectModel={(name) => {
                dirtyRef.current = true;
                setHordeForm((prev) => ({ ...prev, model: name }));
                showCreate((n) => n + 1);
              }}
              onSelectStyle={(name) => {
                dirtyRef.current = true;
                setHordeForm((prev) => ({ ...prev, style: name }));
                showCreate((n) => n + 1);
              }}
              act={act}
            />
          ) : (
            <>
              <div className="row workflowSearch">
                <input type="search" value={workflowQuery} placeholder="Search workflows"
                  aria-label="Search workflows" onChange={(e) => setWorkflowQuery(e.target.value)} />
                <button type="button" onClick={() => setImporting((v) => !v)}>
                  {importing ? 'Cancel import' : 'Import JSON'}
                </button>
              </div>
              <details className="group samplerSection mediaConnectionSettings" open={!comfy.url}>
                <summary>ComfyUI and Stability Matrix</summary>
              <div className="stack compact memoryForm">
                <label>
                  ComfyUI URL
                  <input
                    value={urlInput}
                    placeholder="http://127.0.0.1:8189"
                    onChange={(e) => setUrlInput(e.target.value)}
                  />
                </label>
                <div className="row">
                  <button
                    type="button"
                    className={!comfy.url ? 'primary' : undefined}
                    disabled={busy || !urlInput.trim()}
                    onClick={() => syncWorkflows(true)}
                  >
                    {busy ? 'Syncing…' : comfy.url ? 'Sync workflows' : 'Connect & sync'}
                  </button>
                </div>
                {statusMsg && <small role="status">{statusMsg}</small>}
              </div>

              <div className="stack compact memoryForm">
                <div className="row">
                  <strong>Stability Matrix</strong>
                  <i />
                  {sm.path && <small>{sm.models.length} models</small>}
                </div>
                <label>
                  Stability Matrix Data folder
                  <input
                    value={smInput}
                    placeholder="Path to StabilityMatrix or Data folder"
                    onChange={(e) => setSmInput(e.target.value)}
                  />
                </label>
                <div className="row">
                  <button
                    type="button"
                    disabled={busy || !smInput.trim()}
                    onClick={connectStabilityMatrix}
                  >
                    {sm.path ? 'Sync from Stability Matrix' : 'Connect & sync'}
                  </button>
                  {sm.path && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSmInput('');
                        setSmStatus('');
                        void act('smConfig', { path: '' });
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                {smStatus && <small role="status">{smStatus}</small>}
                {!!sm.packages.length && (
                  <div className="stack compact">
                    {sm.packages.map((pkg) => (
                      <div className="row" key={pkg.id || pkg.displayName}>
                        <small>
                          {pkg.displayName}
                          {pkg.version ? ' ' + pkg.version : ''}
                        </small>
                        <i />
                        {pkg.isComfy && pkg.url && pkg.url !== comfy.url && (
                          <button
                            type="button"
                            onClick={() => {
                              setUrlInput(pkg.url!);
                              void act('comfyConfig', { url: pkg.url });
                            }}
                          >
                            Use {pkg.port}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {!!sm.models.length && (
                  <details className="group samplerSection">
                    <summary>Models & LoRAs · {sm.models.length}</summary>
                    <div className="stack compact">
                      <input
                        type="search"
                        aria-label="Filter Stability Matrix models"
                        placeholder="Filter models, LoRAs or trigger words"
                        value={modelFilter}
                        onChange={(e) => setModelFilter(e.target.value)}
                      />
                      <div className="nodePickerList">
                        {sm.models
                          .filter((m) => {
                            const q = modelFilter.trim().toLowerCase();
                            if (!q) return true;
                            return (
                              m.displayName +
                              ' ' +
                              m.filename +
                              ' ' +
                              m.category +
                              ' ' +
                              (m.baseModel || '') +
                              ' ' +
                              m.trainedWords.join(' ')
                            )
                              .toLowerCase()
                              .includes(q);
                          })
                          .slice(0, 40)
                          .map((m) => (
                            <div className="memoryItem" key={m.category + '/' + m.filename}>
                              <div className="row">
                                <strong>{m.displayName}</strong>
                                <i />
                                <small>{m.baseModel || m.category}</small>
                              </div>
                              <small>{m.category}/{m.filename}</small>
                              {!!m.trainedWords.length && (
                                <small>Triggers: {m.trainedWords.join(', ')}</small>
                              )}
                            </div>
                          ))}
                      </div>
                    </div>
                  </details>
                )}
              </div>

              </details>
              {importing && (
                <div className="stack compact memoryForm">
                  <div className="row">
                    <strong>Import workflow JSON</strong>
                    <i />
                    <input
                      hidden
                      ref={importFileRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        if (!importName) setImportName(file.name.replace(/\.json$/i, ''));
                        setImportJson(await file.text());
                      }}
                    />
                    <Btn icon="Upload" label="Load JSON file" run={() => importFileRef.current?.click()}>
                      File
                    </Btn>
                  </div>
                  <label>
                    Name
                    <input
                      value={importName}
                      placeholder="My workflow"
                      onChange={(e) => setImportName(e.target.value)}
                    />
                  </label>
                  <label>
                    Workflow JSON (UI or API export)
                    <textarea
                      rows={5}
                      className="json"
                      value={importJson}
                      placeholder='Paste ComfyUI workflow JSON here…'
                      onChange={(e) => setImportJson(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || !importName.trim() || !importJson.trim()}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const res = await act('comfyImport', {
                          name: importName.trim(),
                          workflowJson: importJson,
                        });
                        if (res?.workflow) {
                          setSelectedId(res.workflow.id);
                          setImportName('');
                          setImportJson('');
                          setImporting(false);
                        }
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Import & map UI
                  </button>
                </div>
              )}

              {!matches.length ? (
                workflows.length > 0 && <div className="libraryEmpty">
                  <strong>No matching workflows</strong>
                  <button onClick={() => setWorkflowQuery('')}>Clear search</button>
                </div>
              ) : (
                <div className="workflowList">
                  {matches.map((w) => (
                    <div className="row workflowEntry" key={w.id}>
                      <button className="useWorkflow" aria-label={'Use ' + w.name + ' in Create'}
                        aria-current={workflow?.id === w.id || undefined}
                        onClick={() => {
                          setSelectedId(w.id);
                          setSavingPreset(false);
                          setConfirmDeleteWf('');
                          navigate.current?.(0);
                        }}>
                        <span>
                          <strong>{w.name}</strong>
                          <small>{w.kind} · {w.bindings.length} fields ·{' '}
                            {w.source === 'comfy' ? 'ComfyUI' : w.source === 'stability-matrix' ? 'Stability Matrix' : 'Imported'}
                          </small>
                        </span>
                        <Icon name="ChevronRight" size={16} />
                      </button>
                      <div className="row">
                        {confirmDeleteWf === w.id ? (
                          <>
                            <button type="button" onClick={() => setConfirmDeleteWf('')}>
                              Keep
                            </button>
                            <button
                              type="button"
                              className="danger"
                              onClick={async () => {
                                await act('comfyDeleteWorkflow', { id: w.id });
                                setConfirmDeleteWf('');
                              }}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <>
                            <button type="button" onClick={() => setMapperPop(w.id)}>
                              Edit UI
                            </button>
                            <Btn
                              icon="Trash2"
                              label={'Delete ' + w.name}
                              run={() => setConfirmDeleteWf(w.id)}
                            />
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="stack mediaQueue">
          {!queue.length ? (
            <div className="libraryEmpty">
              <strong>{backend === 'horde' ? 'No AI Horde jobs yet' : 'No ComfyUI jobs yet'}</strong>
              <button onClick={() => navigate.current?.(0)}>Create media</button>
            </div>
          ) : (
            queue.map((j) => (
              <div className="memoryItem" key={j.id} data-state={j.status}>
                <div className="row jobHeading">
                  <strong>{j.workflowName}</strong>
                  <i />
                  {j.status !== 'running' && j.status !== 'queued' &&
                    <small>{j.status === 'awaiting_approval' ? 'Needs approval' : j.status}</small>}
                  <time dateTime={new Date(j.createdAt).toISOString()} title={new Date(j.createdAt).toLocaleString()}>
                    {new Date(j.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
                  </time>
                </div>
                {j.promptText && <div className="memoryText">{j.promptText.slice(0, 180)}{j.promptText.length > 180 && '…'}</div>}
                {j.backend==='horde' && j.status==='awaiting_approval' && (
                  <details className="approvalInputs">
                    <summary>Review what goes to AI Horde workers</summary>
                    <pre>{JSON.stringify(j.values, (_, value) =>
                      typeof value==='string' && value.startsWith('data:') ? 'Attached image' : value, 2)}</pre>
                  </details>
                )}
                {j.setWallpaper && ['queued', 'running', 'awaiting_approval'].includes(j.status) && <small>Also changes {j.setWallpaper === 'both' ? 'phone and desktop' : j.setWallpaper} wallpaper.</small>}
                {(j.status === 'running' || j.status === 'queued') && (
                  <div className="queueProgress">
                    <small role="status" aria-live="polite">
                      {j.stage || (j.status === 'queued' ? 'Queued' : 'Running')}
                      {j.progress != null ? ' · ' + j.progress + '%' : ''}
                    </small>
                    <progress max={100} value={j.progress ?? undefined} aria-label="Generation progress" />
                    <button
                      type="button"
                      className="danger"
                      onClick={() => act('comfyStop', { id: j.id })}
                    >
                      Stop
                    </button>
                  </div>
                )}
                {j.status === 'awaiting_approval' && (
                  <div className="row">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => act('comfyApprove', { id: j.id })}
                    >
                      Approve & run
                    </button>
                    <button type="button" onClick={() => act('comfyDismiss', { id: j.id })}>
                      Dismiss
                    </button>
                  </div>
                )}
                {savedOutputNotice(j) && <small>{savedOutputNotice(j)}</small>}
                {j.error && <small role="alert">{j.error}</small>}
                {(j.status === 'failed' || j.status === 'interrupted') && (
                  <JobFailureDiagnostic
                    job={j}
                    roomId={room.id}
                    connections={connections}
                    diagnostics={diagnostics}
                    defaultModel={defaultModel}
                    refresh={refresh}
                  />
                )}
                {!!j.mediaIds.length && (
                  <div className="mediaPreviewGrid">
                    {j.mediaIds.map((mid) => {
                      const asset = media.find((m) => m.id === mid);
                      if (!asset) return null;
                      return (
                        <button
                          type="button"
                          key={mid}
                          className="mediaTile"
                          onClick={() => setInspectAsset(asset)}
                        >
                          {asset.kind === 'video' ? (
                            <video src={mediaUrl(mid)} muted playsInline preload="metadata" />
                          ) : (
                            <img src={thumbUrl(mid)} alt={asset.prompt || 'Output'} loading="lazy" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </Pages>

      {reaction && <Reactions room={room.id} clips={reactions} video={reaction==='list'?undefined:reaction}
        model={connection && defaultModel ? {connection:connection.id,model:defaultModel.modelId,
          url:connection.url,provider:modelProvider(connection,defaultModel.modelId)}:undefined}
        reduced={reduced} close={()=>editReaction(undefined)}
        refresh={refresh||(()=>Promise.resolve())}
        pick={()=>{editReaction(undefined);setRoomOnly(true);setKindFilter('video');}}
        create={workflow && promptField?prompt=>{
          if (dirtyRef.current && currentValues[promptField.key] && !confirm('Replace the prompt in Create?')) return;
          setField(promptField.key,prompt);setBackend('comfy');editReaction(undefined);showCreate(n=>n+1);
        }:undefined}/>}
      {mapperPop && <WorkflowMapper workflowId={mapperPop} act={act} close={() => setMapperPop('')} />}
      {inspectAsset && (
        <Pop
          title={inspectAsset.workflowName || 'Media'}
          close={() => setInspectAsset(undefined)}
          focusOnOpen
          className="mediaInspector"
        >
          <div className="stack">
            {inspectAsset.kind === 'video' ? (
              <video className="mediaFull" src={mediaUrl(inspectAsset.id)} controls playsInline loop />
            ) : (
              <img
                className="mediaFull"
                src={mediaUrl(inspectAsset.id)}
                alt={inspectAsset.prompt || 'Media asset'}
              />
            )}
            {inspectAsset.kind==='video' && (inspectAsset.room===room.id || inspectAsset.sharedGlobal) &&
              <button className="primary" onClick={()=>{editReaction(inspectAsset);setInspectAsset(undefined);}}>Use as reaction</button>}
            {inspectAsset.prompt && <div className="memoryText">{inspectAsset.prompt}</div>}
            <small>
              {inspectAsset.kind} · {Math.round(inspectAsset.sizeBytes / 1024).toLocaleString()} KB ·{' '}
              {new Date(inspectAsset.createdAt).toLocaleString()}
            </small>
            {!!inspectMeta.length && (
              <dl className="mediaMetaGrid" aria-label="Generation details">
                {inspectMeta.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="group">
              <Switch
                label="Share across all rooms"
                checked={inspectAsset.sharedGlobal}
                change={async (shared) => {
                  const res = await act('mediaShare', { id: inspectAsset.id, shared });
                  if (res?.asset) setInspectAsset(res.asset);
                }}
              />
            </div>
            <div className="row mediaActions">
              {inspectAsset.kind === 'image' && (
                <>
                  {(inspectAsset.room === room.id || inspectAsset.sharedGlobal) &&
                    ['image/png', 'image/jpeg', 'image/webp'].includes(inspectAsset.mime) &&
                    inspectAsset.sizeBytes <= 8 * 1024 * 1024 && (
                      <button
                        type="button"
                        onClick={() =>
                          act('mediaUseWallpaper', {
                            id: inspectAsset.id,
                            room: room.id,
                            view: isPhoneViewport() ? 'mobile' : 'desktop',
                          })
                        }
                      >
                        Use as wallpaper
                      </button>
                    )}
                  {(inspectAsset.room === room.id || inspectAsset.sharedGlobal) && workflow?.bindings.some((b) => b.slot === 'image' || b.type === 'image') && (
                    <button
                      type="button"
                      onClick={() => {
                        const slot = workflow.bindings.find(
                          (b) => b.slot === 'image' || b.type === 'image',
                        );
                        if (slot) setField(slot.key, 'media:' + inspectAsset.id);
                        setInspectAsset(undefined);
                      }}
                    >
                      Use as input
                    </button>
                  )}
                  {(inspectAsset.room === room.id || inspectAsset.sharedGlobal) &&
                    (backend === 'horde' ||
                      inspectAsset.workflowId === 'horde' ||
                      inspectAsset.params?.backend === 'horde') && (
                      <button
                        type="button"
                        onClick={() => {
                          dirtyRef.current = true;
                          setHordeForm((prev) => ({
                            ...prev,
                            sourceImage: 'media:' + inspectAsset.id,
                          }));
                          setBackend('horde');
                          void act('hordeBackend', { backend: 'horde' });
                          showCreate((n) => n + 1);
                          setInspectAsset(undefined);
                          setFocusCreateTick((n) => n + 1);
                        }}
                      >
                        Use as img2img source
                      </button>
                    )}
                </>
              )}
              <a className="button" href={mediaUrl(inspectAsset.id)} download={inspectAsset.filename}>
                <Icon name="Download" size={14} />
                Download
              </a>
            </div>
            {confirmDeleteMedia ? (
              <div className="row">
                <button type="button" onClick={() => setConfirmDeleteMedia(false)}>
                  Keep
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={async () => {
                    if (await act('mediaDelete', { id: inspectAsset.id })) {
                      setGalleryItems((prev) => prev.filter((a) => a.id !== inspectAsset.id));
                      setInspectAsset(undefined);
                    }
                  }}
                >
                  Delete permanently
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="danger"
                onClick={() => setConfirmDeleteMedia(true)}
              >
                Delete
              </button>
            )}
          </div>
        </Pop>
      )}
    </div>
  );
}
