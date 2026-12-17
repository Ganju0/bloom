import type { Preview } from './sampler-controls';
import { CardEditor } from './editor';
import { builtInFonts, type CustomFont } from './fonts';
import { ChatHistory, ModelHistory, BranchTree } from './history';
import { ModelDetail } from './model-detail';
import { useState, type FormEvent } from 'react';
import { providers, providerName } from '../server/providers.mjs';
import {
  art,
  api,
  modelChoices,
  tuningFor,
  type Persona,
  branch,
  usePref,
  type Action,
  type Chat,
  type Connection,
  type CustomModel,
  type Data,
  type Look,
  type Room,
  type SystemInfo,
  type Thread,
  type Tuning,
  type Job,
  type profile,
} from './api';
import { Pages, FindList, Switch, usePage, trackFill } from './menus';
import { Badge, Btn, Icon, Star } from './ui';
const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
type Version = { id: number; at: number; name: string; description?: string; first_mes?: string };
function Personas({ items, chat, act }: { items: Persona[]; chat: Chat; act: Action }) {
  const [edit, setEdit] = useState('');
  const persona = items.find((item) => item.id === edit);
  if (edit)
    return (
      <form
        className="stack"
        onSubmit={async (e) => {
          const values = form(e);
          if (await act('persona', { ...values, id: persona?.id })) setEdit('');
        }}
      >
        <div className="row">
          <Btn label="Back to personas" icon="ArrowLeft" run={() => setEdit('')} />
          <strong>{persona ? 'Edit persona' : 'New persona'}</strong>
        </div>
        <label>
          Persona name
          <input required name="name" maxLength={100} defaultValue={persona?.name} />
        </label>
        <label>
          Description
          <textarea name="description" rows={6} defaultValue={persona?.description} />
        </label>
        <div className="row">
          {persona && (
            <Btn
              label="Delete persona"
              icon="Trash2"
              run={async () => {
                if (
                  confirm('Delete this saved persona? Existing chats keep their copy.') &&
                  (await act('deletePersona', { id: edit }))
                )
                  setEdit('');
              }}
            />
          )}
          <i />
          <button className="primary">Save persona</button>
        </div>
      </form>
    );
  return (
    <div className="stack">
      <div className="row">
        <strong>Chatting as {chat.persona}</strong>
        <i />
        <Btn icon="Plus" label="New persona" run={() => setEdit('new')}>
          New persona
        </Btn>
      </div>
      {!items.length ? (
        <p>Save a name and description to reuse across chats.</p>
      ) : (
        <FindList
          items={items}
          search="Search personas"
          extract={(t) => t.name}
          row={(t) => (
            <div className="row" key={t.id}>
              <button
                className="settingRow"
                aria-pressed={chat.persona === t.name && (chat.personaBio || '') === t.description}
                onClick={() =>
                  act('context', {
                    chat: chat.id,
                    leaf: chat.leaf,
                    contextId: chat.contextId,
                    persona: t.name,
                    personaBio: t.description,
                    note: chat.note,
                    system: chat.system,
                    depth: chat.depth,
                  })
                }
              >
                <Icon name="CircleUserRound" />
                <span>
                  {t.name}
                  <small>{t.description}</small>
                </span>
                <i />
                {chat.persona === t.name && (chat.personaBio || '') === t.description
                  ? 'In use'
                  : 'Use'}
              </button>
              <Btn label={'Edit ' + t.name} icon="Pencil" run={() => setEdit(t.id)} />
            </div>
          )}
        />
      )}
    </div>
  );
}

