import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';
import { prepareTurnRequest, drawInRange } from '../server/extensions.mjs';

test('prepareTurnRequest enforces range draws, conflict detection, auxiliary bypass, and replay determinism', () => {
  const baseProfile = {
    connection: 'c1',
    model: 'demo',
    context: 8192,
    reserve: 256,
    params: { temperature: 0.8 },
  };

  // Off / empty: untouched
  const off = prepareTurnRequest({ profile: baseProfile, engine: 'compatible', mode: 'send', activeExtensions: [] });
  assert.equal(off.profile.params.temperature, 0.8);
  assert.deepEqual(off.extensionEffects, []);

  // Auxiliary modes bypass
  const aux = prepareTurnRequest({
    profile: baseProfile,
    engine: 'compatible',
    mode: 'summary',
    activeExtensions: [{ id: 'random-temperature', scope: 'chat', config: { min: 0.6, max: 0.9, step: 0.05 } }],
  });
  assert.equal(aux.profile.params.temperature, 0.8);
  assert.deepEqual(aux.extensionEffects, []);

  // Deterministic draw + replay
  const drawn = prepareTurnRequest({
    profile: baseProfile,
    engine: 'compatible',
    mode: 'send',
    activeExtensions: [{ id: 'random-temperature', scope: 'branch', config: { min: 0.6, max: 0.9, step: 0.05 } }],
    rng: () => 0.5,
  });
  assert.equal(drawn.extensionEffects.length, 1);
  assert.equal(drawn.extensionEffects[0].value, drawn.profile.params.temperature);
  assert.equal(drawn.extensionEffects[0].replaced, 0.8);
  assert.ok(drawn.profile.params.temperature >= 0.6 && drawn.profile.params.temperature <= 0.9);
  assert.equal(baseProfile.params.temperature, 0.8, 'must not mutate input profile');

  // Replaying precomputed effects reuses the exact draw without re-rolling
  const replayed = prepareTurnRequest({
    profile: baseProfile,
    engine: 'compatible',
    mode: 'send',
    precomputedEffects: drawn.extensionEffects,
    rng: () => 0.99,
  });
  assert.equal(replayed.profile.params.temperature, drawn.profile.params.temperature);

  // Conflict detection when two extensions target the same parameter
  assert.throws(
    () =>
      prepareTurnRequest({
        profile: baseProfile,
        engine: 'compatible',
        mode: 'send',
        activeExtensions: [
          { id: 'random-temperature', scope: 'branch', config: { min: 0.5, max: 0.7, step: 0.05 } },
          { id: 'random-temperature', scope: 'chat', config: { min: 0.8, max: 1.0, step: 0.05 } },
        ],
      }),
    /Conflicting extensions for "temperature"/,
  );

  // drawInRange stays within [min, max]
  for (const r of [0, 0.25, 0.5, 0.75, 0.9999]) {
    const v = drawInRange(0.6, 0.9, 0.05, () => r);
    assert.ok(v >= 0.6 && v <= 0.9);
  }
});

