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
export function analyze(pixels: Uint8ClampedArray, url: string): Palette {
  const levels: number[] = [];
  const rgb = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4);
    if (a < 128) continue;
    levels.push((0.213 * r + 0.715 * g + 0.072 * b) / 255);
    // Keep white skies and black linework from desaturating the tint.
    const w = (Math.max(r, g, b) - Math.min(r, g, b)) ** 2;
    weight += w;
    rgb[0] += r * w;
    rgb[1] += g * w;
    rgb[2] += b * w;
  }
  if (!levels.length) return fallback;
  levels.sort((a, b) => a - b);
  const high = Math.max(...rgb);
  const low = Math.min(...rgb);
  const tint =
    high - low > weight * 12
      ? '#' + rgb.map((c) => Math.round(110 + (145 * (c - low)) / (high - low)).toString(16)).join('')
      : '#c3c8dc';
  return { url, tint, light: levels[Math.floor(levels.length * 0.9)] };
}

// A deep custom tint can stay in the glass while controls use a lighter shade.
function controlColor(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const brightness = 0.213 * r + 0.715 * g + 0.072 * b;
  if (brightness >= 165) return hex;
  const lift = (165 - brightness) / (255 - brightness);
  return 'rgb(' + [r, g, b].map((c) => Math.round(c + (255 - c) * lift)).join(' ') + ')';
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
  const balance = url ? Math.min(1, Math.max(0, (spread - 42) / 65) * Math.min(1, light / 0.68)) : 0;
  const neutralize = (color: string, amount: number) =>
    'color-mix(in srgb, ' + color + ' ' + Math.round(100 - amount * balance) + '%, #161620)';
  return {
    balance,
    neutralize,
    accent,
    vars: {
      '--pigment': accent,
      '--glass-color': neutralize(accent, 32),
      '--accent': controlColor(accent),
      '--panel': look.adaptive ? panel ** (mobile ? 1.45 : 3) : panel,
      '--bubble': look.adaptive ? adapt(bubble, (light - 0.51) * 1.85) : bubble,
      '--density': 0.63 + 0.18 * light,
      '--wallpaper': url ? 'url(' + url + ')' : undefined,
    },
  };
}