export function Characters({
  rooms,
  chat,
  personas,
  active,
  enter,
  act,
}: {
  rooms: Room[];
  chat: Chat;
  personas: Persona[];
  active: string;
  enter: (id: string) => void;
  act: Action;
}) {
  const [edit, setEdit] = useState(''),
    [query, setQuery] = useState('');
  const [versions, history] = useState<Version[]>();
  const [historyError, report] = useState('');
  const [favorites, star] = usePref<string[]>('favorites', []);
  const [onlyStars, filterStars] = useState(false);
  const [list, toggle] = usePref('compactCharacters', rooms.length > 18);
  const matches = rooms.filter(
    (r) =>
      (!onlyStars || favorites.includes(r.id)) &&
      (r.card.name + ' ' + (Array.isArray(r.card.tags) ? r.card.tags.join(' ') : ''))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const { rows, controls, reset, page } = usePage(matches);
  const room = rooms.find((r) => r.id === edit);
  if (versions && room)
    return (
      <div className="stack">
        <div className="row">
          <Btn icon="ArrowLeft" label="Back to character" run={() => history(undefined)} />
          <strong>History · {room.card.name}</strong>
        </div>
        {!versions.length ? (
          <p>No saved versions yet.</p>
        ) : (
          <FindList
            items={versions}
            search="Search versions"
            extract={(v) => v.name + ' ' + v.description}
            row={(v) => (
              <details key={v.id} className="snapshot">
                <summary>
                  {v.name} · {new Date(v.at).toLocaleString()}
                </summary>
                <p>{v.description}</p>
                <p>{v.first_mes}</p>
                <button
                  onClick={async () => {
                    if (
                      confirm('Restore this card? Your current version will stay in history.') &&
                      (await act('restoreCard', { room: room.id, version: v.id }))
                    ) {
                      history(undefined);
                      setEdit('');
                    }
                  }}
                >
                  Restore card
                </button>
              </details>
            )}
          />
        )}
      </div>
    );
  if (edit)
    return (
      <CardEditor
        key={edit}
        room={room}
        close={() => setEdit('')}
        act={act}
        error={historyError}
        versions={async () => {
          try {
            history(await api<Version[]>('versions?id=' + room!.id));
          } catch {
            report('Could not load history.');
          }
        }}
      />
    );
  return (
    <Pages labels={['Characters', 'Personas']}>
      <div className="library">
        <div className="row">
          <input
            type="search"
            placeholder="Search characters or tags"
            value={query}
            onChange={(e) => {
              reset();
              setQuery(e.target.value);
            }}
          />
          <label className="button">
            <Icon name="Upload" />
            Import
            <input
              hidden
              type="file"
              accept=".json,.png"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void act('import', file);
                e.target.value = '';
              }}
            />
          </label>
          <Btn label="New character" icon="Plus" cls="primary" run={() => setEdit('new')} />
        </div>
        <div className="row libraryActions">
          <button
            aria-pressed={!onlyStars}
            onClick={() => {
              filterStars(false);
              reset();
            }}
          >
            All · {rooms.length}
          </button>
          <button
            aria-pressed={onlyStars}
            onClick={() => {
              filterStars(true);
              reset();
            }}
          >
            Favorites
          </button>
          <i />
          <Btn
            icon={list ? 'Grid2X2' : 'Menu'}
            label={list ? 'Grid view' : 'List view'}
            run={() => toggle(!list)}
          />
        </div>
        {controls}
        <div className={'gallery' + (list ? ' list' : '')} key={page}>
          {!matches.length && <p>{query ? 'No matches' : 'Star a character to see them here.'}</p>}
          {rows.map((r) => (
            <div key={r.id} className={'portrait ' + (active === r.id ? 'chosen' : '')}>
              <button className="cover" aria-label={'Open ' + r.card.name} onClick={() => enter(r.id)}>
                {r.art ? (
                  <img loading="lazy" src={art(r)} alt={r.card.name} />
                ) : (
                  <b className="monogram">{r.card.name.slice(0, 1)}</b>
                )}
                <span>
                  {r.card.name}
                  {list && Array.isArray(r.card.tags) && <small>{r.card.tags.join(' · ')}</small>}
                </span>
              </button>
              <button
                className="star"
                aria-label={'Favorite ' + r.card.name}
                aria-pressed={favorites.includes(r.id)}
                onClick={() =>
                  star(
                    favorites.includes(r.id)
                      ? favorites.filter((id) => id !== r.id)
                      : [...favorites, r.id],
                  )
                }
              >
                {favorites.includes(r.id) ? '★' : '☆'}
              </button>
              <Btn
                cls="edit-character"
                icon="Pencil"
                label={'Edit ' + r.card.name}
                run={() => setEdit(r.id)}
                size={15}
              />
            </div>
          ))}
        </div>
      </div>
      <Personas items={personas} chat={chat} act={act} />
    </Pages>
  );
}

