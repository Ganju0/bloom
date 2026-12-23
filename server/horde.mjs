const HORDE_DEFAULT_URL = 'https://aihorde.net/api/v2';
const HORDE_ANON_KEY = '0000000000';
const HORDE_CLIENT_AGENT = 'Bloom:1.0:https://github.com/Ganju0/bloom';

export { HORDE_DEFAULT_URL, HORDE_ANON_KEY, HORDE_CLIENT_AGENT };

export const HORDE_SAMPLERS = [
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

const SAMPLER_SET = new Set(HORDE_SAMPLERS);

export const HORDE_SCHEDULERS = [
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

const SCHEDULER_SET = new Set(HORDE_SCHEDULERS);

export const HORDE_UPSCALERS = [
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

export const HORDE_FACE_FIXERS = [
  'GFPGAN',
  'GFPGANv1.3',
  'CodeFormers',
  'RestoreFormer',
];

export const HORDE_POST_PROCESSORS = [
  ...HORDE_UPSCALERS,
  ...HORDE_FACE_FIXERS,
  'strip_background',
];

const UPSCALER_SET = new Set(HORDE_UPSCALERS);
const POST_PROCESSOR_SET = new Set(HORDE_POST_PROCESSORS);

export const HORDE_SOURCE_PROCESSING = ['img2img', 'inpainting', 'outpainting', 'remix'];
const SOURCE_PROCESSING_SET = new Set(HORDE_SOURCE_PROCESSING);

const MAX_LORAS = 5;
const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/gif']);

const RC_MESSAGES = {
  InvalidAPIKey: 'AI Horde rejected the API key. Check your key or switch to Anonymous mode.',
  BadClientAgent: 'AI Horde rejected the Client-Agent header.',
  AnonForbidden: 'AI Horde currently restricts anonymous requests for this option. Add a free API key.',
  KudosUpfront: 'This generation requires upfront kudos. Reduce resolution/steps, enable Auto-downgrade, or add an API key with kudos.',
  TooManyLoras: 'AI Horde supports at most 5 LoRAs per request.',
  TooManyUpscalers: 'AI Horde supports at most 1 upscaler in post-processing.',
  TooManyTIs: 'AI Horde supports at most 20 textual inversions per request.',
  InvalidSize: 'Width and height must be multiples of 64 between 64 and 3072.',
  TooManySteps: 'Step count exceeds the AI Horde limit for this model.',
  TooManyPrompts: 'AI Horde concurrency or rate limit reached. Wait a moment and try again.',
  MaintenanceMode: 'AI Horde is temporarily in maintenance mode. Try again shortly.',
  RequestNotFound: 'AI Horde request expired or was not found.',
  UnsupportedSampler: 'Selected sampler is not supported by this AI Horde model.',
  CorruptPrompt: 'AI Horde rejected the prompt format.',
  InpaintingMissingMask: 'Inpainting requires a source mask or an image with an alpha channel.',
};

const RC_ERROR_CODES = {
  InvalidAPIKey: 'invalid_api_key',
  BadClientAgent: 'bad_client_agent',
  AnonForbidden: 'anon_forbidden',
  KudosUpfront: 'kudos_upfront',
  TooManyLoras: 'validation_error',
  TooManyUpscalers: 'validation_error',
  InvalidSize: 'validation_error',
  TooManySteps: 'validation_error',
  TooManyPrompts: 'rate_limited',
  MaintenanceMode: 'maintenance_mode',
  RequestNotFound: 'request_expired',
};

export function hordeEndpoint(input) {
  const raw = String(input || '').trim();
  if (!raw) return HORDE_DEFAULT_URL;
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw Error('Enter a valid HTTP or HTTPS AI Horde API URL.');
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
    throw Error('Enter an HTTP/HTTPS AI Horde URL without credentials or query parameters.');
  }
  if (u.protocol === 'http:') {
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!(h === 'localhost' || h === '127.0.0.1' || h === '::1')) {
      throw Error('AI Horde URL must use HTTPS (plain HTTP is only allowed for localhost testing).');
    }
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function sanitizeHordeError(err, secretKey = '') {
  let msg = typeof err === 'string' ? err : err?.message || 'AI Horde request failed.';
  if (secretKey && secretKey !== HORDE_ANON_KEY) {
    msg = msg.split(secretKey).join('[redacted]');
  }
  msg = msg
    .replace(/"?apikey"?\s*[=:]\s*["']?[A-Za-z0-9_-]{4,}["']?/gi, 'apikey=[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@/gi, 'https://[redacted]@')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return msg.slice(0, 400) || 'AI Horde request failed.';
}

function networkErrorDetail(err, secretKey = '') {
  const raw = sanitizeHordeError(err, secretKey);
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timed?\s*out/i.test(raw)) {
    return 'request timed out';
  }
  if (/fetch failed|failed to fetch|networkerror|load failed|econnrefused|enotfound|econnreset|eai_again/i.test(raw)) {
    return 'could not connect to the server';
  }
  return raw;
}

function withDiagnostic(err, diagnostic) {
  err.diagnostic = diagnostic;
  return err;
}

export function snap64(val, fallback = 512) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(64, Math.min(3072, n));
  return Math.max(64, Math.min(3072, Math.round(clamped / 64) * 64));
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeLoras(rawLoras) {
  if (!Array.isArray(rawLoras) || !rawLoras.length) return [];
  const clean = [];
  for (const item of rawLoras) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, 255);
    if (!name) continue;
    const isVersion = Boolean(item.is_version ?? item.isVersion);
    if (isVersion && !/^\d+$/.test(name)) {
      throw Error('LoRA version ID must be a numeric Civitai version ID: ' + name);
    }
    const entry = {
      name,
      model: clampNum(item.model ?? 1, -5, 5, 1),
      clip: clampNum(item.clip ?? 1, -5, 5, 1),
      ...(isVersion ? { is_version: true } : {}),
    };
    const trigger = String(item.inject_trigger ?? item.injectTrigger ?? '').trim().slice(0, 30);
    if (trigger) entry.inject_trigger = trigger;
    clean.push(entry);
    if (clean.length > MAX_LORAS) {
      throw Error('AI Horde supports at most 5 LoRAs per generation.');
    }
  }
  return clean;
}

export function normalizePostProcessing(raw) {
  if (!Array.isArray(raw) || !raw.length) return [];
  const out = [];
  const seen = new Set();
  let upscalerCount = 0;
  for (const item of raw) {
    const name = String(item || '').trim();
    if (!name || seen.has(name)) continue;
    if (!POST_PROCESSOR_SET.has(name)) {
      throw Error('Unsupported AI Horde post-processor: ' + name);
    }
    if (UPSCALER_SET.has(name)) {
      upscalerCount++;
      if (upscalerCount > 1) {
        throw Error('AI Horde supports at most 1 upscaler in post-processing.');
      }
    }
    seen.add(name);
    out.push(name);
  }
  return out;
}

export function formatHordePrompt(positive, negative = '') {
  const pos = String(positive || '').replace(/###/g, ' ').trim();
  const neg = String(negative || '').replace(/###/g, ' ').trim();
  if (!pos) throw Error('Enter a prompt to generate an image.');
  return neg ? `${pos} ### ${neg}` : pos;
}

const ASPECT_MAP = {
  '1:1': [512, 512],
  '1:1_hd': [1024, 1024],
  '2:3': [512, 768],
  '3:2': [768, 512],
  '3:4': [768, 1024],
  '4:3': [1024, 768],
  '9:16': [576, 1024],
  '16:9': [1024, 576],
};

export function buildHordePayload(input = {}, defaults = {}) {
  const positive = String(input.prompt ?? '').trim();
  const negative = String(input.negative ?? input.negativePrompt ?? '').trim();
  const prompt = formatHordePrompt(positive, negative);

  let width = input.width;
  let height = input.height;
  if ((!width || !height) && input.aspectRatio && ASPECT_MAP[input.aspectRatio]) {
    [width, height] = ASPECT_MAP[input.aspectRatio];
  }
  width = snap64(width ?? defaults.width ?? 512, 512);
  height = snap64(height ?? defaults.height ?? 512, 512);

  const samplerRaw = String(input.sampler ?? input.sampler_name ?? defaults.sampler ?? 'k_euler_a').trim();
  const sampler_name = SAMPLER_SET.has(samplerRaw) ? samplerRaw : 'k_euler_a';

  const schedulerRaw = String(input.scheduler ?? '').trim();
  const scheduler = schedulerRaw && SCHEDULER_SET.has(schedulerRaw) ? schedulerRaw : '';

  const steps = Math.round(clampNum(input.steps ?? defaults.steps ?? 25, 1, 500, 25));
  const cfg_scale = clampNum(input.cfg ?? input.cfg_scale ?? defaults.cfg ?? 7, 0, 100, 7);
  const clip_skip = Math.round(clampNum(input.clipSkip ?? input.clip_skip ?? 1, 1, 12, 1));
  const n = Math.round(clampNum(input.n ?? input.batch ?? 1, 1, 20, 1));
  const karras = Boolean(input.karras ?? true);
  const tiling = Boolean(input.tiling ?? false);
  const hires_fix = Boolean(input.hiresFix ?? input.hires_fix ?? false);

  const loras = normalizeLoras(input.loras);
  const post_processing = normalizePostProcessing(input.postProcessing ?? input.post_processing);

  const params = {
    sampler_name,
    cfg_scale,
    width,
    height,
    steps,
    n,
    clip_skip,
    tiling,
    hires_fix,
    ...(scheduler ? { scheduler } : { karras }),
  };

  if (hires_fix && input.hiresDenoisingStrength != null && input.hiresDenoisingStrength !== '') {
    params.hires_fix_denoising_strength = clampNum(input.hiresDenoisingStrength, 0.01, 1.0, 0.65);
  }

  const rawSeed = input.seed;
  if (rawSeed !== undefined && rawSeed !== null && rawSeed !== '' && rawSeed !== -1 && String(rawSeed) !== '-1' && String(rawSeed).toLowerCase() !== 'random') {
    params.seed = String(rawSeed).trim().slice(0, 64);
  }

  if (loras.length) params.loras = loras;
  if (post_processing.length) {
    params.post_processing = post_processing;
    if (
      post_processing.some((p) => HORDE_FACE_FIXERS.includes(p)) &&
      input.facefixerStrength != null &&
      input.facefixerStrength !== ''
    ) {
      params.facefixer_strength = clampNum(input.facefixerStrength, 0, 1, 0.75);
    }
  }

  const models = [];
  if (Array.isArray(input.models)) {
    for (const m of input.models) {
      const s = String(m || '').trim();
      if (s && !models.includes(s)) models.push(s);
    }
  } else if (typeof input.model === 'string' && input.model.trim()) {
    models.push(input.model.trim());
  } else if (typeof defaults.defaultModel === 'string' && defaults.defaultModel.trim()) {
    models.push(defaults.defaultModel.trim());
  }

  const style = String(input.style ?? '').trim();

  const payload = {
    prompt,
    params,
    nsfw: Boolean(input.nsfw ?? defaults.nsfw ?? false),
    censor_nsfw: Boolean(input.censorNsfw ?? input.censor_nsfw ?? defaults.censorNsfw ?? false),
    trusted_workers: Boolean(input.trustedWorkers ?? input.trusted_workers ?? defaults.trustedWorkers ?? false),
    slow_workers: Boolean(input.slowWorkers ?? input.slow_workers ?? defaults.slowWorkers ?? true),
    r2: Boolean(input.r2 ?? defaults.r2 ?? true),
    shared: Boolean(input.shared ?? defaults.shared ?? false),
    replacement_filter: Boolean(input.replacementFilter ?? input.replacement_filter ?? true),
    allow_downgrade: Boolean(input.allowDowngrade ?? input.allow_downgrade ?? defaults.allowDowngrade ?? true),
  };

  if (models.length) payload.models = models;
  if (style && style.length >= 3 && style.length <= 1024) payload.style = style;

  if (input.sourceImageBase64) {
    payload.source_image = String(input.sourceImageBase64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    const sp = String(input.sourceProcessing ?? input.source_processing ?? 'img2img').trim();
    payload.source_processing = SOURCE_PROCESSING_SET.has(sp) ? sp : 'img2img';
    params.denoising_strength = clampNum(
      input.denoisingStrength ?? input.denoising_strength ?? 0.75,
      0.01,
      1.0,
      0.75,
    );
    if (input.sourceMaskBase64) {
      payload.source_mask = String(input.sourceMaskBase64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    }
  }

  const applied = {
    prompt: positive,
    ...(negative ? { negative } : {}),
    ...(models.length ? { model: models[0], models } : {}),
    ...(style ? { style } : {}),
    width,
    height,
    steps,
    cfg: cfg_scale,
    sampler: sampler_name,
    ...(scheduler ? { scheduler } : { karras }),
    clipSkip: clip_skip,
    n,
    ...(params.seed ? { seed: params.seed } : { seed: -1 }),
    ...(tiling ? { tiling: true } : {}),
    ...(hires_fix ? { hiresFix: true } : {}),
    ...(loras.length ? { loras } : {}),
    ...(post_processing.length ? { postProcessing: post_processing } : {}),
    ...(input.sourceImage ? { sourceImage: input.sourceImage, denoisingStrength: params.denoising_strength } : {}),
    nsfw: payload.nsfw,
    censorNsfw: payload.censor_nsfw,
    trustedWorkers: payload.trusted_workers,
    slowWorkers: payload.slow_workers,
    allowDowngrade: payload.allow_downgrade,
  };

  return { payload, applied };
}

export function detectImageMime(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp';
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  return null;
}

function parseIpv6Host(host) {
  if (!host || !host.includes(':')) return null;
  let text = host;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const parts = v4[1].split('.').map(Number);
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    text =
      text.slice(0, -v4[1].length) +
      (((parts[0] << 8) | parts[1]).toString(16) + ':' + ((parts[2] << 8) | parts[3]).toString(16));
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 ? (halves[1] ? halves[1].split(':').filter(Boolean) : []) : null;
  let groups;
  if (right !== null) {
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = left;
  }
  if (groups.length !== 8) return null;
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  return nums;
}

function isBlockedIpv6(h) {
  if (!h) return false;
  const [a, b, c, d, e, f] = h;
  if (h.every((n) => n === 0)) return true;
  // IPv4-compatible (::/96, includes ::1) and IPv4-mapped (::ffff:0:0/96).
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0 || f === 0xffff)) return true;
  // IPv4-translated (::ffff:0:0:0/96, e.g. ::ffff:0:127.0.0.1).
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0xffff && f === 0) return true;
  // NAT64 / DNS64 (64:ff9b::/96 and 64:ff9b:1::/48).
  if (a === 0x0064 && b === 0xff9b) return true;
  // 6to4 (2002::/16) and Teredo (2001:0::/32) embed IPv4 addresses.
  if (a === 0x2002) return true;
  if (a === 0x2001 && b === 0x0000) return true;
  // Unique local (fc00::/7).
  if ((a & 0xfe00) === 0xfc00) return true;
  // Link-local (fe80::/10) and site-local (fec0::/10).
  if ((a & 0xffc0) === 0xfe80 || (a & 0xffc0) === 0xfec0) return true;
  // Multicast (ff00::/8).
  if ((a & 0xff00) === 0xff00) return true;
  return false;
}

export function assertSafeDownloadUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || ''));
  } catch {
    throw withDiagnostic(Error('AI Horde returned an invalid image URL.'), {
      stage: 'download_output',
      errorCode: 'invalid_url',
      message: 'Invalid R2 image URL.',
    });
  }
  if (u.protocol !== 'https:' || u.username || u.password) {
    throw withDiagnostic(Error('AI Horde image URL must use HTTPS without credentials.'), {
      stage: 'download_output',
      errorCode: 'invalid_url',
      message: 'Rejected non-HTTPS or credentialed image download URL.',
    });
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const ipv6 = parseIpv6Host(host);
  const blocked =
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host) ||
    /^0\./.test(host) ||
    /^10\./.test(host) ||
    /^127\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    (ipv6 && isBlockedIpv6(ipv6));
  if (blocked) {
    throw withDiagnostic(Error('AI Horde returned a disallowed image download host.'), {
      stage: 'download_output',
      errorCode: 'invalid_url',
      message: 'Blocked private/loopback/metadata host in image download URL.',
    });
  }
  return u.toString();
}

