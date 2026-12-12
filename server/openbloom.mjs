// One-way, explicit export of character data. Never read sessions for messages or settings.
import { readFileSync, mkdirSync, writeFileSync, renameSync, realpathSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const snapshot = fileURLToPath(new URL('../data/openbloom.json', import.meta.url));
const mocha = {
  bg: '#1e1e2e',
  bg2: '#181825',
  surface: '#313244',
  text: '#cdd6f4',
  textMuted: '#a6adc8',
  accent: '#7aa2f7',
};

export function collect(home, project) {
  const entries = JSON.parse(readFileSync(join(home, 'characters.json'), 'utf8')).items;
  function local(url, live = false) {
    if (!url?.startsWith('/')) return;
    let root = join(project, 'OpenRoom/apps/webuiapps/public');
    let path = url.slice(1);
    const live2d = url.match(/^\/api\/live2d\/files\/([A-Za-z0-9][A-Za-z0-9._-]*)\/icon\.png$/);
    if (url.startsWith('/api/session-data?')) {
      root = join(home, 'sessions');
      path = new URL(url, 'http://local').searchParams.get('path');
    } else if (live2d) {
      root = join(project, live2d[1]);
      path = 'icon.png';
    }
    if (!path || !(live ? /\/wallpapers\/[^/]+\.html$/i : /\.(png|jpe?g)$/i).test(path)) return;
    const file = join(root, path);
    if (!existsSync(file) || !realpathSync(file).startsWith(realpathSync(root) + sep)) return;
    return readFileSync(file, live ? 'utf8' : 'base64');
  }
  return Object.values(entries)
    .filter(
      (c) => !c.trashed && (['sakura', 'pi'].includes(c.id) || process.env.BLOOM_A_IMPORT_LOCAL === '1'),
    )
    .map((c) => {
      const palette = { ...mocha };
      for (const k of Object.keys(mocha)) {
        const color = c.themePalette?.[k];
        if (/^#[0-9a-f]{6}$/i.test(color)) palette[k] = color;
      }
      const greetings = c.greetings || [];
      const opacity = 100 - (c.chat_transparency ?? 0);
      const portrait = local(c.character_meta_info?.avatar_img_url) || local(c.wallpaper);
      const live = local(c.wallpaper, true);
      const still = local(c.wallpaper);
      return {
        source: c.id,
        card: {
          name: c.character_name,
          description: c.character_desc || '',
          first_mes: greetings[0] || '',
          alternate_greetings: greetings.slice(1),
          tags: c.tags || [],
        },
        portrait,
        live,
        desktop: local(c.desktop_wallpaper) || (still !== portrait ? still : undefined),
        mobile: local(c.mobile_wallpaper) || (still !== portrait ? still : undefined),
        style: {
          palette,
          fit: c.wallpaperFit === 'contain' ? 'contain' : 'cover',
          configured: c.chat_transparency != null || c.bubble_opacity != null,
          look: {
            opacity,
            mobile: opacity,
            blur: c.chat_blur ?? 10,
            bubble: c.bubble_opacity ?? 100,
            frost: c.bubble_blur ?? 0,
            size: c.chat_font_size ?? 13,
            cards: c.chat_bubble_style !== 'bubbles',
            x: c.wallpaper_x ?? 50,
            y: c.wallpaper_y ?? 50,
            zoom: Math.round(100 * (c.wallpaper_zoom ?? 1)),
            accent: palette.accent,
            autoTint: false,
            adaptive: false,
          },
        },
      };
    });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const entries = collect(
    join(homedir(), '.openroom'),
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  mkdirSync(new URL('../data/', import.meta.url), { recursive: true, mode: 0o700 });
  writeFileSync(snapshot + '.tmp', JSON.stringify(entries), { mode: 0o600 });
  renameSync(snapshot + '.tmp', snapshot);
  for (const entry of entries)
    console.log(
      entry.card.name,
      Object.keys(entry)
        .filter((k) => entry[k] && ['portrait', 'desktop', 'mobile', 'live'].includes(k))
        .join(', '),
    );
}
