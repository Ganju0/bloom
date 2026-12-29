import { gpuDetails, useReadings, vramLabel } from './system-readings';
import { CardComparison } from './character-edit';
import { GroupCreator } from './group';
import { TranscriptImport } from './transcript-import';
import { Personas } from './personas';
import type { Preview } from './sampler-controls';
import { CardEditor } from './editor';
import { builtInFonts, type CustomFont } from './fonts';
import { textSizeMin, textSizeMax, type useChatTextSize } from './chat-theme';
import { ScopeBar, type ScopeInfo } from './theme';
import { ChatHistory, ModelHistory, BranchTree } from './history';
import { ModelDetail, swapModelStatus } from './model-detail';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { modelProvider, providers, providerName } from '../server/providers.mjs';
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
  type Thread,
  type Tuning,
  type Job,
  type LlamaSwapSummary,
  type profile,
} from './api';
import { Pages, FindList, Switch, usePage, trackFill } from './menus';
import { Badge, Btn, Icon, Pop, Star } from './ui';
import { textTranscript } from '../server/transcript.mjs';
const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
type Version = {
  artwork?: string[];
  id: number;
  at: number;
  rev?: string;
  source?: 'import' | 'user' | 'ai' | 'restore';
  creatorVersion?: string;
  name: string;
  description?: string;
  first_mes?: string;
};
const versionSourceLabel = (source?: Version['source']) =>
  source === 'import'
    ? 'Import'
    : source === 'ai'
      ? 'AI draft'
      : source === 'restore'
        ? 'Restore'
        : 'User edit';
