import { useState } from 'react';
import { Btn } from './ui';

type Asset = { type: string; name: string; ext: string; uri: string };
function parse(raw: string): Asset[] | null {
  if (!raw.trim()) return [];
  try {
    const entries = JSON.parse(raw);
    if (Array.isArray(entries) && entries.every(entry =>
      ['type', 'name', 'ext', 'uri'].every(key => typeof entry?.[key] === 'string')))
      return entries;
  } catch {
    // Keep an incomplete raw edit intact. Never replace it with an empty list.
  }
  return null;
}

export function CardAssets({ raw, change }: { raw: string; change: (text: string) => void }) {
  const [requested, select] = useState(0);
  const [advanced, showJSON] = useState(false);
  const entries = parse(raw);
  const index = Math.max(0, Math.min(requested, (entries?.length || 1) - 1));
  const asset = entries?.[index];
  const save = (next: Asset[], at: number) => {
    select(Math.max(0, at));
    change(JSON.stringify(next, null, 2));
  };
  const move = (to: number) => {
    if (!entries || !asset || !entries[to]) return;
    const next = entries.slice();
    next.splice(index, 1);
    next.splice(to, 0, asset);
    save(next, to);
  };
  const field = (key: keyof Asset, label: string) => {
    if (!asset || !entries) return null;
    const update = (v: string) =>
      save(entries.map((a, i) => i === index ? { ...a, [key]: v } : a), index);
    return (
      <label>
        {label}
        {key === 'uri' ?
          <textarea rows={3} spellCheck={false} value={asset[key]} onChange={e => update(e.target.value)} /> :
          <input value={asset[key]} onChange={e => update(e.target.value)} />}
      </label>
    );
  };
  return (
    <section className="stack cardAssets" aria-label="Card assets">
      <div className="row">
        <strong>Assets{entries && ' · ' + entries.length}</strong>
        <i />
        <button disabled={!entries} onClick={() => showJSON(!advanced)}>
          {advanced || !entries ? 'Show fields' : 'Edit JSON'}
        </button>
      </div>
      <small>References only. Links stay as text. Removing an entry keeps the original file.</small>
      {!entries && <small role="alert">Check the JSON array. Each asset needs type, name, ext and uri strings.</small>}
      {advanced || !entries ? (
        <label>
          Assets · JSON
          <textarea className="json" spellCheck={false} rows={7} value={raw}
            onChange={e => { showJSON(true); change(e.target.value); }} />
        </label>
      ) : (
        <>
          {asset && (
            <>
              <label>
                Selected asset
                <select value={index} onChange={e => select(+e.target.value)}>
                  {entries.map((a, i) => (
                    <option key={i} value={i}>{i + 1}. {a.name || 'Untitled'} · {a.type}</option>
                  ))}
                </select>
              </label>
              {field('name', 'Asset name')}
              <div className="assetFields">
                {field('type', 'Asset type')}
                {field('ext', 'Extension')}
              </div>
              {field('uri', 'Asset URI')}
              <div className="row">
                <Btn icon="ChevronDown" cls="assetUp" label="Move asset up" disabled={!index} run={() => move(index - 1)} />
                <Btn icon="ChevronDown" label="Move asset down" disabled={index === entries.length - 1}
                  run={() => move(index + 1)} />
                <i />
                <button onClick={() => {
                  if (confirm('Remove asset ' + (asset.name || index + 1) + ' from this card?'))
                    save(entries.filter((_, i) => i !== index), Math.min(index, entries.length - 2));
                }}>Remove asset</button>
              </div>
            </>
          )}
          <button onClick={() => save([...entries, {
            type: 'icon', name: entries.length ? 'alternate ' + entries.length : 'main', uri: 'ccdefault:', ext: 'png',
          }], entries.length)}>Add asset</button>
        </>
      )}
    </section>
  );
}
