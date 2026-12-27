import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Room } from './api';
import { Btn } from './ui';

type DocumentInfo = { id: string; name: string; modified: number; upload: boolean };

// A separate, script-free document keeps report styles and content out of the app.
const preamble = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<style>@layer defaults {
  body { font: 16px/1.55 system-ui,sans-serif; margin: auto; padding: 1rem; max-width: 68ch;
    background: #1c2430; color: #f3f5fc; overflow-wrap: anywhere }
  a { color: #99cef2 } img { max-width: 100% } pre { overflow: auto }
}</style>`;

function Report({ id, title }: { id: string; title: string }) {
  const [html, setHtml] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    const load = async () => {
      setFailed(false);
      try {
        let text;
        if (id === 'print' || id === 'tour') {
          const response = await fetch(id === 'tour' ? '/try-bloom.html' : '/project-plan.html');
          if (!response.ok) throw Error();
          text = await response.text();
        } else {
          text = await api<string>('plan-document?id=' + encodeURIComponent(id));
        }
        if (!text.trim()) throw Error();
        if (current) setHtml(preamble + text);
      } catch {
        if (current) setFailed(true);
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [id, attempt]);
  if (failed)
    return (
      <div role="alert">
        Couldn’t read this document. <button onClick={() => retry(attempt + 1)}>Retry</button>
      </div>
    );
  if (!html) return <div role="status">Opening document…</div>;
  return <iframe title={title} sandbox="" referrerPolicy="no-referrer" srcDoc={html} />;
}

export type LabProps = { room: Room; refresh: () => Promise<unknown>; launch: (id: string) => void };

const examples = [
  ['wayfarer', 'Wayfarer', 'Keep the satchel open. Ask “Add two Moon Pearls”. Select a treasure and share it with Darkroom.'],
  ['darkroom', 'Darkroom', 'Accept a shared subject or type one. Pick a look, refine with a model and save the prompt.'],
  ['starfall', 'Starfall', 'Choose a line or write your own. Watch Liora answer in the scene. Open the journal to revisit your choices.'],
  ['moonrise', 'Moonrise Café', 'Pick a drink to order in your current chat. Keep the café open so your character can serve it.'],
];

function AppLab({room, refresh, launch}: LabProps) {
  const demo = document.documentElement.hasAttribute('data-demo');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  async function install(slug: string) {
    if (pending) return;
    setPending(slug);
    setError('');
    try {
      await api('vaultBundleImport', { room: room.id, example: slug });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check this room’s apps before trying again.');
    } finally {
      setPending('');
    }
  }
  return <section className="planLab" aria-label="HTML App lab">
    <div className="labIntro">
      <h2>HTML App lab</h2>
      {demo ? <p>Shared demo · Responses are scripted. Use sample data. Try the full installation to edit an app with a model.</p>
        : <p>Try these apps in <strong>{room.card.name}</strong>. Installing adds a copy to Room apps.
          Existing apps with the same name stay as they are.</p>}
    </div>
    <div className="labApps">
      {examples.map(([slug, title, description]) => {
        const app = room.vaultApps?.find(a => a.title === title);
        return <article key={title}>
          <img width="390" height="800" src={'/sample-' + slug + '.jpg'} alt="" />
          <div>
            <h3>{title}</h3>
            <p>{description}</p>
            <button disabled={!!pending} onClick={() => app ? launch(app.id) : void install(slug)}>
              {pending === slug ? 'Installing…' : (app ? 'Open ' : 'Install ') + title}
            </button>
          </div>
        </article>;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    {!demo && <div className="labNote">
      <h3>Try changing an app</h3>
      <p>In Wayfarer, open App menu → Edit app. Try “Give only the item named Moon Pearl its own icon”. Preview the result and try the controls.
        Applying saves a new version. Versions restores earlier code and keeps your latest save.</p>
    </div>}
  </section>;
}

export function PlanDocuments({ children, ...lab }: LabProps & { children: ReactNode }) {
  const [files, setFiles] = useState<DocumentInfo[]>([]);
  const [selected, select] = useState('');
  const [offline, setOffline] = useState(false);
  const [issue, warn] = useState('');
  const [busy, setBusy] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const serial = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++serial.current;
    try {
      const documents = await api<DocumentInfo[]>('plan-documents');
      if (n !== serial.current) return;
      setFiles(documents);
      setOffline(false);
    } catch {
      if (n === serial.current) setOffline(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 30000);
    window.addEventListener('bloom-plan-change', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      serial.current++;
      window.removeEventListener('bloom-plan-change', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  const file = files.find((f) => f.id === selected);
  const active = selected === 'print' || selected === 'tour' || selected === 'lab' || file ? selected : '';
  function open(id: string) {
    warn('');
    select(id);
  }
  async function upload(file: File) {
    if (file.size > 2 * 1024 * 1024) return warn('Choose an HTML file up to 2 MB.');
    warn('');
    setBusy('Uploading…');
    try {
      const result = await api<{ id: string }>(
        'plan-upload?name=' + encodeURIComponent(file.name),
        file,
      );
      await refresh();
      open(result.id);
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Couldn’t upload the document.');
    } finally {
      setBusy('');
    }
  }
  async function remove() {
    if (!file?.upload || !confirm('Delete “' + file.name + '” for everyone on this server?'))
      return;
    setBusy('Deleting…');
    warn('');
    try {
      await api('plan-remove', { id: file.id, modified: file.modified });
      open('');
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Couldn’t delete the document.');
    } finally {
      await refresh();
      setBusy('');
    }
  }
  return (
    <div className="planLayout">
      <div className="planFiles row" data-report={!!file}>
        <label className="planPicker">
          <span>Document</span>
          <select
            aria-label="Plan document"
            title={file?.name || 'Plan document'}
            value={active}
            disabled={!!busy}
            onChange={(e) => open(e.target.value)}
            onFocus={refresh}
          >
            <option value="">Topics &amp; comments</option>
            <option value="tour">Try Bloom B</option>
            <option value="lab">HTML App lab</option>
            <option value="print">Printable plan</option>
            {[false, true].map((uploaded) => {
              const group = files.filter((item) => item.upload === uploaded);
              return (
                group.length > 0 && (
                  <optgroup key={String(uploaded)} label={uploaded ? 'Uploads' : 'Reports'}>
                    {group.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </optgroup>
                )
              );
            })}
          </select>
        </label>
        <input
          hidden
          ref={input}
          type="file"
          accept=".html,.htm,text/html"
          aria-label="Choose HTML file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }}
        />
        <Btn
          label="Upload HTML"
          icon="Upload"
          disabled={!!busy || offline}
          run={() => input.current?.click()}
        >
          <span>Upload HTML</span>
        </Btn>
        {file?.upload && (
          <Btn label="Delete document" icon="Trash2" disabled={!!busy} run={remove} />
        )}
      </div>
      {busy && <div role="status">{busy}</div>}
      {offline ? (
        <div role="alert">
          Shared documents unavailable. <button onClick={refresh}>Retry</button>
        </div>
      ) : (
        issue && (
          <div role="alert">
            {issue} <button onClick={() => warn('')}>Dismiss</button>
          </div>
        )
      )}
      <div className="planTopics" hidden={!!active}>
        {children}
      </div>
      {active === 'lab' ? <AppLab key={lab.room.id} {...lab} /> : active && (
        <Report
          key={active + ':' + file?.modified}
          id={active}
          title={file?.name || (active==='tour' ? 'Try Bloom B' : 'Printable plan')}
        />
      )}
    </div>
  );
}
