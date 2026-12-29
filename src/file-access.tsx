import { useEffect, useState } from 'react';
import { fileGrant } from '../server/app-tools.mjs';
import { api, type Chat, type FileGrant, type FileProposal, type Room, type Thread } from './api';
import { Btn } from './ui';

type ListedFile = { name: string; bytes: number; at: number; editable: boolean };

const scopeLabels: Record<FileGrant['scope'], string> = {
  once: 'Next reply',
  chat: 'This chat',
  room: 'All chats in this room',
};

const modeLabels: Record<FileGrant['mode'], string> = {
  read: 'Read only',
  propose: 'Suggest edits for review',
  direct: 'Read and edit',
};

export function fileAccessLabel(grant: FileGrant) {
  return [modeLabels[grant.mode], grant.enabled ? scopeLabels[grant.scope] : 'In use for this reply'].join(' · ');
}

export function describeFileGrant(grant?: FileGrant, pendingCount = 0) {
  const suffix = pendingCount > 0 ? ` · ${pendingCount} pending` : '';
  if (!grant) return pendingCount > 0 ? `Off${suffix}` : 'Off';
  const all = grant.files.includes('*');
  const files = all ? 'All .md and .txt files' : grant.files.length === 1 ? grant.files[0] : grant.files.length + ' files';
  const mode = all && grant.mode === 'direct' ? 'Read, edit and create' : modeLabels[grant.mode];
  return [mode, files, grant.enabled ? scopeLabels[grant.scope] : 'In use for this reply'].join(' · ') + suffix;
}

export function FileAccess({
  character,
  chat,
  thread,
  refresh,
  close,
}: {
  character: Room;
  chat: Chat;
  thread: Thread;
  refresh: () => Promise<void>;
  close: (text: string) => void;
}) {
  const grants = character.fileGrants || [];
  const active = fileGrant(grants, chat.id);
  const [scope, setScope] = useState<'off' | FileGrant['scope']>(active ? active.scope : 'off');
  const [mode, setMode] = useState<FileGrant['mode']>(active ? active.mode : 'propose');
  const [selected, setSelected] = useState<string[]>(active ? active.files : []);
  const [available, setAvailable] = useState<ListedFile[]>([]);
  const [proposals, setProposals] = useState<FileProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadAll() {
    setLoading(true);
    try {
      const [fileList, propRes] = await Promise.all([
        api<{ items: ListedFile[] }>('listFiles', { query: '', offset: 0 }),
        api<{ proposals: FileProposal[] }>('fileProposals', { chat: chat.id }),
      ]);
      setAvailable((fileList.items || []).filter((f) => f.editable));
      setProposals(propRes.proposals || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load files.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [chat.id, thread.fileProposals?.length]);

  function toggleFile(name: string) {
    setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const off = scope === 'off' || selected.length === 0;
      await api('fileAccess', {
        room: character.id,
        chat: chat.id,
        expected: grants.map((g) => g.revision),
        scope: off ? 'off' : scope,
        mode,
        files: off ? [] : selected,
      });
      await refresh();
      close(off ? 'Files access turned off.' : `Saved Files access (${modeLabels[mode]}).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update Files access.');
    } finally {
      setBusy(false);
    }
  }

  async function decideProposal(id: string, action: 'applyFileProposal' | 'rejectFileProposal') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(action, { chat: chat.id, id });
      await Promise.all([refresh(), loadAll()]);
      setNotice(action === 'applyFileProposal' ? 'Applied file edit (previous version saved in File History).' : 'Discarded file edit proposal.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update proposal.');
    } finally {
      setBusy(false);
    }
  }

  const pending = proposals.filter((p) => p.status === 'pending');

  return (
    <div className="stack notesAccess">
      <div className="row">
        <Btn icon="ArrowLeft" label="Back" run={() => close('')} />
        <strong>Files access · {character.card.name}</strong>
      </div>
      <small>
        Share specific <code>.md</code> or <code>.txt</code> files from Shared Files with this character. Choose whether the model can only read, propose reviewed edits, or edit directly with automatic File History backups.
      </small>

      {error && <div className="alert" role="alert">{error}</div>}
      {notice && <small role="status">{notice}</small>}

      <label>
        Access duration
        <select value={scope} onChange={(e) => setScope(e.target.value as 'off' | FileGrant['scope'])}>
          <option value="off">Off</option>
          <option value="once">Next reply</option>
          <option value="chat">This chat until revoked</option>
          <option value="room">All chats with {character.card.name}</option>
        </select>
      </label>

      {scope !== 'off' && (
        <>
          <label>
            Permission mode
            <select value={mode} onChange={(e) => setMode(e.target.value as FileGrant['mode'])}>
              <option value="read">Read only — list &amp; read selected files</option>
              <option value="propose">Reviewed proposals — review diff &amp; Apply / Discard</option>
              <option value="direct">Direct edit — save immediately with automatic File History</option>
            </select>
          </label>
          <small>
            {mode === 'read' && 'Model can list and read permitted files, but cannot propose or write edits.'}
            {mode === 'propose' && 'Model edits stage as pending proposals with stale-revision checks. Nothing touches disk until you Apply.'}
            {mode === 'direct' && 'Model writes directly to permitted files. Bloom archives the previous text in Files → History before every save.'}
          </small>

          <div className="stack">
            <strong>Permitted files</strong>
            {loading ? (
              <small>Loading shared files…</small>
            ) : available.length === 0 ? (
              <small>No editable .md or .txt files in Shared Files yet.</small>
            ) : (
              available.map((f) => (
                <label key={f.name} className="row">
                  <input
                    type="checkbox"
                    checked={selected.includes(f.name)}
                    onChange={() => toggleFile(f.name)}
                  />
                  <span>{f.name}</span>
                  <small>{Math.max(1, Math.ceil(f.bytes / 1024))} KB</small>
                </label>
              ))
            )}
          </div>
        </>
      )}

      <div className="row">
        <button disabled={busy || (scope !== 'off' && selected.length === 0)} onClick={save}>
          {busy ? 'Saving…' : 'Save access'}
        </button>
        <button className="quiet" disabled={busy} onClick={() => close('')}>
          Cancel
        </button>
      </div>

      {pending.length > 0 && (
        <div className="stack">
          <h3>Pending file edit proposals ({pending.length})</h3>
          {pending.map((p) => (
            <div key={p.id} className="group stack" style={{ padding: '10px' }}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                <strong>{p.name}</strong>
                <div className="row" style={{ gap: '6px' }}>
                  {p.stale && (
                    <span className="pill" role="alert" title="File changed on disk since this proposal was created. Discard it or ask for a fresh edit.">
                      Stale · changed on disk
                    </span>
                  )}
                  <small>{new Date(p.at).toLocaleTimeString()}</small>
                </div>
              </div>
              <small>{p.summary}</small>
              <details open>
                <summary>Review changes</summary>
                <div className="stack">
                  <small>Before</small>
                  <pre style={{ whiteSpace: 'pre-wrap', maxHeight: '140px', overflow: 'auto', margin: 0 }}>{p.before ?? '(file unavailable)'}</pre>
                  <small>After</small>
                  <pre style={{ whiteSpace: 'pre-wrap', maxHeight: '140px', overflow: 'auto', margin: 0 }}>{p.after ?? ''}</pre>
                </div>
              </details>
              <div className="row">
                <button disabled={busy || p.stale} onClick={() => decideProposal(p.id, 'applyFileProposal')}>
                  Apply edit
                </button>
                <button className="quiet" disabled={busy} onClick={() => decideProposal(p.id, 'rejectFileProposal')}>
                  Discard
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
