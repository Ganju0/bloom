import { spawnSync } from 'node:child_process';
import { deflateSync, inflateSync } from 'node:zlib';

export const THUMB_MAX = 256;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let ffmpegSupport = null;

function detectFfmpeg() {
  if (ffmpegSupport) return ffmpegSupport;
  const check = spawnSync('ffmpeg', ['-version'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
  if (check.error || check.status !== 0) {
    ffmpegSupport = { available: false, webp: false };
    return ffmpegSupport;
  }
  const enc = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
  const text = enc.stdout ? enc.stdout.toString('utf8') : '';
  ffmpegSupport = { available: true, webp: /\blibwebp\b/.test(text) };
  return ffmpegSupport;
}

export function readImageDimensions(bytes, mime = '') {
  if (!bytes || bytes.length < 16) return null;
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

  // PNG: 8-byte signature + IHDR chunk (width at 16, height at 20)
  if (buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIG)) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
  }

  // GIF: "GIF87a" / "GIF89a"
  if (buf.length >= 10 && buf.subarray(0, 3).toString('ascii') === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), format: 'gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X' && buf.length >= 30) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h, format: 'webp' };
    }
    if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: 'webp' };
    }
    if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const w = 1 + (((b1 & 0x3f) << 8) | b0);
      const h = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width: w, height: h, format: 'webp' };
    }
  }

  // JPEG: SOI (0xFF 0xD8), scan for SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      while (i < buf.length && buf[i] === 0xff) i++;
      if (i >= buf.length) break;
      const marker = buf[i++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (i + 2 > buf.length) break;
      const len = buf.readUInt16BE(i);
      if (len < 2 || i + len > buf.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 <= buf.length) {
          return { width: buf.readUInt16BE(i + 5), height: buf.readUInt16BE(i + 3), format: 'jpeg' };
        }
        break;
      }
      i += len;
    }
  }

  if (String(mime).startsWith('image/')) return null;
  return null;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const body = Buffer.concat([tag, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function scalePng(bytes, maxDim, square) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatParts = [];

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) return null;
    if (type === 'IHDR' && len >= 13) {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'IDAT') {
      idatParts.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  // Pure fallback supports non-interlaced 8-bit Grayscale(0), RGB(2), GrayAlpha(4), RGBA(6)
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!width || !height || bitDepth !== 8 || !channels || interlace !== 0 || !idatParts.length) return null;
  if (!square && width <= maxDim && height <= maxDim) return null;

  const MAX_PURE_PNG_DIM = 4096;
  const MAX_PURE_PNG_PIXELS = 16 * 1024 * 1024;
  const MAX_PURE_PNG_INFLATE = 64 * 1024 * 1024;
  if (width > MAX_PURE_PNG_DIM || height > MAX_PURE_PNG_DIM) return null;
  if (width * height > MAX_PURE_PNG_PIXELS) return null;
  const expectedBytes = height * (width * channels + 1);
  if (expectedBytes > MAX_PURE_PNG_INFLATE) return null;

  let inflated;
  try {
    inflated = inflateSync(Buffer.concat(idatParts), { maxOutputLength: MAX_PURE_PNG_INFLATE });
  } catch {
    return null;
  }

  const stride = width * channels;
  if (inflated.length < height * (stride + 1)) return null;

  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const raw = inflated[rowIn + x];
      const a = x >= channels ? pixels[rowOut + x - channels] : 0;
      const b = y > 0 ? pixels[rowOut - stride + x] : 0;
      const c = x >= channels && y > 0 ? pixels[rowOut - stride + x - channels] : 0;
      let val = raw;
      if (filter === 1) val = (raw + a) & 0xff;
      else if (filter === 2) val = (raw + b) & 0xff;
      else if (filter === 3) val = (raw + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (raw + paeth(a, b, c)) & 0xff;
      pixels[rowOut + x] = val;
    }
  }

  const scale = Math.min(maxDim / width, maxDim / height);
  const outW = square ? maxDim : Math.max(1, Math.round(width * scale));
  const outH = square ? maxDim : Math.max(1, Math.round(height * scale));
  const outStride = outW * channels;
  const rawOut = Buffer.alloc(outH * (outStride + 1));

  // Box-filter downscale
  for (let y = 0; y < outH; y++) {
    const sy0 = Math.floor((y * height) / outH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / outH));
    const dstRow = y * (outStride + 1);
    rawOut[dstRow] = 0; // Filter type 0 (None)
    for (let x = 0; x < outW; x++) {
      const sx0 = Math.floor((x * width) / outW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / outW));
      const count = (sy1 - sy0) * (sx1 - sx0);
      for (let ch = 0; ch < channels; ch++) {
        let sum = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const base = sy * stride + ch;
          for (let sx = sx0; sx < sx1; sx++) sum += pixels[base + sx * channels];
        }
        rawOut[dstRow + 1 + x * channels + ch] = Math.round(sum / count);
      }
    }
  }

  return { rawOut, outW, outH, channels, colorType };
}