test('Randomized temperature extension works on branch/chat turns, Pause, Inspect, and baseline-vs-random comparisons', async (t) => {
  const f = await fixture(t);

  // Default off: outgoing request has no extensionEffects
  const initialThread = f.thread();
  const extEntry = initialThread.extensions.find((e) => e.id === 'random-temperature');
  assert.ok(extEntry);
  assert.equal(extEntry.scope, 'off');
  assert.equal(extEntry.active, false);

  await f.send({ profile: { ...f.profile, params: { temperature: 0.7 } }, text: 'Baseline message' });
  await f.done();
  const baselineRun = f.thread().runs[0];
  assert.equal(baselineRun.settings.params.temperature, 0.7);
  assert.equal(baselineRun.settings.extensionEffects, undefined);

  // Validation rejects bad range
  await assert.rejects(
    f.act('chatExtension', {
      chat: f.chat,
      extensionId: 'random-temperature',
      scope: 'branch',
      config: { min: 1.2, max: 0.8, step: 0.05 },
    }),
    /min is less than max/,
  );

  // Enable on current branch
  await f.act('chatExtension', {
    chat: f.chat,
    extensionId: 'random-temperature',
    scope: 'branch',
    config: { min: 0.6, max: 0.9, step: 0.05 },
  });
  const activeThread = f.thread();
  assert.equal(activeThread.extensions[0].active, true);
  assert.equal(activeThread.extensions[0].scope, 'branch');

  // Inspect preview before sending shows upcoming draw range
  const preview = await f.act('inspect', {
    chat: f.chat,
    leaf: activeThread.chat.leaf,
    profile: { ...f.profile, params: { temperature: 0.7 } },
    text: 'Next turn',
  });
  assert.equal(preview.extensionEffects?.length, 1);
  assert.equal(preview.extensionEffects[0].value, null);
  assert.match(preview.extensionEffects[0].reason, /0\.6–0\.9/);

  // Send ordinary turn: draws temperature in [0.6, 0.9], persists in generation_settings & Inspect
  await f.send({ profile: { ...f.profile, params: { temperature: 0.7 } }, text: 'Randomized turn' });
  await f.done();
  const afterThread = f.thread();
  const latestRun = afterThread.runs[0];
  assert.ok(latestRun.settings.extensionEffects?.length === 1);
  const drawnTemp = latestRun.settings.extensionEffects[0].value;
  assert.ok(drawnTemp >= 0.6 && drawnTemp <= 0.9);
  assert.equal(latestRun.settings.params.temperature, drawnTemp);
  assert.equal(latestRun.settings.extensionEffects[0].replaced, 0.7);
  assert.equal(afterThread.extensions[0].lastEffect?.value, drawnTemp);

  const inspectedJob = await f.act('inspect', {
    chat: f.chat,
    leaf: afterThread.chat.leaf,
    job: latestRun.id,
  });
  assert.equal(inspectedJob.extensionEffects?.[0]?.value, drawnTemp);

  // Pause builtin-chat-extensions: skips draw cleanly
  await f.act('appPause', { id: 'builtin-chat-extensions', paused: true });
  await f.send({ profile: { ...f.profile, params: { temperature: 0.7 } }, text: 'Paused turn' });
  await f.done();
  const pausedRun = f.thread().runs[0];
  assert.equal(pausedRun.settings.params.temperature, 0.7);
  assert.equal(pausedRun.settings.extensionEffects, undefined);

  // Unpause & disable extension: previous reply records remain intact
  await f.act('appPause', { id: 'builtin-chat-extensions', paused: false });
  await f.act('chatExtension', {
    chat: f.chat,
    extensionId: 'random-temperature',
    scope: 'off',
    config: { min: 0.6, max: 0.9, step: 0.05 },
  });
  assert.equal(f.thread().runs.find((r) => r.id === latestRun.id)?.settings.extensionEffects?.[0]?.value, drawnTemp);

  // Baseline vs. Randomized temperature comparison across 2 rounds
  const beforeCompare = f.thread();
  const latestAssistant = [...beforeCompare.turns].reverse().find((turn) => turn.role === 'assistant' && turn.parent);
  await f.act('compare', {
    chat: f.chat,
    leaf: beforeCompare.chat.leaf,
    contextId: beforeCompare.chat.contextId,
    turn: latestAssistant.id,
    repeats: 2,
    profiles: [
      {
        ...f.profile,
        params: { temperature: 0.7 },
        variant: 'baseline',
        label: 'Baseline',
      },
      {
        ...f.profile,
        params: { temperature: 0.7 },
        variant: 'rand-temp',
        label: 'Random temp',
        extension: { id: 'random-temperature', config: { min: 0.5, max: 1.1, step: 0.05 } },
      },
    ],
  });
  await f.done();
  const compThread = f.thread();
  const comp = compThread.comparison;
  assert.ok(comp);
  const baseCands = comp.candidates.filter((c) => c.variant === 'baseline');
  const randCands = comp.candidates.filter((c) => c.variant === 'rand-temp');
  assert.equal(baseCands.length, 2);
  assert.equal(randCands.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.equal(baseCands[i].seed, randCands[i].seed, 'round variants share seed');
    assert.equal(baseCands[i].extensionEffects, undefined);
    assert.equal(randCands[i].extensionEffects?.length, 1);
    const drawnVal = randCands[i].extensionEffects[0].value;
    assert.ok(drawnVal >= 0.5 && drawnVal <= 1.1);
    const run = compThread.runs.find((r) => r.id === randCands[i].job);
    assert.equal(run?.settings?.params?.temperature, drawnVal);
    assert.equal(run?.settings?.extensionEffects?.[0]?.value, drawnVal);
    const inspectedComp = await f.act('inspect', {
      chat: f.chat,
      leaf: compThread.chat.leaf,
      job: randCands[i].job,
    });
    assert.equal(inspectedComp.extensionEffects?.[0]?.value, drawnVal);
  }
});

