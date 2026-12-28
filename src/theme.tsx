import { api, usePref, type Action, type DesktopConfig, type DesktopHistoryEntry, type DesktopPresentation,
  type DesktopScope, type Look, type MediaAsset, type SavedWindowRect, type WallFit } from './api';
import { modeLabels } from './presentation';
import { Pages, LinkRow, Switch, trackFill } from './menus';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { themeLibrary } from '../server/theme-library.mjs';
import { ThemeGallery, ThemeEditor } from './theme-gallery';
import { CHROME_DEFAULTS, paperColor, surfaceStyle, surfaceMaterial, readableSurface } from './desktop-appearance.mjs';
import { glassTone } from './glass';

type Material = 'glass' | 'matte' | 'paper' | 'terminal';
const materials = ['glass','matte','paper','terminal'] as const;
const materialNames = {glass:'Glass',matte:'Matte',paper:'Paper',terminal:'Terminal'};

type SurfaceStyle = { material?: Material | null; color?: string; opacity?: number; blur?: number };
export type Chrome = Omit<typeof CHROME_DEFAULTS,'material'|'css'> & { css?: string | null; material?: Material | null; surfaces?: Record<string, SurfaceStyle | null> };

type SurfaceProps = {
  accent: string;
  theme: Chrome;
  windows: { id: string; title: string }[];
  overrides?: Chrome['surfaces'];
  setSurface: (id: string, style: SurfaceStyle | null) => void;
};

function SurfaceControls({ theme, accent, windows, overrides, setSurface }: SurfaceProps) {
  const [selected, select] = useState('taskbar');
  const target = selected.startsWith('vault-') && !windows.some(w => w.id === selected) ? 'windows' : selected;
  const style = surfaceStyle(theme, target, true, glassTone(accent));
  const material = surfaceMaterial(theme,target) as Material;
  const glass = material === 'glass';
  const adjusted = material==='paper' ? paperColor(style.color) : readableSurface(style.color, glass ? style.opacity : 100);
  return (
    <div className="stack compact surfaceControls">
      <label>
        Choose a part
        <select aria-label="Style" value={target} onChange={e => select(e.target.value)}>
          <option value="windows">App windows</option>
          <option value="composer">Chat composer</option>
          <option value="dialogue">Dialogue</option>
          <option value="taskbar">Taskbar</option>
          <option value="popup">Popup menus</option>
          <optgroup label="Individual windows">
            {windows.map(w => <option key={w.id} value={w.id}>{w.title}</option>)}
          </optgroup>
        </select>
      </label>
      <label>
        Surface style
        <select aria-label="Surface style" value={overrides?.[target]?.material || ''}
          onChange={e=>setSurface(target,{material:(e.target.value || null) as Material | null})}>
          <option value="">Inherit{overrides?.[target]?.material ? '' : ' · '+materialNames[material]}</option>
          {materials.map(id=><option key={id} value={id}>{materialNames[id]}</option>)}
        </select>
      </label>
      <label className="swatch">
        Color
        <input type="color" value={style.color} onChange={e => setSurface(target, { color: e.target.value })} />
      </label>
      {adjusted !== style.color && <small>Bloom {material==='paper' ? 'lightens' : 'darkens'} this color to keep text readable.</small>}
      {glass && (['opacity', 'blur'] as const).map(field => {
        const [min, max] = field === 'opacity' ? [0, 100] : [0, 42];
        const label = field === 'opacity' ? 'Opacity' : 'Blur';
        return (
          <label className="range simple" key={field}>
            {label}
            <input type="range" aria-label={label} min={min} max={max} value={style[field]}
              style={trackFill(style[field], min, max)} onChange={e => setSurface(target, { [field]: +e.target.value })} />
            <small>{style[field]}{field === 'opacity' ? '%' : 'px'}</small>
          </label>
        );
      })}
      {glass && style.opacity < 82 && <small>Light wallpaper can make text harder to read.</small>}
      {!!theme.css && !!theme.surfaces?.[target] && <small>These settings replace the design on this part.</small>}
      <button className="quiet" disabled={!overrides?.[target]} onClick={() => setSurface(target, null)}>
        Reset this style
      </button>
    </div>
  );
}

