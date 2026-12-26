import { useState } from 'react';
import {
  art,
  groupMemberArt,
  type Action,
  type Chat,
  type GroupMember,
  type GroupTurnOrder,
  type ModelChoice,
  type Room,
} from './api';
import { Btn } from './ui';

export function GroupCreator({
  rooms,
  activeRoom,
  activeChat,
  act,
  enter,
  back,
}: {
  rooms: Room[];
  activeRoom?: Room;
  activeChat?: Chat;
  act: Action;
  enter: (roomId: string) => void;
  back: () => void;
}) {
  const soloRooms = rooms.filter((r) => !r.group);
  const canClone = !!(activeRoom && activeChat);
  const [mode, setMode] = useState<'fresh' | 'clone'>('fresh');
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>(() => soloRooms.slice(0, 2).map((r) => r.id));
  const [extraMembers, setExtraMembers] = useState<string[]>([]);
  const [copyConversation, setCopyConversation] = useState(true);
  const [copyMemories, setCopyMemories] = useState(true);
  const [copyAppearance, setCopyAppearance] = useState(true);
  const [copyApps, setCopyApps] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (list: string[], setList: (v: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  async function submit() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (mode === 'fresh') {
        const groupName = name.trim() || selected.map((id) => soloRooms.find((r) => r.id === id)?.card.name).filter(Boolean).slice(0, 3).join(' & ');
        if (selected.length < 2) {
          setError('Choose at least 2 characters.');
          return;
        }
        const res = await act('groupCreate', { name: groupName || 'New group', members: selected });
        if (res?.room) {
          enter(res.room);
          back();
        }
      } else if (activeRoom && activeChat) {
        const res = await act('groupClone', {
          sourceRoom: activeRoom.id,
          sourceChat: activeChat.id,
          name: name.trim() || `${activeRoom.card.name} (Group)`,
          extraMembers,
          options: {
            conversation: copyConversation,
            memories: copyMemories,
            appearance: copyAppearance,
            apps: copyConversation && copyApps,
          },
        });
        if (res?.room) {
          enter(res.room);
          back();
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create group.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack groupCreator">
      <div className="row">
        <Btn icon="ArrowLeft" label="Back" run={back} />
        <strong>New group room</strong>
      </div>
      {canClone && (
        <div className="row" role="tablist" aria-label="Group creation mode">
          <button
            type="button"
            className={mode === 'fresh' ? 'primary' : 'quiet'}
            aria-pressed={mode === 'fresh'}
            onClick={() => setMode('fresh')}
          >
            Start fresh
          </button>
          <button
            type="button"
            className={mode === 'clone' ? 'primary' : 'quiet'}
            aria-pressed={mode === 'clone'}
            onClick={() => setMode('clone')}
          >
            Clone session
          </button>
        </div>
      )}

      <label>
        Group name
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={mode === 'clone' && activeRoom ? `${activeRoom.card.name} (Group)` : 'e.g. Tavern Council'}
        />
      </label>

      {mode === 'fresh' ? (
        <div className="stack compact">
          <strong>Choose characters ({selected.length} selected)</strong>
          <small>Each character gets an independent copy in this group. Original rooms stay untouched.</small>
          {soloRooms.length < 2 ? (
            <p>Create or import at least 2 characters before starting a fresh group.</p>
          ) : (
            <div className="group">
              {soloRooms.map((r) => (
                <label key={r.id} className="row groupCheckRow">
                  <input
                    type="checkbox"
                    checked={selected.includes(r.id)}
                    onChange={() => toggle(selected, setSelected, r.id)}
                  />
                  {art(r) ? <img className="groupMiniArt" src={art(r)} alt="" /> : <b className="groupMiniArt">{r.card.name[0]}</b>}
                  <span>{r.card.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="stack compact">
          <small>
            Cloning <strong>{activeRoom?.card.name}</strong> ({activeChat?.title || 'current chat'}) into an independent group room.
            Tool permissions are never inherited.
          </small>
          <div className="group">
            <label className="row groupCheckRow">
              <input type="checkbox" checked={copyConversation} onChange={(e) => setCopyConversation(e.target.checked)} />
              <span>Active conversation, branches &amp; settings</span>
            </label>
            <label className="row groupCheckRow">
              <input type="checkbox" checked={copyMemories} onChange={(e) => setCopyMemories(e.target.checked)} />
              <span>Saved memories (independent copy)</span>
            </label>
            <label className="row groupCheckRow">
              <input type="checkbox" checked={copyAppearance} onChange={(e) => setCopyAppearance(e.target.checked)} />
              <span>Theme, wallpapers and decorations</span>
            </label>
            <label className="row groupCheckRow">
              <input type="checkbox" disabled={!copyConversation} checked={copyConversation && copyApps} onChange={(e) => setCopyApps(e.target.checked)} />
              <span>Canvas saves, Live views and installed apps (shared code, copied state)</span>
            </label>
          </div>
          <strong>Add newcomers (optional)</strong>
          <small>Newcomers only see events from their arrival onward by default.</small>
          <div className="group">
            {soloRooms
              .filter((r) => r.id !== activeRoom?.id)
              .map((r) => (
                <label key={r.id} className="row groupCheckRow">
                  <input
                    type="checkbox"
                    checked={extraMembers.includes(r.id)}
                    onChange={() => toggle(extraMembers, setExtraMembers, r.id)}
                  />
                  {art(r) ? <img className="groupMiniArt" src={art(r)} alt="" /> : <b className="groupMiniArt">{r.card.name[0]}</b>}
                  <span>{r.card.name}</span>
                </label>
              ))}
          </div>
        </div>
      )}

      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy || (mode === 'fresh' && selected.length < 2)}
          onClick={() => void submit()}
        >
          {busy ? 'Creating…' : mode === 'clone' ? 'Clone into group' : 'Create group'}
        </button>
        <button type="button" className="quiet" disabled={busy} onClick={back}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function GroupCastModal({
  room,
  rooms,
  choices = [],
  chatId,
  act,
  close,
}: {
  room: Room;
  rooms: Room[];
  choices?: ModelChoice[];
  chatId: string;
  act: Action;
  close: () => void;
}) {
  const members = room.group?.members || [];
  const active = members.filter((m) => m.active);
  const turnOrder: GroupTurnOrder = room.group?.turnOrder || 'manual';
  const former = members.filter((m) => !m.active);
  const soloRooms = rooms.filter((r) => !r.group);
  const [addSource, setAddSource] = useState(soloRooms[0]?.id || '');
  const [addAllowEarlier, setAddAllowEarlier] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPers, setEditPers] = useState('');
  const [editSys, setEditSys] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function startEdit(m: GroupMember) {
    setEditing(m.id);
    setEditName(m.name);
    setEditDesc(m.description || '');
    setEditPers(m.personality || '');
    setEditSys(m.system_prompt || '');
    setError('');
  }

  async function saveEdit(m: GroupMember) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await act('groupUpdateMember', {
        room: room.id,
        memberId: m.id,
        name: editName,
        description: editDesc,
        personality: editPers,
        system_prompt: editSys,
      });
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update member.');
    } finally {
      setBusy(false);
    }
  }

  function choiceIdFor(m: GroupMember): string {
    const ov = m.modelOverride;
    if (!ov) return '';
    if (ov.preset) {
      const hit = choices.find((c) => c.custom?.id === ov.preset);
      return hit ? hit.id : '__missing__';
    }
    if (ov.connection && ov.model) {
      const hit = choices.find((c) => !c.custom && c.connectionId === ov.connection && c.baseModel === ov.model);
      return hit ? hit.id : '__missing__';
    }
    return '';
  }

  async function setMemberModel(m: GroupMember, choiceId: string) {
    setError('');
    setBusy(true);
    try {
      const picked = choiceId ? choices.find((c) => c.id === choiceId) : null;
      const modelOverride = picked
        ? picked.custom
          ? { connection: picked.connectionId, model: picked.baseModel, preset: picked.custom.id }
          : { connection: picked.connectionId, model: picked.baseModel, preset: null }
        : null;
      await act('groupUpdateMember', {
        room: room.id,
        memberId: m.id,
        modelOverride,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update member model.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleEarlier(m: GroupMember) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await act('groupUpdateMember', {
        room: room.id,
        memberId: m.id,
        allowEarlierHistory: !m.allowEarlierHistory,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update history access.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(m: GroupMember) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await act('groupRemoveMember', { room: room.id, memberId: m.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove character.');
    } finally {
      setBusy(false);
    }
  }

  async function changeTurnOrder(next: GroupTurnOrder) {
    if (busy || next === turnOrder) return;
    setBusy(true);
    setError('');
    try {
      await act('groupSetTurnOrder', { room: room.id, turnOrder: next });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update turn order.');
    } finally {
      setBusy(false);
    }
  }

  async function addMember() {
    if (busy || !addSource) return;
    setBusy(true);
    setError('');
    try {
      const res = await act('groupAddMember', {
        room: room.id,
        sourceRoom: addSource,
        chat: chatId,
        allowEarlierHistory: addAllowEarlier,
      });
      if (res) setAddAllowEarlier(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add character.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack groupCast">
      <small>
        Changes here stay inside <strong>{room.card.name}</strong>. Original character rooms are never modified.
      </small>
      {error && <p role="alert">{error}</p>}

      <div className="stack compact">
        <strong>Turn order</strong>
        <label>
          Automatic speaker selection
          <select
            value={turnOrder}
            disabled={busy}
            onChange={(e) => void changeTurnOrder(e.target.value as GroupTurnOrder)}
          >
            <option value="manual">Manual (choose each turn)</option>
            <option value="round_robin">Round-robin (rotate in cast order)</option>
            <option value="least_recent">Least recent (whoever spoke longest ago)</option>
          </select>
        </label>
        <small>
          Automatic turn order pre-selects the next speaker in the composer. You can still override any turn.
        </small>
      </div>

      <div className="stack compact">
        <strong>Active cast ({active.length})</strong>
        {active.map((m) => (
          <div key={m.id} className="group stack" style={{ padding: '10px' }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div className="row" style={{ gap: '8px', minWidth: 0 }}>
                {m.art ? (
                  <img className="groupMiniArt" src={groupMemberArt(m.id)} alt="" />
                ) : (
                  <b className="groupMiniArt">{m.name[0]}</b>
                )}
                <div className="stack compact" style={{ minWidth: 0 }}>
                  <strong>{m.name}</strong>
                  <small>
                    {m.arrivalTurn
                      ? m.allowEarlierHistory
                        ? 'Joined later · can see earlier history'
                        : 'Joined later · sees from arrival onward'
                      : 'Founding member'}
                  </small>
                </div>
              </div>
              <div className="row" style={{ gap: '6px' }}>
                <button type="button" className="quiet" disabled={busy} onClick={() => (editing === m.id ? setEditing(null) : startEdit(m))}>
                  {editing === m.id ? 'Close' : 'Customize'}
                </button>
                <button type="button" className="quiet" disabled={busy || active.length <= 1} onClick={() => void remove(m)}>
                  Remove
                </button>
              </div>
            </div>
            {(choices.length > 0 || !!m.modelOverride) && (() => {
              const selectedChoice = choiceIdFor(m);
              return (
                <label className="stack compact">
                  <small>Model override</small>
                  <select
                    aria-label={`Model for ${m.name}`}
                    value={selectedChoice}
                    disabled={busy}
                    onChange={(e) => void setMemberModel(m, e.target.value)}
                  >
                    {selectedChoice === '__missing__' && (
                      <option value="__missing__" disabled>
                        Saved model unavailable
                      </option>
                    )}
                    <option value="">Use chat default</option>
                    {choices.map((c) => {
                      const label = c.server ? `${c.server} · ${c.name}` : c.name;
                      return (
                        <option key={c.id} value={c.id}>
                          {c.custom ? `Preset · ${label}` : label}
                        </option>
                      );
                    })}
                  </select>
                  {selectedChoice === '__missing__' && (
                    <small>Saved model unavailable — using chat default.</small>
                  )}
                </label>
              );
            })()}
            {m.arrivalTurn && (
              <label className="row groupCheckRow">
                <input
                  type="checkbox"
                  checked={m.allowEarlierHistory}
                  disabled={busy}
                  onChange={() => void toggleEarlier(m)}
                />
                <span>Allow earlier history before arrival</span>
              </label>
            )}
            {editing === m.id && (
              <div className="stack compact">
                <label>
                  Name in this group
                  <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} />
                </label>
                <label>
                  Description (group copy)
                  <textarea rows={2} value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
                </label>
                <label>
                  Personality (group copy)
                  <textarea rows={2} value={editPers} onChange={(e) => setEditPers(e.target.value)} />
                </label>
                <label>
                  Character instructions (group copy)
                  <textarea rows={2} value={editSys} onChange={(e) => setEditSys(e.target.value)} />
                </label>
                <button type="button" className="primary" disabled={busy} onClick={() => void saveEdit(m)}>
                  Save group copy
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {soloRooms.length > 0 && (
        <div className="stack compact">
          <strong>Add character to group</strong>
          <div className="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <select aria-label="Character to add" value={addSource} onChange={(e) => setAddSource(e.target.value)}>
              {soloRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.card.name}
                </option>
              ))}
            </select>
            <button type="button" className="primary" disabled={busy || !addSource} onClick={() => void addMember()}>
              Add
            </button>
          </div>
          <label className="row groupCheckRow">
            <input
              type="checkbox"
              checked={addAllowEarlier}
              disabled={busy}
              onChange={(e) => setAddAllowEarlier(e.target.checked)}
            />
            <span>Allow earlier history (off by default)</span>
          </label>
        </div>
      )}

      {former.length > 0 && (
        <div className="stack compact">
          <small>
            Former members ({former.map((m) => m.name).join(', ')}): past replies keep their authorship; new replies are disabled.
          </small>
        </div>
      )}

      <div className="row">
        <button type="button" onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}
