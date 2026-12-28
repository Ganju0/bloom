import { useEffect, useState } from 'react';
import { lookDefaults, type Look } from './api';

type Palette = { url: string; tint: string; light: number };
const fallback = { url: '', tint: lookDefaults.accent, light: 0.7 };

// Sample once per wallpaper, off the scroll and token streaming paths.
function sample(image: HTMLImageElement, url: string): Palette {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return fallback;
  ctx.drawImage(image, 0, 0, 32, 32);
  const pixels = ctx.getImageData(0, 0, 32, 32).data;
  return analyze(pixels, url);
}
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255,
    gn = g / 255,
    bn = b / 255;
  const max = Math.max(rn, gn, bn),
    min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === rn
      ? (gn - bn) / d + (gn < bn ? 6 : 0)
      : max === gn
        ? (bn - rn) / d + 2
        : (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number) {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0,
    g = 0,
    b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return (
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round(Math.min(255, Math.max(0, (v + m) * 255)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export function analyze(pixels: Uint8ClampedArray, url: string): Palette {
  const levels: number[] = [];
  const BINS = 24;
  const bins = Array.from({ length: BINS }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let totalW = 0;
  let validPx = 0;
  const side = Math.round(Math.sqrt(pixels.length / 4)) || 1;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4);
    if (a < 128) continue;
    validPx++;
    const lum = (0.213 * r + 0.715 * g + 0.072 * b) / 255;
    levels.push(lum);
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      d = max - min;
    if (d < 10) continue;
    const [h, s] = rgbToHsl(r, g, b);
    const idx = i / 4;
    const x = idx % side,
      y = Math.floor(idx / side);
    const yNorm = side > 1 ? y / (side - 1) : 0.5;
    const xNorm = side > 1 ? Math.abs(x / (side - 1) - 0.5) * 2 : 0;
    // Gently favor subject mid-tones over top-edge skies, near-black shadows and blown highlights.
    const spatial = (yNorm < 0.28 ? 0.5 : yNorm < 0.85 ? 1.15 : 0.85) * (1 - 0.25 * xNorm);
    const lumWeight = lum < 0.12 ? 0.35 : lum > 0.92 ? 0.45 : 1;
    const w = d * (0.4 + 0.6 * s) * spatial * lumWeight;
    const bi = Math.floor(h / (360 / BINS)) % BINS;
    bins[bi].w += w;
    bins[bi].r += r * w;
    bins[bi].g += g * w;
    bins[bi].b += b * w;
    totalW += w;
  }
  if (!levels.length) return fallback;
  levels.sort((a, b) => a - b);
  const light = levels[Math.floor(levels.length * 0.9)];
  if (totalW < validPx * 4) return { url, tint: '#c3c8dc', light };
  let best = 0,
    bestScore = -1;
  for (let i = 0; i < BINS; i++) {
    const score = bins[(i - 1 + BINS) % BINS].w * 0.6 + bins[i].w + bins[(i + 1) % BINS].w * 0.6;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  let sr = 0,
    sg = 0,
    sb = 0,
    sw = 0;
  for (const off of [-1, 0, 1]) {
    const bin = bins[(best + off + BINS) % BINS];
    const f = off === 0 ? 1 : 0.65;
    sr += bin.r * f;
    sg += bin.g * f;
    sb += bin.b * f;
    sw += bin.w * f;
  }
  const [h, s, l] = rgbToHsl(sr / sw, sg / sw, sb / sw);
  // Keep accents calm and harmonious instead of stretching pastel art into neon.
  const nextS = Math.min(0.62, Math.max(0.22, s * 0.78 + 0.08));
  const nextL = Math.min(0.76, Math.max(0.64, 0.66 + (l - 0.5) * 0.18));
  return { url, tint: hslToHex(h, nextS, nextL), light };
}

// Preserve the chosen hue even for a very light or very dark accent. Limit
// saturation and lightness separately so yellow and blue both support white
// type. A gray swatch stays gray instead of picking up a fixed undertone.
export function glassTone(accent: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16));
  const [h, s] = rgbToHsl(r, g, b);
  return hslToHex(h, Math.min(0.5, s), 0.115);
}

// A deep custom tint can stay in the glass while controls use a lighter shade.
function controlColor(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const brightness = 0.213 * r + 0.715 * g + 0.072 * b;
  if (brightness >= 165) return hex;
  const lift = (165 - brightness) / (255 - brightness);
  return 'rgb(' + [r, g, b].map((c) => Math.round(c + (255 - c) * lift)).join(' ') + ')';
}

function inkOnAccent(color: string) {
  const rgb = color.startsWith('#')
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : (color.match(/\d+/g) || ['170', '184', '212']).slice(0, 3).map(Number);
  const lin = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return lum > 0.36 ? '#151416' : '#f8fafc';
}

export function useGlass(
  url: string,
  look: Look,
  mobile: boolean,
  surface?: string,
  reference?: string,
  defaultTint?: string,
) {
  const source = url || reference || '';
  const [palette, update] = useState(fallback);
  useEffect(() => {
    if (!source) return;
    const image = new Image();
    image.onload = () => {
      try {
        update(sample(image, source));
      } catch {
        update(fallback);
      }
    };
    image.src = source;
    return () => {
      image.onload = null;
    };
  }, [source]);
  const { tint, light } =
    source && palette.url === source ? palette : { ...fallback, tint: defaultTint || fallback.tint };
  const accent = look.autoTint ? tint : look.accent;
  const panel = (mobile ? look.mobile : look.opacity) / 100;
  const bubble = look.bubble / 100;
  // Put most contrast directly behind the text. Preserve both ends of each slider.
  const adapt = (value: number, bias: number) => value + bias * value * (1 - value);
  // Reserve saturated colors for the accents. A vivid painted surface over
  // bright art otherwise compounds the same hue and washes out white text.
  const channels = [1, 3, 5].map((i) => parseInt((surface || accent).slice(i, i + 2), 16));
  const spread = Math.max(...channels) - Math.min(...channels);
  const brightFloor = light > 0.72 ? Math.min(0.65, (light - 0.72) * 2.2) : 0;
  const balance = url
    ? Math.min(1, Math.max(brightFloor, Math.max(0, (spread - 42) / 65) * Math.min(1, light / 0.68)))
    : 0;
  const neutralize = (color: string, amount: number) =>
    'color-mix(in srgb, ' + color + ' ' + Math.round(100 - amount * balance) + '%, #161620)';
  // Imported palettes often pair a transparent chat with a lightly tinted
  // bubble. Over a bright still, deepen just the text surface. Keep both
  // slider endpoints and leave HTML wallpapers and dark artwork alone.
  const glare = surface && url ? Math.min(1, Math.max(0, (light - 0.48) / 0.3)) : 0;
  const baseBubble = look.adaptive ? adapt(bubble, (light - 0.51) * 1.85) : bubble;
  const ctrlAccent = controlColor(accent);
  return {
    balance,
    neutralize,
    accent,
    vars: {
      '--pigment': accent,
      '--glass-color': neutralize(accent, 32),
      '--glass-tone': glassTone(accent),
      '--control-accent': ctrlAccent,
      '--accent': ctrlAccent,
      '--ink-on-accent': inkOnAccent(ctrlAccent),
      // A single pane has no second layer underneath the text. Add
      // contrast on bright stills without changing either slider endpoint.
      '--reading-opacity': look.adaptive ? 1 - (1 - panel) ** (1 + 4 * Math.max(0, (light - .48) / .52)) : panel,
      '--panel': look.adaptive ? panel ** 1.45 : panel,
      '--bubble': glare ? 1 - (1 - baseBubble) ** (1 + 3.2 * glare) : baseBubble,
      '--message-accent': 48 - 33 * glare + '%',
      '--density': 0.63 + 0.18 * light,
      '--wallpaper': url ? 'url(' + url + ')' : undefined,
    },
  };
}
