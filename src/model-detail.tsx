import { useEffect, useState } from 'react';
import {
  tuningFor,
  type Action,
  type CustomModel,
  type ModelChoice,
  type ModelStats,
  type Tuning,
} from './api';
import type { Preview } from './sampler-controls';
import { providerName } from '../server/providers.mjs';
import { Samplers } from './samplers';
import { Btn, Icon, Star } from './ui';

const num = (n: number | null | undefined, est?: number) =>
  n == null ? '—' : (est ? '~' : '') + n.toLocaleString();
const rate = (r: number | null | undefined, est?: number) =>
  r == null ? '—' : (est ? '~' : '') + r.toFixed(1) + ' tok/s';
const dur = (ms: number | null | undefined) =>
  ms == null ? '—' : ms < 100 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + 's';

export function swapModelStatus(state?: string) {
  switch (state) {
    case 'ready': return 'Loaded';
    case 'starting': return 'Starting';
    case 'stopped': return 'Stopped';
    case 'stopping': return 'Stopping';
    default: return '';
  }
}

export function ModelDetail({
  preview,
  choice,
  activeModel,
  favorite,
  toggleFavorite,
  swapState,
  onSwapLoad,
  onSwapUnload,
  useModel,
  close,
  stats,
  customModels,
  openModel,
  tuning,
  saveTuning,
  act,
}: {
  preview: Preview;
  choice: ModelChoice;
  activeModel: string;
  favorite: boolean;
  toggleFavorite: () => void;
  swapState?: string;
  onSwapLoad?: (connId: string, modelId: string) => void;
  onSwapUnload?: (connId: string, modelId: string) => void;
  useModel: (ref: string) => void;
  close: () => void;
  stats: ModelStats[];
  customModels: CustomModel[];
  openModel: (ref: string) => void;
  tuning: Tuning;
  saveTuning: (t: Tuning) => void;
  act: Action;
}) {
  const isCustom = !!choice.custom;
  const isSwap = choice.router === 'llama-swap';
  const warm = swapState === 'ready' || swapState === 'starting';
  const isActive = activeModel === choice.id;
  const status = isSwap ? swapModelStatus(swapState) : '';

  // For custom models, buffer slider drags locally and save cleanly to SQLite on Save.
  const [customName, setCustomName] = useState(choice.custom?.name || '');
  const [customTuning, setCustomTuning] = useState<Tuning>(() =>
    tuningFor(choice.provider, (choice.custom?.tuning as Tuning) || tuning, choice.capacity),
  );
  const [customDirty, setCustomDirty] = useState(false);

  // Create-custom-model form (when viewing a base model)
  const [newName, setNewName] = useState('');
  const [newSystem, setNewSystem] = useState('');
  const [newAuthorNote, setNewAuthorNote] = useState('');
  const [newThinking, setNewThinking] = useState<string>();
  const [copyCurrent, setCopyCurrent] = useState(true);
  const [saving, setSaving] = useState(false);

  const [revision, setRevision] = useState(choice.custom?.updated);
  useEffect(() => {
    if (customDirty || !choice.custom) return;
    setRevision(choice.custom.updated);
    setCustomName(choice.custom.name);
    setCustomTuning(tuningFor(choice.provider, choice.custom.tuning as Tuning, choice.capacity));
  }, [choice.custom?.updated, customDirty]);

  const modelStatRows = stats.filter(
    (s) =>
      s.model === choice.baseModel &&
      (!s.provider ||
        s.provider === choice.server ||
        choice.server.startsWith(s.provider + ' · ') ||
        s.provider === choice.provider),
  );
  const derivedCustoms = customModels.filter(
    (cm) => cm.connection === choice.connectionId && cm.model === choice.baseModel,
  );

  async function saveCustomChanges() {
    if (!choice.custom || !customName.trim()) return;
    setSaving(true);
    const res = await act('saveCustomModel', {
      id: choice.custom.id,
      name: customName.trim(),
      connection: choice.custom.connection,
      model: choice.custom.model,
      tuning: customTuning,
      expectedUpdated: revision,
    });
    setSaving(false);
    if (res) setCustomDirty(false);
  }

  async function createCustomModel() {
    if (!newName.trim()) return;
    setSaving(true);
    const baseTuning = copyCurrent
      ? { ...tuning }
      : tuningFor(choice.provider, undefined, choice.capacity);
    const nextTuning: Tuning = {
      ...baseTuning,
      ...(newSystem.trim() ? { system: newSystem.trim() } : {}),
      ...(newAuthorNote.trim() ? { authorNote: newAuthorNote.trim() } : {}),
      thinking: newThinking ?? baseTuning.thinking,
    };
    const res = await act('saveCustomModel', {
      name: newName.trim(),
      connection: choice.connectionId,
      model: choice.baseModel,
      tuning: nextTuning,
    });
    setSaving(false);
    if (res?.customModel) {
      setNewName('');
      setNewSystem('');
      setNewAuthorNote('');
      openModel('custom:' + res.customModel.id);
    }
  }

  const dirty = !!(customDirty || newName.trim() || newSystem.trim() || newAuthorNote.trim());
  const allowDiscard = () => !dirty || window.confirm('Discard unsaved custom model changes?');
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: Event) => {
      if (!allowDiscard()) event.preventDefault();
    };
    window.addEventListener('bloom-leave-models', guard);
    return () => window.removeEventListener('bloom-leave-models', guard);
  }, [dirty]);

  function leaveDetail() {
    if (allowDiscard()) close();
  }

  return (
    <div className="modelDetail" inert={saving}>
      <div className="modelDetailHead">
        <Btn icon="ArrowLeft" label="Back to models" size={15} run={leaveDetail} />
        <div className="modelDetailTitle">
          <strong title={choice.name}>
            {warm && (
              <span
                className={'modelWarmDot' + (swapState === 'starting' ? ' starting' : '')}
                aria-label={swapState === 'ready' ? 'Loaded in VRAM' : 'Loading'}
              />
            )}
            {choice.name}
          </strong>
          <small>
            {status && status + ' · '}
            {isCustom ? choice.baseModel : providerName(choice.provider, 'Custom')} · {choice.server}
          </small>
        </div>
        <div className="modelDetailActions">
          <button
            type="button"
            className="modelActionIcon modelStar"
            aria-label={'Favorite ' + choice.name}
            aria-pressed={favorite}
            onClick={toggleFavorite}
          >
            <Star favorite={favorite} />
          </button>
          {isSwap && onSwapLoad && onSwapUnload && (
            <Btn
              cls={'modelActionIcon modelSwapAction' + (warm ? ' warm' : '')}
              size={13}
              icon={warm ? 'Square' : 'Play'}
              label={(warm ? 'Stop ' : 'Start ') + choice.baseModel}
              hint={warm ? 'Unload ' + choice.baseModel : 'Start and use ' + choice.name}
              run={() =>
                warm
                  ? onSwapUnload(choice.connectionId, choice.baseModel)
                  : onSwapLoad(choice.connectionId, choice.baseModel)
              }
            />
          )}
          {customDirty ? (
            <button type="button" className="primary modelUseBtn" disabled={saving || !customName.trim()}
              onClick={() => void saveCustomChanges()}>{saving ? 'Saving…' : 'Save'}</button>
          ) : (
            <button type="button" className={isActive ? 'modelUseBtn active' : 'modelUseBtn'}
              aria-pressed={isActive} onClick={() => useModel(choice.id)}>
              {isActive ? 'Selected' : 'Use'}
            </button>
          )}
        </div>
      </div>
      {!saving && customDirty && revision !== choice.custom?.updated && (
        <div className="modelDetailSaveBar" role="alert">
          Changed on another screen.
          <button onClick={() => {
            if (window.confirm('Discard your edits and load the saved version?')) setCustomDirty(false);
          }}>Reload</button>
        </div>
      )}
        <Samplers
          key={choice.id}
          model={choice.baseRef}
          engine={choice.provider}
          automatic={choice.automatic}
          server={choice.server}
          capacity={choice.capacity}
          sheetMode=""
          preview={preview}
          supported={choice.supported}
          thinkingSupport={choice.thinkingSupport}
          onProbeThinking={async () => {
            await act('probeThinkingLevels', { connection: choice.connectionId, model: choice.baseModel });
          }}
          tune={isCustom ? customTuning : tuning}
          save={(next) => {
            if (isCustom) {
              setCustomTuning(next);
              setCustomDirty(true);
            } else {
              saveTuning(next);
            }
          }}
          detail={{
            label: isCustom ? 'Preset' : 'Custom',
            editor: isCustom ? (
          <div className="stack modelCustomPane">
            <small className="modelQuiet">
              Base: {choice.baseModel} · {choice.server}
            </small>
            <label>
              Custom model name
              <input
                maxLength={100}
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  setCustomDirty(true);
                }}
              />
            </label>
            <label>
              Model system prompt
              <textarea
                rows={4}
                value={customTuning.system}
                placeholder="Instructions for this custom model"
                onChange={(e) => {
                  setCustomTuning({ ...customTuning, system: e.target.value });
                  setCustomDirty(true);
                }}
              />
            </label>
            <label>
              Model author’s note
              <textarea
                rows={3}
                value={customTuning.authorNote || ''}
                placeholder="Optional author’s note injected near the end of history"
                onChange={(e) => {
                  setCustomTuning({ ...customTuning, authorNote: e.target.value });
                  setCustomDirty(true);
                }}
              />
            </label>
            {customDirty && (
              <small className="modelQuiet">Unsaved edits — tap Save above to keep them.</small>
            )}
            <div className="row modelDangerRow">
              <button
                type="button"
                className="danger"
                disabled={saving}
                onClick={async () => {
                  if (!confirm('Delete custom model “' + choice.name + '”?')) return;
                  setSaving(true);
                  const res = await act('deleteCustomModel', { id: choice.custom!.id, expectedUpdated: revision });
                  setSaving(false);
                  if (res) close();
                }}
              >
                Delete custom model
              </button>
            </div>
          </div>
        ) : (
          <div className="stack modelCustomPane">
            {!!derivedCustoms.length && (
              <div className="stack compact">
                <small className="modelHeading">Saved from this model</small>
                <div className="group">
                  {derivedCustoms.map((cm) => {
                    const ref = 'custom:' + cm.id;
                    const chosen = activeModel === ref;
                    return (
                      <div key={cm.id} className="modelEntry modelEntryCompact">
                        <button
                          type="button"
                          className="settingRow modelPick"
                          onClick={() => { if (allowDiscard()) openModel(ref); }}
                        >
                          <span className="modelNameText">{cm.name}</span>
                          <Icon name="ChevronRight" size={13} />
                        </button>
                        <div className="modelRowActions">
                          <button
                            type="button"
                            className={chosen ? 'modelUseBtn active' : 'modelUseBtn'}
                            aria-pressed={chosen}
                            onClick={() => useModel(ref)}
                          >
                            {chosen ? 'Selected' : 'Use'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <form
              className="stack newModelForm"
              onSubmit={(e) => {
                e.preventDefault();
                void createCustomModel();
              }}
            >
              <small className="modelHeading">New custom model</small>
              <div className="modelNewGrid">
                <label>
                  Name
                  <input
                    required
                    maxLength={100}
                    placeholder={choice.name + ' · Custom'}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <label>
                  Thinking
                  <select
                    value={newThinking ?? (copyCurrent ? tuning.thinking : 'auto')}
                    onChange={(e) => setNewThinking(e.target.value)}
                  >
                    <option value="auto">Auto</option>
                    <option value="on">On</option>
                    <option value="off">Off</option>
                  </select>
                </label>
              </div>
              <label>
                Model system prompt (optional)
                <textarea
                  rows={3}
                  value={newSystem}
                  placeholder={copyCurrent && tuning.system ? 'Inherit current instructions' : 'Optional instructions'}
                  onChange={(e) => setNewSystem(e.target.value)}
                />
              </label>
              <label>
                Model author’s note (optional)
                <textarea
                  rows={3}
                  value={newAuthorNote}
                  placeholder={copyCurrent && tuning.authorNote ? 'Inherit current author’s note' : 'Optional author’s note'}
                  onChange={(e) => setNewAuthorNote(e.target.value)}
                />
              </label>
              <label className="row modelCheckRow">
                <input
                  type="checkbox"
                  checked={copyCurrent}
                  onChange={(e) => setCopyCurrent(e.target.checked)}
                />
                <span>Copy current settings</span>
              </label>
              <div className="row">
                <i />
                <button type="submit" className="primary" disabled={saving || !newName.trim()}>
                  {saving ? 'Creating…' : 'Create custom model'}
                </button>
              </div>
            </form>
          </div>
        ),
        stats: (
        <div className="stack modelStatsPane">
          <p className="modelQuiet">Stats are grouped by base model and provider.</p>
          {!modelStatRows.length ? (
            <p className="modelQuiet">No generations recorded for {choice.baseModel} yet.</p>
          ) : (
            modelStatRows.map((m) => (
              <div key={(m.provider || '') + ':' + m.model} className="stack">
                {m.provider && <small className="modelHeading">{providerName(m.provider)}</small>}
                <div className="modelStatsGrid">
                  <div>
                    <small>Runs</small>
                    <strong>{m.completed} / {m.attempts}</strong>
                  </div>
                  <div>
                    <small>Avg speed</small>
                    <strong>{rate(m.speed, m.estimatedOutput)}</strong>
                  </div>
                  <div>
                    <small>First token</small>
                    <strong>{dur(m.firstMs)}</strong>
                  </div>
                  <div>
                    <small>Failed</small>
                    <strong>{m.failed}</strong>
                  </div>
                  <div>
                    <small>Input tok</small>
                    <strong>{num(m.input, m.estimatedInput)}</strong>
                  </div>
                  <div>
                    <small>Output tok</small>
                    <strong>{num(m.output, m.estimatedOutput)}</strong>
                  </div>
                </div>
                <small className="modelQuiet">
                  Last used {new Date(m.latest).toLocaleString()}
                </small>
              </div>
            ))
          )}
        </div>
          ),
        }}
      />
    </div>
  );
}
