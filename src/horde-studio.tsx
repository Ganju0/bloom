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

export function applyDraftToHordeForm(base: HordeFormState, values: Record<string, unknown>): HordeFormState {
  const post = Array.isArray(values.postProcessing) ? (values.postProcessing as string[]) : [];
  const upscaler = post.find((p) => HORDE_UPSCALERS.includes(p)) || (typeof values.upscaler === 'string' ? values.upscaler : base.upscaler);
  const faceFixer = post.find((p) => HORDE_FACE_FIXERS.includes(p)) || (typeof values.faceFixer === 'string' ? values.faceFixer : base.faceFixer);
  const stripBackground = post.includes('strip_background') || Boolean(values.stripBackground ?? base.stripBackground);
  return {
    ...base,
    ...(typeof values.prompt === 'string' ? { prompt: values.prompt } : {}),
    ...(typeof values.negative === 'string' ? { negative: values.negative } : {}),
    ...(typeof values.model === 'string' ? { model: values.model } : {}),
    ...(typeof values.style === 'string' ? { style: values.style } : {}),
    ...(typeof values.width === 'number' ? { width: values.width } : {}),
    ...(typeof values.height === 'number' ? { height: values.height } : {}),
    ...(typeof values.steps === 'number' ? { steps: values.steps } : {}),
    ...(typeof values.cfg === 'number' ? { cfg: values.cfg } : {}),
    ...(typeof values.sampler === 'string' ? { sampler: values.sampler } : {}),
    ...(typeof values.scheduler === 'string' ? { scheduler: values.scheduler } : {}),
    ...(typeof values.karras === 'boolean' ? { karras: values.karras } : {}),
    ...(typeof values.clipSkip === 'number' ? { clipSkip: values.clipSkip } : {}),
    ...(typeof values.n === 'number' ? { n: values.n } : {}),
    ...(values.seed !== undefined && values.seed !== -1 && values.seed !== '-1' ? { seed: String(values.seed) } : {}),
    ...(typeof values.hiresFix === 'boolean' ? { hiresFix: values.hiresFix } : {}),
    ...(typeof values.tiling === 'boolean' ? { tiling: values.tiling } : {}),
    ...(typeof values.sourceImage === 'string' ? { sourceImage: values.sourceImage } : {}),
    ...(typeof values.denoisingStrength === 'number' ? { denoisingStrength: values.denoisingStrength } : {}),
    ...(Array.isArray(values.loras) ? { loras: values.loras as HordeLora[] } : {}),
    upscaler,
    faceFixer,
    stripBackground,
    ...(typeof values.nsfw === 'boolean' ? { nsfw: values.nsfw } : {}),
    ...(typeof values.censorNsfw === 'boolean' ? { censorNsfw: values.censorNsfw } : {}),
    ...(typeof values.trustedWorkers === 'boolean' ? { trustedWorkers: values.trustedWorkers } : {}),
    ...(typeof values.slowWorkers === 'boolean' ? { slowWorkers: values.slowWorkers } : {}),
    ...(typeof values.allowDowngrade === 'boolean' ? { allowDowngrade: values.allowDowngrade } : {}),
    ...(typeof values.shared === 'boolean' ? { shared: values.shared } : {}),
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
    ...(form.negative.trim() ? { negative: form.negative } : {}),
    ...(form.model.trim() ? { model: form.model.trim() } : {}),
    ...(form.style.trim() ? { style: form.style.trim() } : {}),
    width: form.width,
    height: form.height,
    steps: form.steps,
    cfg: form.cfg,
    sampler: form.sampler,
    ...(form.scheduler ? { scheduler: form.scheduler } : { karras: form.karras }),
    clipSkip: form.clipSkip,
    n: form.n,
    seed: form.seed.trim() ? form.seed.trim() : -1,
    hiresFix: form.hiresFix,
    tiling: form.tiling,
    ...(form.sourceImage ? { sourceImage: form.sourceImage, denoisingStrength: form.denoisingStrength } : {}),
    ...(cleanLoras.length ? { loras: cleanLoras } : {}),
    ...(postProcessing.length ? { postProcessing } : {}),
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
  onRefreshCatalog,
  galleryImages,
  onUpload,
  activeJob,
  latestAssets,
  onInspectAsset,
  appliedDraft,
  onDismissDraft,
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
  onRefreshCatalog: (force?: boolean) => void;
  galleryImages: MediaAsset[];
  onUpload: (file: File) => Promise<MediaAsset | undefined>;
  activeJob?: ComfyJob;
  latestAssets: MediaAsset[];
  onInspectAsset: (a: MediaAsset) => void;
  appliedDraft?: ComfyStudioDraft;
  onDismissDraft: () => void;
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
      const res = await act('hordeConfig', {
        enabled: true,
        apiKey: anonymous ? '' : apiKeyInput.trim(),
        clearKey: anonymous,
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
    return (
      <div className="stack memoryForm">
        <strong>Connect AI Horde</strong>
        <small>
          Generate images for free on the community AI Horde cluster. Enter your API key for priority queue and higher resolutions, or start immediately in anonymous mode.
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
        </details>
        <div className="row mediaActions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => connectHorde(false)}
          >
            {busy ? 'Connecting…' : apiKeyInput.trim() ? 'Connect with API key' : 'Connect AI Horde'}
          </button>
          <button type="button" disabled={busy} onClick={() => connectHorde(true)}>
            Use Anonymous (free)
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
          {status?.ok
            ? `${status.username} · ${status.anonymous ? 'Free tier' : (status.kudos ?? 0).toLocaleString() + ' kudos'}`
            : horde.anonymous
              ? 'AI Horde · Anonymous (free)'
              : 'AI Horde · Key saved'}
        </small>
        <i />
        <Btn
          icon="RefreshCw"
          label="Refresh AI Horde models"
          disabled={loadingCatalog}
          run={() => onRefreshCatalog(true)}
        />
      </div>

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
              {m.name} ({m.count}w · ~{m.eta}s)
            </option>
          ))}
        </select>
        <Btn icon="Save" label="Save Horde preset" run={() => setSavingPreset((v) => !v)} />
      </div>

      {!!presets.length && (
        <div className="row">
          <select
            aria-label="AI Horde Preset"
            style={{ flex: 1 }}
            defaultValue=""
            onChange={(e) => {
              const found = presets.find((pr) => pr.id === e.target.value);
              if (found) setForm((prev) => applyDraftToHordeForm(prev, found.values));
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
              rows={2}
              value={form.negative}
              placeholder="Things to avoid (optional)"
              onChange={(e) => patch('negative', e.target.value)}
            />
          </label>
        </div>

        {!!styles.length && (
          <div>
            <label>
              Style
              <select value={form.style} onChange={(e) => patch('style', e.target.value)}>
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
          </div>
        )}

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
          <div>
            <small>
              Anonymous mode caps resolution under high load; Auto-downgrade is {form.allowDowngrade ? 'on' : 'off'}.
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
          {form.loras.map((lora, idx) => (
            <div className="stack compact memoryForm" key={idx}>
              <div className="row">
                <input
                  style={{ flex: 1 }}
                  placeholder="LoRA name or Civitai ID"
                  aria-label={'LoRA ' + (idx + 1) + ' name'}
                  value={lora.name}
                  onChange={(e) => {
                    const next = form.loras.map((l, i) => (i === idx ? { ...l, name: e.target.value } : l));
                    patch('loras', next);
                  }}
                />
                <Btn
                  icon="X"
                  label={'Remove LoRA ' + (idx + 1)}
                  run={() => patch('loras', form.loras.filter((_, i) => i !== idx))}
                />
              </div>
              <div className="loraRow">
                <label>
                  Model
                  <input
                    type="number"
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
                label="Civitai Version ID"
                checked={Boolean(lora.is_version)}
                change={(v) => {
                  const next = form.loras.map((l, i) => (i === idx ? { ...l, is_version: v } : l));
                  patch('loras', next);
                }}
              />
            </div>
          ))}
          {form.loras.length < 5 && (
            <button
              type="button"
              onClick={() => patch('loras', [...form.loras, { name: '', model: 1, clip: 1 }])}
            >
              + Add LoRA
            </button>
          )}
        </div>
      </details>

      <details className="group samplerSection">
        <summary>More settings</summary>
        <div className="stack compact">
          <label>
            Sampler
            <select value={form.sampler} onChange={(e) => patch('sampler', e.target.value)}>
              {HORDE_SAMPLERS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scheduler
            <select value={form.scheduler} onChange={(e) => patch('scheduler', e.target.value)}>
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
            <select value={form.upscaler} onChange={(e) => patch('upscaler', e.target.value)}>
              <option value="">None</option>
              {HORDE_UPSCALERS.filter(Boolean).map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <label>
            Face fixer
            <select value={form.faceFixer} onChange={(e) => patch('faceFixer', e.target.value)}>
              <option value="">None</option>
              {HORDE_FACE_FIXERS.filter(Boolean).map((f) => (
                <option key={f} value={f}>
                  {f}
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
          <Switch label="Trusted workers only" checked={form.trustedWorkers} change={(v) => patch('trustedWorkers', v)} />
          <Switch label="Allow slow workers" checked={form.slowWorkers} change={(v) => patch('slowWorkers', v)} />
          <Switch label="Auto-downgrade if unfunded" checked={form.allowDowngrade} change={(v) => patch('allowDowngrade', v)} />
          <Switch label="Share with LAION (-2 kudos)" checked={form.shared} change={(v) => patch('shared', v)} />
        </div>
      </details>

      {activeJob ? (
        <div className="stack compact memoryForm">
          <div className="row">
            <strong>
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
          <progress max={100} value={activeJob.progress ?? undefined} />
        </div>
      ) : (
        <button
          type="button"
          className="primary mediaGenerate"
          disabled={busy || !form.prompt.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await act('hordeRun', {
                room: room.id,
                values: buildSubmitValues(form),
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          Generate on AI Horde
        </button>
      )}

      {!!latestAssets.length && (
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

  return (
    <div className="stack">
      <div className="row workflowSearch">
        <input
          placeholder="Search AI Horde models & styles…"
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

      <details className="group mediaConnectionSettings">
        <summary>
          AI Horde Connection · {horde.enabled ? (horde.anonymous ? 'Anonymous' : 'API key set') : 'Off'}
        </summary>
        <div className="stack compact memoryForm">
          {status?.ok && (
            <small>
              Connected as <strong>{status.username}</strong>
              {status.kudos != null && !status.anonymous ? ` · ${status.kudos.toLocaleString()} kudos` : ''}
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

      <div className="stack compact">
        <strong>Active Models · {filteredModels.length}</strong>
        {!filteredModels.length && <small>{loadingCatalog ? 'Loading models…' : 'No matching models.'}</small>}
        {filteredModels.slice(0, 40).map((m) => (
          <button
            type="button"
            key={m.name}
            className="row hordeModelRow"
            onClick={() => onSelectModel(m.name)}
          >
            <span className="hordeModelName">{m.name}</span>
            <i />
            <small>
              {m.count}w · ~{m.eta}s
            </small>
          </button>
        ))}
      </div>

      {!!filteredStyles.length && (
        <div className="stack compact">
          <strong>Popular Styles · {filteredStyles.length}</strong>
          {filteredStyles.slice(0, 20).map((s) => (
            <button
              type="button"
              key={s.id}
              className="row hordeModelRow"
              onClick={() => onSelectStyle(s.name)}
            >
              <span className="hordeModelName">{s.name}</span>
              <i />
              <small>{s.models[0] || s.tags[0] || 'Style'}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
