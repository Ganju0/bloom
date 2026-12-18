import { useState } from 'react';
import { api, type InstalledApp } from './api';
import { LinkRow } from './menus';
import { Btn } from './ui';

const KIND_LABELS: Record<InstalledApp['kind'], string> = {
  window: 'Window',
  background: 'Background',
  hybrid: 'Window + Background',
};

const KIND_ICONS: Record<InstalledApp['kind'], 'Layers' | 'Cpu' | 'Sparkles'> = {
  window: 'Layers',
  background: 'Cpu',
  hybrid: 'Sparkles',
};

export function InstalledAppsManager({
  apps,
  refresh,
}: {
  apps: InstalledApp[];
  refresh: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'background' | 'paused'>('all');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<InstalledApp['kind']>('background');
  const [author, setAuthor] = useState('Owner');
  const [version, setVersion] = useState('1.0.0');
  const [trigger, setTrigger] = useState('');
  const [effect, setEffect] = useState('');
  const [accessText, setAccessText] = useState('');

  const selected = selectedId ? apps.find((a) => a.id === selectedId) : undefined;
  const pausedCount = apps.filter((a) => a.paused).length;
  const bgCount = apps.filter((a) => a.kind === 'background' || a.kind === 'hybrid').length;
  const visible = apps.filter((a) => {
    if (filter === 'paused') return a.paused;
    if (filter === 'background') return a.kind === 'background' || a.kind === 'hybrid';
    return true;
  });

  async function togglePause(app: InstalledApp) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('appPause', { id: app.id, paused: !app.paused });
      await refresh();
      setStatus(app.paused ? `Resumed ${app.name}` : `Paused ${app.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update tool state.');
    } finally {
      setBusy(false);
    }
  }

  async function removeApp(app: InstalledApp) {
    if (busy || app.builtin) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('appRemove', { id: app.id });
      setSelectedId(null);
      await refresh();
      setStatus(`Removed ${app.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove tool.');
    } finally {
      setBusy(false);
    }
  }

  async function submitInstall(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const rules = trigger.trim() || effect.trim() ? [{ trigger: trigger.trim(), condition: '', effect: effect.trim() }] : [];
      const access = accessText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api<InstalledApp>('appInstall', {
        name: name.trim(),
        kind,
        version: version.trim() || '1.0.0',
        author: author.trim() || 'Owner',
        rules,
        access,
      });
      setName('');
      setTrigger('');
      setEffect('');
      setAccessText('');
      setAdding(false);
      await refresh();
      setSelectedId(created.id);
      setStatus(`Installed ${created.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not register tool.');
    } finally {
      setBusy(false);
    }
  }

  if (selected) {
    return (
      <div className="stack installedAppDetail">
        <div className="row">
          <Btn icon="ArrowLeft" label="Back to installed tools" run={() => { setSelectedId(null); setError(''); }} />
          <strong>{selected.name}</strong>
          <i />
          <small>{selected.paused ? 'Paused' : 'Active'}</small>
        </div>
        {selected.description && <small>{selected.description}</small>}
        <div className="group">
          <div className="row">
            <span>Kind</span>
            <i />
            <small>{KIND_LABELS[selected.kind]}</small>
          </div>
          <div className="row">
            <span>Version</span>
            <i />
            <small>{selected.version}</small>
          </div>
          <div className="row">
            <span>Author</span>
            <i />
            <small>{selected.author}</small>
          </div>
          <div className="row">
            <span>Last run</span>
            <i />
            <small>{selected.lastRunAt ? new Date(selected.lastRunAt).toLocaleString() : 'Never run'}</small>
          </div>
        </div>
        <div className="stack compact">
          <strong>Access</strong>
          {selected.access.length ? (
            <div className="group">
              {selected.access.map((scope, i) => (
                <div className="row" key={i}>
                  <small>{scope}</small>
                </div>
              ))}
            </div>
          ) : (
            <small>No special access declared.</small>
          )}
        </div>
        <div className="stack compact">
          <strong>Rules</strong>
          {selected.rules.length ? (
            <div className="group">
              {selected.rules.map((r, i) => (
                <div className="stack compact" key={i}>
                  <small>
                    <strong>When:</strong> {r.trigger || 'Manual'}
                  </small>
                  {r.condition && (
                    <small>
                      <strong>If:</strong> {r.condition}
                    </small>
                  )}
                  <small>
                    <strong>Then:</strong> {r.effect || 'No effect recorded'}
                  </small>
                </div>
              ))}
            </div>
          ) : (
            <small>No automated rules configured.</small>
          )}
        </div>
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={() => togglePause(selected)}>
            {selected.paused ? 'Resume' : 'Pause'}
          </button>
          {!selected.builtin ? (
            <button type="button" className="quiet" disabled={busy} onClick={() => removeApp(selected)}>
              Remove
            </button>
          ) : (
            <small>Built-in tool</small>
          )}
        </div>
        {status && <small role="status">{status}</small>}
        {error && <small role="alert">{error}</small>}
      </div>
    );
  }

  return (
    <div className="stack installedAppsSection">
      <div className="row">
        <h3>Installed tools</h3>
        <i />
        <button type="button" className="quiet" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Cancel' : '+ Register'}
        </button>
      </div>
      <div className="row" role="tablist" aria-label="Filter installed tools">
        <button type="button" className={filter === 'all' ? 'primary' : 'quiet'} onClick={() => setFilter('all')}>
          All ({apps.length})
        </button>
        <button
          type="button"
          className={filter === 'background' ? 'primary' : 'quiet'}
          onClick={() => setFilter('background')}
        >
          Background ({bgCount})
        </button>
        <button type="button" className={filter === 'paused' ? 'primary' : 'quiet'} onClick={() => setFilter('paused')}>
          Paused ({pausedCount})
        </button>
      </div>
      {adding && (
        <form className="stack compact" onSubmit={submitInstall}>
          <label>
            Tool name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Promise tracker" required />
          </label>
          <div className="row">
            <label style={{ flex: 1 }}>
              Kind
              <select value={kind} onChange={(e) => setKind(e.target.value as InstalledApp['kind'])}>
                <option value="background">Background</option>
                <option value="window">Window</option>
                <option value="hybrid">Window + Background</option>
              </select>
            </label>
            <label style={{ flex: 1 }}>
              Version
              <input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" />
            </label>
          </div>
          <label>
            Author
            <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Owner or character" />
          </label>
          <label>
            Rule trigger
            <input value={trigger} onChange={(e) => setTrigger(e.target.value)} placeholder="On new message" />
          </label>
          <label>
            Rule effect
            <input value={effect} onChange={(e) => setEffect(e.target.value)} placeholder="Add due reminder note" />
          </label>
          <label>
            Access scopes (comma-separated)
            <input
              value={accessText}
              onChange={(e) => setAccessText(e.target.value)}
              placeholder="Room notes, Chat reminders"
            />
          </label>
          <button type="submit" className="primary" disabled={busy || !name.trim()}>
            Install tool
          </button>
        </form>
      )}
      <div className="group">
        {visible.length ? (
          visible.map((app) => (
            <LinkRow
              key={app.id}
              icon={KIND_ICONS[app.kind]}
              label={app.name}
              detail={`${KIND_LABELS[app.kind]} · ${app.paused ? 'Paused' : 'Active'} · v${app.version}`}
              run={() => {
                setSelectedId(app.id);
                setStatus('');
                setError('');
              }}
            />
          ))
        ) : (
          <small>No tools match this filter.</small>
        )}
      </div>
      {status && <small role="status">{status}</small>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
