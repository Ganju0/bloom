import { type Look, type Action } from './api';
import { Switch, trackFill } from './menus';
import { useState } from 'react';
export const chromeDefaults = {
  surface: '',
  popup: '',
  menuOpacity: 89,
  popOpacity: 94,
  menuBlur: 22,
  popBlur: 24,
};
export type Chrome = typeof chromeDefaults;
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
  return (
    <>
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
export function Wallpaper({
  room,
  view,
  act,
  reset,
  custom,
  close,
}: {
  room: string;
  view: string;
  act: Action;
  reset: (restore: boolean) => void;
  custom: boolean;
  close: () => void;
}) {
  const [error, warn] = useState('');
  const apply = async (image: string | null) => {
    if (await act('wallpaper', { room, view, image })) {
      reset(image === null);
      close();
    }
  };
  return (
    <div className="stack">
      <small>
        {view === 'mobile' ? 'Phone' : 'Desktop'} · {custom ? 'Custom image' : 'Original scene'}
      </small>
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
      <button onClick={() => apply(null)}>Reset wallpaper</button>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
