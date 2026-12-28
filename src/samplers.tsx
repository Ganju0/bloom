import { useEffect, useState, type ReactNode } from 'react';
import { LogitBias, Order, Strings, Templates, RequestPreview, type Preview } from './sampler-controls';
import { availableFields, maxSeed, minimum, parameters, parseJsonSchema, provider } from '../server/providers.mjs';
import { profile, defaultsFor, thinkingLevelLabel, tuningFor, usePref, type ThinkingSupport, type Tuning } from './api';
import { Pages, trackFill } from './menus';
import { Btn } from './ui';

type Field = [
  { [K in keyof Tuning]: Tuning[K] extends string | number ? K : never }[keyof Tuning],
  string,
  number,
  number,
  number,
];
const sampling: Field[] = [
  ['temperature', 'Temperature', 0, 2, 0.01],
  ['min_p', 'Min P', 0, 1, 0.01],
  ['top_p', 'Top P', 0, 1, 0.01],
  ['top_k', 'Top K', 0, 200, 1],
  ['nsigma', 'N sigma', 0, 5, 0.05],
  ['adaptive_target', 'Adaptive target', 0, 1, 0.01],
  ['adaptive_decay', 'Adaptive decay', 0, 1, 0.01],
];
const special: Field[] = [
  ['dynatemp_range', 'Dynamic range', 0, 2, 0.01],
  ['dynatemp_exponent', 'Temp exponent', 0, 5, 0.01],
  ['xtc_probability', 'XTC probability', 0, 1, 0.01],
  ['xtc_threshold', 'XTC threshold', 0, 1, 0.01],
];
const limits: Field[] = [
  ['max_tokens', 'Reply limit', 1, 65536, 1],
  ['seed', 'Seed', 0, maxSeed, 1],
];
const penalties: Field[] = [
  ['repeat_penalty', 'Repeat penalty', 0, 2, 0.01],
  ['repeat_last_n', 'Repeat last N', -1, 8192, 1],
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
  automatic,
  server,
  tune,
  capacity,
  sheetMode,
  supported,
  thinkingSupport,
  onProbeThinking,
  preview,
  detail,
  save,
}: {
  model: string;
  engine: string;
  automatic?: boolean;
  server: string;
  tune: Tuning;
  capacity?: number;
  sheetMode: string;
  supported?: string[];
  thinkingSupport?: ThinkingSupport;
  onProbeThinking?: () => Promise<void>;
  preview?: Preview;
  detail?: { label: string; editor: ReactNode; stats: ReactNode };
  save: (t: Tuning) => void;
}) {
  const api = provider(engine);
  const allowed = availableFields(engine, supported);
  const supports = (_key: string) => true;
  const tuningDefaults = defaultsFor(engine);
  const current = profile(model, tune, capacity);
  const [limitsOpen, setLimits] = useState(sheetMode === 'limits');
  const [active, setActive] = useState('Core');
  const [reveal, showUnsupported] = useState(false);
  const [presets, setPresets] = usePref<Record<string, Tuning>>('presets.' + model, {});
  const [defaults, setDefaults] = usePref<Tuning>('default.' + model, tuningDefaults);
  const [name, rename] = useState('');
  const [notice, notify] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [badInputs, setBadInputs] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setDrafts({});
    setBadInputs({});
  }, [model, engine]);
  const clearAllDrafts = () => {
    setDrafts({});
    setBadInputs({});
  };
  const [probingThinking, setProbingThinking] = useState(false);
  const detectedLevels = thinkingSupport?.levels || [];
  const hasNamedLevels = detectedLevels.length > 0;
  // A saved preset may outlive its catalog. Show the actual saved value until the user clears it.
  const activeEffort = tune.reasoning_effort || '';
  const unverifiedEffort = activeEffort && !detectedLevels.includes(activeEffort);
  const thinkingStatus = hasNamedLevels
    ? thinkingSupport?.source === 'probed'
      ? 'Detected by endpoint probe'
      : 'Saved catalog levels'
    : thinkingSupport?.source === 'fallback'
      ? 'No levels confirmed · Auto / On / Off'
      : 'Ask endpoint for named thinking levels';
  const budgetVisible = tune.thinking !== 'off' && !activeEffort;
  const dryFields = penalties.filter(([key]) => key.startsWith('dry_'));
  const basePenalties = penalties.filter(([key]) => !key.startsWith('dry_'));
  const hasDry = true;
  const hasReasoning = !!sheetMode || tune.thinking !== 'off';
  const setThinkingMode = (thinking: string) =>
    save({
      ...tune,
      thinking,
      ...(thinking === 'off' && { reasoning_effort: '' }),
    });
  const setThinkingLevel = (level: string) =>
    save({
      ...tune,
      reasoning_effort: level,
      ...(level && {
        reasoning_budget: '',
        thinking: tune.thinking === 'off' ? 'auto' : tune.thinking,
      }),
    });
  const runProbeThinking = async () => {
    if (!onProbeThinking || probingThinking) return;
    setProbingThinking(true);
    try {
      await onProbeThinking();
    } finally {
      setProbingThinking(false);
    }
  };
  const penaltySummary =
    basePenalties
      .filter(([k]) => tune[k] !== '')
      .map(([k]) => String(tune[k]))
      .slice(0, 2)
      .join(' · ') || 'Auto';
  const specialSummary =
    special
      .filter(([k]) => tune[k] !== '')
      .map(([k]) => String(tune[k]))
      .slice(0, 2)
      .join(' · ') || 'Auto';
  const drySummary =
    tune.dry_multiplier !== ''
      ? String(tune.dry_multiplier)
      : dryFields.some(([k]) => tune[k] !== '')
        ? 'Custom'
        : 'Auto';
  const budgetText =
    tune.reasoning_budget === ''
      ? ''
      : Number(tune.reasoning_budget) === -1
        ? 'Unlimited'
        : Number(tune.reasoning_budget).toLocaleString();
  const reasoningSummary =
    [
      activeEffort ? thinkingLevelLabel(activeEffort) : '',
      !activeEffort ? budgetText : '',
      !activeEffort && tune.reasoning_budget_message.trim() ? 'Message' : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Auto';
  const fieldRows = (group: Field[]) =>
    group.map(([key, label, lower, max, step]) => {
      if (!supports(key)) return null;
      const min = minimum(engine, key, lower);
      const value = tune[key];
      // Give small local windows as much thumb travel as large hosted windows.
      const windowSize = key === 'context' || key === 'max_tokens';
      const sliderMin = windowSize ? Math.log2(min) : min;
      const sliderMax = windowSize ? Math.log2(max) : max;
      const sliderValue = windowSize
        ? Math.log2(Math.max(min, Number(value === '' ? min : value)))
        : Number(value === '' ? min : value);
      const hasDraft = Object.hasOwn(drafts, key);
      const isBadInput = Boolean(badInputs[key]);
      const inputValue = hasDraft ? drafts[key] : value;
      const isInvalid = hasDraft || isBadInput;
      const clearFieldDraft = () => {
        setDrafts((prev) => {
          if (!Object.hasOwn(prev, key)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setBadInputs((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      };
      const isValidNumber = (num: number) =>
        Number.isFinite(num) &&
        num >= min &&
        num <= max &&
        (step !== 1 || Number.isSafeInteger(num));
      const clampField = (num: number) => {
        const clamped = Math.min(max, Math.max(min, num));
        return step === 1 ? Math.round(clamped) : clamped;
      };
      const persist = (nextVal: number | '') => {
        clearFieldDraft();
        save({
          ...tune,
          [key]: nextVal,
          ...(key === 'max_tokens' && { autoReply: nextVal === '' }),
          ...(key === 'reasoning_budget' && typeof nextVal === 'number' && nextVal > 0 && { reasoning_effort: '' }),
        });
        notify('');
      };
      const update = (s: string, badInput = false) => {
        if (badInput) {
          setDrafts((prev) => (prev[key] === '' ? prev : { ...prev, [key]: '' }));
          setBadInputs((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
          return;
        }
        if (s === '') {
          if (key === 'context') {
            setDrafts((prev) => ({ ...prev, [key]: '' }));
            setBadInputs((prev) => {
              if (!prev[key]) return prev;
              const next = { ...prev };
              delete next[key];
              return next;
            });
            return;
          }
          persist('');
          return;
        }
        const num = Number(s);
        if (!isValidNumber(num)) {
          setDrafts((prev) => ({ ...prev, [key]: s }));
          setBadInputs((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
          return;
        }
        persist(num);
      };
      return (
        <div className="adjust" key={key}>
          <span>{label}</span>
          <input
            aria-label={label}
            data-auto={value === '' ? 'true' : undefined}
            style={trackFill(sliderValue, sliderMin, sliderMax)}
            type="range"
            min={sliderMin}
            max={sliderMax}
            step={windowSize ? 0.125 : step}
            value={sliderValue}
            aria-valuetext={
              windowSize
                ? value === ''
                  ? 'Auto'
                  : Number(value).toLocaleString() + ' tokens'
                : undefined
            }
            onChange={(e) => {
              const raw = windowSize ? Math.round(2 ** Number(e.target.value)) : Number(e.target.value);
              persist(clampField(raw));
            }}
          />
          <input
            aria-label={label + ' value'}
            aria-invalid={isInvalid || undefined}
            type="number"
            placeholder="Auto"
            min={min}
            max={max}
            step={step}
            value={inputValue}
            onChange={(e) => update(e.target.value, e.target.validity.badInput)}
            onBlur={(e) => {
              if (e.target.validity.badInput) {
                clearFieldDraft();
                e.target.value = value === '' ? '' : String(value);
                return;
              }
              if (hasDraft) {
                const raw = drafts[key];
                if (raw === '' && key === 'context') {
                  clearFieldDraft();
                  return;
                }
                const num = Number(raw);
                if (Number.isFinite(num)) persist(clampField(num));
                else clearFieldDraft();
              } else if (e.target.value && !e.target.validity.valid) {
                const num = Number(e.target.value);
                if (Number.isFinite(num)) persist(clampField(num));
              }
            }}
          />
          <Btn
            label={'Reset ' + label}
            icon="RotateCcw"
            size={13}
            run={() => {
              clearFieldDraft();
              save({
                ...tune,
                [key]: tuningDefaults[key],
                ...(key === 'max_tokens' && { autoReply: true }),
              });
            }}
          />
        </div>
      );
    });
  const fields = (group: Field[]) =>
    group.some(([key]) => supports(key)) && <div className="group">{fieldRows(group)}</div>;
  const reasoningMessageRow = supports('reasoning_budget_message') && (
    <div className="adjust adjustText">
      <span>Reasoning message</span>
      <input
        aria-label="Reasoning message"
        value={tune.reasoning_budget_message}
        placeholder="Model default"
        onChange={(e) => {
          save({ ...tune, reasoning_budget_message: e.target.value });
          notify('');
        }}
      />
      <Btn
        label="Reset Reasoning message"
        icon="RotateCcw"
        size={13}
        run={() => {
          save({ ...tune, reasoning_budget_message: tuningDefaults.reasoning_budget_message });
          notify('');
        }}
      />
    </div>
  );
  const reasoningRows = (
    <>
      {fieldRows([['reasoning_budget', 'Reasoning budget', -1, 32768, 1]])}
      {reasoningMessageRow}
    </>
  );
  const reset = (neutral: boolean) => {
    clearAllDrafts();
    if (neutral) {
      const next = { ...tune };
      const values: Record<string, number> = {
        temperature: 1,
        top_p: 1,
        min_p: 0,
        top_k: 0,
        dry_multiplier: 0,
      };
      for (const [key] of [...sampling, ...penalties, ...special])
        if (supports(key)) Object.assign(next, { [key]: values[key] ?? '' });
      for (const key of [
        'dry_sequence_breakers',
        'samplers',
        'mirostat',
        'mirostat_eta',
        'mirostat_tau',
      ] as const)
        if (supports(key)) Object.assign(next, { [key]: tuningDefaults[key] });
      save(next);
    } else {
      const next = { ...tune };
      for (const [key, value] of Object.entries(tuningFor(engine, defaults))) {
        const field = ['thinking', 'template_values'].includes(key) ? 'chat_template_kwargs' : key;
        if (key === 'system' || key === 'autoContext' || key === 'autoReply' || supports(field))
          Object.assign(next, { [key]: value });
      }
      save(next);
    }
    notify(neutral ? 'Neutral sampling applied' : 'Model defaults restored');
  };

  const modelLine = (
    <div className="modelNote" title={server + ' · ' + current.model}>
      {automatic && (engine === 'compatible' ? 'Fallback · ' : 'Auto · ')}
      {api.name} · {server} · {current.model}
    </div>
  );
  const fieldChoice = (
    key: 'cache_prompt' | 'allow_fallbacks' | 'mirostat' | 'reasoning_effort',
    label: string,
    choices: string[][] = [
      ['on', 'On'],
      ['off', 'Off'],
    ],
  ) =>
    supports(key) && (
      <label className="tuneSelect">
        <span>{label}</span>
        <select
          aria-label={label}
          value={tune[key]}
          onChange={(e) => save({ ...tune, [key]: e.target.value })}
        >
          <option value="">Model default</option>
          {choices.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    );
  const generation = (
    <div className="stack compact">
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
  );
  const core = (
    <div className="stack compact">
      {!detail && (
        <div className="row">
          {modelLine}
          <i />
          {sheetMode && <button onClick={() => setLimits(true)}>Token limits</button>}
        </div>
      )}
      {fields(sampling)}
      {!!sheetMode && (
        <details className="group samplerSection">
          <summary>
            <span>Penalties</span>
            <small>{penaltySummary}</small>
          </summary>
          <div className="samplerSectionBody">{fieldRows(basePenalties)}</div>
        </details>
      )}
      {hasDry && (
        <details className="group samplerSection">
          <summary>
            <span>DRY</span>
            <small>{drySummary}</small>
          </summary>
          <div className="samplerSectionBody">{fieldRows(dryFields)}</div>
        </details>
      )}
      {!!sheetMode && (
        <details className="group samplerSection">
          <summary>
            <span>XTC &amp; Dynamic temp</span>
            <small>{specialSummary}</small>
          </summary>
          <div className="samplerSectionBody">{fieldRows(special)}</div>
        </details>
      )}
      {hasReasoning && (
        <details className="group samplerSection">
          <summary>
            <span>Reasoning tokens</span>
            <small>{reasoningSummary}</small>
          </summary>
          <div className="samplerSectionBody">
            {!!sheetMode && (
              <label className="tuneSelect">
                <span>Thinking · This branch</span>
                <select
                  aria-label="Thinking"
                  value={tune.thinking}
                  onChange={(e) => setThinkingMode(e.target.value)}
                >
                  <option value="auto">Model default</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </label>
            )}
            {!!sheetMode && (hasNamedLevels || activeEffort) && tune.thinking !== 'off' && (
              <label className="tuneSelect">
                <span>Thinking level</span>
                <select
                  aria-label="Reasoning effort"
                  value={activeEffort}
                  onChange={(e) => setThinkingLevel(e.target.value)}
                >
                  <option value="">Model default</option>
                  {unverifiedEffort && <option value={activeEffort} disabled>{thinkingLevelLabel(activeEffort)} · Unverified</option>}
                  {detectedLevels.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {thinkingLevelLabel(lvl)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!!sheetMode && onProbeThinking && (
              <div className="row thinkingDetectRow">
                <small>
                  {thinkingStatus}
                </small>
                <i />
                <button type="button" disabled={probingThinking} onClick={() => void runProbeThinking()}>
                  {probingThinking ? 'Detecting…' : thinkingSupport ? 'Redetect' : 'Detect levels'}
                </button>
              </div>
            )}
            {budgetVisible && reasoningRows}
          </div>
        </details>
      )}
      <div className="row samplerFooter">
        <button onClick={() => reset(true)}>Neutralize</button>
        <button onClick={() => reset(false)}>Reset defaults</button>
        <button
          disabled={!model}
          onClick={() => {
            setDefaults(tune);
            notify('Saved on this device for ' + server + ' · ' + current.model);
          }}
        >
          Save default
        </button>
      </div>
      {notice && <small role="status">{notice}</small>}
    </div>
  );
  if (sheetMode)
    return (
      <div className="pages samplerQuick">
        <section className="page" aria-label={limitsOpen ? 'Token limits' : 'Core'}>
          {limitsOpen ? (
            <div className="stack">
              <div className="row">
                <strong>Generation</strong>
                <i />
                <button onClick={() => setLimits(false)}>Sampling</button>
              </div>
              {generation}
            </div>
          ) : (
            core
          )}
        </section>
      </div>
    );
  const omitted = Object.entries(api.fields)
    .filter(([key]) => !supports(key))
    .map(([, v]) => v);
  return (
    <Pages onPage={setActive} labels={detail
      ? ['Core', detail.label, 'Penalties', 'Thinking', 'Extras', 'JSON', 'Stats']
      : ['Core', 'Penalties', 'Thinking', 'Extras', 'JSON']}>
      <div className="stack samplerFull">
        {core}
        <h3>Generation</h3>
        {generation}
        {detail?.label !== 'Preset' && (
          <>
            <h3>{detail ? 'Device presets' : 'Presets'}</h3>
            <select
              aria-label="Preset"
              value=""
              onChange={(e) => {
                clearAllDrafts();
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
          </>
        )}
      </div>
      {detail?.editor}
      <div className="stack samplerFull">
        {fields(penalties)}
        {supports('dry_sequence_breakers') && (
          <Strings
            label="DRY breakers"
            values={tune.dry_sequence_breakers}
            change={(dry_sequence_breakers) => save({ ...tune, dry_sequence_breakers })}
            limit={64}
          />
        )}
        {fields(special)}
        {supports('samplers') && (
          <Order values={tune.samplers} change={(samplers) => save({ ...tune, samplers })} />
        )}
        {![...penalties, ...special].some(([key]) => supports(key)) &&
          !supports('samplers') &&
          !supports('dry_sequence_breakers') && (
            <small>No penalty controls reported for this model.</small>
          )}
      </div>
      <div className="stack samplerFull">
        {supports('chat_template_kwargs') && (
          <label>
            Inference thinking
            <select
              aria-label="Inference thinking"
              value={tune.thinking}
              onChange={(e) => setThinkingMode(e.target.value)}
            >
              <option value="auto">Model default</option>
              <option value="on">On</option>
              <option value="off">Off</option>
            </select>
          </label>
        )}
        {(hasNamedLevels || activeEffort) && tune.thinking !== 'off' && (
          <label className="tuneSelect">
            <span>Thinking level</span>
            <select
              aria-label="Reasoning effort"
              value={activeEffort}
              onChange={(e) => setThinkingLevel(e.target.value)}
            >
              <option value="">Model default</option>
              {unverifiedEffort && <option value={activeEffort} disabled>{thinkingLevelLabel(activeEffort)} · Unverified</option>}
              {detectedLevels.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {thinkingLevelLabel(lvl)}
                </option>
              ))}
            </select>
          </label>
        )}
        {onProbeThinking && (
          <div className="row thinkingDetectRow">
            <small>
              {thinkingStatus}
            </small>
            <i />
            <button type="button" disabled={probingThinking} onClick={() => void runProbeThinking()}>
              {probingThinking ? 'Detecting…' : thinkingSupport ? 'Redetect' : 'Detect levels'}
            </button>
          </div>
        )}
        {budgetVisible && <div className="group">{reasoningRows}</div>}
        <Templates
          tune={tune}
          save={save}
          file={supports('chat_template')}
          variables={allowed.chat_template_kwargs === 'chat_template_kwargs'}
        />
        {detail?.label !== 'Preset' && <label>
          System instructions
          <textarea
            rows={4}
            value={tune.system}
            onChange={(e) => save({ ...tune, system: e.target.value })}
          />
        </label>}
      </div>
      <div className="stack samplerFull">
        {supports('stop') && (
          <Strings label="Stop strings" values={tune.stop} change={(stop) => save({ ...tune, stop })} />
        )}
        {fieldChoice('cache_prompt', 'Reuse prompt cache')}
        {fieldChoice('mirostat', 'Mirostat', [
          ['0', 'Off'],
          ['1', 'Version 1'],
          ['2', 'Version 2'],
        ])}
        {supports('mirostat') &&
          Number(tune.mirostat) > 0 &&
          fields([
            ['mirostat_tau', 'Target entropy', 0.1, 10, 0.1],
            ['mirostat_eta', 'Learning rate', 0.01, 1, 0.01],
          ])}
        {supports('banned_strings') && (
          <Strings
            label="Banned strings"
            limit={32}
            values={tune.banned_strings}
            change={(banned_strings) => save({ ...tune, banned_strings })}
          />
        )}
        {supports('logit_bias') && (
          <LogitBias
            values={tune.logit_bias}
            change={(logit_bias) => save({ ...tune, logit_bias })}
          />
        )}
        {supports('json_schema') && (
          <label>
            JSON schema (response_format)
            <textarea
              rows={5}
              spellCheck={false}
              maxLength={32768}
              placeholder='{"type":"object","properties":{"reply":{"type":"string"}},"required":["reply"],"additionalProperties":false}'
              value={tune.json_schema}
              onChange={(e) => save({ ...tune, json_schema: e.target.value })}
            />
            {tune.json_schema.trim() && !parseJsonSchema(tune.json_schema) && (
              <small role="status">Enter a valid JSON object schema (omitted until valid).</small>
            )}
          </label>
        )}
        {supports('grammar') && (
          <label>
            GBNF grammar
            <textarea
              rows={5}
              spellCheck={false}
              maxLength={65536}
              value={tune.grammar}
              onChange={(e) => save({ ...tune, grammar: e.target.value })}
            />
          </label>
        )}
        {supports('route_order') && (
          <Strings
            label="Provider order"
            limit={16}
            values={tune.route_order}
            change={(route_order) => save({ ...tune, route_order })}
          />
        )}
        {fieldChoice('allow_fallbacks', 'Allow fallback providers')}
        <h3>Model capabilities</h3>
        {modelLine}
        <small>
          {supported
            ? 'Model restrictions from the API'
            : 'Using provider defaults. This API did not report a parameter list.'}
        </small>
        {omitted.length > 0 && (
          <>
            <button aria-expanded={reveal} onClick={() => showUnsupported(!reveal)}>
              {reveal ? 'Hide' : 'Show'} unsupported
            </button>
            {reveal && <code className="excludedParams">{[...new Set(omitted)].join(', ')}</code>}
          </>
        )}
      </div>
      {active === 'JSON' && preview ? (
        <RequestPreview
          key={JSON.stringify([preview.thread.chat.id, preview.thread.chat.leaf, model])}
          preview={{ ...preview, supported, requestProfile: { ...preview.requestProfile, ...current } }}
          params={parameters(engine, current.params, false, supported)}
        />
      ) : null}
      {detail?.stats}
    </Pages>
  );
}