export function Characters({
  trash,
  rooms,
  chat,
  personas,
  basePersona,
  active,
  enter,
  act,
}: {
  trash: Data['trashedRooms'];
  rooms: Room[];
  chat: Chat;
  personas: Persona[];
  basePersona?: string;
  active: string;
  enter: (id: string) => void;
  act: Action;
}) {
  const [showTrash, viewTrash] = useState(false);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [edit, setEdit] = useState(''),
    [query, setQuery] = useState('');
  const [versions, history] = useState<Version[]>();
  const [hasDraft, openHistory] = useState<boolean>();
  const [historyError, report] = useState('');
  const [favorites, star] = usePref<string[]>('favorites', []);
  const [onlyStars, filterStars] = useState(false);
  const [list, toggle] = usePref('compactCharacters', rooms.length > 18);
  const importPicker = useRef<HTMLInputElement>(null);
  const matches = rooms.filter(
    (r) =>
      (!onlyStars || favorites.includes(r.id)) &&
      (r.card.name + ' ' + (Array.isArray(r.card.tags) ? r.card.tags.join(' ') : ''))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const { rows, controls, reset, page } = usePage(matches);
  const room = rooms.find((r) => r.id === edit);
  const gallery = useRef<HTMLDivElement>(null);
  const lastPosition = useRef(0);
  useLayoutEffect(() => {
    if (gallery.current) {
      gallery.current.scrollTop = lastPosition.current;
      lastPosition.current = 0;
    }
  }, [edit, showTrash, creatingGroup]);
  const filter = (
    <input type="search" placeholder="Name or tag" aria-label="Search characters or tags"
      value={query} onChange={e=>{reset();lastPosition.current = 0; setQuery(e.target.value);}} />
  );
  const historyRoom = hasDraft === undefined ? undefined : room?.id;
  useEffect(() => {
    if (!historyRoom) return;
    let active = true;
    api<Version[]>('versions?id=' + historyRoom)
      .then(rows => { if (active) history(rows); })
      .catch(() => { if (active) report('Could not load history. Go back and try again.'); });
    return () => { active = false; };
  }, [historyRoom]);
  function closeHistory() {
    openHistory(undefined);
    history(undefined);
    report('');
  }
  if (creatingGroup)
    return (
      <GroupCreator
        rooms={rooms}
        activeRoom={rooms.find((r) => r.id === active)}
        activeChat={chat}
        act={act}
        enter={enter}
        back={() => setCreatingGroup(false)}
      />
    );
  if (edit) return <>
    {hasDraft !== undefined && room && (
      <div className="cardHistory">
        <div className="row">
          <Btn icon="ArrowLeft" label="Back to character" run={closeHistory} />
          <strong>History · {room.card.name}</strong>
        </div>
        {historyError ? <p role="alert">{historyError}</p> : !versions ? <p role="status">Loading history…</p> : !versions.length ? (
          <p>No saved versions yet.</p>
        ) : (
          <FindList
            items={versions}
            search="Search versions"
            extract={(v) => [v.name, v.rev ? 'v' + v.rev : '', versionSourceLabel(v.source), v.creatorVersion || '', v.description || ''].join(' ')}
            row={(v) => (
              <details key={v.id} className="snapshot">
                <summary>
                  {v.rev ? `v${v.rev} · ` : ''}
                  {v.name} · {versionSourceLabel(v.source)} · {new Date(v.at).toLocaleString()}
                </summary>
                {!!v.creatorVersion && <small>Creator version: {v.creatorVersion}</small>}
                {!!v.artwork?.length && <small>Also restores {v.artwork.map(s=>s==='mobile'?'phone wallpaper':s==='desktop'?'desktop wallpaper':s).join(', ')}</small>}
                <p>{v.description}</p>
                <p>{v.first_mes}</p>
                <CardComparison room={room} version={v.id} hasDraft={hasDraft} act={act}
                  done={()=>{closeHistory();setEdit('');}}/>
              </details>
            )}
          />
        )}
      </div>
    )}
    <CardEditor
      key={edit}
      canTrash={rooms.length > 1}
      room={room}
      close={() => setEdit('')}
      act={act}
      versions={openHistory}
      library={room && hasDraft === undefined ? (dirty, saving) => (
        <aside className="cardSwitcher library" aria-label="Edit another character">
          <strong>{onlyStars ? 'Favorites' : 'Characters'} · {matches.length}</strong>
          {filter}
          {controls}
          <div className="results" key={page}>
            {!rows.length && <p>No matches</p>}
            {rows.map(r => (
              <button className="settingRow" key={r.id} disabled={saving}
                aria-pressed={r.id === edit} aria-label={'Edit ' + r.card.name}
                onClick={() => {
                  if (edit === r.id || (dirty && !confirm('Discard unsaved changes to ' + room.card.name + '?'))) return;
                  setEdit(r.id);
                }}>
                {r.art ? <img src={art(r)} alt="" loading="lazy"/> : <b>{r.card.name.slice(0,1)}</b>}
                <span>{r.card.name}</span>
              </button>
            ))}
          </div>
        </aside>
      ) : undefined}
    />
  </>;
  if (showTrash)
    return (
      <div className="stack">
        <div className="row">
          <Btn icon="ArrowLeft" label="Back to characters" run={() => viewTrash(false)} />
          <strong>Trash · {trash.length}</strong>
        </div>
        <small>Restoring brings back chats, notes, artwork and saved permissions.</small>
        {!trash.length ? <p>Trash is empty.</p> : (
          <FindList items={trash} search="Search Trash" extract={r => r.name}
            row={r => (
              <div className="row trashItem" key={r.token}>
                <span>{r.name}<small>{r.chats} {r.chats === 1 ? 'chat' : 'chats'} · {new Date(r.at).toLocaleString()}</small></span>
                <button aria-label={'Restore ' + r.name} onClick={async () => {
                  if (await act('recoverRoom', { room: r.id, token: r.token })) {
                    reset();
                    setQuery('');
                    filterStars(false);
                    viewTrash(false);
                  }
                }}>Restore</button>
              </div>
            )}
          />
        )}
      </div>
    );
  return (
    <Pages labels={['Characters', 'Personas']}>
      <div className="library characterLibrary">
        <div className="row libraryBar" role="group" aria-label="Character actions">
          {filter}
          <Btn label="New character" icon="Plus" cls="primary" run={() => setEdit('new')}>
            <span>New<span className="characterWord"> character</span></span>
          </Btn>
          <Btn label="Import" hint="Import JSON, PNG or CHARX" icon="Upload" run={() => importPicker.current?.click()}>
            <span>Import</span>
          </Btn>
          <input
            ref={importPicker}
            hidden
            type="file"
            accept=".json,.png,.charx" aria-label="Import JSON, PNG or CHARX"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void act('import', file);
              e.target.value = '';
            }}
          />
        </div>
        <div className="row libraryActions">
          <button
            aria-pressed={!onlyStars}
            onClick={() => {
              filterStars(false);
              reset();
            }}
          >
            All<span className="roomTotal"> · {rooms.length}</span>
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
          <Btn icon="Users" label="New group" run={() => setCreatingGroup(true)}><span>New group</span></Btn>
          <Btn icon="Trash2" label={'Trash · ' + trash.length} run={() => viewTrash(true)} />
          <Btn
            icon={list ? 'Grid2X2' : 'Menu'}
            label={list ? 'Grid view' : 'List view'}
            run={() => toggle(!list)}
          />
        </div>
        {controls}
        <div ref={gallery} className={'gallery' + (list ? ' list' : '')} key={page}>
          {!matches.length && <div className="libraryEmpty">
            <Icon name={query?'Search':'Users'} size={28}/>
            <strong>{query ? 'No matches' : 'No favorites yet'}</strong>
            {query ? <button onClick={()=>{setQuery('');reset();}}>Clear search</button> :
              <p>Star a character to see them here.</p>}
          </div>}
          {rows.map((r) => (
            <div key={r.id} className={'portrait ' + (active === r.id ? 'chosen' : '')}>
              <button className="cover" aria-current={active === r.id || undefined}
                aria-label={'Open ' + r.card.name} onClick={() => enter(r.id)}>
                {r.art ? (
                  <img loading="lazy" src={art(r)} alt={r.card.name} />
                ) : (
                  <b className="monogram">{r.card.name.slice(0, 1)}</b>
                )}
                <span>
                  {r.card.name}
                  {r.group ? (
                    <small>Group · {r.group.members.filter((m) => m.active).length}</small>
                  ) : (
                    list && Array.isArray(r.card.tags) && <small>{r.card.tags.join(' · ')}</small>
                  )}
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
                <Star favorite={favorites.includes(r.id)}/>
              </button>
              <Btn
                cls="edit-character"
                icon="Pencil"
                label={'Edit ' + r.card.name}
                run={() => {
                  lastPosition.current = gallery.current?.scrollTop ?? 0;
                  setEdit(r.id);
                }}
                size={15}
              >Edit</Btn>
            </div>
          ))}
        </div>
      </div>
      <Personas items={personas} chat={chat} act={act} baseName={basePersona} />
    </Pages>
  );
}

const providerOptions = (
  <>
    <option value="auto">Auto-detect</option>
    {Object.entries(providers).map(([id, item]) => (
      <option key={id} value={id}>
        {item.name}
      </option>
    ))}
  </>
);

