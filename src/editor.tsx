import { CardAssets } from './card-assets';
import { Artwork, CharacterAccess, type Images } from './character-edit';
import { patternWarning } from '../server/lore-pattern.mjs';
import { entryRules, secondaryRules } from '../server/lore.mjs';
import { useEffect, useState } from 'react';
import { api, type Action, type Room } from './api';
import { MemoryPanel } from './memory';
import { Pages, Switch } from './menus';
import { Btn } from './ui';

type Fields = Record<string, unknown>;
function Multi({
  label,
  values,
  save,
}: {
  label: string;
  values: string[];
  save: (v: string[]) => void;
}) {
  return (
    <div className="stack compact">
      {values.map((v, i) => (
        <div key={i} className="row">
          <label style={{ flex: 1 }}>
            {label} {i + 1}
            <textarea
              rows={3}
              value={v}
              onChange={(e) => save(values.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </label>
          <Btn
            label={'Remove ' + label + ' ' + (i + 1)}
            icon="Trash2"
            run={() => save(values.filter((_, j) => i !== j))}
          />
        </div>
      ))}
      <Btn label={'Add ' + label} icon="Plus" run={() => save([...values, ''])}>
        Add {label.toLowerCase()}
      </Btn>
    </div>
  );
}
function Lore({ raw, save, v3 }: { raw: string; save: (s: string) => void; v3: boolean }) {
  const [advanced, show] = useState(false);
  let book: { entries: Fields[]; scan_depth?: number; name?: string; description?: string } | undefined;
  try {
    const parsed = JSON.parse(raw || '{"entries":[],"extensions":{}}');
    if (
      Array.isArray(parsed.entries) &&
      parsed.entries.every((e: unknown) => e && typeof e === 'object')
    )
      book = parsed;
  } catch {}
  const toggle = (
    <button onClick={() => show(!advanced)}>{advanced ? 'Show fields' : 'Edit book JSON'}</button>
  );
  if (!book || advanced)
    return (
      <div className="stack">
        {toggle}
        <label>
          Character book · JSON
          <textarea
            spellCheck={false}
            className="json"
            value={raw}
            rows={18}
            onChange={(e) => save(e.target.value)}
          />
        </label>
        <small>
          Clear the field to remove the book. Use JSON for extensions and advanced entry options.
        </small>
      </div>
    );
  return <LoreEntries book={book} v3={v3} update={fields => save(JSON.stringify({ ...book, ...fields }, null, 2))}
    toggle={toggle} />;
}

export type BookFields = {
  entries: Fields[]; scan_depth?: number; name?: string; description?: string;
  recursive_scanning?: boolean; token_budget?: number;
};

export function LoreEntries({ book, update, v3 = false, toggle }: {
  book: BookFields; update: (fields: Partial<BookFields>) => void;
  v3?: boolean; toggle?: React.ReactNode;
}) {
  const [index, select] = useState(0);
  const [search, find] = useState('');
  const standalone = !toggle;
  const { entries } = book;
  const matches = search && entries.length > 12 ? entries.flatMap((e,i) =>
    [e.name, e.keys, e.content].join(' ').toLowerCase().includes(search.toLowerCase()) ? [i] : []
  ) : null;
  const current = Math.max(0, Math.min(index, entries.length - 1)),
    entry = entries[current];

  const patch = (fields: Fields) =>
    update({ entries: entries.map((e, i) => (i === current ? { ...e, ...fields } : e)) });
  const ext = (entry?.extensions || {}) as Fields;
  const rules = entry && entryRules(entry);
  const extend = (changes: Fields) => patch({ extensions: { ...ext, ...changes } });
  const warning = standalone && entry && !entry.constant && !!ext.bloom_patterns &&
    patternWarning([...(Array.isArray(entry.keys) ? entry.keys : []),
      ...(entry.selective && Array.isArray(entry.secondary_keys) ? entry.secondary_keys : [])]);
  const numberRule = (key: string, label: string, placeholder = '0', max = 10000) => (
    <label>{label}<input type="number" inputMode="numeric" min={0} max={max} placeholder={placeholder}
      value={String(ext[key] ?? '')} onChange={e => extend({
        [key]: e.target.value === '' ? null : Math.min(max, Math.max(0, Math.floor(+e.target.value))),
      })}/></label>
  );
  return (
    <div className="stack loreFields">
      {toggle && <label>
        Book name
        <input value={book.name || ''} onChange={(e) => update({ name: e.target.value })} />
      </label>}
      {entries.length > 12 && <>
        <input type="search" placeholder="Find entry by name, key or text" aria-label="Find entry"
          value={search} onChange={e => find(e.target.value)} />
        {matches && <div className="group">
          {!matches.length && <small>No matching entries</small>}
          {matches.slice(0,12).map(i => <button key={i} className="line" onClick={() => { select(i); find(''); }}>
            {i+1} · {String(entries[i].name || entries[i].content || 'Untitled').slice(0,54)}
          </button>)}
          {matches.length > 12 && <small>First 12 of {matches.length} matches</small>}
        </div>}
      </>}
      <div className="row">
        <select
          aria-label="Lore entries"
          value={current}
          disabled={!entries.length}
          onChange={(e) => select(+e.target.value)}
        >
          {!entries.length && <option value={0}>No entries</option>}
          {entries.map((e, i) => (
            <option key={i} value={i}>
              {i + 1} · {String(e.name || e.content || 'Untitled').slice(0, 54)}
            </option>
          ))}
        </select>
        <Btn
          icon="Plus"
          label="Add lore entry"
          run={() => {
            select(entries.length);
            update({
              entries: [
                ...entries,
                {
                  keys: [],
                  content: '',
                  enabled: true,
                  insertion_order: entries.length,
                  extensions: {},
                  ...(v3 && { use_regex: false }),
                },
              ],
            });
          }}
        >{standalone && (entries.length ? 'Add' : 'Add entry')}</Btn>
        {entry && (
          <Btn
            icon="Trash2"
            label="Remove lore entry"
            run={() => {
              if (standalone && entry.content && !confirm('Remove this entry from the book?')) return;
              select(Math.max(0,current-1));
              update({ entries: entries.filter((_, i) => i !== current) });
            }}
          />
        )}
      </div>
      {entry && (
        <>
          <label>
            Entry name
            <input value={String(entry.name || '')} onChange={(e) => patch({ name: e.target.value })} />
          </label>
          <label>
            {standalone ? 'Keywords' : 'Keys'} · one per line
            <textarea
              rows={2}
              value={Array.isArray(entry.keys) ? entry.keys.join('\n') : ''}
              onChange={(e) => patch({ keys: e.target.value ? e.target.value.split('\n') : [] })}
            />
          </label>
          <label>
            Lore content
            <textarea
              rows={5}
              value={String(entry.content || '')}
              onChange={(e) => patch({ content: e.target.value })}
            />
          </label>
          <div className="row loreOrder">
            <label>
              Insert lore
              <select
                value={standalone && Number(ext.position) >= 2 ? String(ext.position) :
                  rules.before ? 'before_char' : 'after_char'}
                onChange={(e) => {
                  const pos = e.target.value;
                  patch({
                    position: pos === 'before_char' ? pos : 'after_char',
                    extensions: { ...ext, position: pos === 'before_char' ? 0 : pos === 'after_char' ? 1 : Number(pos) },
                  });
                }}
              >
                <option value="before_char">Before character</option>
                <option value="after_char">After character</option>
                {standalone && <>
                  <option value="2">Before author’s note</option>
                  <option value="3">After author’s note</option>
                  <option value="4">In chat</option>
                  {Number(ext.position) > 4 && <option value={String(ext.position)}>Unsupported · skipped</option>}
                </>}
              </select>
            </label>
            <label>
              Insertion order
              <input
                type="number"
                value={Number(entry.insertion_order ?? current)}
                onChange={(e) => patch({ insertion_order: +e.target.value })}
              />
            </label>
          </div>
          {standalone && ext.position === 4 && <div className="row loreOrder">
            <label>Message role<select value={Number(ext.role ?? 0)} onChange={e=>extend({role:+e.target.value})}>
              <option value="0">System</option><option value="1">User</option><option value="2">Assistant</option>
            </select></label>
            <label>Depth<input type="number" min="0" value={Number(ext.depth ?? 4)}
              onChange={e=>extend({depth:+e.target.value})}/></label>
          </div>}
          {standalone && ext.position === 4 && <small>
            Send as {['a system instruction','a user message','an assistant message'][Number(ext.role ?? 0)]}.
            Depth counts back from the newest message. Lower orders go first.
          </small>}
          <div className="group">
            <Switch
              label="Enabled"
              checked={entry.enabled !== false}
              change={(enabled) => patch({ enabled })}
            />
            <Switch
              label="Always include"
              checked={!!entry.constant}
              change={(constant) => patch({ constant })}
            />
          </div>
          {!entry.constant && (
            <details key={current} className="loreRules">
              <summary>Matching rules</summary>
              <div className="stack">
                <label>
                  Messages to scan
                  <input
                    type="number"
                    min={0}
                    placeholder={String(book.scan_depth ?? 5)}
                    value={String(ext.scan_depth ?? '')}
                    onChange={(e) => extend({
                      scan_depth: e.target.value === '' ? null : Math.max(0, Math.floor(+e.target.value)),
                    })}
                  />
                </label>
                <div className="group">
                  <Switch
                    label="Match case"
                    checked={rules.sensitive}
                    change={(value) => patch({
                      case_sensitive: value,
                      extensions: { ...ext, case_sensitive: value },
                    })}
                  />
                  <Switch
                    label="Whole words"
                    checked={rules.whole}
                    change={(value) => extend({ match_whole_words: value })}
                  />
                </div>
                {standalone && <>
                  <Switch label="Pattern keys" checked={!!ext.bloom_patterns}
                    change={bloom_patterns => extend({bloom_patterns})}/>
                  {!!ext.bloom_patterns && <small><code>{'/moon\\s+gate/i'}</code> matches “Moon Gate” with one or more spaces, ignoring case. Plain keywords still work.</small>}
                </>}
                <label>
                  {standalone ? 'After a keyword matches' : 'Secondary condition'}
                  <select
                    value={entry.selective ? String(rules.logic) : ''}
                    onChange={(e) => patch({
                      selective: e.target.value !== '',
                      extensions: {
                        ...ext,
                        ...(e.target.value && { selectiveLogic: +e.target.value }),
                      },
                    })}
                  >
                    <option value="">Off</option>
                    {secondaryRules.map((rule, i) => <option key={i} value={i}>{rule}</option>)}
                  </select>
                </label>
                {!!entry.selective && (
                  <label>
                    Secondary keys · one per line
                    <textarea
                      rows={3}
                      value={Array.isArray(entry.secondary_keys) ? entry.secondary_keys.join('\n') : ''}
                      onChange={(e) => patch({
                        secondary_keys: e.target.value ? e.target.value.split('\n') : [],
                      })}
                    />
                  </label>
                )}
                {!!entry.use_regex && !standalone && <small>Card keys match literal text.</small>}
              </div>
            </details>
          )}
          {warning && <small role="alert">{warning}. This entry will be skipped.</small>}
          {standalone && <details key={'limits'+current} className="loreRules">
            <summary>Activation limits</summary>
            <div className="stack">
              <div className="row loreOrder">
                <label>Group<input placeholder="None" value={String(ext.group ?? '')}
                  onChange={e=>extend({group:e.target.value})}/></label>
                <label>Chance (%)<input type="number" inputMode="numeric" min={0} max={100}
                  value={ext.useProbability === false ? 100 : Number(ext.probability ?? 100)}
                  onChange={e=>extend({probability:+e.target.value, useProbability:true})}/></label>
              </div>
              {String(ext.group ?? '').trim() ? <>
                <div className="loreWeight">
                  {numberRule('group_weight','Weight','Auto',1000000)}
                  <Switch label="Priority" checked={!!ext.group_override}
                    change={group_override=>extend({group_override})}/>
                </div>
                <small>Chance filters new matches before the group picks one.
                  {ext.group_override ? ' Sticky wins, then priority. Lower insertion order breaks ties. Priority ignores weight.' :
                    ' The first match wins unless you add weights. A weight of 200 wins twice as often as 100. Blank counts as 100 in a draw.'}</small>
              </> : <small>Give competing entries the same group name to include just one.</small>}
              <Switch label="Ignore book token limit" checked={!!ext.ignore_budget} change={ignore_budget=>extend({ignore_budget})}/>
              {book.recursive_scanning && <Switch label="Can trigger other entries" checked={!ext.prevent_recursion}
                change={yes=>extend({prevent_recursion:!yes})}/>}
            </div>
          </details>}
          {standalone && <details key={'timing'+current} className="loreRules">
            <summary>Timing</summary>
            <div className="stack">
              <div className="loreTimes">
                {numberRule('delay','Delay')}
                {numberRule('sticky','Sticky')}
                {numberRule('cooldown','Cooldown')}
              </div>
              <small>Delay sets the first eligible message on this branch, counting your draft. Zero turns a setting off.</small>
              <small>Sticky 2 keeps the match for the reply and your next message. Cooldown 2 then skips the following pair.</small>
            </div>
          </details>}
        </>
      )}
      {toggle}
    </div>
  );
}

export function CardEditor({
  canTrash,
  room,
  close,
  act,
  versions,
  library,
}: {
  canTrash: boolean;
  room?: Room;
  close: () => void;
  act: Action;
  versions: (dirty: boolean) => void;
  library?: (dirty: boolean, saving: boolean) => React.ReactNode;
}) {
  const [format, setFormat] = useState(0),
    [initialFormat, setInitialFormat] = useState(0),
    [issue, warn] = useState(''),
    [loadFailed, setLoadFailed] = useState(false),
    [loadAttempt, setLoadAttempt] = useState(0),
    [saving, save] = useState(false);
  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    if (!room) {
      setFormat(3);
      setInitialFormat(3);
      return;
    }
    warn('');
    api<{ spec?: string }>('card?id=' + room.id)
      .then((c) => {
        if (active) {
          const next = c.spec === 'chara_card_v2' ? 2 : 3;
          setFormat(next);
          setInitialFormat(next);
          setLoadFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoadFailed(true);
          warn('Cannot load the original card.');
        }
      });
    return () => {
      active = false;
    };
  }, [room?.id, loadAttempt]);
  const [original]=useState(room);
  const [images,setImages]=useState<Images>({});
  const stale=original?.editRevision!==room?.editRevision;
  const d: Fields = original?.card || {};
  const [draft, edit] = useState<Fields>({});
  const dirty = Object.keys(images).length>0 || Object.keys(draft).length > 0 || !room || (!!initialFormat && format !== initialFormat);
  const value = (key: string) => (Object.hasOwn(draft, key) ? draft[key] : d[key]);
  const canSave = dirty && !!format && !!String(value('name') ?? '').trim() && !saving && !stale;
  const update = (key: string, v: unknown) => edit((prev) => {
    const next = { ...prev, [key]: v };
    if (v === (d[key] ?? '')) delete next[key];
    return next;
  });
  const text = (key: string, label: string, rows = 0) => {
    const props = {
      name: key,
      value: String(value(key) ?? ''),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        update(key, e.target.value),
    };
    return (
      <label>
        {label}
        {rows ? <textarea rows={rows} {...props} /> : <input {...props} />}
      </label>
    );
  };
  const multi = (key: string, label: string) => (
    <Multi
      label={label}
      values={Array.isArray(value(key)) ? (value(key) as string[]) : []}
      save={(v) => update(key, v)}
    />
  );
  const jsonValue = (key: string) =>
    Object.hasOwn(draft, key) ? String(draft[key]) : (JSON.stringify(d[key], null, 2) ?? '');
  const json = (key: string, label: string, placeholder: string, rows = 5) => (
    <label>
      {label} · JSON
      <textarea
        className="json"
        spellCheck={false}
        rows={rows}
        value={jsonValue(key)}
        placeholder={placeholder}
        onChange={(e) => update(key, e.target.value)}
      />
    </label>
  );
  const submit = async () => {
    warn('');
    const fields = { ...draft };
    for (const k of [
      'character_book',
      'assets',
      'creator_notes_multilingual',
      'extensions',
      'source',
      'tags',
    ]) {
      if (!(k in fields)) continue;
      try {
        fields[k] = String(fields[k]).trim() ? JSON.parse(String(fields[k])) : null;
      } catch {
        warn('Invalid JSON in ' + k.replaceAll('_', ' '));
        return;
      }
    }
    for (const k of ['creation_date', 'modification_date'])
      if (k in fields) {
        fields[k] = fields[k] ? Number(fields[k]) : null;
        if (fields[k] !== null && !Number.isSafeInteger(fields[k])) {
          warn('Use Unix seconds for dates.');
          return;
        }
      }
    save(true);
    if (await act('saveCard', { room: room?.id, fields, version: format, images, expectedRevision:original?.editRevision })) close();
    save(false);
  };
  return (
    <>
    {library?.(dirty, saving)}
    <div className="cardEditor">
      <div className="row">
        <Btn label="Back" icon="ArrowLeft" run={close} />
        <strong className="editorTitle">{room?.card.name || 'New character'}</strong>
        {room && (
          <button type="button" disabled={saving} onClick={()=>versions(dirty)}>
            History
          </button>
        )}
        <button
          type="button"
          disabled={!canSave}
          onClick={submit}
          className={canSave ? 'primary' : undefined}
        >
          Save
        </button>
      </div>
      {stale && <p role="alert">Character or artwork changed elsewhere. Copy any unsaved text and reopen this editor.</p>}
      {issue && (
        <div className="row" role="alert">
          <p style={{ margin: 0 }}>{issue}</p>
          {loadFailed && (
            <button type="button" onClick={() => setLoadAttempt((n) => n + 1)}>
              Retry
            </button>
          )}
        </div>
      )}
      <Pages labels={['Profile', 'Greetings', 'Lore', 'Creator', 'Memory', 'Data']}>
        <div className="stack">
          <div className="characterNames">
            {text('name', 'Name')}
            {format === 3 && text('nickname', 'Nickname')}
          </div>
          {text('description', 'Description', 5)}
          <Artwork room={room} images={images} update={setImages}/>
          {text('personality', 'Personality', 4)}
          {text('scenario', 'Scenario', 4)}
          {json('tags', 'Tags', '["fantasy", "adventure"]', 2)}
          {room && <CharacterAccess room={room} act={act}/>}
        </div>
        <div className="stack">
          {text('first_mes', 'Opening message', 4)}
          {multi('alternate_greetings', 'Alternate greeting')}
          {format === 3 && multi('group_only_greetings', 'Group greeting')}
          {text('mes_example', 'Example dialogue', 6)}
          {text('system_prompt', 'System prompt', 5)}
          {text('post_history_instructions', 'Post-history instructions', 4)}
        </div>
        <Lore
          raw={jsonValue('character_book')}
          save={(v) => update('character_book', v)}
          v3={format === 3}
        />
        <div className="stack">
          {text('creator', 'Creator')}
          {text('character_version', 'Character version')}
          {text('creator_notes', 'Creator notes', 4)}
          {format === 3 && (
            <>
              {json('creator_notes_multilingual', 'Translated notes', '{"en": "Notes"}')}
              {json('source', 'Sources', '["https://…"]', 3)}
              {text('creation_date', 'Created · Unix seconds')}
              {text('modification_date', 'Modified · Unix seconds')}
            </>
          )}
        </div>
        <MemoryPanel room={room} act={act} />
        <div className="stack">
          <label>
            Card format
            <select aria-label="Card format" value={format} disabled={!format} onChange={(e) => setFormat(+e.target.value)}>
              {!format && <option value={0}>{loadFailed ? 'Load failed' : 'Loading…'}</option>}
              <option value={2}>Card V2</option>
              <option value={3}>Card V3</option>
            </select>
          </label>
          {format === 3 && (
            <CardAssets raw={jsonValue('assets')} change={raw => update('assets', raw)} />
          )}
          {json('extensions', 'Extensions', '{}', 7)}
          {room && (
            <a href={'/api/card?id=' + room.id} download={room.card.name + '.json'}>
              Download saved JSON
            </a>
          )}
          {room && (
            <a className="button" href={'/api/card.charx?id=' + room.id} download={room.card.name + '.charx'}>
              Download saved CHARX
            </a>
          )}
          {!!room?.png && (
            <a href={'/api/card.png?id=' + room.id} download={room.card.name + '.png'}>
              Download saved PNG
            </a>
          )}
          <small>Saving keeps additional fields. Existing chats retain their opening message.</small>
          {room && <>
            <button className="trashRoom" disabled={!canTrash || saving || dirty || stale}
              onClick={async () => {
                if (!confirm('Move ' + room.card.name + ' to Trash? Chats, artwork, notes and permissions are kept. Restore from Characters → Trash.')) return;
                save(true);
                if (await act('trashRoom', { room: room.id, expectedRevision: original?.editRevision })) close();
                save(false);
              }}>Move to Trash</button>
            {!canTrash ? <small>Keep at least one active character.</small> :
              dirty && <small>Save your edits or reopen this character before moving it to Trash.</small>}
          </>}
        </div>
      </Pages>
    </div>
    </>
  );
}
