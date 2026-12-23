import { useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  type Action,
  type ComfyJob,
  type ComfyStudioDraft,
  type HordeConfig,
  type HordeLora,
  type HordeModel,
  type HordePreset,
  type HordeStatus,
  type HordeStyle,
  type MediaAsset,
  type Room,
} from './api';
import { Switch } from './menus';
import { Btn } from './ui';

const thumbUrl = (id: string) => '/api/media?id=' + encodeURIComponent(id) + '&thumb=1';

const HORDE_SAMPLERS = [
  'k_euler_a',
  'k_euler',
  'k_dpmpp_2m',
  'k_dpmpp_2s_a',
  'k_dpmpp_sde',
  'dpmpp_2m_sde',
  'dpmpp_3m_sde',
  'dpmpp_2m_sde_heun',
  'k_heun',
  'k_dpm_2',
  'k_dpm_2_a',
  'k_lms',
  'k_dpm_fast',
  'k_dpm_adaptive',
  'DDIM',
  'ddpm',
  'dpmsolver',
  'uni_pc',
  'uni_pc_bh2',
  'lcm',
  'deis',
  'sa_solver',
  'sa_solver_pece',
  'heunpp2',
  'ipndm',
  'ipndm_v',
  'seeds_2',
  'seeds_3',
  'er_sde',
  'res_multistep',
  'res_multistep_ancestral',
  'res_multistep_cfg_pp',
  'res_multistep_ancestral_cfg_pp',
  'dpmpp_2m_cfg_pp',
  'dpmpp_2s_ancestral_cfg_pp',
  'euler_cfg_pp',
  'euler_ancestral_cfg_pp',
  'exp_heun_2_x0',
  'exp_heun_2_x0_sde',
  'gradient_estimation',
  'gradient_estimation_cfg_pp',
];

const HORDE_SCHEDULERS = [
  '',
  'karras',
  'normal',
  'simple',
  'sgm_uniform',
  'beta',
  'exponential',
  'ddim_uniform',
  'align_your_steps',
  'gits',
  'kl_optimal',
  'linear_quadratic',
];

const HORDE_UPSCALERS = [
  '',
  'RealESRGAN_x4plus',
  'RealESRGAN_x2plus',
  'RealESRGAN_x4plus_anime_6B',
  'NMKD_Siax',
  '4x_AnimeSharp',
  '4xNomos8kSC',
  '4xLSDIRplus',
  '4xNomosWebPhoto_RealPLKSR',
  '4xNomos2_realplksr_dysample',
  '4xNomos2_hq_dat2',
  '2xModernSpanimationV1',
];

const HORDE_FACE_FIXERS = ['', 'GFPGAN', 'GFPGANv1.3', 'CodeFormers', 'RestoreFormer'];

const UPSCALER_LABELS: Record<string, string> = {
  RealESRGAN_x4plus: 'RealESRGAN ×4 (photo)',
  RealESRGAN_x2plus: 'RealESRGAN ×2',
  RealESRGAN_x4plus_anime_6B: 'RealESRGAN ×4 anime',
  NMKD_Siax: 'NMKD Siax (sharp)',
  '4x_AnimeSharp': '4× AnimeSharp (anime)',
  '4xNomos8kSC': '4× Nomos8kSC',
  '4xLSDIRplus': '4× LSDIRplus',
  '4xNomosWebPhoto_RealPLKSR': '4× Nomos WebPhoto',
  '4xNomos2_realplksr_dysample': '4× Nomos2 RealPLKSR',
  '4xNomos2_hq_dat2': '4× Nomos2 HQ',
  '2xModernSpanimationV1': '2× ModernSpanimation',
};

const FACE_FIXER_LABELS: Record<string, string> = {
  GFPGAN: 'GFPGAN (face restore)',
  'GFPGANv1.3': 'GFPGAN 1.3 (face restore)',
  CodeFormers: 'CodeFormers (face restore)',
  RestoreFormer: 'RestoreFormer (face restore)',
};

function formatEta(seconds: number): string {
  const s = Number(seconds) || 0;
  if (!(s > 0)) return 'idle';
  if (s < 59.5) {
    const rounded = Math.round(s);
    return rounded < 1 ? '<1s' : `~${rounded}s`;
  }
  const totalMinutes = Math.max(1, Math.round(s / 60));
  if (totalMinutes < 60) return `~${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `~${hours}h ${minutes}m` : `~${hours}h`;
}

function hordeAlertMessage(catalogError: string | undefined, statusError: string): string {
  const catalog = (catalogError || '').trim();
  const rawStatus = (statusError || '').trim();
  const statusDetail = rawStatus.replace(/^Could not reach AI Horde[:.]?\s*/i, '').trim();
  if (catalog) {
    if (
      statusDetail &&
      !catalog.toLowerCase().includes(statusDetail.toLowerCase()) &&
      !/reach AI Horde/i.test(statusDetail)
    ) {
      return `${catalog} (${statusDetail})`;
    }
    return catalog;
  }
  if (rawStatus) {
    return statusDetail && !/^could not reach ai horde\.?$/i.test(rawStatus)
      ? `Couldn't reach AI Horde: ${statusDetail}. Check your connection and tap Refresh.`
      : "Couldn't reach AI Horde. Check your connection and tap Refresh.";
  }
  return '';
}

