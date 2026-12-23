import { useState } from 'react';
import {
  branch,
  type Action,
  type ChatExtension,
  type InstalledApp,
  type Thread,
} from './api';
import { Btn } from './ui';
import type { PromptProfile } from './inspector';

export function ChatExtensions({
  thread,
  act,
  profile,
  model,
  running,
  installedApps = [],
  back,
  close,
}: {
  thread: Thread;
  act: Action;
  profile: PromptProfile;
  model: string;
  running: boolean;
  installedApps?: InstalledApp[];
  back: () => void;
  close: () => void;
}) {
  const paused = !!installedApps.find((a) => a.id === 'builtin-chat-extensions')?.paused;
  const list: ChatExtension[] = thread.extensions || [];
  const tempExt = list.find((e) => e.id === 'random-temperature');
  const [scope, setScope] = useState<'off' | 'branch' | 'chat'>(tempExt?.scope || 'off');
  const [min, setMin] = useState(String(tempExt?.config?.min ?? 0.6));
  const [max, setMax] = useState(String(tempExt?.config?.max ?? 0.9));
  const [step, setStep] = useState(String(tempExt?.config?.step ?? 0.05));
  const [rounds, setRounds] = useState(1);
  const [saving, setSaving] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const minN = Number(min);
  const maxN = Number(max);
  const stepN = Number(step);
  const validRange =
    Number.isFinite(minN) &&
    Number.isFinite(maxN) &&
    Number.isFinite(stepN) &&
    minN >= 0 &&
    maxN <= 2 &&
    minN < maxN &&
    stepN >= 0.01 &&
    stepN <= 0.5;

  const path = branch(thread);
  const latestAssistant = [...path].reverse().find((t) => t.role === 'assistant' && !!t.parent);

  const saveConfig = async (nextScope = scope) => {
    if (!validRange) {
      setError('Choose min < max between 0 and 2, and step between 0.01 and 0.5.');
      return;
    }
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const res = await act('chatExtension', {
        chat: thread.chat.id,
        extensionId: 'random-temperature',
        scope: nextScope,
        config: { min: minN, max: maxN, step: stepN },
      });
      if (res) {
        setScope(nextScope);
        setNotice(
          nextScope === 'off'
            ? 'Extension turned off.'
            : nextScope === 'branch'
              ? 'Active on this branch.'
              : 'Active across this chat.',
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const runComparison = async () => {
    if (!validRange || !latestAssistant || !profile.connection || !profile.model || running || paused)
      return;
    setError('');
    setNotice('');
    setComparing(true);
    try {
      const baseProfile = {
        connection: profile.connection,
        provider: profile.provider,
        model: profile.model,
        context: profile.context,
        autoContext: profile.autoContext,
        reserve: profile.reserve,
        params: { ...(profile.params || {}) },
        ...(profile.preset ? { preset: profile.preset } : {}),
        ...(profile.updated != null ? { updated: profile.updated } : {}),
      };
      const res = await act('compare', {
        chat: thread.chat.id,
        leaf: thread.chat.leaf,
        contextId: thread.chat.contextId,
        turn: latestAssistant.id,
        repeats: rounds,
        profiles: [
          {
            ...baseProfile,
            variant: 'ext-baseline',
            label: `${model || profile.model} (Baseline)`,
          },
          {
            ...baseProfile,
            variant: `ext-rand-temp-${minN}-${maxN}`,
            label: `${model || profile.model} (Random ${minN}–${maxN})`,
            extension: {
              id: 'random-temperature',
              config: { min: minN, max: maxN, step: stepN },
            },
          },
        ],
      });
      if (res) close();
    } finally {
      setComparing(false);
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <Btn icon="ArrowLeft" label="Back" run={back} />
        <strong>Extensions</strong>
      </div>
      {paused && (
        <p role="alert">
          Chat Extensions is paused in Settings → Apps. Unpause it there to apply extensions.
        </p>
      )}
      {tempExt && (
        <div className="stack compact">
          <div className="row">
            <strong>{tempExt.name}</strong>
            <i />
            <small>v{tempExt.version} · {tempExt.active && !paused ? 'Active' : 'Off'}</small>
          </div>
          <small>{tempExt.description}</small>
          <div className="row" role="group" aria-label="Randomized temperature scope">
            {(
              [
                ['off', 'Off'],
                ['branch', 'This branch'],
                ['chat', 'This chat'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={scope === val ? 'primary' : undefined}
                aria-pressed={scope === val}
                disabled={saving}
                onClick={() => void saveConfig(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="row">
            <label>
              Min
              <input
                aria-label="Minimum temperature"
                type="number"
                min={0}
                max={2}
                step={0.05}
                value={min}
                onChange={(e) => setMin(e.target.value)}
              />
            </label>
            <label>
              Max
              <input
                aria-label="Maximum temperature"
                type="number"
                min={0}
                max={2}
                step={0.05}
                value={max}
                onChange={(e) => setMax(e.target.value)}
              />
            </label>
            <label>
              Step
              <input
                aria-label="Temperature step"
                type="number"
                min={0.01}
                max={0.5}
                step={0.01}
                value={step}
                onChange={(e) => setStep(e.target.value)}
              />
            </label>
          </div>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={saving || !validRange}
              onClick={() => void saveConfig(scope)}
            >
              {saving ? 'Saving…' : 'Save range'}
            </button>
            {notice && <small>{notice}</small>}
          </div>
          {error && <p role="alert">{error}</p>}
          {tempExt.lastEffect && (
            <small>
              Last effect: drew temperature <strong>{tempExt.lastEffect.value}</strong>
              {tempExt.lastEffect.range
                ? ` (${tempExt.lastEffect.range[0]}–${tempExt.lastEffect.range[1]})`
                : ''}
              {tempExt.lastEffect.replaced != null
                ? `, replaced ${tempExt.lastEffect.replaced}`
                : ''}
              .
            </small>
          )}
          <hr />
          <div className="stack compact">
            <strong>Compare against baseline</strong>
            <small>
              Preview: 2 setups × {rounds} {rounds === 1 ? 'round' : 'rounds'} = {rounds * 2}{' '}
              replies on {model || profile.model || 'selected model'} (Baseline vs. Random{' '}
              {validRange ? `${minN}–${maxN}` : 'range'}). Nothing runs until you start.
            </small>
            <div className="row">
              <label>
                Rounds
                <select
                  aria-label="Comparison rounds"
                  value={rounds}
                  onChange={(e) => setRounds(+e.target.value)}
                >
                  <option value={1}>1 round (2 replies)</option>
                  <option value={2}>2 rounds (4 replies)</option>
                  <option value={3}>3 rounds (6 replies)</option>
                </select>
              </label>
              <button
                type="button"
                className="primary"
                disabled={
                  comparing ||
                  running ||
                  paused ||
                  !validRange ||
                  !latestAssistant ||
                  !profile.connection ||
                  !profile.model
                }
                onClick={() => void runComparison()}
              >
                {comparing ? 'Starting…' : 'Start comparison'}
              </button>
            </div>
            {!latestAssistant && (
              <small>Send at least one reply on this branch to compare variants.</small>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
