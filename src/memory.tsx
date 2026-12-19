import { useEffect, useState } from 'react';
import { api, type Action, type MemoryEntry, type MemoryProfile, type Room } from './api';
import { Switch } from './menus';
import { Btn } from './ui';

const fallbackProfile: MemoryProfile = {
  role: 'character',
  enabled: false,
  prompt: '',
  defaultPrompt: '',
  notices: false,
  count: 0,
};

function sourceLabel(entry: MemoryEntry) {
  if (!entry.sourceAvailable) return 'Original chat deleted';
  if (entry.sourceTitle) return 'From ' + entry.sourceTitle;
  return 'Added manually';
}

export function MemoryPanel({ room, act }: { room?: Room; act: Action }) {
  const profile = room?.memory || fallbackProfile;
  const comfy = room?.comfy || { enabled: true, confirm: false };
  const [items, setItems] = useState<MemoryEntry[]>();
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [promptDraft, setPromptDraft] = useState(profile.prompt);
  const [adding, setAdding] = useState(false);
  const [newText, setNewText] = useState('');
  const [editing, setEditing] = useState<{ base: MemoryEntry; text: string }>();
  const [confirming, setConfirming] = useState<MemoryEntry>();

  useEffect(() => {
    setPromptDraft(profile.prompt);
  }, [room?.id, profile.prompt]);

  useEffect(() => {
    if (!room?.id) return;
    let active = true;
    let request = 0;
    const load = () => {
      const current = ++request;
      api<MemoryEntry[]>('memories?id=' + encodeURIComponent(room.id)).then(
        (list) => {
          if (!active || current !== request) return;
          setItems(list);
          setLoadError('');
        },
        (e) => {
          if (!active || current !== request) return;
          setLoadError(e instanceof Error ? e.message : 'Could not load saved memories.');
        },
      );
    };
    load();
    window.addEventListener('bloom-memory-change', load);
    return () => {
      active = false;
      window.removeEventListener('bloom-memory-change', load);
    };
  }, [room?.id, profile.count, attempt]);

  if (!room) {
    return (
      <div className="stack memoryPanel">
        <p>Save this character first to configure memory.</p>
      </div>
    );
  }

  const promptDirty = promptDraft.trim() !== profile.prompt.trim();

  const updateProfile = async (patch: Partial<Pick<MemoryProfile, 'role' | 'enabled' | 'prompt' | 'notices'>>) => {
    setBusy(true);
    try {
      await act('memoryProfile', { room: room.id, ...patch });
    } finally {
      setBusy(false);
    }
  };

  const updateComfy = async (patch: { enabled?: boolean; confirm?: boolean }) => {
    setBusy(true);
    try {
      await act('comfyGrant', { room: room.id, ...patch });
    } finally {
      setBusy(false);
    }
  };

  const addEntry = async () => {
    const content = newText.trim();
    if (!content) return;
    setBusy(true);
    try {
      const res = await act('memoryAdd', { room: room.id, content });
      if (res?.entry) {
        setNewText('');
        setAdding(false);
        setAttempt((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const content = editing.text.trim();
    if (!content) return;
    setBusy(true);
    try {
      const res = await act('memoryUpdate', {
        room: room.id, id: editing.base.id, expectedUpdated: editing.base.updatedAt, content,
      });
      if (res?.entry) setEditing(undefined);
      setAttempt((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const removeEntry = async (base: MemoryEntry) => {
    setBusy(true);
    try {
      await act('memoryDelete', { room: room.id, id: base.id, expectedUpdated: base.updatedAt });
      setConfirming(undefined);
      setAttempt((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const latest = items?.find(item => item.id === editing?.base.id);
  const conflict = editing && latest?.updatedAt !== editing.base.updatedAt;
  const visible = (items || []).filter(
    (item) => item.id === editing?.base.id || !query.trim() || item.content.toLowerCase().includes(query.trim().toLowerCase()),
  );

  // A deleted row must not unmount the unsaved draft.
  if (editing && !latest) visible.unshift(editing.base);

  return (
    <div className="stack memoryPanel">
      <div className="group">
        <div className="settingRow roleRow" role="group" aria-label="Profile role">
          <span>
            Role
            <small>
              {profile.role === 'assistant' ? 'Memory defaults on' : 'Memory defaults off'}
            </small>
          </span>
          <div className="thinkingSeg">
            {(
              [
                ['character', 'Character'],
                ['assistant', 'Assistant'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                aria-pressed={profile.role === val}
                disabled={busy}
                onClick={() => updateProfile({ role: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Switch
          label="Memory"
          detail={'Shared across chats with ' + room.card.name}
          checked={profile.enabled}
          change={(enabled) => updateProfile({ enabled })}
        />
        {profile.enabled && (
          <Switch
            label="Save notifications"
            detail="Show a brief notice when a memory is saved"
            checked={profile.notices}
            change={(notices) => updateProfile({ notices })}
          />
        )}
        <Switch
          label="ComfyUI tools"
          detail={'Inspect workflows, configure UI and generate media'}
          checked={comfy.enabled}
          change={(enabled) => updateComfy({ enabled })}
        />
        {comfy.enabled && (
          <Switch
            label="Ask before running"
            detail="Require 1-tap approval before starting a GPU job"
            checked={comfy.confirm}
            change={(confirm) => updateComfy({ confirm })}
          />
        )}
      </div>

      {profile.enabled && (
        <div className="stack compact">
          <label>
            Memory prompt
            <textarea
              rows={4}
              aria-label="Memory prompt"
              value={promptDraft}
              placeholder={profile.defaultPrompt}
              onChange={(e) => setPromptDraft(e.target.value)}
            />
          </label>
          <div className="row">
            <small>Guides when {room.card.name} searches or saves memories.</small>
            <i />
            {(profile.prompt || promptDraft.trim()) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPromptDraft('');
                  void updateProfile({ prompt: '' });
                }}
              >
                Use default
              </button>
            )}
            <button
              type="button"
              className={promptDirty && !adding && !editing ? 'primary' : undefined}
              disabled={busy || !promptDirty}
              onClick={() => updateProfile({ prompt: promptDraft })}
            >
              Save prompt
            </button>
          </div>
        </div>
      )}

      <div className="stack compact">
        <div className="row">
          <strong>Saved memories · {items ? items.length : profile.count}</strong>
          <i />
          <Btn
            icon="Plus"
            label="Add memory"
            disabled={busy || !!editing}
            run={() => {
              setAdding((v) => !v);
              setConfirming(undefined);
            }}
          >
            Add
          </Btn>
        </div>

        {adding && (
          <div className="stack compact memoryForm">
            <textarea
              rows={2}
              aria-label="New memory"
              placeholder="Write a fact or preference to remember…"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
            />
            <div className="row">
              <i />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setAdding(false);
                  setNewText('');
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !newText.trim()}
                onClick={addEntry}
              >
                Save memory
              </button>
            </div>
          </div>
        )}

        {!!items?.length && (
          <input
            type="search"
            aria-label="Search memories"
            placeholder="Search memories"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}

        {loadError ? (
          <div className="stack compact">
            <p role="alert">{loadError}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : !items ? (
          <p role="status">Loading memories…</p>
        ) : !visible.length ? (
          <p>{query.trim() ? 'No matching memories.' : 'No saved memories yet.'}</p>
        ) : (
          <div className="stack compact memoryList">
            {visible.map((item) => {
              const isEditing = editing?.base.id === item.id;
              const isConfirming = confirming?.id === item.id && confirming.updatedAt === item.updatedAt;
              return (
                <div className="memoryItem" key={item.id}>
                  {isEditing ? (
                    <div className="stack compact">
                      <textarea
                        rows={2}
                        aria-label="Edit memory"
                        value={editing.text}
                        disabled={busy}
                        onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                      />
                      {conflict && (
                        <div className="stack compact memoryConflict">
                          <strong role="alert">{latest ? 'Memory changed elsewhere' : 'Memory removed elsewhere'}</strong>
                          {latest && <div className="memoryText">{latest.content}</div>}
                          <small>Your draft is above. Cancel to discard it or continue in a new entry.</small>
                          <button type="button" disabled={busy} onClick={() => {
                            setNewText(editing.text);
                            setEditing(undefined);
                            setAdding(true);
                            setQuery('');
                          }}>Move draft to new entry</button>
                        </div>
                      )}
                      <div className="row">
                        <i />
                        <button type="button" disabled={busy} onClick={() => setEditing(undefined)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || !!conflict || !editing.text.trim() || editing.text.trim() === item.content}
                          onClick={saveEdit}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="memoryText">{item.content}</div>
                      <div className="row memoryMeta">
                        <small>
                          {sourceLabel(item)} · {new Date(item.updatedAt).toLocaleDateString()}
                        </small>
                        <i />
                        {isConfirming ? (
                          <>
                            <button type="button" disabled={busy} onClick={() => setConfirming(undefined)}>
                              Keep
                            </button>
                            <button
                              type="button"
                              className="danger"
                              disabled={busy}
                              onClick={() => removeEntry(confirming)}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <>
                            <Btn
                              icon="Pencil"
                              label="Edit memory"
                              disabled={busy || !!editing || adding}
                              run={() => {
                                setEditing({ base: item, text: item.content });
                                setAdding(false);
                                setConfirming(undefined);
                              }}
                            />
                            <Btn
                              icon="Trash2"
                              label="Delete memory"
                              disabled={busy || !!editing || adding}
                              run={() => setConfirming(item)}
                            />
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
