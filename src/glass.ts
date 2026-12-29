import { useEffect, useState } from 'react';
import { lookDefaults, type Look } from './api';
import { analyzeArtwork, hslToHex, neutralSpread, rgbToHsl } from '../server/artwork-colors.mjs';
import { maskedPixels } from './canvas-pixels';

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
export function analyze(pixels: Uint8ClampedArray, url: string): Palette {
  const result = !maskedPixels(pixels) && analyzeArtwork(pixels);
  return result ? { url, ...result } : fallback;
}

// Preserve the chosen hue even for a very light or very dark accent. Limit
// saturation and lightness separately so yellow and blue both support white
// type. A gray swatch stays gray instead of picking up a fixed undertone.
export function glassTone(accent: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16));
  // HSL saturation can amplify a one-channel difference near white or black.
  if (Math.max(r, g, b) - Math.min(r, g, b) < neutralSpread) return hslToHex(0, 0, 0.115);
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
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const response = await fetch(source + '&palette=1', { signal });
        if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
          const result = await response.json();
          if (/^#[a-f0-9]{6}$/i.test(result?.tint) && Number.isFinite(result.light)) {
            if (!signal.aborted) update({ url: source, tint: result.tint, light: result.light });
            return;
          }
        }
      } catch { /* A browser can still read cached art while the host reconnects. */ }
      if (signal.aborted) return;
      // Older hosts and unsupported image formats retain local sampling.
      try {
        const image = new Image();
        image.src = source;
        await image.decode();
        if (!signal.aborted) update(sample(image, source));
      } catch {
        if (!signal.aborted) update(fallback);
      }
    }
    void read();
    return () => controller.abort();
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