function loraVersionError(lora: HordeLora): boolean {
  const name = String(lora.name || '').trim();
  return Boolean(lora.is_version && name && !/^\d+$/.test(name));
}

const ASPECT_PRESETS: { label: string; w: number; h: number }[] = [
  { label: '1:1', w: 512, h: 512 },
  { label: '2:3', w: 512, h: 768 },
  { label: '3:2', w: 768, h: 512 },
  { label: '9:16', w: 576, h: 1024 },
  { label: '16:9', w: 1024, h: 576 },
  { label: '1:1 HD', w: 1024, h: 1024 },
];

export type HordeFormState = {
  prompt: string;
  negative: string;
  model: string;
  style: string;
  width: number;
  height: number;
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
  karras: boolean;
  clipSkip: number;
  n: number;
  seed: string;
  hiresFix: boolean;
  tiling: boolean;
  sourceImage: string;
  denoisingStrength: number;
  loras: HordeLora[];
  upscaler: string;
  faceFixer: string;
  stripBackground: boolean;
  nsfw: boolean;
  censorNsfw: boolean;
  trustedWorkers: boolean;
  slowWorkers: boolean;
  allowDowngrade: boolean;
  shared: boolean;
};

export function defaultHordeForm(cfg?: HordeConfig): HordeFormState {
  return {
    prompt: '',
    negative: '',
    model: cfg?.defaultModel || '',
    style: '',
    width: 512,
    height: 512,
    steps: 25,
    cfg: 7,
    sampler: 'k_euler_a',
    scheduler: '',
    karras: true,
    clipSkip: 1,
    n: 1,
    seed: '',
    hiresFix: false,
    tiling: false,
    sourceImage: '',
    denoisingStrength: 0.75,
    loras: [],
    upscaler: '',
    faceFixer: '',
    stripBackground: false,
    nsfw: cfg?.nsfw ?? false,
    censorNsfw: cfg?.censorNsfw ?? false,
    trustedWorkers: cfg?.trustedWorkers ?? false,
    slowWorkers: cfg?.slowWorkers ?? true,
    allowDowngrade: cfg?.allowDowngrade ?? true,
    shared: cfg?.shared ?? false,
  };
}

function cleanLoraList(raw: unknown): HordeLora[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const lora: HordeLora = { name: typeof item.name === 'string' ? item.name : '' };
      if (typeof item.model === 'number' && Number.isFinite(item.model)) lora.model = item.model;
      if (typeof item.clip === 'number' && Number.isFinite(item.clip)) lora.clip = item.clip;
      if (typeof item.inject_trigger === 'string' && item.inject_trigger) lora.inject_trigger = item.inject_trigger;
      if (item.is_version === true) lora.is_version = true;
      return lora;
    });
}

export function applyDraftToHordeForm(
  base: HordeFormState,
  values: Record<string, unknown>,
  defaults: HordeFormState = base,
): HordeFormState {
  const post = Array.isArray(values.postProcessing)
    ? (values.postProcessing as unknown[]).map((v) => String(v))
    : [];
  const stringVal = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
  const numberVal = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const boolVal = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const upscaler =
    post.find((p) => HORDE_UPSCALERS.includes(p)) ||
    (typeof values.upscaler === 'string' && HORDE_UPSCALERS.includes(values.upscaler)
      ? values.upscaler
      : '');
  const faceFixer =
    post.find((p) => HORDE_FACE_FIXERS.includes(p)) ||
    (typeof values.faceFixer === 'string' && HORDE_FACE_FIXERS.includes(values.faceFixer)
      ? values.faceFixer
      : '');
  const stripBackground = post.includes('strip_background') || values.stripBackground === true;
  const seedRaw = values.seed;
  const seed =
    seedRaw === undefined ||
    seedRaw === null ||
    seedRaw === -1 ||
    seedRaw === '-1' ||
    String(seedRaw).toLowerCase() === 'random'
      ? ''
      : String(seedRaw);
  const samplerRaw = stringVal(values.sampler, 'k_euler_a');
  const schedulerRaw = stringVal(values.scheduler, '');
  return {
    prompt: stringVal(values.prompt),
    negative: stringVal(values.negative),
    model: stringVal(values.model),
    style: stringVal(values.style),
    width: numberVal(values.width, 512),
    height: numberVal(values.height, 512),
    steps: numberVal(values.steps, 25),
    cfg: numberVal(values.cfg, 7),
    sampler: HORDE_SAMPLERS.includes(samplerRaw) ? samplerRaw : 'k_euler_a',
    scheduler: HORDE_SCHEDULERS.includes(schedulerRaw) ? schedulerRaw : '',
    karras: boolVal(values.karras, true),
    clipSkip: numberVal(values.clipSkip, 1),
    n: numberVal(values.n, 1),
    seed,
    hiresFix: boolVal(values.hiresFix, false),
    tiling: boolVal(values.tiling, false),
    sourceImage: stringVal(values.sourceImage),
    denoisingStrength: numberVal(values.denoisingStrength, 0.75),
    loras: cleanLoraList(values.loras),
    upscaler,
    faceFixer,
    stripBackground,
    nsfw: boolVal(values.nsfw, defaults.nsfw),
    censorNsfw: boolVal(values.censorNsfw, defaults.censorNsfw),
    trustedWorkers: boolVal(values.trustedWorkers, defaults.trustedWorkers),
    slowWorkers: boolVal(values.slowWorkers, defaults.slowWorkers),
    allowDowngrade: boolVal(values.allowDowngrade, defaults.allowDowngrade),
    shared: boolVal(values.shared, defaults.shared),
  };
}