test('prepareTurnRequest honors paused=true even when precomputedEffects are present', () => {
  const base = { model: 'm', params: { temperature: 0.7 } };
  const out = prepareTurnRequest({
    profile: base,
    engine: 'compatible',
    supported: ['temperature'],
    mode: 'send',
    paused: true,
    precomputedEffects: [{ id: 'random-temperature', name: 'Randomized temperature', field: 'temperature', value: 0.9 }],
  });
  assert.deepEqual(out.extensionEffects, []);
  assert.equal(out.profile.params.temperature, 0.7);
});

test('dialogue-example extension injects one approved dialogue example into a single comparison variant, Inspect, and budget check', async (t) => {
  const f = await fixture(t);

  // Catalog includes dialogue-example and rejects branch/chat scope
  const entry = f.thread().extensions.find((e) => e.id === 'dialogue-example');
  assert.ok(entry);
  await assert.rejects(
    f.act('chatExtension', {
      chat: f.chat,
      extensionId: 'dialogue-example',
      scope: 'chat',
      config: { user: 'Hi', assistant: 'Hello there.' },
    }),
    /comparison variants only/,
  );

  // Validation rejects empty example
  assert.throws(
    () =>
      prepareTurnRequest({
        profile: { model: 'm', params: {} },
        engine: 'compatible',
        mode: 'compare',
        activeExtensions: [{ id: 'dialogue-example', scope: 'compare', config: { user: '  ', assistant: '' } }],
      }),
    /at least a user line or character reply/,
  );

  // Send one baseline turn so we can compare on latestAssistant
  await f.send({ profile: f.profile, text: 'Tell me about the lantern.' });
  await f.done();
  const before = f.thread();
  const latestAssistant = [...before.turns].reverse().find((turn) => turn.role === 'assistant' && turn.parent);
  assert.ok(latestAssistant);

  await f.act('compare', {
    chat: f.chat,
    leaf: before.chat.leaf,
    contextId: before.chat.contextId,
    turn: latestAssistant.id,
    repeats: 1,
    profiles: [
      {
        ...f.profile,
        variant: 'ext-dialogue-baseline',
        label: 'Baseline',
      },
      {
        ...f.profile,
        variant: 'ext-dialogue-example',
        label: 'With dialogue example',
        extension: {
          id: 'dialogue-example',
          config: {
            user: 'What glows in the dark?',
            assistant: 'Only the brass lantern by the window, {{user}}.',
          },
        },
      },
    ],
  });
  await f.done();

  const after = f.thread();
  const baseCand = after.comparison.candidates.find((c) => c.variant === 'ext-dialogue-baseline');
  const exCand = after.comparison.candidates.find((c) => c.variant === 'ext-dialogue-example');
  assert.ok(baseCand && exCand);
  assert.equal(baseCand.extensionEffects, undefined);
  assert.equal(exCand.extensionEffects?.length, 1);
  assert.equal(exCand.extensionEffects[0].field, 'dialogueExample');

  const baseInspect = await f.act('inspect', {
    chat: f.chat,
    leaf: after.chat.leaf,
    job: baseCand.job,
  });
  const exInspect = await f.act('inspect', {
    chat: f.chat,
    leaf: after.chat.leaf,
    job: exCand.job,
  });

  const baseParts = baseInspect.messages[0].parts.map((p) => p.source);
  const exParts = exInspect.messages[0].parts;
  assert.equal(baseParts.includes('Extension example dialogue'), false);
  const exPart = exParts.find((p) => p.source === 'Extension example dialogue');
  assert.ok(exPart, 'comparison variant should include Extension example dialogue part');
  assert.match(exPart.text, /What glows in the dark\?/);
  assert.match(exPart.text, /brass lantern by the window/);
  assert.ok(exInspect.input > baseInspect.input, 'input token count should reflect dialogue example');
  assert.equal(exInspect.extensionEffects?.[0]?.field, 'dialogueExample');
});
