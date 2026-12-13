import { useState, useRef, useLayoutEffect } from 'react';
import { minimum, parameters, provider } from '../server/providers.mjs';
import { profile, defaultsFor, tuningFor, usePref, type Tuning } from './api';
import { Pages, trackFill } from './menus';
import { Btn } from './ui';

type Field = [Exclude<keyof Tuning, 'autoContext'>, string, number, number, number];
const sampling: Field[] = [
  ['temperature', 'Temperature', 0, 2, 0.01],
  ['min_p', 'Min P', 0, 1, 0.01],
  ['top_p', 'Top P', 0, 1, 0.01],
  ['top_k', 'Top K', 0, 200, 1],
  ['nsigma', 'N sigma', 0, 5, 0.05],
  ['adaptive_target', 'Adaptive target', 0, 1, 0.01],
  ['adaptive_decay', 'Adaptive decay', 0, 1, 0.01],
  ['xtc_probability', 'XTC probability', 0, 1, 0.01],
  ['xtc_threshold', 'XTC threshold', 0, 1, 0.01],
];
const limits: Field[] = [
  ['max_tokens', 'Reply limit', 1, 65536, 1],
  ['seed', 'Seed', 0, 999999, 1],
];
const penalties: Field[] = [
  ['repeat_penalty', 'Repeat penalty', 0, 2, 0.01],
  ['presence_penalty', 'Presence', -2, 2, 0.01],
  ['frequency_penalty', 'Frequency', -2, 2, 0.01],
  ['dry_multiplier', 'DRY multiplier', 0, 5, 0.01],
  ['dry_base', 'DRY base', 1, 4, 0.01],
  ['dry_allowed_length', 'DRY length', 0, 32, 1],
  ['dry_penalty_last_n', 'DRY last N', -1, 8192, 1],
];
export function Samplers({
  model,
  engine,
  server,
  tune,
  capacity,
  showLimits,
  save,
}: {
  model: string;
  engine: string;
  server: string;
  tune: Tuning;
  capacity?: number;
  showLimits: boolean;
  save: (t: Tuning) => void;
}) {
  const api = provider(engine);
  const supports = (key: string) => key === 'context' || Object.hasOwn(api.fields, key);
  const tuningDefaults = defaultsFor(engine);
  const current = profile(model, tune, capacity);
  const generation = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (showLimits) generation.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [showLimits]);
  const [presets, setPresets] = usePref<Record<string, Tuning>>('presets.' + model, {});
  const [defaults, setDefaults] = usePref<Tuning>('default.' + model, tuningDefaults);
  const [name, rename] = useState('');
  const [notice, notify] = useState('');
  const fields = (group: Field[]) => (
    <div className="group">
      {group.map(([key, label, lower, max, step]) => {
        if (!supports(key)) return null;
        const min = minimum(engine, key, lower);
        const value = tune[key];
        // Give small local windows as much thumb travel as large hosted windows.
        const windowSize = key === 'context';
        const sliderMin = windowSize ? Math.log2(min) : min;
        const sliderMax = windowSize ? Math.log2(max) : max;
        const sliderValue = windowSize
          ? Math.log2(Math.max(min, Number(value)))
          : Number(value === '' ? min : value);
        const update = (s: string) => {
          if (!s && (key === 'context' || key === 'max_tokens')) return;
          save({ ...tune, [key]: s === '' ? '' : Number(s) });
          notify('');
        };
        return (
          <div className="adjust" key={key}>
            <span>{label}</span>
            <input
              aria-label={label}
              style={trackFill(sliderValue, sliderMin, sliderMax)}
              type="range"
              min={sliderMin}
              max={sliderMax}
              step={windowSize ? 0.125 : step}
              value={sliderValue}
              aria-valuetext={windowSize ? value.toLocaleString() + ' tokens' : undefined}
              onChange={(e) =>
                update(windowSize ? String(Math.round(2 ** Number(e.target.value))) : e.target.value)
              }
            />
            <input
              aria-label={label + ' value'}
              type="number"
              placeholder="Auto"
              min={min}
              max={max}
              step={step}
              value={value}
              onChange={(e) => update(e.target.value)}
              onBlur={(e) => {
                if (e.target.value && !e.target.validity.valid)
                  update(String(Math.min(max, Math.max(min, +e.target.value))));
              }}
            />
            <Btn
              label={'Reset ' + label}
              icon="RotateCcw"
              size={13}
              run={() => save({ ...tune, [key]: tuningDefaults[key] })}
            />
          </div>
        );
      })}
    </div>
  );
  const reset = (neutral: boolean) => {
    if (neutral) {
      const next = { ...tune };
      const values: Record<string, number> = {
        temperature: 1,
        top_p: 1,
        min_p: 0,
        top_k: 0,
        dry_multiplier: 0,
      };
      for (const [key] of [...sampling, ...penalties])
        if (supports(key)) Object.assign(next, { [key]: values[key] ?? '' });
      save(next);
    } else {
      const next = { ...tune };
      for (const [key, value] of Object.entries(tuningFor(engine, defaults))) {
        const field = key === 'thinking' ? 'chat_template_kwargs' : key;
        if (key === 'system' || key === 'autoContext' || supports(field))
          Object.assign(next, { [key]: value });
      }
      save(next);
    }
    notify(neutral ? 'Neutral sampling applied' : 'Model defaults restored');
  };
  return (
    <Pages labels={['Sampling', 'Penalties', 'Model']} initial={showLimits ? 1 : 0}>
      <div className="stack">
        <div className="modelNote">
          {api.name} · {server} · {current.model}
        </div>
        {fields(sampling)}
        <div className="row samplerFooter">
          <button onClick={() => reset(true)}>Neutralize</button>
          <button onClick={() => reset(false)}>Reset defaults</button>
          <button
            disabled={!model}
            className="primary"
            onClick={() => {
              setDefaults(tune);
              notify('Saved on this device for ' + server + ' · ' + current.model);
            }}
          >
            Save as model default
          </button>
        </div>
        {notice && <small role="status">{notice}</small>}
      </div>
      <div className="stack">
        <h3>Repetition</h3>
        {fields(penalties)}
        <h3 ref={generation}>Generation</h3>
        <div className="group contextChoice">
          <label className="contextMode">
            <span>
              Context · {current.context.toLocaleString()}
              <small>
                {capacity
                  ? tune.autoContext
                    ? 'Reported by the API'
                    : 'API reports ' + capacity.toLocaleString()
                  : tune.autoContext
                    ? 'Fallback · API limit unknown'
                    : 'Manual limit'}
              </small>
            </span>
            <input
              aria-label="Auto context"
              type="checkbox"
              checked={tune.autoContext}
              onChange={(e) => {
                save({ ...tune, autoContext: e.target.checked });
                notify('');
              }}
            />
            Auto
          </label>
          {!tune.autoContext &&
            fields([['context', 'Context', 512, Math.max(2097152, capacity ?? 0), 1]])}
        </div>
        {fields(limits)}
      </div>
      <div className="stack">
        {supports('chat_template_kwargs') && (
          <label>
            Inference thinking
            <select value={tune.thinking} onChange={(e) => save({ ...tune, thinking: e.target.value })}>
              <option value="auto">Model default</option>
              <option value="on">On</option>
              <option value="off">Off</option>
            </select>
          </label>
        )}
        {tune.thinking !== 'off' &&
          supports('reasoning_budget') &&
          fields([['reasoning_budget', 'Reasoning budget', -1, 32768, 1]])}
        {tune.thinking !== 'off' && supports('reasoning_budget_message') && (
          <label>
            Reasoning budget message
            <input
              value={tune.reasoning_budget_message}
              placeholder="Model default"
              onChange={(e) => save({ ...tune, reasoning_budget_message: e.target.value })}
            />
          </label>
        )}
        <label>
          System instructions
          <textarea
            rows={4}
            value={tune.system}
            onChange={(e) => save({ ...tune, system: e.target.value })}
          />
        </label>
        <h3>Presets</h3>
        <select
          aria-label="Preset"
          value=""
          onChange={(e) => {
            save(tuningFor(engine, presets[e.target.value], capacity));
            rename(e.target.value);
          }}
        >
          <option disabled value="">
            Load preset
          </option>
          {Object.keys(presets).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            setPresets({ ...presets, [name.trim()]: tune });
            rename('');
          }}
        >
          <input value={name} onChange={(e) => rename(e.target.value)} placeholder="Preset name" />
          <button disabled={!name.trim()}>Save preset</button>
        </form>
        <details>
          <summary>Preview model parameters</summary>
          <pre>{JSON.stringify(parameters(engine, current.params), null, 2)}</pre>
        </details>
      </div>
    </Pages>
  );
}