// The automatic glass palette needs the pixels, without an encode/decode round trip.
export function pngSample(bytes, size) {
  const scaled = scalePng(bytes, size, true);
  if (!scaled) return null;
  const { rawOut, channels } = scaled;
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const src = i * channels + Math.floor(i / size) + 1; // skip each row's filter byte
    pixels[4 * i] = rawOut[src];
    pixels[4 * i + 1] = rawOut[src + (channels >= 3 ? 1 : 0)];
    pixels[4 * i + 2] = rawOut[src + (channels >= 3 ? 2 : 0)];
    pixels[4 * i + 3] = channels % 2 ? 255 : rawOut[src + channels - 1];
  }
  return pixels;
}

export function resizePngPure(bytes, maxDim = THUMB_MAX) {
  const scaled = scalePng(bytes, maxDim, false);
  if (!scaled) return null;
  const { rawOut, outW, outH, colorType } = scaled;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(outW, 0);
  ihdr.writeUInt32BE(outH, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(rawOut, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return { bytes: png, mime: 'image/png', ext: '.png', width: outW, height: outH };
}

function resizeViaFfmpeg(bytes, maxDim = THUMB_MAX) {
  const ff = detectFfmpeg();
  if (!ff.available) return null;
  const useWebp = ff.webp;
  const args = [
    '-hide_banner',
    '-v',
    'error',
    '-i',
    'pipe:0',
    '-vf',
    `scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease`,
    '-frames:v',
    '1',
    '-f',
    useWebp ? 'webp' : 'image2pipe',
    '-vcodec',
    useWebp ? 'libwebp' : 'png',
    ...(useWebp ? ['-quality', '80'] : []),
    'pipe:1',
  ];
  const res = spawnSync('ffmpeg', args, {
    input: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
    maxBuffer: 4 * 1024 * 1024,
    timeout: 10000,
  });
  if (res.error || res.status !== 0 || !res.stdout || res.stdout.length < 16) return null;
  const mime = useWebp ? 'image/webp' : 'image/png';
  const ext = useWebp ? '.webp' : '.png';
  const dims = readImageDimensions(res.stdout, mime);
  return {
    bytes: res.stdout,
    mime,
    ext,
    width: dims?.width || maxDim,
    height: dims?.height || maxDim,
  };
}

export function generateThumbnail(bytes, mime = '', maxDim = THUMB_MAX, { preferPure = false } = {}) {
  const m = String(mime || '').toLowerCase();
  if (!m.startsWith('image/') || m === 'image/svg+xml') return null;
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 16) return null;

  const dims = readImageDimensions(buf, m);
  if (dims && dims.width <= maxDim && dims.height <= maxDim) {
    return null;
  }

  if (!preferPure) {
    const viaFf = resizeViaFfmpeg(buf, maxDim);
    if (viaFf) return viaFf;
  }
  return resizePngPure(buf, maxDim);
}