const MAX_JSON_BYTES = 8 * 1024 * 1024;

async function readLimitedText(res, maxBytes) {
  if (!res?.body || typeof res.body.getReader !== 'function') {
    const declared = Number(res?.headers?.get?.('content-length') || 0);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw withDiagnostic(Error('AI Horde response exceeded the 8 MB limit.'), {
        stage: 'network',
        errorCode: 'invalid_response',
        message: 'AI Horde JSON response exceeded 8 MB.',
      });
    }
    const text = await res.text().catch(() => '');
    if (Buffer.byteLength(text) > maxBytes) {
      throw withDiagnostic(Error('AI Horde response exceeded the 8 MB limit.'), {
        stage: 'network',
        errorCode: 'invalid_response',
        message: 'AI Horde JSON response exceeded 8 MB.',
      });
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw withDiagnostic(Error('AI Horde response exceeded the 8 MB limit.'), {
          stage: 'network',
          errorCode: 'invalid_response',
          message: 'AI Horde JSON response exceeded 8 MB.',
        });
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

export function createHordeClient({
  fetcher = fetch,
  pollIntervalMs = 2500,
  impossibleGraceMs = 15000,
  maxWaitMs = 18 * 60 * 1000,
  checkAttempts = 3,
  retryDelayMs = 400,
} = {}) {
  function headersFor(apiKey, withJson = false) {
    const key = String(apiKey || '').trim() || HORDE_ANON_KEY;
    return {
      apikey: key,
      'Client-Agent': HORDE_CLIENT_AGENT,
      ...(withJson ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  async function requestJson(url, opts = {}, secretKey = '') {
    let res;
    try {
      res = await fetcher(url, opts);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      const detail = networkErrorDetail(e, secretKey);
      throw withDiagnostic(Error('Could not reach AI Horde: ' + detail), {
        stage: 'network',
        errorCode: 'network_error',
        message: detail,
      });
    }
    const text = await readLimitedText(res, MAX_JSON_BYTES);
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {}

    if (!res.ok) {
      const rc = data?.rc || '';
      const detail = data?.errors
        ? Object.entries(data.errors)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; ')
        : '';
      const rawMsg = RC_MESSAGES[rc] || data?.message || `AI Horde returned HTTP ${res.status}.`;
      const fullMsg = sanitizeHordeError(detail ? `${rawMsg} (${detail})` : rawMsg, secretKey);
      const errorCode =
        RC_ERROR_CODES[rc] ||
        (res.status === 401
          ? 'invalid_api_key'
          : res.status === 429
            ? 'rate_limited'
            : res.status === 503
              ? 'maintenance_mode'
              : res.status >= 400 && res.status < 500
                ? 'http_4xx'
                : 'http_5xx');
      throw withDiagnostic(Error(fullMsg), {
        stage: 'submit',
        errorCode,
        rc: rc || null,
        httpStatus: res.status,
        message: fullMsg,
      });
    }
    return data;
  }

  async function status(baseUrl = HORDE_DEFAULT_URL, apiKey = HORDE_ANON_KEY) {
    const base = hordeEndpoint(baseUrl);
    const key = String(apiKey || '').trim() || HORDE_ANON_KEY;
    let hbRes;
    try {
      hbRes = await fetcher(base + '/status/heartbeat', {
        headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
        signal: AbortSignal.timeout(10000),
      });
    } catch (e) {
      throw Error('Could not reach AI Horde: ' + networkErrorDetail(e, key));
    }
    if (!hbRes.ok) {
      throw Error('AI Horde heartbeat check failed (HTTP ' + hbRes.status + ').');
    }
    const user = await requestJson(
      base + '/find_user',
      {
        headers: headersFor(key),
        signal: AbortSignal.timeout(10000),
      },
      key,
    );
    const anonymous = key === HORDE_ANON_KEY || user?.id === 0;
    return {
      ok: true,
      baseUrl: base,
      anonymous,
      username: String(user?.username || (anonymous ? 'Anonymous#0' : 'Registered user')),
      userId: user?.id ?? null,
      kudos: typeof user?.kudos === 'number' ? Math.round(user.kudos) : null,
      trusted: Boolean(user?.trusted),
      concurrency: user?.concurrency ?? null,
      workerCount: user?.worker_count ?? 0,
    };
  }

  async function listModels(baseUrl = HORDE_DEFAULT_URL) {
    const base = hordeEndpoint(baseUrl);
    const data = await requestJson(
      base + '/status/models?type=image&model_state=known',
      {
        headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
        signal: AbortSignal.timeout(15000),
      },
    );
    const list = Array.isArray(data) ? data : [];
    return list
      .filter((m) => m && typeof m.name === 'string')
      .map((m) => ({
        name: m.name,
        count: Number(m.count) || 0,
        queued: Number(m.queued) || 0,
        jobs: Number(m.jobs) || 0,
        eta: Number(m.eta) || 0,
        performance: Number(m.performance) || 0,
        type: m.type || 'image',
      }))
      .sort((a, b) => (Number(b.count > 0) - Number(a.count > 0)) || a.eta - b.eta || b.count - a.count || a.name.localeCompare(b.name));
  }

  async function listStyles(baseUrl = HORDE_DEFAULT_URL, { sort = 'popular', page = 1, tag = '', model = '' } = {}) {
    const base = hordeEndpoint(baseUrl);
    const qs = new URLSearchParams({
      sort: sort === 'age' ? 'age' : 'popular',
      page: String(Math.max(1, Number(page) || 1)),
    });
    if (tag) qs.set('tag', tag);
    if (model) qs.set('model', model);
    const data = await requestJson(
      base + '/styles/image?' + qs.toString(),
      {
        headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
        signal: AbortSignal.timeout(15000),
      },
    );
    const list = Array.isArray(data) ? data : [];
    return list
      .filter((s) => s && typeof s.name === 'string')
      .map((s) => ({
        id: String(s.id || s.name),
        name: s.name,
        info: String(s.info || '').slice(0, 240),
        prompt: String(s.prompt || ''),
        models: Array.isArray(s.models) ? s.models : [],
        tags: Array.isArray(s.tags) ? s.tags : [],
        nsfw: Boolean(s.nsfw),
        useCount: Number(s.use_count) || 0,
        creator: String(s.creator || ''),
      }));
  }

  async function submitGeneration(baseUrl, apiKey, payload) {
    const base = hordeEndpoint(baseUrl);
    const key = String(apiKey || '').trim() || HORDE_ANON_KEY;
    const data = await requestJson(
      base + '/generate/async',
      {
        method: 'POST',
        headers: headersFor(key, true),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      },
      key,
    );
    if (!data?.id) {
      throw withDiagnostic(Error('AI Horde did not return a request ID.'), {
        stage: 'submit',
        errorCode: 'invalid_response',
        message: 'Missing request ID in /generate/async response.',
      });
    }
    return {
      id: String(data.id),
      kudos: typeof data.kudos === 'number' ? data.kudos : null,
      warnings: Array.isArray(data.warnings)
        ? data.warnings.map((w) =>
            w && typeof w === 'object'
              ? { ...w, ...(w.message ? { message: sanitizeHordeError(String(w.message), key) } : {}) }
              : w,
          )
        : [],
      message: data.message ? sanitizeHordeError(String(data.message), key) : '',
    };
  }

  async function checkGeneration(baseUrl, id, signal) {
    const base = hordeEndpoint(baseUrl);
    return requestJson(base + '/generate/check/' + encodeURIComponent(id), {
      headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
  }

  async function getStatus(baseUrl, id, signal) {
    const base = hordeEndpoint(baseUrl);
    return requestJson(base + '/generate/status/' + encodeURIComponent(id), {
      headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
    });
  }

  async function cancelGeneration(baseUrl, id, apiKey = '') {
    if (!id) return { ok: false, generations: [] };
    try {
      const base = hordeEndpoint(baseUrl);
      const headers = {
        'Client-Agent': HORDE_CLIENT_AGENT,
        ...(apiKey ? { apikey: String(apiKey).trim() } : {}),
      };
      const res = await fetcher(base + '/generate/status/' + encodeURIComponent(id), {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return { ok: false, generations: [] };
      let data = {};
      try {
        const text = await readLimitedText(res, MAX_JSON_BYTES);
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }
      return { ok: true, generations: Array.isArray(data?.generations) ? data.generations : [] };
    } catch {
      return { ok: false, generations: [] };
    }
  }

  async function waitForGeneration(baseUrl, id, signal, onProgress, apiKey = '') {
    signal?.throwIfAborted();
    const deadline = Date.now() + maxWaitMs;
    let impossibleSince = 0;
    let cancelled = false;
    const cancelOnce = async () => {
      if (cancelled) return;
      cancelled = true;
      await cancelGeneration(baseUrl, id, apiKey);
    };
    const delay = (ms) =>
      new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    async function retryTransient(fn) {
      let lastErr;
      const attempts = Math.max(1, checkAttempts);
      for (let attempt = 1; attempt <= attempts; attempt++) {
        signal?.throwIfAborted();
        try {
          return await fn();
        } catch (e) {
          if (signal?.aborted) throw signal.reason ?? e;
          lastErr = e;
          if (attempt < attempts) await delay(Math.max(0, retryDelayMs));
        }
      }
      throw lastErr;
    }

    try {
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const check = await retryTransient(() => checkGeneration(baseUrl, id, signal));
        signal?.throwIfAborted();

        if (check.faulted) {
          throw withDiagnostic(Error('AI Horde generation faulted on the worker.'), {
            stage: 'execution',
            errorCode: 'horde_faulted',
            message: 'AI Horde marked request as faulted.',
          });
        }

        if (check.done) {
          return await retryTransient(() => getStatus(baseUrl, id, signal));
        }

        if (check.is_possible === false) {
          if (!impossibleSince) impossibleSince = Date.now();
          if (Date.now() - impossibleSince >= impossibleGraceMs) {
            throw withDiagnostic(
              Error('No online AI Horde worker can currently fulfill this model/settings combination.'),
              {
                stage: 'execution',
                errorCode: 'no_eligible_worker',
                message: 'AI Horde reported is_possible=false with no eligible workers.',
              },
            );
          }
        } else {
          impossibleSince = 0;
        }

        const waitTime = Number(check.wait_time) || 0;
        const finished = Number(check.finished) || 0;
        const processing = Number(check.processing) || 0;
        const waiting = Number(check.waiting) || 0;
        const totalJobs = waiting + processing + finished;
        // ETA shrink is misleading while queued (a long anonymous queue can reach
        // 80% while still hundreds of places back). Only show bounded batch
        // progress once multiple prompts are actually finishing.
        const percent =
          totalJobs > 1 && finished > 0 ? Math.min(95, Math.round((100 * finished) / totalJobs)) : null;

        let stage = 'Queued on AI Horde';
        if (check.is_possible === false) {
          stage = 'Waiting for eligible worker…';
        } else if (processing > 0) {
          stage = waitTime > 0 ? `Generating (~${waitTime}s)` : 'Generating on worker…';
        } else if (check.queue_position > 0) {
          stage = waitTime > 0 ? `Queue #${check.queue_position} (~${waitTime}s)` : `Queue #${check.queue_position}`;
        } else if (waitTime > 0) {
          stage = `Queued (~${waitTime}s)`;
        }

        onProgress?.({
          stage,
          percent,
          queuePosition: check.queue_position ?? null,
          waitTime,
          finished,
          processing,
          waiting,
          eligibleWorkers: check.eligible_workers ?? null,
          mightStall: Boolean(check.might_stall),
          isPossible: check.is_possible !== false,
          kudos: check.kudos ?? null,
        });

        await delay(Math.max(50, Math.min(4000, pollIntervalMs)));
      }

      throw withDiagnostic(Error('AI Horde generation timed out.'), {
        stage: 'timeout',
        errorCode: 'timeout',
        message: 'AI Horde request exceeded wait timeout.',
      });
    } catch (e) {
      // Aborted jobs are cancelled by the caller; every other failure/timeout/
      // impossible result must clean up the remote request.
      if (!signal?.aborted) await cancelOnce();
      throw e;
    }
  }

  async function downloadGeneration(gen, index = 0) {
    if (!gen?.img || typeof gen.img !== 'string') {
      throw withDiagnostic(Error('AI Horde returned an empty image payload.'), {
        stage: 'download_output',
        errorCode: 'no_output',
        message: 'Generation entry missing img field.',
      });
    }
    let bytes;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(gen.img)) {
      const safeUrl = assertSafeDownloadUrl(gen.img);
      const res = await fetcher(safeUrl, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!res.ok) {
        throw withDiagnostic(Error('Could not download AI Horde image (HTTP ' + res.status + ').'), {
          stage: 'download_output',
          errorCode: 'download_failed',
          httpStatus: res.status,
          message: 'R2 image download failed with HTTP ' + res.status,
        });
      }
      const contentLen = Number(res.headers?.get?.('content-length') || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_MEDIA_BYTES) {
        throw withDiagnostic(Error('Downloaded AI Horde image exceeds the 24 MB limit.'), {
          stage: 'download_output',
          errorCode: 'invalid_output',
          message: 'Image Content-Length exceeds 24 MB: ' + contentLen,
        });
      }
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > MAX_MEDIA_BYTES) {
              await reader.cancel().catch(() => {});
              throw withDiagnostic(Error('Downloaded AI Horde image exceeds the 24 MB limit.'), {
                stage: 'download_output',
                errorCode: 'invalid_output',
                message: 'Image stream exceeded 24 MB limit.',
              });
            }
            chunks.push(Buffer.from(value));
          }
        } finally {
          reader.releaseLock?.();
        }
        bytes = Buffer.concat(chunks, total);
      } else {
        bytes = Buffer.from(await res.arrayBuffer());
      }
    } else {
      const b64 = gen.img.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      const maxBase64 = Math.ceil((MAX_MEDIA_BYTES * 4) / 3) + 4;
      if (b64.length > maxBase64) {
        throw withDiagnostic(Error('Base64 image payload exceeds 24 MB limit.'), {
          stage: 'download_output',
          errorCode: 'invalid_output',
          message: 'Base64 image payload exceeds 24 MB limit (pre-decode): ' + b64.length + ' chars',
        });
      }
      bytes = Buffer.from(b64, 'base64');
    }

    if (!bytes.length || bytes.length > MAX_MEDIA_BYTES) {
      throw withDiagnostic(Error('Downloaded AI Horde image is empty or exceeds the 24 MB limit.'), {
        stage: 'download_output',
        errorCode: 'invalid_output',
        message: 'Image size out of bounds: ' + bytes.length,
      });
    }

    const mime = detectImageMime(bytes);
    if (!mime) {
      throw withDiagnostic(Error('AI Horde returned an unsupported or invalid image format.'), {
        stage: 'download_output',
        errorCode: 'invalid_mime',
        message: 'Downloaded bytes failed image signature validation.',
      });
    }

    const ext = mime === 'image/png' ? '.png' : mime === 'image/jpeg' ? '.jpg' : mime === 'image/gif' ? '.gif' : '.webp';
    return {
      bytes,
      mime,
      filename: `horde-${gen.id || index}${ext}`,
      seed: gen.seed != null ? String(gen.seed) : null,
      model: gen.model || null,
      workerId: gen.worker_id || null,
      workerName: gen.worker_name || null,
      censored: Boolean(gen.censored),
      genMetadata: Array.isArray(gen.gen_metadata) ? gen.gen_metadata : [],
    };
  }

  return {
    status,
    listModels,
    listStyles,
    submitGeneration,
    checkGeneration,
    getStatus,
    cancelGeneration,
    waitForGeneration,
    downloadGeneration,
  };
}

export const hordeTools = [
  {
    type: 'function',
    function: {
      name: 'horde_list_models',
      description:
        'List currently active AI Horde image generation models, sorted by online worker count and queue ETA.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Optional substring filter on model name (e.g. "flux", "sdxl", "anime", "pony").',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 50,
            description: 'Maximum models to return (default 20).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'horde_list_styles',
      description:
        'List popular AI Horde image styles (prompt templates + recommended models/params) that can be passed as `style` to horde_generate.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Optional filter by style name, tag, or model.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 25,
            description: 'Maximum styles to return (default 15).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'horde_send_to_studio',
      description:
        'Send a drafted AI Horde prompt, model, and settings to the Media Studio Create UI so the user can review, tweak, and generate manually without spending kudos.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Positive image prompt.' },
          negative: { type: 'string', description: 'Optional negative prompt.' },
          model: { type: 'string', description: 'Optional AI Horde model name.' },
          style: { type: 'string', description: 'Optional AI Horde style name or ID.' },
          width: { type: 'integer', description: 'Image width (multiple of 64, 64-3072).' },
          height: { type: 'integer', description: 'Image height (multiple of 64, 64-3072).' },
          aspectRatio: { type: 'string', enum: ['1:1', '1:1_hd', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
          steps: { type: 'integer', description: 'Sampling steps (1-500).' },
          cfg: { type: 'number', description: 'CFG guidance scale (0-100).' },
          sampler: { type: 'string', description: 'AI Horde sampler name (e.g. k_euler_a, k_dpmpp_2m).' },
          seed: { type: 'string', description: 'Optional fixed seed (omit for random).' },
          sourceImage: { type: 'string', description: 'Optional Gallery image reference ("media:<id>") for img2img.' },
          denoisingStrength: { type: 'number', description: 'img2img denoising strength (0.01-1.0).' },
          preset: { type: 'string', description: 'Optional saved AI Horde preset name.' },
          openStudio: { type: 'boolean', description: 'If true, open Media Studio on the user screen.' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'horde_generate',
      description:
        'Generate one or more images on AI Horde (text-to-image or img2img with optional style, LoRAs, and post-processing). Result renders inline in chat and saves to the Gallery.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Positive image prompt.' },
          negative: { type: 'string', description: 'Optional negative prompt.' },
          model: { type: 'string', description: 'AI Horde model name (from horde_list_models). Omit to use default.' },
          style: { type: 'string', description: 'Optional AI Horde style name or ID.' },
          width: { type: 'integer', description: 'Image width (multiple of 64, 64-3072).' },
          height: { type: 'integer', description: 'Image height (multiple of 64, 64-3072).' },
          aspectRatio: { type: 'string', enum: ['1:1', '1:1_hd', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
          steps: { type: 'integer', description: 'Sampling steps (default 25).' },
          cfg: { type: 'number', description: 'CFG guidance scale (default 7).' },
          sampler: { type: 'string', description: 'Sampler name (default k_euler_a).' },
          scheduler: { type: 'string', description: 'Optional scheduler name (overrides karras).' },
          karras: { type: 'boolean', description: 'Enable Karras noise schedule (default true).' },
          clipSkip: { type: 'integer', description: 'CLIP skip (1-12).' },
          hiresFix: { type: 'boolean', description: 'Enable Hires Fix.' },
          tiling: { type: 'boolean', description: 'Enable seamless tiling.' },
          n: { type: 'integer', minimum: 1, maximum: 4, description: 'Number of images to generate (default 1).' },
          seed: { type: 'string', description: 'Optional fixed seed (omit for random).' },
          sourceImage: { type: 'string', description: 'Optional Gallery image reference ("media:<id>") for img2img.' },
          denoisingStrength: { type: 'number', description: 'img2img denoising strength (0.01-1.0, default 0.75).' },
          loras: {
            type: 'array',
            maxItems: 5,
            description: 'Optional list of up to 5 LoRAs: [{ name, model?, clip?, inject_trigger?, is_version? }].',
            items: { type: 'object' },
          },
          postProcessing: {
            type: 'array',
            description: 'Optional post-processors (e.g. ["RealESRGAN_x4plus", "GFPGAN"]). Max 1 upscaler.',
            items: { type: 'string' },
          },
          preset: { type: 'string', description: 'Optional saved AI Horde preset name.' },
          setWallpaper: {
            type: 'string',
            enum: ['both', 'desktop', 'mobile'],
            description: 'Optional: automatically set the generated image as this room’s wallpaper once finished.',
          },
        },
        required: ['prompt'],
      },
    },
  },
];