const providerOptions = Object.entries(providers).map(([id, item]) => (
  <option key={id} value={id}>
    {item.name}
  </option>
));

type ModelStars = { ids: ReadonlySet<string>; toggle: (id: string) => void };
type SwapModelMap = Record<string, { state: string; since?: number | null }>;
export function Models({
  preview,
  stars,
  stats,
  connections,
  customModels = [],
  profiles = {},
  saveModelTuning,
  act,
  model,
  pick,
  swapStates,
  onSwapLoad,
  onSwapUnload,
}: {
  preview: Preview;
  stars: ModelStars;
  stats: NonNullable<Data['modelStats']>;
  connections: Connection[];
  customModels?: CustomModel[];
  profiles?: Record<string, Tuning>;
  saveModelTuning?: (ref: string, engine: string, t: Tuning) => void;
  act: Action;
  model: string;
  pick: (ref: string) => void;
  swapStates?: SwapModelMap;
  onSwapLoad?: (connId: string, modelId: string, selectRef?: string) => void;
  onSwapUnload?: (connId: string, modelId: string) => void;
}) {
  const [adding, add] = useState(!connections.length && !stats.length),
    [busy, setBusy] = useState(false),
    [inspecting, setInspecting] = useState('');
  const allChoices = modelChoices(connections, customModels);
  const inspectedChoice = inspecting ? allChoices.find((c) => c.id === inspecting) : undefined;
  if (inspectedChoice) {
    const baseSwap = swapStates?.[inspectedChoice.baseRef]?.state;
    const currentTuning = tuningFor(
      inspectedChoice.provider,
      inspectedChoice.custom
        ? (inspectedChoice.custom.tuning as Tuning)
        : profiles[inspectedChoice.id],
      inspectedChoice.capacity,
    );
    return (
      <ModelDetail
        key={inspectedChoice.id}
        preview={preview}
        choice={inspectedChoice}
        activeModel={model}
        favorite={stars.ids.has(inspectedChoice.id)}
        toggleFavorite={() => stars.toggle(inspectedChoice.id)}
        swapState={baseSwap}
        onSwapLoad={
          onSwapLoad
            ? (cid, mid) => onSwapLoad(cid, mid, inspectedChoice.id)
            : undefined
        }
        onSwapUnload={onSwapUnload}
        useModel={pick}
        close={() => setInspecting('')}
        stats={stats}
        customModels={customModels}
        openModel={(ref) => setInspecting(ref)}
        tuning={currentTuning}
        saveTuning={(next) =>
          saveModelTuning?.(inspectedChoice.id, inspectedChoice.provider, next)
        }
        act={act}
      />
    );
  }
  if (adding)
    return (
      <form
        className="stack apiForm"
        onSubmit={async (e) => {
          const values = form(e);
          setBusy(true);
          const r = await act('connect', values);
          setBusy(false);
          if (r) {
            if (!model && !connections.length && r.modelCount === 1) pick(r.connection + ':' + r.model);
            add(false);
          }
        }}
      >
        <div className="row apiHead">
          {(!!connections.length || !!stats.length) && (
            <Btn label="Back" icon="ArrowLeft" run={() => add(false)} />
          )}
          <strong>Add API connection</strong>
        </div>
        <label>
          Connection name
          <input required name="name" defaultValue="Local models" />
        </label>
        <label>
          Provider
          <select name="provider" defaultValue="compatible" aria-describedby="provider-hint">
            {providerOptions}
          </select>
        </label>
        <small id="provider-hint" className="modelQuiet">
          Select OpenAI-compatible for an unlisted server.
        </small>
        <label>
          API base URL
          <input type="url" name="url" placeholder="http://127.0.0.1:8888/v1" required />
        </label>
        <label>
          API key (optional)
          <input type="password" name="key" autoComplete="off" />
        </label>
        <div className="row apiFormFoot">
          <i />
          <button disabled={busy} className="primary">
            {busy ? 'Looking for models…' : 'Connect'}
          </button>
        </div>
      </form>
    );
  return (
    <Pages labels={['Models', 'APIs', 'Stats']}>
      {connections.some((c) => c.models.length) ? (
        <ModelList
          manage
          stars={stars}
          connections={connections}
          customModels={customModels}
          model={model}
          pick={(ref) => setInspecting(ref)}
          swapStates={swapStates}
          onSwapLoad={onSwapLoad}
          onSwapUnload={onSwapUnload}
        />
      ) : connections.length ? (
        <div className="stack modelEmpty">
          <p>No models returned by your connected APIs.</p>
          <small className="modelQuiet">
            Refresh a connection on the APIs tab or add another server.
          </small>
          <div className="row">
            <Btn label="Add API" icon="Plus" run={() => add(true)} cls="primary">
              Add API
            </Btn>
          </div>
        </div>
      ) : (
        <div className="stack modelEmpty">
          <p>No API connections yet.</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => add(true)}>
              Connect an API
            </button>
          </div>
        </div>
      )}
      <div className="stack apiForm">
        <div className="row apiHead">
          <strong>Connections</strong>
          <i />
          <Btn label="Add API" icon="Plus" run={() => add(true)} cls="primary">
            Add API
          </Btn>
        </div>
        {!connections.length && (
          <p className="modelQuiet">Add an OpenAI-compatible, llama.cpp, TabbyAPI, Ollama, or OpenRouter endpoint.</p>
        )}
        {connections.map((c) => (
          <div key={c.id} className="connection">
            <div className="row connectionHead">
              <strong title={c.name}>{c.name}</strong>
              <i />
              <Btn
                label="Refresh models"
                icon="RefreshCw"
                disabled={busy}
                run={async () => {
                  setBusy(true);
                  await act('refresh', { id: c.id });
                  setBusy(false);
                }}
              />
              <Btn
                label="Disconnect"
                icon="Trash2"
                cls="danger"
                run={() => {
                  if (confirm('Disconnect ' + c.name + '?')) {
                    void act('disconnect', { id: c.id });
                    if (connections.length === 1 && !stats.length) add(true);
                  }
                }}
              />
            </div>
            <small className="connectionMeta">
              {c.url} · {c.models.length} {c.models.length === 1 ? 'model' : 'models'}
            </small>
            <label>
              Provider
              <select
                aria-label={'Provider for ' + c.name}
                value={c.provider}
                disabled={busy}
                onChange={async (e) => {
                  setBusy(true);
                  await act('provider', { id: c.id, provider: e.target.value });
                  setBusy(false);
                }}
              >
                {providerOptions}
              </select>
            </label>
          </div>
        ))}
      </div>
      <ModelHistory items={stats} />{' '}
    </Pages>
  );
}
export function ModelList({
  manage = false,
  connections,
  customModels = [],
  model,
  pick,
  stars,
  swapStates,
  onSwapLoad,
  onSwapUnload,
}: {
  manage?: boolean;
  connections: Connection[];
  customModels?: CustomModel[];
  model: string;
  pick: (key: string) => void;
  stars: ModelStars;
  swapStates?: SwapModelMap;
  onSwapLoad?: (connId: string, modelId: string, selectRef?: string) => void;
  onSwapUnload?: (connId: string, modelId: string) => void;
}) {
  const models = modelChoices(connections, customModels);
  const multiServer = connections.length > 1;
  // Keep loaded models in reach, favorites next, and the rest in predictable numeric order.
  models.sort((a, b) => {
    const state = (swapStates?.[a.baseRef]?.state === 'ready' ? 1 : 0) -
      (swapStates?.[b.baseRef]?.state === 'ready' ? 1 : 0);
    return -state || Number(stars.ids.has(b.id)) - Number(stars.ids.has(a.id)) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  return (
    <FindList
      continuous
      items={models}
      search="Search models"
      extract={(m) =>
        m.name + ' ' + m.baseModel + ' ' + m.server + ' ' + providerName(m.provider, 'Custom')
      }
      row={(m) => {
        const favorite = stars.ids.has(m.id);
        const name = m.server + ' · ' + m.name;
        const engine = providerName(m.provider, 'Custom');
        const isSwap = m.router === 'llama-swap';
        const swapState = swapStates?.[m.baseRef]?.state;
        const warm = swapState === 'ready' || swapState === 'starting';
        return (
          <div className="modelEntry" key={m.id}>
            <button
              className="settingRow modelPick"
              type="button"
              title={
                name +
                ' · ' +
                engine +
                (m.custom ? ' · Custom (' + m.baseModel + ')' : '') +
                (swapState === 'ready' ? ' · Warm in VRAM' : '')
              }
              onClick={() => pick(m.id)}
              aria-pressed={model === m.id}
            >
              <span className="modelNameWrap">
                {warm && (
                  <span
                    className={'modelWarmDot' + (swapState === 'starting' ? ' starting' : '')}
                    aria-label={swapState === 'ready' ? 'Loaded in VRAM' : 'Loading'}
                  />
                )}
                <span className="modelNameText">{m.shared ? name : m.name}</span>
                {m.custom && <em className="modelCustomTag">Custom</em>}
                {multiServer && !m.shared && (
                  <small className="modelServerTag">{m.server}</small>
                )}
              </span>
              {model === m.id && <Icon name="Check" size={13} />}
              {manage && <Icon name="ChevronRight" size={13} />}
            </button>
            <div className="modelRowActions">
              <button
                type="button"
                className="modelActionIcon modelStar"
                aria-label={'Favorite ' + name}
                aria-pressed={favorite}
                title={favorite ? 'Remove from favorites' : 'Add to favorites'}
                onClick={() => stars.toggle(m.id)}
              >
                <Star favorite={favorite} />
              </button>
              {isSwap && onSwapLoad && onSwapUnload && (
                <Btn
                  cls={'modelActionIcon modelSwapAction' + (warm ? ' warm' : '')}
                  size={13}
                  icon={warm ? 'Square' : 'Play'}
                  label={(warm ? 'Stop ' : 'Start ') + m.baseModel}
                  run={() =>
                    warm
                      ? onSwapUnload(m.connectionId, m.baseModel)
                      : onSwapLoad(m.connectionId, m.baseModel, m.id)
                  }
                />
              )}
            </div>
          </div>
        );
      }}
    />
  );
}

export function Appearance({
  look,
  accent,
  original,
  mobile,
  fonts,
  uploadFont,
  switchGlass,
  set,
}: {
  look: Look;
  accent: string;
  original?: boolean;
  mobile: boolean;
  fonts: CustomFont[];
  uploadFont: (file: File) => Promise<CustomFont | undefined>;
  switchGlass: (mode: 'openbloom' | 'room' | 'classic') => void;
  set: (look: Look) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [fontError, setFontError] = useState('');
  const selectedFont =
    look.font &&
    (builtInFonts.some((f) => f.id === look.font) ||
      fonts.some((f) => 'custom:' + f.id === look.font))
      ? look.font
      : '';
  const fields = {
    opacity: 'Desktop glass',
    mobile: 'Sheet opacity',
    blur: 'Background blur',
    bubble: 'Bubble opacity',
    frost: 'Bubble blur',
    size: 'Text size',
    x: 'Wallpaper X',
    y: 'Wallpaper Y',
    zoom: 'Zoom',
  };
  const sliders = (keys: string[]) =>
    Object.entries(fields)
      .filter(([key]) => keys.includes(key))
      .map(([key, title]) => {
        const min = key === 'size' ? 11 : key === 'zoom' ? 100 : 0;
        const max =
          key === 'size' ? 22 : key === 'zoom' ? 250 : ['blur', 'frost'].includes(key) ? 32 : 100;
        const value = look[key as keyof typeof fields];
        return (
          <label key={key} className="range simple">
            {title}
            <input
              type="range"
              min={min}
              max={max}
              value={value}
              style={trackFill(value, min, max)}
              onChange={(e) => set({ ...look, [key]: +e.target.value })}
            />
            <small>{value}</small>
          </label>
        );
      });
  return (
    <Pages labels={['Chat', 'Framing & text']}>
      <div className="stack compact">
        <div className="row">
          <button aria-pressed={look.cards} onClick={() => set({ ...look, cards: true })}>
            Cards
          </button>
          <button aria-pressed={!look.cards} onClick={() => set({ ...look, cards: false })}>
            Bubbles
          </button>
          <i />
          {!mobile && (
            <button aria-pressed={look.icons} onClick={() => set({ ...look, icons: !look.icons })}>
              Home icons
            </button>
          )}
        </div>
        <div className="row glass-options" role="group" aria-label="Glass">
          {original !== undefined && (
            <button type="button" aria-pressed={original} onClick={() => switchGlass('openbloom')}>
              OpenBloom
            </button>
          )}
          <button
            type="button"
            aria-pressed={!original && look.adaptive}
            onClick={() => switchGlass('room')}
          >
            Room glass
          </button>
          <button
            type="button"
            aria-pressed={!original && !look.adaptive}
            onClick={() => switchGlass('classic')}
          >
            Classic
          </button>
        </div>
        <div className="row accentRow">
          <span>Accent</span>
          <i />
          <button
            type="button"
            aria-pressed={look.autoTint}
            onClick={() => set({ ...look, autoTint: !look.autoTint })}
          >
            Auto tint
          </button>
          <input
            type="color"
            aria-label="Accent"
            value={accent}
            onChange={(e) => set({ ...look, accent: e.target.value, autoTint: false })}
          />
        </div>
        {sliders([mobile ? 'mobile' : 'opacity', 'blur', 'bubble', 'frost'])}
      </div>
      <div className="stack compact">
        <div className="fontRow">
          <span>Font</span>
          <select
            aria-label="Chat font"
            value={selectedFont}
            onChange={(e) => set({ ...look, font: e.target.value })}
          >
            <option value="">Default</option>
            {fonts.length > 0 && (
              <optgroup label="Custom">
                {fonts.map((f) => (
                  <option key={f.id} value={'custom:' + f.id}>
                    {f.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Sans">
              {builtInFonts
                .filter((f) => f.group === 'sans')
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </optgroup>
            <optgroup label="Serif">
              {builtInFonts
                .filter((f) => f.group === 'serif')
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </optgroup>
            <optgroup label="Monospace">
              {builtInFonts
                .filter((f) => f.group === 'mono')
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </optgroup>
          </select>
          <label
            className="button fontUpload"
            aria-label="Upload font"
            title="Upload font (.otf, .ttf, .woff2, .woff)"
          >
            <Icon name="Upload" size={14} />
            <input
              hidden
              type="file"
              accept=".otf,.ttf,.woff2,.woff"
              disabled={uploading}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setFontError('');
                setUploading(true);
                try {
                  const added = await uploadFont(file);
                  if (added) set({ ...look, font: 'custom:' + added.id });
                } catch (err) {
                  setFontError(err instanceof Error ? err.message : String(err));
                } finally {
                  setUploading(false);
                }
              }}
            />
          </label>
        </div>
        {fontError && <small role="alert">{fontError}</small>}
        {sliders(['size', 'x', 'y', 'zoom'])}
        <button className="quiet" onClick={() => set({ ...look, x: 50, y: 50, zoom: 100 })}>
          Center wallpaper
        </button>
      </div>
    </Pages>
  );
}
export function Notes({ notes, room, act }: { notes: Data['notes']; room: string; act: Action }) {
  const [id, select] = useState(notes[0]?.id || '');
  const note = notes.find((n) => n.id === id);
  return (
    <form
      className="stack"
      key={id}
      onSubmit={async (e) => {
        const r = await act('note', { ...form(e), id, room });
        if (r?.id) select(r.id);
      }}
    >
      <div className="row">
        <select value={id} aria-label="Notes" onChange={(e) => select(e.target.value)}>
          <option value="">New note</option>
          {notes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <Btn icon="Plus" label="New note" run={() => select('')} />
      </div>
      <input placeholder="Title" name="title" required defaultValue={note?.title} />
      <textarea name="body" rows={13} placeholder="Write a note…" defaultValue={note?.body} />
      <button className="primary">Save</button>
    </form>
  );
}
export function Monitor({ info, jobs }: { info?: SystemInfo; jobs: Data['jobs'] }) {
  if (!info) return <p>Reading system information…</p>;
  return (
    <div className="stack">
      <strong>{info.cpu}</strong>
      <span>
        Memory · {((info.total - info.free) / 2 ** 30).toFixed(1)} / {(info.total / 2 ** 30).toFixed(1)}{' '}
        GB
      </span>
      <progress max={info.total} value={info.total - info.free} />
      {info.gpu.length ? (
        info.gpu.map(([name, used, total, temp, busy], i) => (
          <div key={i} className="stack">
            <strong>{name}</strong>
            <span>
              {used} / {total} MiB · {busy}% · {temp}°C
            </span>
            <progress max={total} value={used} />
          </div>
        ))
      ) : (
        <small>GPU readings unavailable</small>
      )}
      <strong>Recent generations</strong>
      {jobs.length ? (
        jobs.map((job) => (
          <div className="line" key={job.id}>
            {job.model}
            <i />
            {job.status}
          </div>
        ))
      ) : (
        <small>No requests yet</small>
      )}
    </div>
  );
}
function TreeBackups({ thread, act, close }: { thread: Thread; act: Action; close: () => void }) {
  const { chat, backups = [] } = thread;
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState('');
  const [deleting, confirmDelete] = useState('');
  const item = backups.find((b) => b.id === selected) || backups[0];
  const submit = async (type: 'backupTree' | 'restoreTree' | 'removeBackup') => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await act(type, {
        chat: chat.id,
        leaf: chat.leaf,
        contextId: chat.contextId,
        id: item?.id,
      });
      if (!result) return;
      select(result.id || '');
      confirmDelete('');
      if (type === 'restoreTree') close();
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="treeBackups">
      <summary>Local backups{backups.length ? ' · ' + backups.length : ''}</summary>
      <div className="stack">
        <small>Save all branches, settings, images and game saves in Bloom’s database.</small>
        <button disabled={busy} onClick={() => submit('backupTree')}>
          Back up conversation
        </button>
        {item && (
          <>
            <select
              aria-label="Saved backup"
              value={item.id}
              disabled={busy}
              onChange={(e) => {
                select(e.target.value);
                confirmDelete('');
              }}
            >
              {backups.map((b) => (
                <option key={b.id} value={b.id}>
                  {new Date(b.at).toLocaleString()} · {b.size} {b.size === 1 ? 'message' : 'messages'}
                </option>
              ))}
            </select>
            {deleting === item.id ? (
              <>
                <small>Delete this backup permanently? Existing chats will stay intact.</small>
                <div className="row">
                  <button disabled={busy} onClick={() => confirmDelete('')}>
                    Keep backup
                  </button>
                  <button disabled={busy} onClick={() => submit('removeBackup')}>
                    Delete backup
                  </button>
                </div>
              </>
            ) : (
              <div className="row">
                <button disabled={busy} onClick={() => submit('restoreTree')}>
                  Restore as new chat
                </button>
                <Btn label="Delete backup" icon="Trash2" run={() => confirmDelete(item.id)} />
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
}

export function History({
  profile: selection,
  activeJob,
  chats,
  thread,
  choose,
  act,
  close,
}: {
  chats: Chat[];
  activeJob?: Job;
  profile: ReturnType<typeof profile> & { provider: string };
  thread: Thread;
  choose: (id: string) => void;
  act: Action;
  close: () => void;
}) {
  const c = thread.chat;
  const path = branch(thread);
  const [draftTitle, setTitle] = useState<{ value: string; previous: string }>();
  const title = draftTitle?.value ?? c.title;
  const stale = !!draftTitle && draftTitle.previous !== c.title && title !== c.title;
  const [waiting, wait] = useState(false);
  const [confirmDeleteChat, setConfirmDeleteChat] = useState(false);
  const naming = activeJob?.mode === 'title' && activeJob.status === 'running';
  const suggest = async () => {
    const { system, ...profile } = selection;
    wait(true);
    const result = await act('generate', {
      chat: c.id,
      leaf: c.leaf,
      contextId: c.contextId,
      mode: 'title',
      profile,
    });
    wait(false);
    if (result?.suggestion) setTitle({ value: result.suggestion, previous: c.title });
  };
  const exportChat = () => {
    const a = document.createElement('a');
    a.download = c.title + '.json';
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(thread, null, 2)], { type: 'application/json' }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Pages labels={['Chats', 'Branches', 'Stats']}>
      <div className="stack">
        <div className="row">
          <strong>{chats.length} conversations</strong>
          <i />
          <Btn
            icon="Plus"
            label="New chat"
            run={async () => {
              if (await act('new', { room: c.room })) close();
            }}
          >
            New chat
          </Btn>
        </div>
        <FindList
          items={chats}
          search="Search chats"
          extract={(chat) => chat.title}
          row={(chat) => (
            <button
              className="settingRow"
              key={chat.id}
              aria-pressed={chat.id === c.id}
              onClick={() => {
                choose(chat.id);
                close();
              }}
            >
              <Icon name="MessageCircle" />
              <span>
                {chat.title}
                <small>{new Date(chat.updated).toLocaleString()}</small>
              </span>
              <i />
              {chat.id === c.id && <Icon name="Check" />}
            </button>
          )}
        />
      </div>
      <BranchTree
        act={act}
        key={c.leaf}
        thread={thread}
        select={async (turn) => {
          if (await act('select', { chat: c.id, turn })) close();
        }}
      />
      <div className="stack">
        <form
          className="row chatTitle"
          onSubmit={(e) => {
            e.preventDefault();
            if (!waiting && !naming && !stale && title.trim() && title !== c.title)
              void act('renameChat', { chat: c.id, title, previous: c.title }).then((result) => {
                if (result) setTitle(undefined);
              });
          }}
        >
          <input
            aria-label="Chat title"
            readOnly={waiting || naming}
            value={title}
            maxLength={160}
            onChange={(e) =>
              setTitle({ value: e.target.value, previous: draftTitle?.previous ?? c.title })
            }
          />
          {naming ? (
            <Btn
              icon="Square"
              label="Stop title suggestion"
              run={() => act('stop', { job: activeJob.id })}
            />
          ) : (
            selection.model && (
              <Btn
                icon="WandSparkles"
                label="Suggest title"
                disabled={
                  waiting || activeJob?.status === 'running' || !path.some((t) => t.role === 'user')
                }
                run={suggest}
              />
            )
          )}
          <button disabled={waiting || naming || stale || !title.trim() || title === c.title}>
            Rename
          </button>
        </form>
        {stale && (
          <div className="row">
            <small>Title changed to “{c.title}”.</small>
            <button onClick={() => setTitle(undefined)}>Use current</button>
          </div>
        )}
        {activeJob?.mode === 'title' && activeJob.error && (
          <small role="alert">{activeJob.error}</small>
        )}
        <div className="row">
          {path.length} on path · ~{Math.ceil(path.reduce((n, m) => n + m.content.length, 0) / 3)}{' '}
          tokens
          <i />
          <Btn icon="Download" label="Export chat" run={exportChat}>
            Export
          </Btn>
          <Btn
            icon="Trash2"
            label="Delete chat"
            disabled={activeJob?.status === 'running'}
            run={() => setConfirmDeleteChat((v) => !v)}
          />
        </div>
        {confirmDeleteChat && (
          <div className="stack compact memoryForm">
            <small>Delete this conversation permanently? Saved memories will stay intact.</small>
            <div className="row">
              <button type="button" onClick={() => setConfirmDeleteChat(false)}>
                Keep chat
              </button>
              <button
                type="button"
                className="danger"
                onClick={async () => {
                  const res = await act('deleteChat', { chat: c.id });
                  if (res) {
                    setConfirmDeleteChat(false);
                    close();
                  }
                }}
              >
                Delete chat
              </button>
            </div>
          </div>
        )}
        <TreeBackups thread={thread} act={act} close={close} />
        <ChatHistory thread={thread} />
      </div>
    </Pages>
  );
}
