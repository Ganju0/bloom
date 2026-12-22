import { api, type Action, type Look, type MediaAsset, type WallFit } from './api';
import { Switch, trackFill } from './menus';
import { useEffect, useState } from 'react';
export const chromeDefaults = {
  surface: '',
  popup: '',
  menuOpacity: 89,
  popOpacity: 94,
  menuBlur: 22,
  popBlur: 24,
};
export type Chrome = typeof chromeDefaults;
export type ThemePreset = Chrome & {
  id: string;
  name: string;
  accent: string;
};
export const themePresets: ThemePreset[] = [
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    accent: '#cba6f7',
    surface: '#1e1e2e',
    popup: '#181825',
    menuOpacity: 90,
    popOpacity: 94,
    menuBlur: 22,
    popBlur: 24,
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    accent: '#fabd2f',
    surface: '#282828',
    popup: '#1d2021',
    menuOpacity: 92,
    popOpacity: 95,
    menuBlur: 20,
    popBlur: 22,
  },
  {
    id: 'nord',
    name: 'Nord',
    accent: '#88c0d0',
    surface: '#2e3440',
    popup: '#242933',
    menuOpacity: 90,
    popOpacity: 94,
    menuBlur: 22,
    popBlur: 24,
  },
  {
    id: 'dracula',
    name: 'Dracula',
    accent: '#bd93f9',
    surface: '#282a36',
    popup: '#1e1f29',
    menuOpacity: 90,
    popOpacity: 94,
    menuBlur: 22,
    popBlur: 24,
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    accent: '#7aa2f7',
    surface: '#1a1b26',
    popup: '#16161e',
    menuOpacity: 90,
    popOpacity: 94,
    menuBlur: 22,
    popBlur: 24,
  },
  {
    id: 'one-dark',
    name: 'One Dark',
    accent: '#61afef',
    surface: '#282c34',
    popup: '#21252b',
    menuOpacity: 91,
    popOpacity: 95,
    menuBlur: 20,
    popBlur: 22,
  },
  {
    id: 'solarized',
    name: 'Solarized',
    accent: '#2aa198',
    surface: '#073642',
    popup: '#002b36',
    menuOpacity: 92,
    popOpacity: 95,
    menuBlur: 20,
    popBlur: 22,
  },
];
export function Theme({
  theme,
  save,
  look,
  accent,
  update,
}: {
  theme: Chrome;
  save: (v: Chrome) => void;
  look: Look;
  accent: string;
  update: (v: Look) => void;
}) {
  const applyPreset = (preset: ThemePreset) => {
    save({
      surface: preset.surface,
      popup: preset.popup,
      menuOpacity: preset.menuOpacity,
      popOpacity: preset.popOpacity,
      menuBlur: preset.menuBlur,
      popBlur: preset.popBlur,
    });
    update({ ...look, accent: preset.accent, autoTint: false });
  };
  return (
    <>
      <div className="stack compact">
        <small>Presets</small>
        <div className="themePresets" role="group" aria-label="Theme presets">
          {themePresets.map((preset) => {
            const active =
              !look.autoTint &&
              look.accent.toLowerCase() === preset.accent &&
              theme.surface.toLowerCase() === preset.surface &&
              theme.popup.toLowerCase() === preset.popup;
            return (
              <button
                key={preset.id}
                type="button"
                className="themePreset"
                aria-pressed={active}
                onClick={() => applyPreset(preset)}
              >
                <span className="themeDot" style={{ background: preset.accent }} aria-hidden="true" />
                <span>{preset.name}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="group">
        <Switch
          label="Automatic accent"
          checked={look.autoTint}
          change={(v) => update({ ...look, autoTint: v })}
        />
        <label className="swatch">
          Accent
          <input
            type="color"
            value={accent}
            onChange={(e) => update({ ...look, accent: e.target.value, autoTint: false })}
          />
        </label>
      </div>
      {(['surface', 'popup'] as const).map((k) => {
        const opacity = k === 'surface' ? 'menuOpacity' : 'popOpacity',
          blur = k === 'surface' ? 'menuBlur' : 'popBlur';
        return (
          <div className="stack compact" key={k}>
            <label className="swatch">
              {k === 'surface' ? 'Apps & taskbar' : 'Popup menus'}
              <input
                type="color"
                value={theme[k] || '#1c1c26'}
                onChange={(e) => save({ ...theme, [k]: e.target.value })}
              />
            </label>
            {([opacity, blur] as const).map((field) => {
              const max = field === opacity ? 100 : 42;
              return (
                <label className="range simple" key={field}>
                  {field === opacity ? 'Opacity' : 'Blur'}
                  <input
                    type="range"
                    min={0}
                    max={max}
                    value={theme[field]}
                    style={trackFill(theme[field], 0, max)}
                    onChange={(e) => save({ ...theme, [field]: +e.target.value })}
                  />
                  <small>
                    {theme[field]}
                    {field === opacity ? '%' : 'px'}
                  </small>
                </label>
              );
            })}
          </div>
        );
      })}
      <div className="stack compact">
        <strong>Atmosphere</strong>
        <small>Optional whole-scene treatment (off by default).</small>
        <div className="scenePills" role="group" aria-label="Atmosphere scene">
          {(
            [
              ['', 'Off'],
              ['vignette', 'Vignette'],
              ['hearth', 'Hearth'],
              ['paper', 'Paper'],
              ['crt', 'CRT'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id || 'off'}
              type="button"
              className={(look.scene || '') === id ? 'primary' : undefined}
              aria-pressed={(look.scene || '') === id}
              onClick={() => update({ ...look, scene: id })}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="range simple">
          Strength
          <input
            type="range"
            min={0}
            max={100}
            disabled={!look.scene}
            value={look.sceneStrength ?? 55}
            style={trackFill(look.sceneStrength ?? 55, 0, 100)}
            onChange={(e) => update({ ...look, sceneStrength: +e.target.value })}
          />
          <small>{look.scene ? `${look.sceneStrength ?? 55}%` : 'Off'}</small>
        </label>
      </div>
      <button onClick={() => save(chromeDefaults)}>Reset menus and apps</button>
    </>
  );
}
type GalleryPage = { items: MediaAsset[]; next: string | null };
export function Wallpaper({
  room,
  live,
  view,
  act,
  reset,
  custom,
  frame,
  updateFrame,
  close,
}: {
  room: string;
  view: 'desktop' | 'mobile';
  act: Action;
  reset: (restore: boolean) => void;
  custom: boolean;
  live: boolean;
  frame: { x: number; y: number; zoom: number; fit: 'cover' | 'contain' };
  updateFrame: (patch: Partial<{ x: number; y: number; zoom: number; fit: WallFit }>) => void;
  close: () => void;
}) {
  const [error, warn] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cursors, setCursors] = useState(['']);
  const [gallery, setGallery] = useState<GalleryPage>();
  useEffect(() => {
    setCursors(['']);
    setGallery(undefined);
  }, [room]);
  useEffect(() => {
    if (!picking) return;
    let active = true;
    setGallery(undefined);
    warn('');
    api<GalleryPage>(
      'gallery?room=' + encodeURIComponent(room) + '&kind=image&before=' + encodeURIComponent(cursors.at(-1)!),
    )
      .then((result) => {
        if (active) setGallery(result);
      })
      .catch(() => {
        if (active) warn('Could not load Gallery.');
      });
    return () => {
      active = false;
    };
  }, [picking, room, cursors]);
  const apply = async (image: string | null) => {
    setBusy(true);
    warn('');
    try {
      if (await act('wallpaper', { room, view, image })) {
        reset(image === null);
        if (image === null) close();
      }
    } finally {
      setBusy(false);
    }
  };
  const applyFromGallery = async (mediaId: string) => {
    setBusy(true);
    warn('');
    try {
      if (await act('wallpaper', { room, view, mediaId })) {
        reset(false);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      <small>
        {view === 'mobile' ? 'Phone' : 'Desktop'} · {live ? 'HTML wallpaper' : custom ? 'Custom image' : 'Original scene'}
      </small>
      <div className="wallActions">
        <label className="button">
          Choose image
          <input
            hidden
            type="file"
            accept="image/png,image/webp,image/jpeg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              if (f.size > 8 * 1024 * 1024) return warn('Choose an image up to 8 MB.');
              const reader = new FileReader();
              reader.onload = () => void apply(String(reader.result));
              reader.onerror = () => warn('Could not open image.');
              reader.readAsDataURL(f);
            }}
          />
        </label>
        <button type="button" disabled={busy} aria-pressed={picking} onClick={() => setPicking((v) => !v)}>
          {picking ? 'Hide Gallery' : 'From Gallery'}
        </button>
        <button type="button" disabled={busy} onClick={() => void apply(null)}>
          Reset wallpaper
        </button>
      </div>
      {picking && (
        <div className="stack compact wallGallery">
          <small>Choose an image from this room or shared Gallery.</small>
          {!gallery && !error && <small>Loading Gallery…</small>}
          {gallery && !gallery.items.length && <small>No PNG, JPEG or WebP images in this Gallery yet.</small>}
          {gallery && !!gallery.items.length && (
            <div className="artChoices">
              {gallery.items.map((asset, i) => (
                <button
                  key={asset.id}
                  type="button"
                  disabled={
                    busy ||
                    asset.sizeBytes > 8 * 1024 * 1024 ||
                    !['image/png', 'image/jpeg', 'image/webp'].includes(asset.mime)
                  }
                  aria-label={'Gallery wallpaper ' + (i + 1) + ' · ' + new Date(asset.createdAt).toLocaleString()}
                  onClick={() => void applyFromGallery(asset.id)}
                >
                  <img loading="lazy" src={'/api/media?id=' + encodeURIComponent(asset.id)} alt="" />
                </button>
              ))}
            </div>
          )}
          {(cursors.length > 1 || gallery?.next) && (
            <div className="row">
              <button
                type="button"
                disabled={cursors.length === 1}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                Newer
              </button>
              <button
                type="button"
                disabled={!gallery?.next}
                onClick={() => setCursors([...cursors, gallery!.next!])}
              >
                Older
              </button>
            </div>
          )}
        </div>
      )}
      {!live && <div className="stack compact wallGallery">
        <small>Fit & framing ({view === 'mobile' ? 'Phone' : 'Desktop'})</small>
        <div className="wallFit" role="group" aria-label="Wallpaper fit">
          {(['cover', 'contain'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={frame.fit === mode}
              onClick={() => updateFrame({ fit: mode })}
            >
              {mode === 'cover' ? 'Cover' : 'Contain'}
            </button>
          ))}
        </div>
        <label className="range simple">
          Horizontal
          <input
            type="range"
            min={0}
            max={100}
            value={frame.x}
            style={trackFill(frame.x, 0, 100)}
            onChange={(e) => updateFrame({ x: +e.target.value })}
          />
          <small>{frame.x}%</small>
        </label>
        <label className="range simple">
          Vertical
          <input
            type="range"
            min={0}
            max={100}
            value={frame.y}
            style={trackFill(frame.y, 0, 100)}
            onChange={(e) => updateFrame({ y: +e.target.value })}
          />
          <small>{frame.y}%</small>
        </label>
        <label className="range simple">
          Zoom
          <input
            type="range"
            min={100}
            max={220}
            value={frame.zoom}
            style={trackFill(frame.zoom, 100, 220)}
            onChange={(e) => updateFrame({ zoom: +e.target.value })}
          />
          <small>{frame.zoom}%</small>
        </label>
        <button type="button" onClick={() => reset(!custom)}>
          Reset framing
        </button>
      </div>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