function buildSubmitValues(form: HordeFormState): Record<string, unknown> {
  const postProcessing: string[] = [];
  if (form.upscaler) postProcessing.push(form.upscaler);
  if (form.faceFixer) postProcessing.push(form.faceFixer);
  if (form.stripBackground) postProcessing.push('strip_background');
  const cleanLoras = form.loras.filter((l) => l.name.trim()).slice(0, 5);
  return {
    prompt: form.prompt,
    negative: form.negative,
    model: form.model.trim(),
    style: form.style.trim(),
    width: form.width,
    height: form.height,
    steps: form.steps,
    cfg: form.cfg,
    sampler: form.sampler,
    scheduler: form.scheduler,
    karras: form.karras,
    clipSkip: form.clipSkip,
    n: form.n,
    seed: form.seed.trim() ? form.seed.trim() : -1,
    hiresFix: form.hiresFix,
    tiling: form.tiling,
    ...(form.sourceImage ? { sourceImage: form.sourceImage, denoisingStrength: form.denoisingStrength } : {}),
    loras: cleanLoras,
    postProcessing,
    nsfw: form.nsfw,
    censorNsfw: form.censorNsfw,
    trustedWorkers: form.trustedWorkers,
    slowWorkers: form.slowWorkers,
    allowDowngrade: form.allowDowngrade,
    shared: form.shared,
  };
}