export type ScopeInfo = {
  scope: DesktopScope;
  setScope: (scope: DesktopScope) => void;
  hasChat: boolean;
  hasRoom: boolean;
  onResetDesktop?: (scope: DesktopScope) => void;
  showReset?: boolean;
};
export function ScopeBar({
  scope,
  setScope,
  hasChat,
  hasRoom,
  onResetDesktop,
  showReset = true,
  caption,
}: ScopeInfo & {caption?:string}) {
  const status =
    scope === 'chat'
      ? hasChat
        ? 'Customizing this chat'
        : 'Inheriting room default'
      : hasRoom
        ? 'Customizing room default'
        : 'Following Bloom default';
  const canClearScope = (scope === 'chat' && hasChat) || (scope === 'room' && hasRoom);
  return (
    <div className="stack compact scopeBar">
      <div className="scopeSeg" role="group" aria-label="Appearance scope">
        {(
          [
            ['chat', 'This chat', hasChat],
            ['room', 'Room default', hasRoom],
          ] as const
        ).map(([id, label, activeDot]) => (
          <button
            key={id}
            type="button"
            aria-pressed={scope === id}
            onClick={() => setScope(id)}
          >
            <span>{label}</span>
            {activeDot && <i className="scopeDot" aria-hidden="true" />}
          </button>
        ))}
      </div>
      {showReset && (
        <div className="row scopeStatus">
          <small title={caption || status}>{caption || status}</small>
          <i />
          {canClearScope && onResetDesktop && (
            <button type="button" className="quiet" onClick={() => onResetDesktop(scope)}>
              {scope === 'chat' ? 'Use room default' : 'Reset desktop'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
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
type LayoutHistory = {
  currentWindows?: SavedWindowRect[];
  currentPresentation?: DesktopPresentation;
  onRestoreWindows?: (windows: SavedWindowRect[], presentation?: DesktopPresentation) => void;
};
export function DesktopHistory({
  room,
  chatId,
  revision,
  act,
  onCount,
  currentWindows,
  currentPresentation,
  onRestoreWindows,
}: LayoutHistory & {
  room: string;
  chatId?: string;
  revision: string;
  act: Action;
  onCount?: (count: number) => void;
}) {
  const [items, setItems] = useState<DesktopHistoryEntry[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    api<DesktopHistoryEntry[]>(
      'desktop-history?id=' +
        encodeURIComponent(room) +
        (chatId ? '&chat=' + encodeURIComponent(chatId) : '') +
        '&limit=40',
    )
      .then((rows) => {
        if (active) {
          setItems(rows);
          onCount?.(rows.length);
        }
      })
      .catch(() => {
        if (active) setError('Could not load desktop history.');
      });
    return () => {
      active = false;
    };
  }, [room, chatId, revision]);
  const latestByScope = new Map<string, string>();
  for (const item of items || []) {
    const key = item.scopeType + ':' + item.scopeId;
    if (!latestByScope.has(key)) latestByScope.set(key, item.id);
  }
  const runRevert = async (item: DesktopHistoryEntry, mode: 'undo' | 'restore') => {
    setBusy(item.id);
    setError('');
    try {
      const res = await act('desktopUndo', {
        room,
        ...(item.scopeType === 'chat' ? { chat: item.scopeId } : {}),
        entryId: item.id,
        mode,
        ...(currentWindows ? { currentWindows } : {}),
        currentPresentation,
      });
      const layout = res as { windows?: SavedWindowRect[]; presentation?: DesktopPresentation } | undefined;
      if (Array.isArray(layout?.windows)) onRestoreWindows?.(layout.windows, layout.presentation);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="stack compact desktopHistory">
      {error && <small role="alert">{error}</small>}
      {!items && !error && <small>Loading history…</small>}
      {items && !items.length && <small>No desktop changes yet.</small>}
      {items &&
        items.map((item) => {
          const isLatest = latestByScope.get(item.scopeType + ':' + item.scopeId) === item.id;
          const mode: 'undo' | 'restore' = isLatest ? 'undo' : 'restore';
          return (
            <div className="row historyRow" key={item.id}>
              <div className="historyMeta">
                <strong>{item.summary}</strong>
                <small>
                  {item.actor} · {item.scopeType === 'chat' ? 'This chat' : 'Room default'} ·{' '}
                  {new Date(item.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </small>
              </div>
              <button
                type="button"
                className="quiet"
                disabled={busy === item.id}
                onClick={() => void runRevert(item, mode)}
              >
                {isLatest ? 'Undo' : 'Restore'}
              </button>
            </div>
          );
        })}
    </div>
  );
}
export function Theme({
  theme, roomName, chatOverride, open,
  windows,
  overrides,
  setSurface,
  setMaterial,
  ownMaterial, setCSS, editorKey, cssOverride,
  look,
  accent,
  update,
  applyBoth,
  scopeInfo,
  historyProps,
  hasDefaultTheme,
  onSaveDefaultTheme,
  onResetDefaultTheme,
  configs,
  desktopTitle,
  onSaveConfig,
  onApplyConfig,
  onDeleteConfig,
}: SurfaceProps & {
  roomName:string;
  chatOverride:boolean;
  open:(id:string)=>void;
  setMaterial: (material:Material | null)=>void;
  ownMaterial?: Material | null;
  setCSS:(css:string|null)=>void;
  editorKey:string;
  cssOverride:boolean;
  look: Look;
  update: (v: Look) => void;
  applyBoth: (nextTheme: Partial<Chrome>, nextLook: Look) => void;
  scopeInfo?: ScopeInfo;
  historyProps?: LayoutHistory & {
    room: string;
    chatId?: string;
    revision: string;
    act: Action;
  };
  hasDefaultTheme?: boolean;
  onSaveDefaultTheme?: () => Promise<void> | void;
  onResetDefaultTheme?: () => Promise<void> | void;
  configs?: DesktopConfig[];
  desktopTitle?: (id: `vault-${string}`) => string;
  onSaveConfig?: (name: string) => Promise<boolean>;
  onApplyConfig?: (config: DesktopConfig, styleOnly?:boolean) => Promise<boolean>;
  onDeleteConfig?: (id: string) => Promise<boolean>;
}) {
  const [historyCount, setHistoryCount] = useState<number>();
  const [defaultBusy, setDefaultBusy] = useState(false);
  const runDefaultAction = async (fn?: () => Promise<void> | void) => {
    if (!fn || defaultBusy) return;
    setDefaultBusy(true);
    try {
      await fn();
    } finally {
      setDefaultBusy(false);
    }
  };
  const [configName, setConfigName] = useState('');
  const [configBusy, setConfigBusy] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const activeTheme=themeLibrary.find(item=>item.css===theme.css && item.material===theme.material);
  const applyPreset = (preset: ThemePreset) => {
    const nextTheme = {
      surface: preset.surface,
      popup: preset.popup,
      menuOpacity: preset.menuOpacity,
      popOpacity: preset.popOpacity,
      menuBlur: preset.menuBlur,
      popBlur: preset.popBlur,
    };
    const nextLook = { ...look, accent: preset.accent, autoTint: false };
    applyBoth(nextTheme, nextLook);
  };
  const activeName=activeTheme?.name || (theme.css ? 'Custom CSS' : materialNames[theme.material || 'glass']);
  return (
    <div className="themesApp">
      {scopeInfo && <ScopeBar {...scopeInfo} caption={roomName+' · '+activeName}/>}
      {chatOverride && <small className="chatOverride">This chat has its own theme. Choose This chat to edit what you see.</small>}
      <Pages labels={['Library','Customize','Saved']}>
        <div className="stack themeLibrary">
          <div className="stack compact">
            <div className="row">
              <strong className="materialHeading">Base styles</strong><i/>
              {ownMaterial && <button type="button" className="quiet materialReset" onClick={()=>setMaterial(null)}>
                {scopeInfo?.scope==='chat' ? 'Follow room style' : 'Follow default style'}
              </button>}
            </div>
            <div className="materialPicker" role="group" aria-label="Desktop style">
              {materials.map(id=>
                <button key={id} type="button" aria-pressed={id===(theme.material || 'glass')}
                  onClick={()=>setMaterial(id)}>
                  <span aria-hidden="true" className={'materialSwatch '+id+'Sample'}><i/></span>
                  {materialNames[id]}
                </button>)}
            </div>
          </div>
          <ThemeGallery active={activeTheme?.name} onChoose={entry=>{
            const {material,accent,surface,popup,css}=entry;
            applyBoth({material:material as Material, surface,popup,css}, {...look,accent,autoTint:false});
          }}/>
        </div>
        <div className="stack themeAdjust">
          <SurfaceControls theme={theme} accent={accent} windows={windows} overrides={overrides} setSurface={setSurface} />
          <div className="stack compact">
            <strong className="materialHeading">Theme palette</strong>
            <div className="themePresets" role="group" aria-label="Theme presets">
              <button type="button" className="themePreset"
                aria-pressed={!!look.autoTint && !theme.surface && !theme.popup}
                onClick={() => applyBoth({surface:'',popup:'',menuOpacity:89,popOpacity:94,menuBlur:22,popBlur:24},{...look,autoTint:true})}>
                <span className="themeDot artworkDot" aria-hidden="true" />
                <span>Artwork</span>
              </button>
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
          <ThemeEditor key={editorKey} css={theme.css||''} custom={cssOverride} save={setCSS}/>
          <div className="group">
            <LinkRow icon="Image" label="Wallpaper" run={()=>open('wallpaper')}/>
            <LinkRow icon="MessageCircle" label="Chat appearance" run={()=>open('appearance')}/>
          </div>
        </div>
        <div className="stack themeSaved">
          {onSaveConfig && (
            <section className="savedDesktops">
              <strong className="materialHeading">Saved desktops{configs?.length ? ' · ' + configs.length : ''}</strong>
              <div className="stack compact" style={{ paddingTop: 6 }}>
                <small>{configs?.length
                  ? 'Restore brings back the desktop and layout. Style only keeps your wallpaper and open windows.'
                  : 'Save the look and open windows. App progress stays separate.'}</small>
                <form
                  className="row savedDesktopForm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = configName.trim();
                    if (!trimmed || configBusy) return;
                    const exists = (configs || []).some((c) => c.name === trimmed);
                    if (exists && confirmOverwrite !== trimmed) {
                      setConfirmOverwrite(trimmed);
                      return;
                    }
                    setConfigBusy(true);
                    void onSaveConfig(trimmed).then((ok) => {
                      if (ok) {
                        setConfigName('');
                        setConfirmOverwrite('');
                      }
                    }).finally(() => setConfigBusy(false));
                  }}
                >
                  <input
                    type="text"
                    aria-label="Desktop configuration name"
                    enterKeyHint="done"
                    placeholder="Name this desktop"
                    maxLength={64}
                    value={configName}
                    disabled={configBusy}
                    onChange={(e) => {
                      setConfigName(e.target.value);
                      if (confirmOverwrite) setConfirmOverwrite('');
                    }}
                  />
                  <button type="submit" disabled={!configName.trim() || configBusy}>
                    {confirmOverwrite && confirmOverwrite === configName.trim() ? 'Overwrite' : 'Save'}
                  </button>
                </form>
                {confirmOverwrite && confirmOverwrite === configName.trim() && (
                  <div className="row savedDesktopConfirm">
                    <small>Replace "{confirmOverwrite}"?</small>
                    <i />
                    <button
                      type="button"
                      className="quiet"
                      disabled={configBusy}
                      onClick={() => setConfirmOverwrite('')}
                    >
                      Cancel
                    </button>
                  </div>
                )}
                {(configs || []).map((cfg) => (
                  <div className="row savedDesktopRow" key={cfg.id}>
                    <span className="savedDesktopName">
                      {cfg.name}
                      <small>
                        {cfg.scope === 'room' ? 'Room' : 'Chat'}
                        {' · '}
                        {cfg.presentation && modeLabels[cfg.presentation.mode] + ' · '}
                        {cfg.presentation?.desktopApp ? desktopTitle?.(cfg.presentation.desktopApp) :
                          cfg.appearanceOnly ? 'Appearance only' : cfg.windows.length + (cfg.windows.length === 1 ? ' window' : ' windows')}
                      </small>
                    </span>
                    <div className="savedDesktopActions">
                      {confirmDeleteId === cfg.id ? (
                        <>
                          <button
                            type="button"
                            className="danger"
                            disabled={configBusy}
                            onClick={() => {
                              if (!onDeleteConfig || configBusy) return;
                              setConfigBusy(true);
                              void onDeleteConfig(cfg.id).then((ok) => {
                                if (ok) setConfirmDeleteId('');
                              }).finally(() => setConfigBusy(false));
                            }}
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            className="quiet"
                            disabled={configBusy}
                            onClick={() => setConfirmDeleteId('')}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          {onApplyConfig && (
                            <button
                              type="button"
                              disabled={configBusy}
                              onClick={() => {
                                if (configBusy) return;
                                setConfigBusy(true);
                                void onApplyConfig(cfg).finally(() => setConfigBusy(false));
                              }}
                            >
                              Restore
                            </button>
                          )}
                          {onApplyConfig && <button type="button" disabled={configBusy}
                            aria-label={'Use style from '+cfg.name}
                            onClick={()=>{
                              setConfigBusy(true);
                              void onApplyConfig(cfg,true).finally(()=>setConfigBusy(false));
                            }}>Style only</button>}
                          {onDeleteConfig && (
                            <button
                              type="button"
                              className="quiet danger"
                              disabled={configBusy}
                              onClick={() => setConfirmDeleteId(cfg.id)}
                            >
                              Delete
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {historyProps && (
            <details className="desktopHistoryBox">
              <summary>Desktop history{historyCount ? ' · ' + historyCount : ''}</summary>
              <DesktopHistory {...historyProps} onCount={setHistoryCount} />
            </details>
          )}
          <div className="stack compact bloomDefault">
            <strong className="materialHeading">Bloom default</strong>
            <small>Used in rooms and chats without their own theme.</small>
              {(onSaveDefaultTheme || (hasDefaultTheme && onResetDefaultTheme)) && (
                <div className="row defaultThemeActions" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {onSaveDefaultTheme && (
                    <button
                      type="button"
                      disabled={defaultBusy}
                      aria-busy={defaultBusy || undefined}
                      onClick={() => void runDefaultAction(onSaveDefaultTheme)}
                    >
                      Save as default theme
                    </button>
                  )}
                  {hasDefaultTheme && onResetDefaultTheme && (
                    <button
                      type="button"
                      className="quiet"
                      disabled={defaultBusy}
                      aria-busy={defaultBusy || undefined}
                      onClick={() => void runDefaultAction(onResetDefaultTheme)}
                    >
                      Reset Bloom default
                    </button>
                  )}
                </div>
              )}
          </div>
        </div>
      </Pages>
    </div>
  );
}
type GalleryPage = { items: MediaAsset[]; next: string | null };
const levels = ['low','medium','high'] as const;
type Level = typeof levels[number];

// Only the mounted, sandboxed wallpaper can request this preference. It
// receives a rendering level, never a room identifier, chat or app access.
export function useBlossom(url: string, reduced: boolean) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [level, setLevel] = usePref<Level>('blossomQuality','medium');
  const [ready, setReady] = useState<HTMLIFrameElement>();
  const [system, setSystem] = useState(false);
  useLayoutEffect(() => {
    if (!url) return;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setSystem(media.matches);
    const receive = (event: MessageEvent) => {
      if (event.data === 'bloom:blossom-ready' && frame.current && event.source === frame.current.contentWindow)
        setReady(frame.current);
    };
    sync();
    media.addEventListener('change',sync);
    window.addEventListener('message',receive);
    return () => {
      media.removeEventListener('change',sync);
      window.removeEventListener('message',receive);
      setReady(undefined);
    };
  }, [url]);
  const still = reduced || system;
  const quality = still ? 'low' : levels.includes(level) ? level : 'medium';
  useEffect(() => {
    if (ready && ready === frame.current)
      ready.contentWindow?.postMessage({type:'bloom:blossom-quality',quality},'*');
  }, [ready,quality]);
  return {frame, controls: ready ? {quality,still,setLevel} : undefined};
}

export function Wallpaper({
  room,
  chatId,
  scope = 'room',
  scopeInfo,
  historyProps,
  activeSource,
  blossom,
  decoration,
  clearDecoration,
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
  chatId?: string;
  scope?: DesktopScope;
  scopeInfo?: ScopeInfo;
  historyProps?: LayoutHistory & { room: string; chatId?: string; revision: string; act: Action };
  activeSource?: string;
  blossom?: ReturnType<typeof useBlossom>['controls'];
  decoration?: { source: 'chat' | 'room'; url: string; revision: string } | null;
  clearDecoration?: () => void;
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
  const [historyCount, setHistoryCount] = useState<number>();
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
  const scopePayload =
    scope === 'chat'
      ? { scope: 'chat', room, chat: chatId }
      : { scope: 'room', room };
  const apply = async (image: string | null) => {
    setBusy(true);
    warn('');
    try {
      if (await act('wallpaper', { ...scopePayload, view, image })) {
        reset(image === null);
        close();
      }
    } finally {
      setBusy(false);
    }
  };
  const applyFromGallery = async (mediaId: string) => {
    setBusy(true);
    warn('');
    try {
      if (await act('wallpaper', { ...scopePayload, view, mediaId })) {
        reset(false);
        close();
      }
    } finally {
      setBusy(false);
    }
  };
  const sourceLabel =
    live
      ? 'HTML wallpaper'
      : custom
        ? 'Custom image'
        : scope === 'chat'
          ? 'Inherited wallpaper'
          : 'Original scene';
  return (
    <div className="stack">
      {scopeInfo && <ScopeBar {...scopeInfo} />}
      {historyProps && (
        <details className="desktopHistoryBox">
          <summary>Theme & desktop history{historyCount ? ' · ' + historyCount : ''}</summary>
          <DesktopHistory {...historyProps} onCount={setHistoryCount} />
        </details>
      )}
      {scope === 'room' && activeSource === 'chat' && scopeInfo && (
        <div className="row decoBar">
          <small>This chat has its own wallpaper.</small>
          <i />
          <button type="button" className="quiet" onClick={() => scopeInfo.setScope('chat')}>
            Edit chat
          </button>
        </div>
      )}
      {decoration && clearDecoration && (
        <div className="row decoBar">
          <small>Ambient decoration · {decoration.source === 'chat' ? 'This chat' : 'Room'}</small>
          <i />
          <button type="button" className="quiet" onClick={clearDecoration}>
            Clear
          </button>
        </div>
      )}
      {blossom && <div className="stack compact">
        <strong>CRT Blossom quality · This device</strong>
        <div className="wallFit" role="group" aria-label="CRT Blossom quality">
          {levels.map(level => (
            <button key={level} type="button" aria-pressed={level===blossom.quality} disabled={blossom.still}
              onClick={()=>blossom.setLevel(level)}>
              {{low:'Low',medium:'Medium',high:'High'}[level]}
            </button>
          ))}
        </div>
        <small aria-live="polite">{blossom.still ? 'Reduce motion keeps the wallpaper still.' :
          { low:'Still image · No animation', medium:'Up to 24 fps · Low stops animation', high:'More petals · Up to 60 fps' }[blossom.quality]}</small>
      </div>}
      {(!blossom || custom || scope === 'chat') && <small>
        {view === 'mobile' ? 'Phone' : 'Desktop'} · {sourceLabel}
      </small>}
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
      {!live && (!blossom || custom) && <div className="stack compact wallGallery">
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
