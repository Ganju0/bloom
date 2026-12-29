import { useId, useState, useRef, useLayoutEffect, useImperativeHandle, type ReactNode } from 'react';
import { AppPermissions, JobDiagnosticsInline, type AccessProps } from './notes-access';
import { InstalledAppsManager } from './apps-manager';
import { hasOwner, Security } from './owner';
import type { ActiveJob, EventRule, EventRuleRun, InstalledApp } from './api';
import { Btn, Icon } from './ui';
import { api, appList, ids, type AppId, type AppVisibility, type Chat, type Action } from './api';

// Use native scrolling so the page follows a thumb, including a reversed drag.
export function Pages({
  labels,
  children,
  initial = 0,
  navigate,
  onPage,
  searchSettings = false,
}: {
  labels: string[];
  children: ReactNode[];
  initial?: number;
  navigate?: React.Ref<(index: number) => void>;
  onPage?: (label: string) => void;
  searchSettings?: boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [finding, find] = useState(false);
  const [active, select] = useState(initial);
  const index = useRef(initial);
  const width = useRef(0);
  const activate = (i: number) => {
    if (i === index.current || i < 0 || i >= labels.length) return;
    index.current = i;
    select(i);
    onPage?.(labels[i]);
  };
  const go = (i: number) => {
    const el = track.current!;
    // Remove inert in the same update as a tab press. Waiting for scroll can
    // lose the first keystroke in the newly visible form.
    activate(i);
    el.scrollTo({left: el.clientWidth * i, behavior: 'instant'});
  };
  useImperativeHandle(navigate, () => go);
  useLayoutEffect(() => {
    const tabs = track.current?.previousElementSibling;
    const button = tabs?.children[active] as HTMLElement | undefined;
    if (!tabs || !button || tabs.scrollWidth <= tabs.clientWidth) return;
    const bounds = tabs.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    if (target.left < bounds.left || target.right > bounds.right)
      tabs.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
  }, [active]);
  useLayoutEffect(() => {
    const el = track.current!;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width.current) {
        width.current = el.clientWidth;
        if (width.current) el.scrollLeft = index.current * width.current;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={searchSettings ? 'pages settingsPages' : 'pages'}>
      <div className="pageNames" role="group" aria-label="Sections" inert={finding}>
        {labels.map((name, i) => (
          <button
            type="button"
            key={name}
            aria-pressed={active === i}
            onClick={() => go(i)}
            onKeyDown={e => {
              if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
              const last = labels.length - 1;
              const next = e.key === 'ArrowRight' ? (i === last ? 0 : i + 1) :
                e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1) :
                e.key === 'Home' ? 0 : e.key === 'End' ? last : undefined;
              if (next === undefined) return;
              e.preventDefault();
              const tab = e.currentTarget.parentElement!.children[next] as HTMLButtonElement;
              tab.focus({ preventScroll: true });
              go(next);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        className="pageTrack"
        inert={finding}
        ref={track}
        onScroll={({ currentTarget: el }) => {
          // A resize may fire scroll before ResizeObserver restores the page.
          // The old offset divided by the new width describes a different tab.
          if (!el.clientWidth || el.clientWidth !== width.current) return;
          activate(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {children.filter((child) => child !== undefined).map((child, i) => (
          <section key={labels[i]} className="page" aria-label={labels[i]} inert={active !== i}>
            {child}
          </section>
        ))}
      </div>
      {searchSettings && <button ref={searchButton} type="button" className="settingsSearchButton"
        aria-label="Find a setting" title="Find a setting" aria-expanded={finding} inert={finding}
        onClick={() => find(true)}><Icon name="Search"/></button>}
      {finding && <SettingsSearch track={track} close={() => {
        find(false);
        requestAnimationFrame(() => searchButton.current?.focus());
      }} jump={(page, target) => {
        find(false);
        go(page);
        requestAnimationFrame(() => {
          if (!target.isConnected) return;
          for (let el: HTMLElement | null = target; el; el = el.parentElement) {
            if (el instanceof HTMLDetailsElement) el.open = true;
          }
          const control = target instanceof HTMLLabelElement ? target.control || target : target;
          if (control.tabIndex < 0) control.tabIndex = -1;
          control.focus({ preventScroll: true });
          control.scrollIntoView({ block: 'center', inline: 'nearest' });
        });
      }}/>}
    </div>
  );
}

// Derive destinations from the controls currently available on this device.
// Use labels only, never the values of text inputs or saved instructions.
function SettingsSearch({ track, close, jump }: {
  track: React.RefObject<HTMLDivElement | null>;
  close: () => void;
  jump: (page: number, target: HTMLElement) => void;
}) {
  const [query, setQuery] = useState('');
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  const results = Array.from(track.current!.children).flatMap((section, page) => {
    const category = section.getAttribute('aria-label') || '';
    const seen = new Set<string>();
    return Array.from(section.querySelectorAll<HTMLElement>(
      'h3, summary, label:not(.button), button.settingRow[aria-label], select[aria-label]',
    )).flatMap(target => {
      const name = target.getAttribute('aria-label') ||
        Array.from(target.childNodes).find(n => n.nodeType === Node.TEXT_NODE)?.textContent?.trim();
      if (!name || seen.has(name)) return [];
      const search = (category + ' ' + name).toLocaleLowerCase();
      if (!terms.every(term => search.includes(term))) return [];
      seen.add(name);
      return [{ category, name, target, page }];
    });
  });
  return <div className="findList settingsSearch" onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }}>
    <div className="row">
      <Btn label="Close settings search" icon="ArrowLeft" run={close}/>
      <input type="search" autoFocus aria-label="Search settings" placeholder="Search settings"
        value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && results.length && !e.nativeEvent.isComposing) {
            e.preventDefault();
            jump(results[0].page, results[0].target);
          }
        }}/>
    </div>
    <div key={query} className="results">
      {!results.length && <p role="status">No matching settings</p>}
      {results.map(({ category, name, page, target }) => (
        <LinkRow key={category + name} icon="Settings" label={name} detail={category}
          run={() => jump(page, target)}/>
      ))}
    </div>
  </div>;
}

export function Switch({
  label,
  checked,
  change,
  icon,
  detail,
  paused,
  nested,
  disabled,
}: {
  label: string;
  checked: boolean;
  change: (v: boolean) => void;
  icon?: string;
  detail?: string;
  paused?: boolean;
  nested?: boolean;
  disabled?: boolean;
}) {
  const description = useId();
  return (
    <button
      className={nested ? 'settingRow nested' : 'settingRow'}
      type="button"
      role="switch"
      disabled={disabled || paused}
      data-paused={paused || undefined}
      aria-checked={checked}
      aria-describedby={detail ? description : undefined}
      aria-label={label}
      onClick={() => change(!checked)}
    >
      {icon && <Icon name={icon} size={18} />}
      <span>
        {label}
        {detail && <small id={description}>
          {paused && <strong>Paused in Apps &amp; Jobs</strong>}
          {detail}
        </small>}
      </span>
      <i />
      {paused ? <small className="pausedChoice">Saved {checked ? 'on' : 'off'}</small> : <b className="switchRail" />}
    </button>
  );
}

export function LinkRow({
  icon,
  label,
  detail,
  run,
}: {
  icon: string;
  label: string;
  detail?: string;
  run: () => void;
}) {
  return (
    <button type="button" className="settingRow" aria-label={label} onClick={run}>
      <Icon name={icon} size={18} />
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <i />
      <Icon name="ChevronRight" size={15} />
    </button>
  );
}

export function usePage<T>(items: T[], perPage = 24, first = 0) {
  const [requested, go] = useState<number | null>(null);
  const pages = Math.ceil(items.length / perPage);
  const page = Math.max(0, Math.min(pages - 1, requested ?? Math.floor(first / perPage)));
  const start = page * perPage;
  const controls = pages > 1 && (
    <div className="row paginator">
      <Btn label="Previous page" disabled={!page} icon="ChevronLeft" run={() => go(page - 1)} />
      <select aria-label="Page" value={page} onChange={(e) => go(+e.target.value)}>
        {Array.from({ length: pages }, (_, i) => (
          <option key={i} value={i}>
            {1 + i * perPage}–{Math.min((i + 1) * perPage, items.length)} of {items.length}
          </option>
        ))}
      </select>
      <Btn
        label="Next page"
        disabled={page === pages - 1}
        icon="ChevronRight"
        run={() => go(page + 1)}
      />
    </div>
  );
  return { rows: items.slice(start, start + perPage), controls, reset: () => go(null), page, hold: () => go(page) };
}

export function FindList<T>({
  items,
  search,
  placeholder = search,
  extract,
  row,
  continuous = false,
  outline,
  position,
  onQuery,
  pageStatus,
  filters,
  current,
}: {
  items: T[];
  search: string;
  placeholder?: string;
  extract: (t: T, i: number) => string;
  row: (t: T, i: number) => ReactNode;
  continuous?: boolean;
  outline?: React.Ref<() => void>;
  position?: React.RefObject<{query: string; scroll: number}>;
  onQuery?: (query: string) => void;
  filters?: ReactNode;
  pageStatus?: (visible: T[]) => ReactNode;
  current?: { index: number; number: number; reveal?: () => void };
}) {
  const [query, set] = useState(() => position?.current.query ?? '');
  const first = current?.index;
  const matches = items
    .map((item, i) => ({ item, i }))
    .filter(({ item, i }) => !query || extract(item, i).toLowerCase().includes(query.toLowerCase()));
  // Keep a couple of final messages with their preceding context. Freeze
  // the page size while the reader opens and closes branches above them.
  const [size] = useState(() => outline && items.length > 20
    ? Math.ceil(items.length / Math.ceil(items.length / 20)) : 20);
  const { rows, controls, reset, page, hold } = usePage(
    matches,
    continuous ? Math.max(1, matches.length) : query ? 20 : size,
    query ? 0 : first,
  );
  const expanding = useRef(false);
  useImperativeHandle(outline, () => () => {
    expanding.current = true;
    hold();
  });
  const results = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!position) return;
    const list = results.current!;
    list.scrollTop = position.current.scroll;
    return () => { position.current.scroll = list.scrollTop; };
  }, [position]);
  const focusCurrent = useRef(false);
  useLayoutEffect(() => {
    if (expanding.current) {
      expanding.current = false;
      return;
    }
    if (first == null) return;
    const list = results.current!;
    if (query) return;
    const selected = list.querySelector<HTMLElement>('button[aria-pressed=true]');
    if (!selected) return;
    if (focusCurrent.current) {
      focusCurrent.current = false;
      selected.focus({ preventScroll: true });
    }
    // Scroll only the results. The surrounding app may be on another horizontal page.
    const reveal = () => {
      const row = selected.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      // Leave space below the current choice to compare it with the next one.
      list.scrollTop += row.top - box.top - Math.max(0, (box.height - row.height) / 3);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [first, page, query, outline && items]);
  const back = current && !query && !rows.some(({ i }) => i === first);
  const showCurrent = () => {
    focusCurrent.current = true;
    current?.reveal?.();
    reset();
  };
  return (
    <div className={current ? 'findList picker' : 'findList'}>
      <div className="tools">
        <div className="row">
          <input
            type="search"
            aria-label={search}
            placeholder={placeholder}
            value={query}
            onChange={(e) => {
              const value = e.target.value;
              if (results.current) results.current.scrollTop = 0;
              reset();
              if (!value) current?.reveal?.();
              if (position) position.current.query = value;
              onQuery?.(value);
              set(value);
            }}
          />
          {pageStatus?.(rows.map(({ item }) => item))}
          {back && <button onClick={showCurrent}>Back to #{current.number}</button>}
        </div>
        {filters}
        {controls}
      </div>
      <div className="results" key={page} ref={results}>
        {rows.map(({ item, i }) => row(item, i))}
        {!rows.length && <p>{query ? 'No matches' : 'Nothing here yet'}</p>}
      </div>
    </div>
  );
}

export function ChatContext({ chat, act, done }: { chat: Chat; act: Action; done: () => void }) {
  const [opened] = useState(chat);
  const stale =
    opened.id !== chat.id || opened.leaf !== chat.leaf || opened.contextId !== chat.contextId;
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const rawForm = Object.fromEntries(fd);
        if (
          !stale &&
          (await act('context', {
            chat: opened.id,
            leaf: opened.leaf,
            contextId: opened.contextId,
            ...rawForm,
            voiceCue: fd.get('voiceCue') === 'on',
          }))
        )
          done();
      }}
    >
      <small>Only this branch of this chat and new forks from it use these settings.</small>
      <label>
        Your name
        <input name="persona" required defaultValue={chat.persona} />
      </label>
      <label>
        Chat system prompt
        <textarea
          name="system"
          rows={4}
          defaultValue={chat.system}
          placeholder="Instructions for this branch"
        />
      </label>
      <label>
        Author’s note
        <textarea
          name="note"
          rows={4}
          defaultValue={chat.note}
          placeholder="Scene, style or plot reminders"
        />
      </label>
      <label>
        Depth from last message
        <input type="number" name="depth" min="0" max="100" defaultValue={chat.depth ?? 4} />
      </label>
      <label className="row" style={{ alignItems: 'center', gap: '8px' }}>
        <input type="checkbox" name="voiceCue" defaultChecked={Boolean(chat.voiceCue)} />
        <span>Include voice-consistency cue</span>
      </label>
      <label>
        Voice cue note (optional)
        <input
          type="text"
          name="voiceCueText"
          maxLength={400}
          defaultValue={chat.voiceCueText || ''}
          placeholder="Default: stay in character voice and tone"
        />
      </label>
      <label>
        Dialogue token budget (optional)
        <input
          type="number"
          name="dialogueBudget"
          min="50"
          max="200000"
          defaultValue={chat.dialogueBudget ?? ''}
          placeholder="Automatic (full context)"
        />
      </label>
      {stale && (
        <small role="alert">
          This branch changed. Reopen its settings to review the latest version.
        </small>
      )}
      <button className="primary" disabled={stale}>
        Save
      </button>
    </form>
  );
}

export const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export const uiScaleRange = { min: 60, max: 150, step: 5 };

export const uiDefaults = {
  font: 'system-ui',
  instructions: '',
  post: '',
  reduced: false,
  uiScale: 100,
  iosInputs: isIOS(),
  pageSize: 50,
};
type VisibilityProps = { roomHidden: AppId[]; roomRevision: string; chat?: AppVisibility };

function VisibleApps({ access, roomHidden, roomRevision, chat }: VisibilityProps & { access: AccessProps }) {
  const [scope, setScope] = useState<'chat' | 'room'>('chat');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const hidden = scope === 'chat' && chat ? chat.hidden : roomHidden;
  const save = async (next: AppId[] | null) => {
    setBusy(true);
    setProblem('');
    try {
      await api('appVisibility', {
        scope, room: access.character.id, chat: access.chat.id, hidden: next,
        expectedRevision: scope === 'room' ? roomRevision : chat?.revision || 'initial',
        inheritedRevision: roomRevision,
      });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not save visible apps.');
    } finally {
      await access.refresh().finally(() => setBusy(false));
    }
  };
  const item = (id: AppId, label: string, icon: string) => (
    <Switch key={id} label={label} icon={icon} disabled={busy} checked={!hidden.includes(id)}
      change={show => void save(show ? hidden.filter(x => x !== id) : [...hidden, id])} />
  );
  return (
    <section className="stack compact visibleApps" aria-label="Visible apps" aria-busy={busy}>
      <h3>Visible apps · {access.character.card.name}</h3>
      <div className="scopeSeg" role="group" aria-label="Visible apps scope">
        {(['chat', 'room'] as const).map(id =>
          <button key={id} type="button" disabled={busy} aria-pressed={id === scope}
            onClick={() => { setScope(id); setProblem(''); }}>
            {id === 'chat' ? 'This chat' : 'Room default'}
          </button>)}
      </div>
      {scope === 'chat' && !chat && <small>Inheriting room default</small>}
      <small>Hiding a shortcut leaves AI access unchanged.</small>
      {problem && <div role="alert" className="error">{problem}</div>}
      <div className="row scopeStatus">
        {scope === 'chat' && chat && (
          <button className="quiet" disabled={busy} onClick={() => void save(null)}>Use room default</button>
        )}
        <button className="quiet" disabled={busy || (!hidden.length && (scope === 'room' || !!chat))} onClick={() => void save([])}>Show all apps</button>
      </div>
      <div className="group">
        {ids.filter(id => id !== 'settings' && id !== 'rooms').map(id => item(id, appList[id][0], appList[id][1]))}
        {access.character.vaultApps?.map(app => item(`vault-${app.id}`, app.title, 'PanelsTopLeft'))}
      </div>
    </section>
  );
}

export function Settings({
  access,
  installedApps = [],
  activeJobs = [],
  eventRules = [],
  eventRuleRuns = [],
  room,
  visibility,
  prefs,
  save,
  open,
}: {
  access: AccessProps;
  installedApps?: InstalledApp[];
  activeJobs?: ActiveJob[];
  eventRules?: EventRule[];
  eventRuleRuns?: EventRuleRun[];
  room: string;
  visibility: VisibilityProps;
  prefs: typeof uiDefaults;
  save: (v: typeof uiDefaults) => void;
  open: (id: string) => void;
}) {
  const [saved, setSaved] = useState(false);
  const [security, showSecurity] = useState(false);
  const fonts = {
    'system-ui': 'System default',
    'sans-serif': 'Sans serif',
    serif: 'Serif',
    monospace: 'Monospace',
  };
  const [custom, setCustom] = useState(!(prefs.font in fonts));
  const diagDisclosures =
    access.character.diagnosticDisclosures ??
    (access.diagnostics?.disclosures || []).filter((d) => d.room === access.character.id);
  return (
    <Pages searchSettings labels={['AI Access', 'Apps & Jobs', 'Theme', 'Chat defaults', ...(hasOwner ? ['Security'] : [])]}
      onPage={name => showSecurity(name === 'Security')}>
      <AppPermissions key={access.chat.id} access={access} />
      <div className="stack">
        <InstalledAppsManager
          apps={installedApps}
          activeJobs={activeJobs}
          eventRules={eventRules}
          eventRuleRuns={eventRuleRuns}
          roomId={access.character.id}
          refresh={access.refresh}
        />
        <h3>Diagnostics</h3>
        <JobDiagnosticsInline
          room={access.character.id}
          diagnostics={access.diagnostics}
          disclosures={diagDisclosures}
          refresh={access.refresh}
        />
        <VisibleApps key={access.chat.id} access={access} {...visibility} />
      </div>
      <div className="stack">
        <LinkRow icon="Palette" label="Open Themes" detail="Library, colors and saved desktops" run={() => open('themes')} />
        <h3>On this device</h3>
        <details>
          <summary>Interface font</summary>
          <label>
            UI font
            <select
              value={custom ? 'custom' : prefs.font}
              onChange={(e) => {
                const value = e.target.value;
                setCustom(value === 'custom');
                if (value !== 'custom') save({ ...prefs, font: value });
              }}
            >
              {Object.entries(fonts).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              <option value="custom">Installed font…</option>
            </select>
          </label>
          {custom && (
            <label>
              Installed font name
              <input
                defaultValue={prefs.font in fonts ? '' : prefs.font}
                onBlur={(e) => {
                  if (e.target.value.trim()) save({ ...prefs, font: e.target.value.trim() });
                }}
                placeholder="Inter, Lora, Noto Sans JP…"
              />
            </label>
          )}
        </details>
        <div className="uiScaleRow">
          <label className="range simple">
            UI scale
            <input
              aria-label="UI scale"
              type="range"
              {...uiScaleRange}
              value={prefs.uiScale}
              style={trackFill(prefs.uiScale, uiScaleRange.min, uiScaleRange.max)}
              onChange={(e) => save({ ...prefs, uiScale: +e.target.value })}
            />
            <small>{prefs.uiScale}%</small>
          </label>
          <Btn
            label="Reset UI scale"
            icon="RotateCcw"
            size={13}
            disabled={prefs.uiScale === uiDefaults.uiScale}
            run={() => save({ ...prefs, uiScale: uiDefaults.uiScale })}
          />
        </div>
        <div className="group">
          <Switch
            label="Prevent iOS input zoom"
            detail="Keep phone fields at least 16px"
            checked={prefs.iosInputs}
            change={(iosInputs) => save({ ...prefs, iosInputs })}
          />
          <Switch
            label="Reduce motion"
            checked={prefs.reduced}
            change={(reduced) => save({ ...prefs, reduced })}
          />
          <LinkRow icon="Image" label="Wallpaper" run={() => open('wallpaper')} />
          <LinkRow
            icon="Palette"
            label="Chat appearance"
            detail={room}
            run={() => open('appearance')}
          />
        </div>
      </div>
      <div className="stack chatDefaults">
        <h3>All characters on this device</h3>
        <div className="stack compact pageSizeSetting">
          <label>
            Message page size
            <select
              aria-label="Message page size"
              value={prefs.pageSize ?? 50}
              onChange={(e) => save({ ...prefs, pageSize: +e.target.value })}
            >
              <option value={15}>15 messages (lowest RAM)</option>
              <option value={25}>25 messages (low RAM)</option>
              <option value={50}>50 messages (default)</option>
              <option value={100}>100 messages</option>
              <option value={200}>200 messages</option>
            </select>
          </label>
          <small>Smaller pages use less memory in long chats.</small>
        </div>
        <form
          className="stack"
          onChange={() => setSaved(false)}
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            save({
              ...prefs,
              instructions: String(fields.get('instructions')),
              post: String(fields.get('post')),
            });
            setSaved(true);
          }}
        >
          <label>
            System instructions
            <textarea name="instructions" rows={4} defaultValue={prefs.instructions} />
          </label>
          <label>
            Post-history instructions
            <textarea name="post" rows={3} defaultValue={prefs.post} />
          </label>
          <button className="primary">{saved ? 'Saved' : 'Save instructions'}</button>
        </form>
      </div>
      {hasOwner ? <Security visible={security}/> : undefined}
    </Pages>
  );
}

export function trackFill(value: number, min: number, max: number) {
  const pct = Math.min(100, Math.max(0, (100 * (value - min)) / (max - min)));
  return { backgroundSize: pct + '% 4px,100% 4px' };
}