export function HordeCreatePanel({
  room,
  horde,
  form,
  setForm,
  models,
  styles,
  status,
  loadingCatalog,
  catalogError,
  onRefreshCatalog,
  galleryImages,
  onUpload,
  uploadError,
  activeJob,
  lastJob,
  latestDone,
  latestAssets,
  onInspectAsset,
  appliedDraft,
  onDismissDraft,
  onRunSuccess,
  act,
}: {
  room: Room;
  horde: HordeConfig & { presets: HordePreset[] };
  form: HordeFormState;
  setForm: (updater: (prev: HordeFormState) => HordeFormState) => void;
  models: HordeModel[];
  styles: HordeStyle[];
  status?: HordeStatus;
  loadingCatalog: boolean;
  catalogError?: string;
  onRefreshCatalog: (force?: boolean) => void;
  galleryImages: MediaAsset[];
  onUpload: (file: File) => Promise<MediaAsset | undefined>;
  uploadError?: string;
  activeJob?: ComfyJob;
  lastJob?: ComfyJob;
  latestDone?: ComfyJob;
  latestAssets: MediaAsset[];
  onInspectAsset: (a: MediaAsset) => void;
  appliedDraft?: ComfyStudioDraft;
  onDismissDraft: () => void;
  onRunSuccess?: () => void;
  act: Action;
}) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState(horde.baseUrl || 'https://aihorde.net/api/v2');
  const [busy, setBusy] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [pickingImg, setPickingImg] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (horde.baseUrl) setBaseUrlInput(horde.baseUrl);
  }, [horde.baseUrl]);

  const connectHorde = async (anonymous = false) => {
    setBusy(true);
    try {
      const key = apiKeyInput.trim();
      const res = await act('hordeConfig', {
        enabled: true,
        // Blank non-anonymous reconnect keeps the saved key instead of wiping it.
        ...(anonymous ? { clearKey: true } : key ? { apiKey: key } : {}),
        baseUrl: baseUrlInput.trim() || 'https://aihorde.net/api/v2',
        activeBackend: 'horde',
      });
      if (res) {
        setApiKeyInput('');
        onRefreshCatalog(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const patch = <K extends keyof HordeFormState>(key: K, val: HordeFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: val }));
  };

  if (!horde.enabled) {
    const hasTypedKey = Boolean(apiKeyInput.trim());
    return (
      <div className="stack memoryForm">
        <strong>Connect AI Horde</strong>
        <small>
          Generate images for free on the community AI Horde cluster. Kudos are AI Horde
          community credits; an API key adds priority queue and higher resolutions. You can also
          start immediately in anonymous mode.
        </small>
        <label>
          AI Horde API key
          <input
            type="password"
            value={apiKeyInput}
            placeholder="Optional (leave blank for anonymous)"
            onChange={(e) => setApiKeyInput(e.target.value)}
          />
        </label>
        {horde.hasKey && (
          <small className="hordeHint">A key is saved. Leave this blank to keep using it.</small>
        )}
        <details className="group">
          <summary>Advanced endpoint</summary>
          <label>
            AI Horde API URL
            <input
              value={baseUrlInput}
              placeholder="https://aihorde.net/api/v2"
              onChange={(e) => setBaseUrlInput(e.target.value)}
            />
          </label>
          <small className="hordeHint">HTTPS is required except for localhost testing.</small>
        </details>
        <div className="row mediaActions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => connectHorde(false)}
          >
            {busy
              ? 'Connecting…'
              : hasTypedKey
                ? 'Connect with API key'
                : horde.hasKey
                  ? 'Reconnect with saved key'
                  : 'Connect AI Horde'}
          </button>
          <button type="button" disabled={busy} onClick={() => connectHorde(true)}>
            Continue anonymously (free)
          </button>
        </div>
      </div>
    );
  }

  const isRandomSeed = !form.seed.trim() || form.seed === '-1';
  const imgAssetId = form.sourceImage.startsWith('media:') ? form.sourceImage.slice(6) : '';
  const imgPreview = imgAssetId
    ? thumbUrl(imgAssetId)
    : form.sourceImage.startsWith('data:image/')
      ? form.sourceImage
      : '';
  const presets = horde.presets || [];
  const selectedModel = models.find((m) => m.name === form.model);
  const hasLoraError = form.loras.some(loraVersionError);
  const statusOk = status?.ok === true;
  const statusError = status && status.ok === false ? status.error || 'Could not reach AI Horde.' : '';
  const statusText = statusOk
    ? `${status.username} · ${status.anonymous ? 'Free tier' : (status.kudos ?? 0).toLocaleString() + ' kudos'}`
    : status && status.ok === false
      ? 'AI Horde · Connection failed'
      : loadingCatalog
        ? 'Checking AI Horde connection…'
        : horde.anonymous
          ? 'AI Horde · Anonymous (free)'
          : 'AI Horde · Key saved';
  const alertText = hordeAlertMessage(catalogError, statusError);
  const lastFailed =
    !activeJob && lastJob && (lastJob.status === 'failed' || lastJob.status === 'interrupted')
      ? lastJob
      : null;
  const stalePreview = Boolean(latestDone && lastJob && lastJob.id !== latestDone.id);

  return (
    <>
      {appliedDraft && appliedDraft.backend === 'horde' && (
        <div className="row memoryForm">
          <small>AI Horde draft sent from {room.card.name}</small>
          <i />
          <Btn icon="X" label="Dismiss studio draft" run={onDismissDraft} />
        </div>
      )}

      <div className="row hordeStatusBar">
        <small>
          {statusText}
        </small>
        <i />
        <Btn
          icon="RefreshCw"
          label="Refresh AI Horde models"
          disabled={loadingCatalog}
          run={() => onRefreshCatalog(true)}
        />
      </div>

      {!!alertText && (
        <p role="alert" className="hordeAlert">
          {alertText}
        </p>
      )}

      {lastFailed && (
        <p role="alert" className="hordeAlert hordeFailureBanner">
          <strong>Generation failed.</strong>{' '}
          {lastFailed.error || 'AI Horde did not complete this image.'} Check the Queue tab for
          details.
        </p>
      )}

      {!activeJob && hasLoraError && (
        <p role="alert" className="hordeAlert hordeLoraBanner">
          Fix the LoRA version ID error before generating.
        </p>
      )}

      <div className="row">
        <select
          aria-label="AI Horde Model"
          style={{ flex: 1 }}
          value={form.model}
          onChange={(e) => patch('model', e.target.value)}
        >
          <option value="">Auto (any available model)</option>
          {form.model && !models.some((m) => m.name === form.model) && (
            <option value={form.model}>{form.model}</option>
          )}
          {models.map((m) => (
            <option key={m.name} value={m.name}>
              {m.name}
            </option>
          ))}
        </select>
        <Btn icon="Save" label="Save Horde preset" run={() => setSavingPreset((v) => !v)} />
      </div>

      {selectedModel && (
        <small className="hordeModelStats">
          {selectedModel.count} {selectedModel.count === 1 ? 'worker' : 'workers'} ·{' '}
          {selectedModel.jobs} {selectedModel.jobs === 1 ? 'job' : 'jobs'} queued · ETA{' '}
          {formatEta(selectedModel.eta)}
        </small>
      )}

      {horde.anonymous && (
        <small className="hordeAnonNote">
          Anonymous jobs share a slower public queue. Real waits can be much longer than the model
          ETA.
        </small>
      )}

      {!!presets.length && (
        <div className="row">
          <select
            aria-label="AI Horde Preset"
            style={{ flex: 1 }}
            defaultValue=""
            onChange={(e) => {
              const found = presets.find((pr) => pr.id === e.target.value);
              if (found) {
                const configDefaults = defaultHordeForm(horde);
                setForm((prev) => applyDraftToHordeForm(prev, found.values, configDefaults));
              }
              e.target.value = '';
            }}
          >
            <option value="">Apply preset…</option>
            {presets.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {savingPreset && (
        <div className="row memoryForm">
          <input
            style={{ flex: 1 }}
            placeholder="Preset name"
            aria-label="Preset name"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
          />
          <button
            type="button"
            disabled={!presetName.trim() || busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (
                  await act('hordePresetSave', {
                    name: presetName.trim(),
                    values: buildSubmitValues(form),
                  })
                ) {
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
        <div>
          <label>
            Prompt
            <textarea
              aria-label="Prompt"
              rows={4}
              value={form.prompt}
              placeholder="Describe the image to generate…"
              onChange={(e) => patch('prompt', e.target.value)}
            />
          </label>
        </div>

        <div>
          <label>
            Negative prompt
            <textarea
              aria-label="Negative prompt"
              rows={2}
              value={form.negative}
              placeholder="Things to avoid (optional)"
              onChange={(e) => patch('negative', e.target.value)}
            />
          </label>
        </div>

        <div>
          <label>
            Style
            <select
              aria-label="Style"
              value={form.style}
              disabled={!styles.length}
              onChange={(e) => patch('style', e.target.value)}
            >
              <option value="">None</option>
              {form.style && !styles.some((s) => s.name === form.style || s.id === form.style) && (
                <option value={form.style}>{form.style}</option>
              )}
              {styles.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {!styles.length && catalogError && (
            <small className="hordeFieldError" role="alert">
              Styles unavailable — check your connection and tap Refresh.
            </small>
          )}
        </div>

        <div>
          <div className="aspectChips" role="group" aria-label="Aspect ratio presets">
            {ASPECT_PRESETS.map((ap) => (
              <button
                type="button"
                key={ap.label}
                className="triggerPill"
                aria-pressed={form.width === ap.w && form.height === ap.h}
                onClick={() => setForm((prev) => ({ ...prev, width: ap.w, height: ap.h }))}
              >
                {ap.label}
              </button>
            ))}
          </div>
        </div>

        <div className="dimension">
          <label>
            Width
            <input
              type="number"
              min={64}
              max={3072}
              step={64}
              value={form.width}
              onChange={(e) => patch('width', Number(e.target.value) || 512)}
            />
          </label>
        </div>
        <div className="dimension">
          <label>
            Height
            <input
              type="number"
              min={64}
              max={3072}
              step={64}
              value={form.height}
              onChange={(e) => patch('height', Number(e.target.value) || 512)}
            />
          </label>
        </div>

        {horde.anonymous && (form.width > 576 || form.height > 576) && (
          <div className="hordeWarning" role="status" aria-live="polite">
            <small>
              Anonymous jobs are capped at about 576px under load. With Auto-downgrade{' '}
              {form.allowDowngrade ? 'on' : 'off'}, AI Horde{' '}
              {form.allowDowngrade ? 'may lower the resolution' : 'may reject this size'}; keep
              width and height at 576px or less to be safe.
            </small>
          </div>
        )}

        <div>
          <div className="row mediaSeed">
            <label style={{ flex: 1 }}>
              Seed
              <input
                type="text"
                value={isRandomSeed ? '' : form.seed}
                placeholder="Random"
                onChange={(e) => patch('seed', e.target.value)}
              />
            </label>
            <button
              type="button"
              aria-pressed={isRandomSeed}
              onClick={() =>
                patch('seed', isRandomSeed ? String(Math.floor(Math.random() * 0xffffffff)) : '')
              }
            >
              {isRandomSeed ? 'Random' : 'Fixed'}
            </button>
          </div>
        </div>

        <div>
          <div className="stack compact mediaSlot">
            <div className="row">
              <strong>Input image (img2img)</strong>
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
                  setUploadingImg(true);
                  try {
                    const saved = await onUpload(file);
                    if (saved) patch('sourceImage', 'media:' + saved.id);
                  } finally {
                    setUploadingImg(false);
                  }
                }}
              />
              <Btn
                icon="Upload"
                label="Upload img2img source"
                disabled={uploadingImg}
                run={() => fileRef.current?.click()}
              >
                {uploadingImg ? 'Uploading…' : 'Upload'}
              </Btn>
              {!!galleryImages.length && (
                <button type="button" onClick={() => setPickingImg((v) => !v)}>
                  {pickingImg ? 'Hide' : 'Gallery'}
                </button>
              )}
              {form.sourceImage && (
                <Btn icon="X" label="Clear input image" run={() => patch('sourceImage', '')} />
              )}
            </div>
            {uploadError && (
              <small role="alert" className="hordeFieldError">
                {uploadError}
              </small>
            )}
            {imgPreview && <img className="slotThumb" src={imgPreview} alt="img2img source" />}
            {pickingImg && (
              <div className="slotPicker">
                {galleryImages.slice(0, 24).map((img) => (
                  <button
                    type="button"
                    key={img.id}
                    className="slotPick"
                    aria-pressed={imgAssetId === img.id}
                    onClick={() => {
                      patch('sourceImage', 'media:' + img.id);
                      setPickingImg(false);
                    }}
                  >
                    <img src={thumbUrl(img.id)} alt={img.prompt || 'Gallery image'} loading="lazy" />
                  </button>
                ))}
              </div>
            )}
            {form.sourceImage && (
              <div className="mediaSlider">
                <span>Denoise</span>
                <input
                  type="range"
                  aria-label="Denoising strength slider"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={form.denoisingStrength}
                  onChange={(e) => patch('denoisingStrength', Number(e.target.value))}
                />
                <input
                  type="number"
                  aria-label="Denoising strength"
                  min={0.01}
                  max={1}
                  step={0.05}
                  value={form.denoisingStrength}
                  onChange={(e) => patch('denoisingStrength', Number(e.target.value) || 0.75)}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <details className="group samplerSection">
        <summary>LoRAs · {form.loras.length}/5</summary>
        <div className="stack compact">
          {form.loras.map((lora, idx) => {
            const invalid = loraVersionError(lora);
            return (
              <div className="stack compact memoryForm" key={idx}>
                <div className="row">
                  <input
                    style={{ flex: 1 }}
                    placeholder="LoRA name or Civitai ID"
                    aria-label={'LoRA ' + (idx + 1) + ' name'}
                    aria-invalid={invalid || undefined}
                    value={lora.name}
                    onChange={(e) => {
                      const next = form.loras.map((l, i) =>
                        i === idx ? { ...l, name: e.target.value } : l,
                      );
                      patch('loras', next);
                    }}
                  />
                  <Btn
                    icon="X"
                    label={'Remove LoRA ' + (idx + 1)}
                    run={() => patch('loras', form.loras.filter((_, i) => i !== idx))}
                  />
                </div>
                {invalid && (
                  <small role="alert" className="hordeFieldError">
                    LoRA {idx + 1} needs a numeric Civitai version ID (digits only).
                  </small>
                )}
                <div className="loraRow">
                  <label>
                    Model
                    <input
                      type="number"
                      aria-label={'LoRA ' + (idx + 1) + ' model'}
                      min={-5}
                      max={5}
                      step={0.1}
                      value={lora.model ?? 1}
                      onChange={(e) => {
                        const next = form.loras.map((l, i) =>
                          i === idx ? { ...l, model: Number(e.target.value) } : l,
                        );
                        patch('loras', next);
                      }}
                    />
                  </label>
                  <label>
                    CLIP
                    <input
                      type="number"
                      aria-label={'LoRA ' + (idx + 1) + ' CLIP'}
                      min={-5}
                      max={5}
                      step={0.1}
                      value={lora.clip ?? 1}
                      onChange={(e) => {
                        const next = form.loras.map((l, i) =>
                          i === idx ? { ...l, clip: Number(e.target.value) } : l,
                        );
                        patch('loras', next);
                      }}
                    />
                  </label>
                  <label>
                    Trigger
                    <input
                      aria-label={'LoRA ' + (idx + 1) + ' trigger'}
                      placeholder="any"
                      value={lora.inject_trigger || ''}
                      onChange={(e) => {
                        const next = form.loras.map((l, i) =>
                          i === idx ? { ...l, inject_trigger: e.target.value } : l,
                        );
                        patch('loras', next);
                      }}
                    />
                  </label>
                </div>
                <Switch
                  label={'LoRA ' + (idx + 1) + ' Civitai Version ID (numeric)'}
                  checked={Boolean(lora.is_version)}
                  change={(v) => {
                    const next = form.loras.map((l, i) =>
                      i === idx ? { ...l, is_version: v } : l,
                    );
                    patch('loras', next);
                  }}
                />
                {lora.is_version && (
                  <small className="hordeHint">
                    Use the numeric Civitai version ID from the LoRA’s Civitai page, not the model
                    name.
                  </small>
                )}
              </div>
            );
          })}
          {form.loras.length < 5 ? (
            <button
              type="button"
              onClick={() => patch('loras', [...form.loras, { name: '', model: 1, clip: 1 }])}
            >
              + Add LoRA
            </button>
          ) : (
            <small className="hordeHint" role="status">
              Maximum 5 LoRAs (AI Horde limit).
            </small>
          )}
        </div>
      </details>

      <details className="group samplerSection">
        <summary>More settings</summary>
        <div className="stack compact">
          <label>
            Sampler
            <select aria-label="Sampler" value={form.sampler} onChange={(e) => patch('sampler', e.target.value)}>
              {HORDE_SAMPLERS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scheduler
            <select aria-label="Scheduler" value={form.scheduler} onChange={(e) => patch('scheduler', e.target.value)}>
              <option value="">Default (use Karras toggle)</option>
              {HORDE_SCHEDULERS.filter(Boolean).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <div className="mediaSlider">
            <span>Steps</span>
            <input
              type="range"
              aria-label="Steps slider"
              min={1}
              max={100}
              step={1}
              value={form.steps}
              onChange={(e) => patch('steps', Number(e.target.value))}
            />
            <input
              type="number"
              aria-label="Steps value"
              min={1}
              max={500}
              value={form.steps}
              onChange={(e) => patch('steps', Number(e.target.value) || 25)}
            />
          </div>
          <div className="mediaSlider">
            <span>CFG scale</span>
            <input
              type="range"
              aria-label="CFG scale slider"
              min={0}
              max={20}
              step={0.5}
              value={form.cfg}
              onChange={(e) => patch('cfg', Number(e.target.value))}
            />
            <input
              type="number"
              aria-label="CFG scale value"
              min={0}
              max={100}
              step={0.5}
              value={form.cfg}
              onChange={(e) => patch('cfg', Number(e.target.value))}
            />
          </div>
          <div className="loraRow">
            <label>
              CLIP skip
              <input
                type="number"
                min={1}
                max={12}
                value={form.clipSkip}
                onChange={(e) => patch('clipSkip', Number(e.target.value) || 1)}
              />
            </label>
            <label>
              Batch (n)
              <input
                type="number"
                min={1}
                max={4}
                value={form.n}
                onChange={(e) => patch('n', Math.max(1, Math.min(4, Number(e.target.value) || 1)))}
              />
            </label>
          </div>
          <label>
            Upscaler
            <select aria-label="Upscaler" value={form.upscaler} onChange={(e) => patch('upscaler', e.target.value)}>
              <option value="">None</option>
              {HORDE_UPSCALERS.filter(Boolean).map((u) => (
                <option key={u} value={u} title={u}>
                  {UPSCALER_LABELS[u] || u}
                </option>
              ))}
            </select>
          </label>
          <label>
            Face fixer
            <select aria-label="Face fixer" value={form.faceFixer} onChange={(e) => patch('faceFixer', e.target.value)}>
              <option value="">None</option>
              {HORDE_FACE_FIXERS.filter(Boolean).map((f) => (
                <option key={f} value={f} title={f}>
                  {FACE_FIXER_LABELS[f] || f}
                </option>
              ))}
            </select>
          </label>
          {!form.scheduler && (
            <Switch label="Karras schedule" checked={form.karras} change={(v) => patch('karras', v)} />
          )}
          <Switch label="Hires Fix" checked={form.hiresFix} change={(v) => patch('hiresFix', v)} />
          <Switch label="Seamless tiling" checked={form.tiling} change={(v) => patch('tiling', v)} />
          <Switch label="Strip background" checked={form.stripBackground} change={(v) => patch('stripBackground', v)} />
          <Switch label="Allow NSFW" checked={form.nsfw} change={(v) => patch('nsfw', v)} />
          <Switch label="Censor NSFW" checked={form.censorNsfw} change={(v) => patch('censorNsfw', v)} />
          <small className="hordeHint">
            Allow NSFW permits adult models and content; Censor NSFW asks the worker to blur adult
            output.
          </small>
          <Switch label="Trusted workers only" checked={form.trustedWorkers} change={(v) => patch('trustedWorkers', v)} />
          <Switch label="Allow slow workers" checked={form.slowWorkers} change={(v) => patch('slowWorkers', v)} />
          <Switch label="Auto-downgrade if unfunded" checked={form.allowDowngrade} change={(v) => patch('allowDowngrade', v)} />
          <Switch label="Share with LAION (-2 kudos)" checked={form.shared} change={(v) => patch('shared', v)} />
          <small className="hordeHint">
            Share with LAION adds this image to LAION’s open dataset and costs 2 kudos.
          </small>
        </div>
      </details>

      <div className="hordeActionBar">
        {lastFailed && (
          <span className="hordeBarNotice" role="status">
            Generation failed — see Queue tab
          </span>
        )}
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
            disabled={busy || !form.prompt.trim() || hasLoraError}
            onClick={async () => {
              if (hasLoraError) return;
              setBusy(true);
              try {
                const res = await act('hordeRun', {
                  room: room.id,
                  values: buildSubmitValues(form),
                });
                if (res) onRunSuccess?.();
              } finally {
                setBusy(false);
              }
            }}
          >
            Generate on AI Horde
          </button>
        )}
      </div>

      {!!latestAssets.length && (
        <div className="stack compact hordePreview">
          <small>
            {stalePreview ? 'Previous output' : 'Latest output'}
            {latestDone?.workflowName ? ' · ' + latestDone.workflowName : ''}
          </small>
          <div className="mediaPreviewGrid">
            {latestAssets.map((a) => (
              <button
                type="button"
                key={a.id}
                className="mediaTile"
                onClick={() => onInspectAsset(a)}
              >
                <img src={thumbUrl(a.id)} alt={a.prompt || 'Generated image'} loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function HordeModelsTab({
  horde,
  models,
  styles,
  status,
  loadingCatalog,
  catalogError,
  onRefreshCatalog,
  onSelectModel,
  onSelectStyle,
  act,
}: {
  horde: HordeConfig & { presets: HordePreset[] };
  models: HordeModel[];
  styles: HordeStyle[];
  status?: HordeStatus;
  loadingCatalog: boolean;
  catalogError?: string;
  onRefreshCatalog: (force?: boolean) => void;
  onSelectModel: (name: string) => void;
  onSelectStyle: (name: string) => void;
  act: Action;
}) {
  const [query, setQuery] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState(horde.baseUrl || 'https://aihorde.net/api/v2');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (horde.baseUrl) setBaseUrlInput(horde.baseUrl);
  }, [horde.baseUrl]);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? models.filter((m) => m.name.toLowerCase().includes(q)) : models;
  }, [models, query]);

  const filteredStyles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? styles.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.tags.some((t) => t.toLowerCase().includes(q)),
        )
      : styles;
  }, [styles, query]);

  const statusError = status && status.ok === false ? status.error || 'Could not reach AI Horde.' : '';

  return (
    <div className="stack">
      <div className="row workflowSearch">
        <input
          placeholder="Search AI Horde models & styles…"
          aria-label="Search AI Horde models and styles"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Btn
          icon="RefreshCw"
          label="Refresh catalog"
          disabled={loadingCatalog}
          run={() => onRefreshCatalog(true)}
        />
      </div>

      {loadingCatalog && <small role="status">Refreshing AI Horde catalog…</small>}

      {!!(catalogError || statusError) && (
        <p role="alert" className="hordeAlert">
          {hordeAlertMessage(catalogError, statusError)}
        </p>
      )}

      {horde.anonymous && (
        <small className="hordeAnonNote">
          Anonymous jobs share a slower public queue. Real waits can be much longer than the
          per-model ETA.
        </small>
      )}

      <details className="group mediaConnectionSettings">
        <summary>
          AI Horde Connection ·{' '}
          {horde.enabled
            ? status && status.ok === false
              ? 'Connection failed'
              : horde.anonymous
                ? 'Anonymous'
                : 'API key set'
            : 'Off'}
        </summary>
        <div className="stack compact memoryForm">
          {status?.ok && (
            <small>
              Connected as <strong>{status.username}</strong>
              {status.kudos != null && !status.anonymous ? ` · ${status.kudos.toLocaleString()} kudos` : ''}
            </small>
          )}
          {statusError && (
            <small role="alert" className="hordeFieldError">
              {statusError}
            </small>
          )}
          <label>
            Update API key
            <input
              type="password"
              value={apiKeyInput}
              placeholder={horde.hasKey ? 'Key saved (enter new key to replace)' : 'Paste AI Horde API key'}
              onChange={(e) => setApiKeyInput(e.target.value)}
            />
          </label>
          <label>
            API URL
            <input
              value={baseUrlInput}
              onChange={(e) => setBaseUrlInput(e.target.value)}
            />
            {horde.hasKey && baseUrlInput.trim()!==horde.baseUrl && !apiKeyInput.trim() &&
              <small>Changing the URL clears the saved key. Enter a new key or connect anonymously.</small>}
          </label>
          <small className="hordeHint">HTTPS is required except for localhost testing.</small>
          <div className="row mediaActions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setMsg('');
                try {
                  const res = await act('hordeConfig', {
                    enabled: true,
                    ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
                    baseUrl: baseUrlInput.trim(),
                  });
                  if (res) {
                    setApiKeyInput('');
                    setMsg('AI Horde settings saved.');
                    onRefreshCatalog(true);
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Saving…' : 'Save & test'}
            </button>
            {horde.hasKey && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await act('hordeConfig', { enabled: true, clearKey: true });
                    setMsg('Switched to anonymous mode.');
                    onRefreshCatalog(true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Use Anonymous
              </button>
            )}
            {horde.enabled && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => act('hordeConfig', { enabled: false, activeBackend: 'comfy' })}
              >
                Disable
              </button>
            )}
          </div>
          {msg && <small role="status">{msg}</small>}
        </div>
      </details>

      {!!horde.presets?.length && (
        <details className="group">
          <summary>Saved presets · {horde.presets.length}</summary>
          <div className="stack compact">
            {horde.presets.map((pr) => (
              <div className="row memoryForm" key={pr.id}>
                <span>{pr.name}</span>
                <i />
                <Btn
                  icon="Trash2"
                  label={'Delete preset ' + pr.name}
                  run={() => act('hordePresetDelete', { id: pr.id })}
                />
              </div>
            ))}
          </div>
        </details>
      )}

      {!!filteredStyles.length && (
        <div className="stack compact">
          <strong>Popular Styles · {filteredStyles.length}</strong>
          {filteredStyles.map((s) => (
            <button
              type="button"
              key={s.id}
              className="hordeModelRow"
              aria-label={`Use ${s.name} in Create`}
              onClick={() => onSelectStyle(s.name)}
            >
              <span className="hordeModelTop">
                <span className="hordeModelName">{s.name}</span>
                <span className="hordeUseCue">Use</span>
              </span>
              <small className="hordeModelMeta">
                {s.models[0] ? 'Suggested model · ' + s.models[0] : s.tags[0] || 'Style'}
              </small>
            </button>
          ))}
        </div>
      )}

      <div className="stack compact">
        <strong>Active Models · {filteredModels.length}</strong>
        {!filteredModels.length && (
          <small>
            {loadingCatalog ? 'Loading models…' : catalogError ? 'Models unavailable.' : 'No matching models.'}
          </small>
        )}
        {filteredModels.map((m) => (
          <button
            type="button"
            key={m.name}
            className="hordeModelRow"
            aria-label={`Use ${m.name} in Create`}
            onClick={() => onSelectModel(m.name)}
          >
            <span className="hordeModelTop">
              <span className="hordeModelName">{m.name}</span>
              <span className="hordeUseCue">Use</span>
            </span>
            <small className="hordeModelMeta">
              {m.count} {m.count === 1 ? 'worker' : 'workers'} · {m.jobs}{' '}
              {m.jobs === 1 ? 'job' : 'jobs'} queued · ETA {formatEta(m.eta)}
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}