function connectionInfo(connection: Connection) {
  const { models, router, engines, provider } = connection;
  if (!models.length) return 'No models yet';
  const count = models.length + (models.length === 1 ? ' model' : ' models');
  if (provider !== 'auto') return count;
  if (router === 'llama-swap') {
    const known = Object.keys(engines ?? {}).length;
    return known
      ? 'llama-swap · ' + known + ' of ' + count + ' identified'
      : count + ' · Load a model to detect its engine';
  }
  const engine = modelProvider(connection, models[0]);
  return (
    count + ' · ' + (engine === 'compatible' ? 'OpenAI-compatible fallback' : providerName(engine))
  );
}

type ModelStars = { ids: ReadonlySet<string>; toggle: (id: string) => void };
type SwapModelMap = Record<string, { state: string; since?: number | null }>;
type ModelFilter = 'all' | 'loaded' | 'favorites' | 'custom';
type ModelPosition = {filter: ModelFilter; query: string; scroll: number};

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
    [editing, setEditing] = useState<Connection | null>(null),
    [clearKey, setClearKey] = useState(false),
    [notice, setNotice] = useState<{id: string; text: string} | null>(null),
    [busy, setBusy] = useState(false),
    [newProvider, setNewProvider] = useState('auto'),
    [inspecting, setInspecting] = useState('');
  // The detail view replaces this list. Keep its place only for this Models window.
  const position = useRef<ModelPosition>({filter:'all', query:'', scroll:0});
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
  if (adding || editing) {
    const activeProvider = newProvider;
    return (
      <form
        key={editing ? 'edit-' + editing.id : 'add'}
        className="stack apiForm"
        onSubmit={async (e) => {
          const values = form(e);
          setBusy(true);
          const r = editing
            ? await act('editConnection', {
                id: editing.id,
                name: values.name,
                provider: values.provider,
                url: values.url,
                ...(values.key ? { key: values.key } : {}),
                ...(clearKey ? { clearKey: true } : {}),
              })
            : await act('connect', values);
          setBusy(false);
          if (r?.connection) {
            const warning = r.modelWarning || (!r.modelCount && 'No models available yet. Refresh models after startup.');
            setNotice(warning ? { id: r.connection, text: warning } : null);
            if (!editing && !model && !connections.length && r.modelCount === 1)
              pick(r.connection + ':' + r.model);
            setNewProvider('auto');
            setClearKey(false);
            setEditing(null);
            add(false);
          }
        }}
      >
        <div className="row apiHead">
          {(!!editing || !!connections.length || !!stats.length) && (
            <Btn
              label="Back"
              icon="ArrowLeft"
              run={() => {
                setEditing(null);
                setClearKey(false);
                add(false);
              }}
            />
          )}
          <strong>{editing ? 'Edit API connection' : 'Add API connection'}</strong>
        </div>
        <label>
          Connection name
          <input required name="name" defaultValue={editing ? editing.name : 'Local models'} />
        </label>
        <label>
          Provider
          <select
            name="provider"
            value={activeProvider}
            onChange={(e) => setNewProvider(e.target.value)}
            aria-describedby="provider-hint"
          >
            {providerOptions}
          </select>
        </label>
        <small id="provider-hint" className="modelQuiet">
          {activeProvider === 'auto'
            ? 'Detects llama-swap, direct local engines (llama.cpp, Ollama, KoboldCpp, TabbyAPI), OpenAI and OpenRouter. Other APIs use OpenAI-compatible settings.'
            : 'This provider applies to every model on the connection.'}
        </small>
        <label>
          API base URL
          <input
            type="url"
            name="url"
            defaultValue={editing ? editing.url : ''}
            placeholder="http://127.0.0.1:8888/v1"
            required
          />
        </label>
        <label>
          {editing ? 'Replace API key (optional)' : 'API key (optional)'}
          <input
            type="password"
            name="key"
            autoComplete="off"
            disabled={clearKey}
            placeholder={editing?.hasKey ? 'Leave blank to keep saved key' : ''}
          />
        </label>
        {editing?.hasKey && (
          <label className="row">
            <input
              type="checkbox"
              checked={clearKey}
              onChange={(e) => setClearKey(e.target.checked)}
            />
            <span>Clear saved API key</span>
          </label>
        )}
        <div className="row apiFormFoot">
          <i />
          <button disabled={busy} className="primary">
            {busy ? 'Saving…' : 'Save connection'}
          </button>
        </div>
      </form>
    );
  }
  const saved = notice && connections.find(c => c.id === notice.id);
  return (
    <Pages labels={['Models', 'APIs', 'Stats']} initial={saved ? 1 : 0}>
      {connections.some((c) => c.models.length) ? (
        <div className="stack modelCatalogue">
          <ModelList
            position={position}
            useModel={pick}
            stars={stars}
            connections={connections}
            customModels={customModels}
            model={model}
            pick={(ref) => setInspecting(ref)}
            swapStates={swapStates}
            onSwapLoad={onSwapLoad}
            onSwapUnload={onSwapUnload}
          />
        </div>
      ) : connections.length ? (
        <div className="stack modelEmpty">
          <p>No models available yet.</p>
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
        {notice && saved && (
          <small className="connectionMeta" role="status">Saved {saved.name}. {notice.text}</small>
        )}
        {connections.map((c) => (
          <div key={c.id} className="connection">
            <div className="row connectionHead">
              <strong title={c.name}>{c.name}</strong>
              <i />
              <Btn
                label="Edit connection"
                icon="Pencil"
                disabled={busy}
                run={() => {
                  setNewProvider(c.provider || 'auto');
                  setClearKey(false);
                  setEditing(c);
                }}
              />
              <Btn
                label="Refresh models"
                icon="RefreshCw"
                disabled={busy}
                run={async () => {
                  setBusy(true);
                  const result = await act('refresh', { id: c.id });
                  if (result && notice?.id === c.id) setNotice(null);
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
              {c.url} · {connectionInfo(c)}
            </small>
            <label>
              Provider
              <select
                aria-label={'Provider for ' + c.name}
                value={c.provider}
                disabled={busy}
                onChange={async (e) => {
                  setBusy(true);
                  const result = await act('provider', { id: c.id, provider: e.target.value });
                  if (result?.modelWarning) setNotice({id: c.id, text: result.modelWarning});
                  else if (result && notice?.id === c.id) setNotice(null);
                  setBusy(false);
                }}
              >
                {providerOptions}
              </select>
            </label>
          </div>
        ))}
      </div>
      <ModelHistory items={stats} />
    </Pages>
  );
}
export function ModelList({
  position,
  useModel,
  connections,
  customModels = [],
  model,
  pick,
  stars,
  swapStates,
  onSwapLoad,
  onSwapUnload,
}: {
  position?: React.RefObject<ModelPosition>;
  useModel?: (ref: string) => void;
  connections: Connection[];
  customModels?: CustomModel[];
  model: string;
  pick: (key: string) => void;
  stars: ModelStars;
  swapStates?: SwapModelMap;
  onSwapLoad?: (connId: string, modelId: string, selectRef?: string) => void;
  onSwapUnload?: (connId: string, modelId: string) => void;
}) {
  const [filter, setFilter] = useState<ModelFilter>(() => position?.current.filter ?? 'all');
  const allModels = modelChoices(connections, customModels);
  const multiServer = connections.length > 1;
  // Keep loaded models in reach, favorites next, and the rest in predictable numeric order.
  allModels.sort((a, b) => {
    const state = (swapStates?.[a.baseRef]?.state === 'ready' ? 1 : 0) -
      (swapStates?.[b.baseRef]?.state === 'ready' ? 1 : 0);
    return -state || Number(stars.ids.has(b.id)) - Number(stars.ids.has(a.id)) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  const hasLoaded = allModels.some(
    (m) => swapStates?.[m.baseRef]?.state === 'ready' || swapStates?.[m.baseRef]?.state === 'starting',
  );
  const hasFavorites = allModels.some((m) => stars.ids.has(m.id));
  const hasCustom = allModels.some((m) => !!m.custom);
  const activeFilter =
    (filter === 'loaded' && !hasLoaded) ||
    (filter === 'favorites' && !hasFavorites) ||
    (filter === 'custom' && !hasCustom)
      ? 'all'
      : filter;
  const models =
    activeFilter === 'loaded'
      ? allModels.filter(
          (m) =>
            swapStates?.[m.baseRef]?.state === 'ready' ||
            swapStates?.[m.baseRef]?.state === 'starting',
        )
      : activeFilter === 'favorites'
        ? allModels.filter((m) => stars.ids.has(m.id))
        : activeFilter === 'custom'
          ? allModels.filter((m) => !!m.custom)
          : allModels;
  const chips: [typeof filter, string][] = [
    ['all', 'All'],
    ...(hasLoaded ? ([['loaded', 'Loaded']] as [typeof filter, string][]) : []),
    ...(hasFavorites ? ([['favorites', 'Favorites']] as [typeof filter, string][]) : []),
    ...(hasCustom ? ([['custom', 'Custom']] as [typeof filter, string][]) : []),
  ];
  return (
    <div className="modelListWrap" onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement;
      const searching = target.matches('input[type="search"]');
      if (!searching && !target.matches('button.modelPick')) return;
      if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return;
      const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button.modelPick'));
      if (e.key === 'Enter') {
        if (searching && rows.length === 1 && !e.repeat) {
          e.preventDefault();
          rows[0].click();
        }
        return;
      }
      if (!rows.length) return;
      e.preventDefault();
      const index = rows.indexOf(target as HTMLButtonElement);
      const next = e.key === 'ArrowDown' ? Math.min(index + 1, rows.length - 1) :
        searching ? rows.length - 1 : index - 1;
      if (next < 0) e.currentTarget.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      else rows[next].focus();
    }}>
      <FindList
        continuous
        position={position}
        items={models}
        search="Search models"
        filters={chips.length > 1 && (
          <div className="modelFilterChips" role="group" aria-label="Filter models">
            {chips.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={activeFilter === key}
                onClick={() => {
                  if (position) position.current.filter = key;
                  setFilter(key);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        extract={(m) =>
          m.name + ' ' + m.baseModel + ' ' + m.server + ' ' + providerName(m.provider, 'Custom')
        }
        row={(m) => {
          const favorite = stars.ids.has(m.id);
          const name = m.server + ' · ' + m.name;
          const engine = providerName(m.provider, 'Custom');
          const isSwap = m.router === 'llama-swap';
          const swapState = swapStates?.[m.baseRef]?.state;
          // Keep short IDs and user-named presets intact. Separate only literal filename
          // suffixes, so a long family name cannot hide Q4 vs Q8 behind an ellipsis.
          const file = useModel && !m.custom && m.name.length > 23
            ? m.name.match(/^(.+?)[_-](I?Q[0-9][A-Z0-9_]*|EXL[0-9]+|BF16|FP?(?:16|32)|U?INT[0-9]+)(?:\.gguf)?$/i)
            : null;
          const status = isSwap ? swapModelStatus(swapState) : '';
          const selected = model === m.id;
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
                aria-pressed={selected}
                aria-label={useModel ? 'Details for ' + name + (status ? ' · ' + status : '') : undefined}
              >
                {useModel ? (
                  <span className="catalogueName">
                    <span className="modelNameText">{file?.[1] ?? m.name}</span>
                    {(file || status || multiServer || m.custom) && (
                      <small className="modelFacts">
                        {file && <b>{file[2]}</b>}
                        {status && <span>{warm && <span className={'modelWarmDot' + (swapState === 'starting' ? ' starting' : '')} />}{status}</span>}
                        {m.custom && <em className="modelCustomTag">Custom</em>}
                        {multiServer && <span className="modelServerTag">{m.server}</span>}
                      </small>
                    )}
                  </span>
                ) : (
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
                )}
                {useModel ? <Icon name="ChevronRight" size={13} /> : selected && <Icon name="Check" size={16} />}
              </button>
              <div className="modelRowActions">
                {useModel && selected && <span className="pickedModel"><Icon name="Check" size={13} />Selected</span>}
                {useModel && !selected && (
                  <button type="button" className="quickUse" aria-label={'Use ' + name} onClick={() => useModel(m.id)}>
                    Use
                  </button>
                )}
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
                  <button
                    type="button"
                    className={'modelActionIcon modelSwapAction' + (warm ? ' warm' : '')}
                    aria-label={(warm ? 'Stop ' : 'Start ') + m.baseModel}
                    title={warm ? 'Unload ' + m.baseModel : 'Start and use ' + m.name}
                    onClick={() =>
                      warm
                        ? onSwapUnload(m.connectionId, m.baseModel)
                        : onSwapLoad(m.connectionId, m.baseModel, m.id)
                    }
                  >
                    {useModel ? (warm ? 'Stop' : selected ? 'Start' : 'Start & use') :
                      <Icon name={warm ? 'Square' : 'Play'} size={13} />}
                  </button>
                )}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

export function Appearance({
  glass,
  nativeChat,
  look,
  textSize,
  accent,
  mobile,
  frameView,
  fonts,
  uploadFont,
  set,
  scopeInfo,
  decoration,
  reducedMotion,
  clearDecoration,
}: {
  glass: boolean;
  nativeChat: boolean;
  look: Look;
  textSize: ReturnType<typeof useChatTextSize>;
  accent: string;
  mobile: boolean;
  frameView: 'desktop' | 'mobile';
  fonts: CustomFont[];
  uploadFont: (file: File) => Promise<CustomFont | undefined>;
  set: (look: Look) => void;
  scopeInfo?: ScopeInfo;
  decoration?: { source: 'chat' | 'room'; url: string; revision: string } | null;
  reducedMotion?: boolean;
  clearDecoration?: () => void;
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
    opacity: nativeChat ? 'Chat opacity' : 'Desktop glass',
    mobile: 'Sheet opacity',
    blur: 'Background blur',
    bubble: 'Bubble opacity',
    frost: 'Bubble blur',
    x: 'Wallpaper X',
    y: 'Wallpaper Y',
    zoom: 'Zoom',
  };
  const savedFrame = look.frames?.[frameView];
  const frameX = savedFrame?.x ?? look.x;
  const frameY = savedFrame?.y ?? look.y;
  const frameZoom = savedFrame?.zoom ?? look.zoom;
  const updateFrame = (patch: Partial<{ x: number; y: number; zoom: number }>) => {
    const nextFrames = {
      ...(look.frames || {}),
      [frameView]: { x: frameX, y: frameY, zoom: frameZoom, fit: savedFrame?.fit ?? look.fit ?? '', ...patch },
    };
    set({ ...look, frames: nextFrames });
  };
  const sliders = (keys: string[]) =>
    Object.entries(fields)
      .filter(([key]) => keys.includes(key))
      .map(([key, title]) => {
        const min = key === 'zoom' ? 100 : 0;
        const max = key === 'zoom' ? 250 : ['blur', 'frost'].includes(key) ? 32 : 100;
        const isFrame = key === 'x' || key === 'y' || key === 'zoom';
        const value =
          key === 'x'
            ? frameX
            : key === 'y'
              ? frameY
              : key === 'zoom'
                ? frameZoom
                : look[key as keyof typeof fields];
        return (
          <label key={key} className="range simple">
            {title}
            <input
              type="range"
              min={min}
              max={max}
              value={value}
              style={trackFill(value, min, max)}
              onChange={(e) =>
                isFrame
                  ? updateFrame({ [key]: +e.target.value })
                  : set({ ...look, [key]: +e.target.value })
              }
            />
            <small>{value}</small>
          </label>
        );
      });
  return (
    <Pages labels={['Chat', 'Framing & text']}>
      <div className="stack compact">
        {scopeInfo && <ScopeBar {...scopeInfo} />}
        {decoration && (
          <div className="row decoBar">
            <small>
              Ambient decoration · {reducedMotion ? 'Off (Reduce motion)' : decoration.source === 'chat' ? 'This chat' : 'Room'}
            </small>
            <i />
            {clearDecoration && (
              <button type="button" className="quiet" onClick={clearDecoration}>
                Clear
              </button>
            )}
          </div>
        )}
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
        {glass && (!nativeChat || look.cards) && sliders([mobile ? 'mobile' : 'opacity', 'blur'])}
        {glass && (!nativeChat || !look.cards) && sliders(['bubble', 'frost'])}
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
        <div className="uiScaleRow">
          <label className="range simple">
            Text size
            <input type="range" aria-label="Text size" aria-describedby="chat-size-scope"
              min={textSizeMin} max={textSizeMax} value={textSize.value}
              style={trackFill(textSize.value, textSizeMin, textSizeMax)}
              onChange={e => textSize.set(+e.target.value)} />
            <small>{textSize.value}</small>
          </label>
          <Btn label="Reset text size to theme" icon="RotateCcw" size={13}
            disabled={!textSize.overridden} run={() => textSize.set(null)} />
        </div>
        <small id="chat-size-scope">Applies to all chats in this browser.</small>
        {sliders(['x', 'y', 'zoom'])}
        <button className="quiet" onClick={() => updateFrame({ x: 50, y: 50, zoom: 100 })}>
          Center wallpaper
        </button>
      </div>
    </Pages>
  );
}
export function Monitor({ jobs, routers, openRuntime, openModels }: {
  jobs: Data['jobs'];
  routers: LlamaSwapSummary['connections'];
  openRuntime?: (connection: string) => void;
  openModels?: () => void;
}) {
  const { info, failed } = useReadings();
  const usedMemory = info && info.total - info.free;
  const memory = info && usedMemory !== undefined && info.total > 0
    ? (usedMemory / 2 ** 30).toFixed(1) + ' / ' + (info.total / 2 ** 30).toFixed(1) + ' GB' : '';
  return (
    <div className="stack systemReadings">
      {!info ? <small role="status">{failed ? 'System readings unavailable. Retrying…' : 'Reading system information…'}</small> :
        failed && <small role="status">Showing the last available readings. Retrying…</small>}
      {info && <div className="systemHardware">
        {info.gpu.map((gpu, i) => {
          const [name, used, total] = gpu;
          const label = vramLabel(gpu);
          const details = gpuDetails(gpu);
          return (
            <section key={i}>
              <strong>{name}</strong>
              {label ? <>
                <div className="readingValue">VRAM<span>{label}</span></div>
                <progress aria-label={name + ' VRAM'} aria-valuetext={label} max={total} value={used} />
              </> : <small>VRAM unavailable</small>}
              {details && <small>{details}</small>}
            </section>
          );
        })}
        <section>
          <strong>{info.cpu}</strong>
          {memory ? <>
            <div className="readingValue">RAM<span>{memory}</span></div>
            <progress aria-label="Memory" aria-valuetext={memory} max={info.total} value={usedMemory} />
          </> : <small>Memory unavailable</small>}
          {!info.gpu.length && <small>GPU readings unavailable</small>}
        </section>
      </div>}
      {openRuntime && routers.length ? routers.map(router => {
        const active = router.models.filter(m => ['ready', 'starting', 'stopping'].includes(m.state));
        return <section key={router.id}>
          <div className="runtimeHeading">
            <strong>{router.name}</strong>
            <button className="quiet" aria-label={'Open llama-swap · ' + router.name} onClick={() => openRuntime(router.id)}>
              Open llama-swap <Icon name="ChevronRight" size={14}/>
            </button>
          </div>
          {!router.connected ? <small>Offline</small> : !active.length ? <small>No models loaded</small> :
            active.map(m => <div className="systemItem" key={m.id}>
              <span>{m.id}</span><small>{m.state === 'ready' ? 'Loaded' : m.state === 'starting' ? 'Loading' : 'Unloading'}</small>
            </div>)}
        </section>;
      }) : (openRuntime || openModels) && <button className="quiet" onClick={() => openRuntime ? openRuntime('') : openModels?.()}>
        {openRuntime ? 'Open llama-swap' : 'Open Models'} <Icon name="ChevronRight" size={14}/>
      </button>}
      <section>
        <strong>Recent generations</strong>
        {jobs.length ? jobs.map(job => (
          <div className="systemItem" key={job.id}>
            <span>{job.model}</span>
            <small>{job.status}</small>
          </div>
        )) : <small>No requests yet</small>}
      </section>
    </div>
  );
}
const backupCounts = {
  messages: 'All messages',
  selected: 'On selected path',
  endings: 'Branch endings',
  images: 'Images',
  saves: 'Game saves',
  views: 'Live view snapshots',
  contexts: 'Context versions',
  revisions: 'Message revisions',
  generations: 'Generation records',
  comparisons: 'Comparisons',
};

function BackupPreview({ chat, id }: { chat: string; id: string }) {
  const [counts, show] = useState<Record<keyof typeof backupCounts, number>>();
  const [error, report] = useState('');
  const [loading, wait] = useState(false);
  const preview = async () => {
    if (counts) return show(undefined);
    report('');
    wait(true);
    try {
      show(await api<Record<keyof typeof backupCounts, number>>('previewBackup', { chat, id }));
    } catch {
      report('Could not open this backup. Check the selection and try again.');
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <button disabled={loading} aria-expanded={!!counts} onClick={preview}>
        {loading ? 'Loading preview…' : counts ? 'Hide preview' : 'Preview backup'}
      </button>
      {error && <small role="alert">{error}</small>}
      {counts && (
        <div className="backupPreview" role="region" aria-label="Backup contents">
          <dl>
            {Object.entries(backupCounts).map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{counts[key as keyof typeof backupCounts]}</dd>
              </div>
            ))}
          </dl>
          <small>Restore creates a separate chat and keeps this one intact.</small>
        </div>
      )}
    </>
  );
}

function TreeBackups({ thread, act, close }: { thread: Thread; act: Action; close: () => void }) {
  const { chat, backups = [] } = thread;
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState(backups[0]?.id || '');
  const [deleting, confirmDelete] = useState('');
  const item = backups.find((b) => b.id === selected);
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
        {backups.length > 0 && (
          <>
            <select
              aria-label="Saved backup"
              value={item?.id || ''}
              disabled={busy}
              onChange={(e) => {
                select(e.target.value);
                confirmDelete('');
              }}
            >
              {!item && <option value="" disabled>Choose a saved backup</option>}
              {backups.map((b) => (
                <option key={b.id} value={b.id}>
                  {new Date(b.at).toLocaleString()} · {b.size} {b.size === 1 ? 'message' : 'messages'}
                </option>
              ))}
            </select>
            {item && <BackupPreview key={item.id} chat={chat.id} id={item.id} />}
            {!item ? (
              <small role="status">{selected ? 'That backup was removed. Choose another to continue.' : 'Choose a backup to continue.'}</small>
            ) : deleting === item.id ? (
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

function PathExport({ chat, path }: { chat: string; path: Thread['turns'] }) {
  // Freeze the exact text under review. A sync must never change the download
  // underneath the reader, even when a shared turn is edited on another device.
  const [preview, review] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const close = () => review(undefined);
  const save = () => {
    if (!preview) return;
    const link = document.createElement('a');
    link.download = 'conversation.txt';
    link.href = URL.createObjectURL(new Blob([preview], { type: 'text/plain;charset=utf-8' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    close();
  };
  return (
    <>
      <button type="button" aria-label="Export path as text" disabled={!path.length || loading}
        onClick={async () => {
          setError('');
          if (path.some((t) => t.bodyDeferred)) {
            setLoading(true);
            try {
              const complete = await api<Thread>('thread?id=' + encodeURIComponent(chat));
              review(textTranscript(branch(complete)));
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not load full messages.');
            } finally {
              setLoading(false);
            }
          } else {
            review(textTranscript(path));
          }
        }}>{loading ? 'Loading…' : 'Text'}</button>
      {error && <small className="error" role="alert">{error}</small>}
      {preview && (
        <Pop title="Export path as text" close={close} focusOnOpen>
          <div className="stack pathExport">
            <small>Selected path only, including messages excluded from the prompt.
              Check the text for private details before sharing.</small>
            <textarea aria-label="Text to download" value={preview} readOnly spellCheck={false} />
            <small>Snapshot from when you opened this preview. No attachments or settings.</small>
            <div className="row">
              <button type="button" onClick={close}>Cancel</button>
              <i />
              <button type="button" className="primary" onClick={save}>Download .txt</button>
            </div>
          </div>
        </Pop>
      )}
    </>
  );
}

type TrashedChat = NonNullable<Data['trashedChats']>[number];

function ChatTrash({ items, back, act, close }: {
  items: TrashedChat[]; back: () => void; act: Action; close: () => void;
}) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  async function decide(row: TrashedChat, purge: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const {room,id,token}=row;
      const result=await act(purge?'purgeChat':'restoreChat',{room,id,token});
      if (result && !purge) close();
      setConfirm('');
    } finally {setBusy(false);}
  }
  return <div className="stack chatTrash">
    <div className="row">
      <Btn icon="ArrowLeft" label="Back to chats" run={back}/>
      <strong>Chat Trash · {items.length}</strong>
    </div>
    {!items.length ? <p>Trash is empty.</p> :
      <FindList items={items} search="Search deleted chats" extract={item=>item.title} row={item=>(
        <div className="stack compact trashConversation" key={item.token}>
          <strong>{item.title}</strong>
          <small>Removed {new Date(item.at).toLocaleString()}</small>
          {confirm===item.token ? <>
            <span>This will permanently erase every version of this chat, including its branches, attachments and backups.</span>
            <div className="row">
              <button disabled={busy} onClick={()=>setConfirm('')}>Cancel</button>
              <button disabled={busy} className="danger" onClick={()=>void decide(item,true)}>Delete forever</button>
            </div>
          </> : <div className="row">
            <button disabled={busy} onClick={()=>void decide(item,false)}>Restore and open</button>
            <i/>
            <button disabled={busy} onClick={()=>setConfirm(item.token)}>Delete permanently</button>
          </div>}
        </div>
      )}/>}
  </div>;
}

type HistoryProps = {
  character: string;
  chats: Chat[];
  trash?: TrashedChat[];
  jobs: Job[];
  profileFor: (t: Thread) => ReturnType<typeof profile> & { provider: string };
  thread: Thread;
  snapshots: Record<string, Thread>;
  read: (id: string) => Promise<Thread>;
  choose: (id: string) => Promise<boolean>;
  openSplit?: (chat: string, turn: string) => void;
  act: Action;
  inspectAct: Action;
  close: () => void;
};

// Browsing the library must not change the desktop or either pane's cursor.
// Reuse the compact thread cache. Only an explicit jump calls choose().
export function History(props: HistoryProps) {
  const [inspection, inspect] = useState<Thread>();
  const [loading, setLoading] = useState('');
  const [failure, fail] = useState('');
  const position = useRef({ query: '', scroll: 0 });
  const request = useRef(0);
  const viewing = inspection && inspection.chat.id !== props.thread.chat.id && props.chats.some(c => c.id === inspection.chat.id)
    ? props.snapshots[inspection.chat.id] || inspection : props.thread;
  const current = viewing.chat.id === props.thread.chat.id;
  const visit = async (id: string) => {
    const token = ++request.current;
    fail('');
    setLoading(id);
    try {
      const next = id === props.thread.chat.id ? props.thread : await props.read(id);
      if (request.current === token) inspect(next);
    } catch {
      if (request.current === token) fail('Could not load this conversation. Try again.');
    } finally {
      if (request.current === token) setLoading('');
    }
  };
  return <HistoryPages key={viewing.chat.id} {...props}
    thread={viewing} act={current ? props.act : props.inspectAct}
    current={current} openId={props.thread.chat.id} initial={inspection ? 1 : 0} position={position}
    loading={loading} failure={failure} visit={visit} />;
}

function HistoryPages({
  character, chats, trash, thread, choose, openSplit, act, close, jobs, profileFor,
  initial, current, openId, position, visit, loading, failure,
}: HistoryProps & {
  openId: string;
  initial: number;
  current: boolean;
  position: React.RefObject<{ query: string; scroll: number }>;
  visit: (id: string) => Promise<void>;
  loading: string;
  failure: string;
}) {
  const navigate = useRef<(page: number) => void>(null);
  const activeJob = jobs.find(job => job.chat === thread.chat.id);
  const selection = profileFor(thread);
  const c = thread.chat;
  const path = branch(thread);
  const [draftTitle, setTitle] = useState<{ value: string; previous: string }>();
  const title = draftTitle?.value ?? c.title;
  const stale = !!draftTitle && draftTitle.previous !== c.title && title !== c.title;
  const [waiting, wait] = useState(false);
  const [importing, startImport] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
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
  const [statsOpen, setStatsOpen] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportChat = async () => {
    setExportError('');
    let complete: Thread;
    try {
      complete = await api<Thread>('thread?id=' + encodeURIComponent(c.id));
    } catch {
      setExportError('Could not download the complete chat. Try again.');
      return;
    }
    const a = document.createElement('a');
    a.download = c.title + '.json';
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(complete, null, 2)], { type: 'application/json' }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  if (showTrash && trash) return <ChatTrash items={trash} back={()=>setShowTrash(false)} act={act} close={close}/>;
  if (importing) return (
    <TranscriptImport character={character} room={c.room} cancel={() => startImport(false)}
      complete={() => { startImport(false); close(); }} act={act} />
  );
  return (
    <Pages labels={['Chats', 'Branches', 'Manage & stats']} initial={initial} navigate={navigate} onPage={page => setStatsOpen(page === 'Manage & stats')}>
      <div className="stack chatLibrary">
        <div className="row libraryBar" role="group" aria-label="Chat actions">
          <Btn icon="Plus" label="New chat" cls="primary" run={async () => {
            if (await act('new', { room: c.room })) close();
          }}>New chat</Btn>
          <Btn icon="Upload" cls="importChat" label="Import chat" run={() => startImport(true)}>Import</Btn>
          <i />
          {trash && <Btn icon="Trash2" label={'Trash · ' + trash.length} run={()=>setShowTrash(true)}>Trash</Btn>}
        </div>
        {!trash && <small>Restart the Bloom server to enable Chat Trash.</small>}
        {failure && <small role="alert">{failure}</small>}
        <FindList
          items={chats}
          position={position}
          search="Search chats"
          placeholder={'Search ' + chats.length + (chats.length === 1 ? ' chat' : ' chats')}
          extract={(chat) => chat.title}
          row={(chat) => (
            <button
              className="settingRow"
              key={chat.id}
              aria-pressed={chat.id === c.id}
              disabled={!!loading}
              onClick={() => {
                if (chat.id === c.id) navigate.current?.(1);
                else void visit(chat.id);
              }}
            >
              <Icon name="MessageCircle" />
              <span>
                <strong>{chat.title}</strong>
                <small>{chat.id === openId ? 'Current · ' : ''}{new Date(chat.updated).toLocaleString(undefined, {dateStyle:'medium',timeStyle:'short'})}</small>
              </span>
              {loading === chat.id ? 'Loading…' : <Icon name="ChevronRight" />}
            </button>
          )}
        />
      </div>
      <BranchTree
        act={act}
        thread={thread}
        active={current}
        back={() => navigate.current?.(0)}
        busy={activeJob?.status === 'running'}
        select={async turn => {
          if (turn !== c.leaf && !await act('select', {
            chat: c.id, turn, leaf: c.leaf, contextId: c.contextId,
          })) return;
          if (current || await choose(c.id)) close();
        }}
        openSplit={
          openSplit
            ? (turn) => {
                openSplit(c.id, turn);
                close();
              }
            : undefined
        }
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
        <div className="row chatExports">
          <small>{path.length} on path · ~{Math.ceil(path.reduce((n, m) => n + m.content.length, 0) / 3)}{' '}
          tokens</small>
          <i />
          <PathExport key={c.id} chat={c.id} path={path} />
          <Btn icon="Download" label="Export chat" hint="Full chat JSON with all branches and settings" run={exportChat}>
            JSON
          </Btn>
          <Btn
            icon="Trash2"
            label="Delete chat"
            disabled={!trash || activeJob?.status === 'running'}
            run={() => setConfirmDeleteChat((v) => !v)}
          />
        </div>
        {confirmDeleteChat && trash && (
          <div className="stack compact memoryForm">
            <small>Move this conversation and its branches to Trash? Saved memories will stay intact. Chat-only permissions and app links will be disconnected.</small>
            <div className="row">
              <button type="button" onClick={() => setConfirmDeleteChat(false)}>
                Keep chat
              </button>
              <button
                type="button"
                className="danger"
                onClick={async () => {
                  const res = await act('archiveChat', { chat: c.id, expectedUpdated: c.updated, expectedLeaf: c.leaf });
                  if (res) {
                    setConfirmDeleteChat(false);
                    close();
                  }
                }}
              >
                Move to Trash
              </button>
            </div>
          </div>
        )}
        <TreeBackups key={"backups-" + thread.chat.id} thread={thread} act={act} close={close} />
        {exportError && <small role="alert">{exportError}</small>}
        <ChatHistory key={c.id} thread={thread} active={statsOpen} />
      </div>
    </Pages>
  );
}
