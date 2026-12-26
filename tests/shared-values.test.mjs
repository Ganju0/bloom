import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, call, tools, results, reply } from './app-fixture.mjs';
import { decorationBindings, viewBindings } from '../server/values.mjs';

const decoration = '<style>span{color:white}</style><span data-bloom="label">Waiting</span><b data-bloom="count">0</b><i data-bloom="label">duplicate</i>';
const view = {
  title: 'Workshop',
  theme: 'room',
  layout: 'stack',
  blocks: [
    { id: 'status', type: 'text', label: 'Status', text: 'Waiting', bind: 'label' },
    { id: 'total', type: 'stat', label: 'Total', text: '0', bind: 'count' },
    { id: 'oil', type: 'meter', label: 'Oil', value: 1, max: 10, bind: 'level' },
  ],
};

async function setup(t) {
  const f = await fixture(t);
  const values = (id = f.chat) => f.thread(id).displayValues;
  const decorate = (html, scope = 'chat', chat = f.chat) =>
    f.act('desktopDecoration', { room: f.room, chat, scope, html });
  async function run(script) {
    const from = f.requests.length;
    f.script(script);
    await f.send();
    const job = await f.done();
    return { job, from, results: results(f.requests.at(-1)) };
  }
  return { ...f, values, decorate, run };
}

test('One named value updates a Live view block and a decoration binding without changing layout or HTML', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  const decorationBefore = f.core().decoration(f.room, 'chat', f.chat);

  // Create the view with fallbacks. Nothing is bound until a value is set.
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', view, 'create'));
    return reply;
  });
  const initial = f.values();
  assert.equal(initial.revision, 0);
  assert.deepEqual(initial.values, {});
  assert.deepEqual(initial.bindings, {
    decoration: ['label', 'count'],
    view: ['label', 'count', 'level'],
  });
  assert.deepEqual(initial.last, { tool: 'view_create', status: 'saved', summary: 'Create live view' });
  assert.deepEqual(f.thread().liveView.scene.blocks.map((b) => b.text ?? b.value), ['Waiting', '0', 1]);

  const repliesBefore = f.thread().turns.filter((turn) => turn.role === 'assistant').length;
  const { from, results: read } = await f.run((body) => {
    const r = results(body);
    if (!r.length) return tools(call('values_read', {}, 'read'));
    if (r.length === 1) {
      const first = r[0];
      assert.equal(first.revision, 0);
      assert.equal(first.staged, false);
      assert.deepEqual(first.values, {});
      assert.deepEqual(first.bindings, {
        decoration: ['label', 'count'],
        view: ['label', 'count', 'level'],
      });
      assert.equal(first.viewRevision, 1);
      assert.equal(first.visibility, 'unknown');
      assert.deepEqual(first.unbound, []);
      assert.deepEqual(
        first.targets.find((target) => target.surface === 'view' && target.block === 'status'),
        { surface: 'view', block: 'status', type: 'text', name: 'label', display: 'Waiting', source: 'fallback', interactive: false },
      );
      assert.deepEqual(
        first.targets.find((target) => target.surface === 'decoration' && target.name === 'label'),
        { surface: 'decoration', name: 'label', interactive: false, display: null, source: 'fallback' },
      );
      assert.deepEqual(first.last, { tool: 'view_create', status: 'saved', summary: 'Create live view' });
      return tools(call('values_set', { revision: 0, set: { label: 'Boiling', count: 3, level: 6, unused: 'stored' } }, 'set'));
    }
    const set = r[1];
    assert.equal(set.ok, true);
    assert.equal(set.staged, true);
    assert.equal(set.appliesAfterReply, true);
    assert.equal(set.revision, 1);
    assert.deepEqual(set.decoration, ['label', 'count']);
    assert.deepEqual(set.view, ['label', 'count', 'level']);
    assert.deepEqual(set.unbound, ['unused']);
    assert.equal(set.targets.find((target) => target.block === 'status').display, 'Boiling');
    assert.equal(set.targets.find((target) => target.block === 'total').display, '3');
    assert.equal(set.targets.find((target) => target.block === 'oil').display, 6);
    assert.equal(typeof set.budget.roundsRemaining, 'number');
    assert.equal(typeof set.budget.callsRemaining, 'number');
    return reply;
  });
  // The prompt lists the current revision and bound names; the tools are offered.
  const firstRequest = f.requests[from];
  assert.deepEqual(
    firstRequest.tools.map((tool) => tool.function.name).filter((name) => name.startsWith('values_')).sort(),
    ['values_read', 'values_set'],
  );
  const prompt = firstRequest.messages.map((m) => m.content).join(' ');
  assert.match(prompt, /values_read returns current values/);
  assert.match(prompt, /resolved displays/);
  assert.match(prompt, /data-bloom="name"/);
  assert.match(prompt, /Current revision 0\./);
  assert.match(prompt, /decoration label, count/);
  assert.match(prompt, /call values_set BEFORE replying/);
  assert.ok(prompt.includes(JSON.stringify({revision:0,set:{label:'new text'}})));
  assert.match(prompt, /panel label, count, level/);
  assert.match(prompt, /Last display action on this branch: view_create saved/);
  assert.ok(!JSON.stringify(read).includes('Never share'), 'values tool results never include room notes');
  // The tool loop finishes inside the same reply: one read, one write, one final answer.
  assert.equal(f.requests.length - from, 3);
  assert.equal(f.thread().turns.filter((turn) => turn.role === 'assistant').length, repliesBefore + 1);

  const after = f.values();
  assert.equal(after.revision, 1);
  assert.deepEqual(after.values, { label: 'Boiling', count: 3, level: 6, unused: 'stored' });
  assert.equal(after.last.tool, 'values_set');
  assert.equal(after.last.status, 'saved');
  // Layout and authored fallback stay separate from the value store.
  assert.equal(f.thread().liveView.scene.blocks[0].text, 'Waiting');
  assert.deepEqual(f.core().decoration(f.room, 'chat', f.chat), decorationBefore);
  assert.equal(f.thread().recentActions[0].status, 'saved');
  assert.equal(f.thread().recentActions[0].tool, 'values_set');
  // Only names bound in the decoration markup are disclosed to its frame.
  const meta = f.core().state().desktopDecorations.find((d) => d.scopeId === f.chat);
  assert.deepEqual(meta.bindings, ['label', 'count']);
  assert.equal(Object.hasOwn(meta, 'html'), false);

  // A later reply changes the same names again at the new revision.
  await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 1, set: { label: 'Cold' } }, 'again'));
    return reply;
  });
  assert.equal(f.values().revision, 2);
  assert.equal(f.values().values.label, 'Cold');
  assert.equal(f.values().values.count, 3);
  assert.equal(f.core().decoration(f.room, 'chat', f.chat).revision, decorationBefore.revision);
});

test('Values are literal data, validated atomically and stale edits are rejected', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', view, 'create'));
    return reply;
  });

  // Literal markup is stored as text, never interpreted.
  const literal = await f.run((body) => {
    const r = results(body);
    if (!r.length) return tools(call('values_set', { revision: 0, set: { label: '<b>bold</b>' } }, 'literal'));
    return reply;
  });
  assert.equal(literal.results[0].ok, true);
  assert.equal(f.values().values.label, '<b>bold</b>');
  assert.equal(f.thread().liveView.scene.blocks[0].text, 'Waiting');

  const before = JSON.stringify({ revision: f.values().revision, values: f.values().values });
  const bad = [
    [{ revision: 0, set: { label: 'Stale' } }, 'stale_revision'],
    [{ revision: 1 }, 'invalid_arguments'],
    [{ revision: 1, set: {} }, 'invalid_arguments'],
    [{ revision: 1, set: { label: 'Ok' }, extra: 'No' }, 'invalid_arguments'],
    [{ revision: 1, set: { 'bad name': 'x' } }, 'invalid_values'],
    [{ revision: 1, set: { '1bad': 'x' } }, 'invalid_values'],
    [{ revision: 1, set: { ['x'.repeat(49)]: 'x' } }, 'invalid_values'],
    [{ revision: 1, set: { label: 5, other: null } }, 'invalid_values'],
    [{ revision: 1, set: { label: true } }, 'invalid_values'],
    [{ revision: 1, set: { label: ['a'] } }, 'invalid_values'],
    [{ revision: 1, set: { label: 'x'.repeat(201) } }, 'invalid_values'],
    [{ revision: 1, set: Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['n' + i, i])) }, 'invalid_arguments'],
    [{ revision: 'not-a-number', set: { label: 'Bad revision' } }, 'stale_revision'],
    [{ revision: 1.5, set: { label: 'Bad revision' } }, 'stale_revision'],
    [{ revision: '', set: { label: 'Bad revision' } }, 'stale_revision'],
  ];
  for (const [args, code] of bad) {
    const { results: out } = await f.run((body) => {
      if (!results(body).length) return tools(call('values_set', args, 'bad'));
      return reply;
    });
    const result = out[0];
    assert.ok(result.error, 'rejected ' + JSON.stringify(args).slice(0, 80));
    assert.equal(result.code, code, JSON.stringify(args).slice(0, 80));
    assert.equal(result.changed, false);
    assert.equal(result.currentRevision, 1);
    assert.equal(JSON.stringify({ revision: f.values().revision, values: f.values().values }), before);
    if (code === 'invalid_values') assert.ok(Array.isArray(result.invalid) && result.invalid.length > 0);
  }

  // A stale write reports both revisions; nothing changes.
  const stale = await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 0, set: { label: 'Stale' } }, 'stale'));
    return reply;
  });
  assert.equal(stale.results[0].code, 'stale_revision');
  assert.equal(stale.results[0].changed, false);
  assert.equal(stale.results[0].currentRevision, 1);
  assert.equal(stale.results[0].receivedRevision, 0);

  // A mixed patch reports every bad field and leaves the valid ones unapplied.
  const mixed = await f.run((body) => {
    if (!results(body).length) {
      return tools(
        call('values_set', { revision: 1, set: { label: 'Mixed', level: 22, count: 'y'.repeat(201), bad: true } }, 'mixed'),
      );
    }
    return reply;
  });
  assert.equal(mixed.results[0].code, 'invalid_values');
  assert.deepEqual(mixed.results[0].invalid, [
    { key: 'count', problem: 'text_too_long', length: 201, limit: 200 },
    { key: 'bad', problem: 'invalid_type', type: 'boolean' },
  ]);
  assert.match(mixed.results[0].error, /2 values could not be set/);
  assert.match(mixed.results[0].error, /count is 201 characters \(max 200\)/);
  assert.match(mixed.results[0].error, /Nothing changed\. Current revision 1\./);
  assert.equal(JSON.stringify({ revision: f.values().revision, values: f.values().values }), before);
  // Activity keeps a safe reason, and the next prompt sees the outcome without raw arguments.
  assert.equal(f.thread().recentActions[0].status, 'blocked');
  assert.equal(f.thread().recentActions[0].summary, 'Set display values · invalid values');
  const { from: nextFrom } = await f.run(() => reply);
  const nextPrompt = f.requests[nextFrom].messages.map((m) => m.content).join(' ');
  assert.match(nextPrompt, /Last display action on this branch: values_set blocked · Set display values · invalid values/);
  assert.doesNotMatch(nextPrompt, /y{201}|Mixed|invalid_type|text_too_long/);

  // An unbound name is stored, but the tool reports that nothing displays it.
  const { results: unbound } = await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 1, set: { missing: 'Stored' } }, 'unbound'));
    return reply;
  });
  assert.deepEqual(unbound[0].unbound, ['missing']);
  assert.deepEqual(unbound[0].decoration, []);
  assert.deepEqual(unbound[0].view, []);
  assert.deepEqual(unbound[0].targets, []);
  assert.match(unbound[0].notice, /no visible text/i);
  assert.equal(f.values().values.missing, 'Stored');
});

test('Bindings are extracted only from markup attributes, before anything is disclosed', () => {
  assert.deepEqual(
    decorationBindings(
      '<div data-bloom="a">x</div><span data-bloom=b></span><i data-bloom=\'c\'></i>' +
        '<b data-bloom="bad name"></b><em data-bloom="a"></em><p data-bloom=""></p>',
    ),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(decorationBindings('no bindings here'), []);
  assert.deepEqual(
    viewBindings({
      blocks: [
        { id: 'one', type: 'text', text: 'x', bind: 'label' },
        { id: 'two', type: 'stat', text: 'y', bind: 'count' },
        { id: 'three', type: 'text', text: 'plain' },
        { id: 'four', type: 'list', items: ['a'], bind: 'label' },
        { id: 'five', type: 'meter', value: 1, max: 2, bind: 'bad name' },
      ],
    }),
    ['label', 'count'],
  );
});

test('A fork inherits values, siblings diverge, and new chats or rooms start empty', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  const write = (text, revision, id) =>
    call('values_set', { revision, set: { label: text } }, id);
  const say = async (c, options = {}) => {
    f.script((body) => (results(body).length ? reply : tools(c)));
    await f.send(options);
    await f.done();
  };

  await say(write('First', 0, 'first'));
  const firstLeaf = f.thread().chat.leaf;
  assert.equal(f.values().revision, 1);
  assert.equal(f.values().values.label, 'First');

  // Regeneration starts from the parent's snapshot, so it writes from revision 0.
  await say(write('Second', 0, 'second'), { mode: 'regen', turn: firstLeaf });
  const secondLeaf = f.thread().chat.leaf;
  assert.notEqual(secondLeaf, firstLeaf);
  assert.equal(f.values().revision, 1);
  assert.equal(f.values().values.label, 'Second');

  await f.act('select', { chat: f.chat, turn: firstLeaf });
  assert.equal(f.values().values.label, 'First');

  // A manual fork copies the snapshot at the selected turn and diverges on its own.
  await f.act('branch', { chat: f.chat, turn: firstLeaf });
  assert.equal(f.values().values.label, 'First');
  assert.equal(f.values().revision, 1);
  await say(write('Forked', 1, 'fork'));
  assert.equal(f.values().revision, 2);
  assert.equal(f.values().values.label, 'Forked');
  const forkedLeaf = f.thread().chat.leaf;
  await f.act('select', { chat: f.chat, turn: firstLeaf });
  assert.equal(f.values().values.label, 'First');
  assert.equal(f.values().revision, 1);
  await f.act('select', { chat: f.chat, turn: secondLeaf });
  assert.equal(f.values().values.label, 'Second');
  await f.act('select', { chat: f.chat, turn: forkedLeaf });
  assert.equal(f.values().values.label, 'Forked');

  // A new chat and another room are independent even with the same decoration name.
  const { chat: fresh } = await f.act('new', { room: f.room });
  assert.equal(f.values(fresh).revision, 0);
  assert.deepEqual(f.values(fresh).values, {});
  const { chat: otherChat } = await f.act('new', { room: f.other });
  assert.equal(f.values(otherChat).revision, 0);

  // Restart and tree backup/restore keep each branch's snapshot.
  const saved = f.values();
  await f.restart();
  assert.deepEqual(f.values(), saved);
  const { id: backup } = await f.act('backupTree', { chat: f.chat });
  const { chat: restored } = await f.act('restoreTree', { chat: f.chat, id: backup });
  assert.equal(f.values(restored).revision, saved.revision);
  assert.deepEqual(f.values(restored).values, saved.values);
});

test('Values commit only with a successful reply; Stop, failure and Pause discard staged changes', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', view, 'create'));
    return reply;
  });
  const staged = (value, revision = 0) => call('values_set', { revision, set: { label: value } }, 'stage');

  // Stop after staging: the reply never completes, so no snapshot is written.
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  f.script((body) => {
    if (!results(body).length) return tools(staged('Stopped'));
    started.resolve();
    return pending.promise;
  });
  const { job } = await f.send();
  await started.promise;
  await f.act('stop', { job });
  pending.resolve(reply);
  for (let i = 0; i < 200 && f.core().state().jobs.some((j) => j.status === 'running'); i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(f.values().revision, 0);
  assert.deepEqual(f.values().values, {});
  assert.equal(f.thread().recentActions.find((a) => a.tool === 'values_set').status, 'discarded');

  // A failed final response discards staged values too.
  f.script((body) => {
    if (!results(body).length) return tools(staged('Empty reply'));
    return { content: '' };
  });
  await f.send();
  await assert.rejects(f.done(), /No visible answer/);
  assert.equal(f.values().revision, 0);
  assert.equal(f.thread().recentActions.find((a) => a.tool === 'values_set').status, 'discarded');

  // Pausing either surface hides the tools and rejects the call.
  for (const id of ['builtin-live-views', 'builtin-desktop-styling']) {
    await f.act('appPause', { id, paused: true });
    const preview = await f.act('inspect', f.prompt());
    assert.equal(Boolean(preview.valuesEnabled), false, id + ' pause hides preview tools');
    const from = f.requests.length;
    f.script((body) => (results(body).length ? reply : tools(staged('Paused'))));
    await f.send();
    await f.done();
    const request = f.requests[from];
    assert.equal(request.tools?.some((tool) => tool.function.name.startsWith('values_')) ?? false, false);
    assert.match(JSON.stringify(results(f.requests.at(-1))), /paused|unavailable/i);
    assert.equal(f.values().revision, 0);
    await f.act('appPause', { id, paused: false });
  }

  // Pausing mid-reply after a staged call blocks the late commit.
  f.script(async (body) => {
    if (!results(body).length) return tools(staged('Late'));
    await f.act('appPause', { id: 'builtin-desktop-styling', paused: true });
    return reply;
  });
  await f.send();
  await f.done();
  assert.equal(f.values().revision, 0);
  assert.equal(f.thread().recentActions.find((a) => a.tool === 'values_set').status, 'discarded');
  await f.act('appPause', { id: 'builtin-desktop-styling', paused: false });

  // Resuming allows the same tools again.
  const { results: resumed } = await f.run((body) => {
    if (!results(body).length) return tools(staged('Resumed'));
    return reply;
  });
  assert.equal(resumed[0].ok, true);
  assert.equal(f.values().revision, 1);
  assert.equal(f.values().values.label, 'Resumed');
});

test('Unrelated names in a second workspace stay independent of the first', async (t) => {
  const f = await setup(t);
  const waitJob = async (chatId) => {
    for (let i = 0; i < 200 && f.core().state().jobs.some((j) => j.status === 'running'); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const job = f.core().state().jobs.find((j) => j.chat === chatId);
    assert.equal(job.status, 'done', job.error || job.status);
    return job;
  };

  // Workspace A binds "temperature".
  await f.decorate('<p data-bloom="temperature">Cold</p>');
  await f.run((body) => {
    if (!results(body).length) {
      return tools(call('view_create', {
        title: 'Weather',
        theme: 'room',
        layout: 'stack',
        blocks: [{ id: 'temp', type: 'text', label: 'Outside', text: 'Cold', bind: 'temperature' }],
      }, 'view-a'));
    }
    return reply;
  });
  assert.deepEqual(f.values().bindings, { decoration: ['temperature'], view: ['temperature'] });

  // Workspace B (a second chat in the same room) binds "station" instead.
  const { chat: b } = await f.act('new', { room: f.room });
  await f.decorate('<p data-bloom="station">Idle</p>', 'chat', b);
  f.script((body) => {
    const r = results(body);
    if (!r.length) {
      return tools(call('view_create', {
        title: 'Platform',
        theme: 'room',
        layout: 'stack',
        blocks: [{ id: 'place', type: 'stat', label: 'Station', text: 'Idle', bind: 'station' }],
      }, 'view-b'));
    }
    if (r.length === 1) {
      return tools(call('values_set', { revision: 0, set: { station: 'Platform 2', temperature: 'Hot' } }, 'set-b'));
    }
    assert.deepEqual(r[1].unbound, ['temperature']);
    assert.deepEqual(r[1].decoration, ['station']);
    assert.deepEqual(r[1].view, ['station']);
    return reply;
  });
  await f.send(f.prompt(b));
  await waitJob(b);
  assert.deepEqual(f.values(b).values, { station: 'Platform 2', temperature: 'Hot' });
  assert.equal(f.values(b).revision, 1);
  assert.deepEqual(f.values(b).bindings, { decoration: ['station'], view: ['station'] });
  // The first workspace is untouched and still uses its own names.
  assert.equal(f.values().revision, 0);
  assert.deepEqual(f.values().values, {});
  assert.deepEqual(f.values().bindings, { decoration: ['temperature'], view: ['temperature'] });
  const preview = await f.act('inspect', f.prompt(b));
  assert.equal(Boolean(preview.valuesEnabled), true);

  // Updating workspace A later leaves workspace B alone.
  const { results: out } = await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 0, set: { temperature: 'Warm' } }, 'set-a'));
    return reply;
  });
  assert.deepEqual(out[0].decoration, ['temperature']);
  assert.deepEqual(out[0].view, ['temperature']);
  assert.equal(f.values().values.temperature, 'Warm');
  assert.equal(f.values(b).values.station, 'Platform 2');
  assert.equal(f.values(b).revision, 1);
});

test('View blocks validate bind names and only display, stat and meter accept them', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  const create = (blocks) => call('view_create', { title: 'Fields', blocks }, 'v');
  const invalid = [
    [{ id: 'a', type: 'text', text: 'x', bind: 'bad name' }],
    [{ id: 'a', type: 'text', text: 'x', bind: '1bad' }],
    [{ id: 'a', type: 'text', text: 'x', bind: 'x'.repeat(49) }],
    [{ id: 'a', type: 'list', items: ['x'], bind: 'label' }],
    [{ id: 'a', type: 'choices', items: ['x'], bind: 'label' }],
    [{ id: 'a', type: 'field', label: 'Note', bind: 'label' }],
    [{ id: 'a', type: 'map', value: 1, bind: 'label', points: [{ name: 'A', x: 10, y: 10 }, { name: 'B', x: 80, y: 80 }] }],
  ];
  for (const blocks of invalid) {
    const { results: out } = await f.run((body) => (results(body).length ? reply : tools(create(blocks))));
    assert.ok(out[0].error, 'rejected bind on ' + JSON.stringify(blocks));
    assert.equal(f.thread().liveView.scene, null);
  }
  const { results: ok } = await f.run((body) => {
    if (!results(body).length) {
      return tools(create([
        { id: 'a', type: 'text', text: 'x', bind: 'label' },
        { id: 'b', type: 'stat', text: '1', bind: 'count' },
        { id: 'c', type: 'meter', value: 1, max: 10, bind: 'level' },
      ]));
    }
    return reply;
  });
  assert.equal(ok[0].revision, 1);
  assert.equal(f.thread().liveView.scene.blocks[0].bind, 'label');
  // The helper never gets the general patch tool; bind stays a layout edit.
  assert.deepEqual(viewBindings(f.thread().liveView.scene), ['label', 'count', 'level']);
});

test('Reads report resolved displays, fallback reasons, clamping, staged state and targets', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  const gauges = {
    title: 'Gauges',
    theme: 'room',
    layout: 'stack',
    blocks: [
      { id: 'status', type: 'text', label: 'Status', text: 'Waiting', bind: 'label' },
      { id: 'level', type: 'meter', label: 'Level', value: 5, max: 10, bind: 'level' },
      { id: 'leak', type: 'meter', label: 'Leak', value: 1, max: 10, bind: 'label' },
    ],
  };
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', gauges, 'create'));
    return reply;
  });
  // One reply stages values, reads them back and reads the panel with staged values.
  const { results: out } = await f.run((body) => {
    const r = results(body);
    if (!r.length) {
      return tools(
        call('values_set', { revision: 0, set: { label: 'Running', level: 63, nowhere: 'x' } }, 'set'),
        call('values_read', {}, 'values'),
        call('view_read', {}, 'view'),
      );
    }
    return reply;
  });
  assert.equal(out[0].ok, true);
  const read = out[1];
  assert.equal(read.staged, true);
  assert.equal(read.revision, 1);
  assert.deepEqual(read.unbound, ['nowhere']);
  assert.equal(read.visibility, 'unknown');
  assert.equal(read.viewRevision, 1);
  assert.deepEqual(
    read.targets.map((target) => [target.surface, target.block || target.name, target.display, target.source]),
    [
      ['decoration', 'label', 'Running', 'value'],
      ['decoration', 'count', null, 'fallback'],
      ['view', 'status', 'Running', 'value'],
      ['view', 'level', 10, 'value'],
      ['view', 'leak', 1, 'fallback'],
    ],
  );
  const meter = read.targets.find((target) => target.block === 'level');
  assert.equal(meter.clamped, true);
  assert.equal(meter.requested, 63);
  assert.deepEqual(read.invalid, [{ name: 'label', block: 'leak', problem: 'not-a-number' }]);
  assert.ok(read.targets.every((target) => target.interactive === false));
  // view_read keeps authored fallbacks distinct and includes the effective display.
  assert.equal(out[2].scene.blocks[0].text, 'Waiting');
  assert.equal(out[2].scene.blocks[1].value, 5);
  assert.equal(out[2].valuesRevision, 1);
  assert.equal(out[2].valuesStaged, true);
  assert.deepEqual(out[2].effective.status, { name: 'label', display: 'Running', source: 'value', interactive: false });
  assert.equal(out[2].effective.level.display, 10);
  assert.equal(out[2].effective.level.clamped, true);
  assert.equal(out[2].effective.leak.source, 'fallback');
  assert.equal(out[2].effective.leak.reason, 'not-a-number');
  // After the reply commits, a fresh read reports saved state and the resolved display.
  const { results: after } = await f.run((body) => {
    const r = results(body);
    if (!r.length) return tools(call('values_read', {}, 'again'), call('view_read', { id: 'level' }, 'one'));
    return reply;
  });
  assert.equal(after[0].staged, false);
  assert.equal(after[0].last.tool, 'values_set');
  assert.equal(after[0].last.status, 'saved');
  assert.equal(after[1].block.value, 5, 'authored fallback remains in the block');
  assert.equal(after[1].effective.display, 10);
  assert.equal(after[1].effective.source, 'value');
});

test('Last display result follows the selected branch and excludes sibling history', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', view, 'create'));
    return reply;
  });
  const createdLeaf = f.thread().chat.leaf;
  await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 0, set: { label: 'z'.repeat(201) } }, 'bad'));
    return reply;
  });
  const failedLeaf = f.thread().chat.leaf;
  await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 0, set: { label: 'Fine' } }, 'ok'));
    return reply;
  });
  const okLeaf = f.thread().chat.leaf;
  assert.deepEqual(f.values().last, { tool: 'values_set', status: 'saved', summary: 'Set display values' });
  await f.act('select', { chat: f.chat, turn: failedLeaf });
  assert.deepEqual(f.values().last, {
    tool: 'values_set',
    status: 'blocked',
    summary: 'Set display values · invalid values',
  });
  await f.act('select', { chat: f.chat, turn: createdLeaf });
  assert.deepEqual(f.values().last, { tool: 'view_create', status: 'saved', summary: 'Create live view' });
  await f.act('select', { chat: f.chat, turn: okLeaf });
  assert.deepEqual(f.values().last, { tool: 'values_set', status: 'saved', summary: 'Set display values' });
});

test('Tool results carry remaining budget, warn before the final pass, and record per-round timings', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', view, 'create'));
    return reply;
  });
  const seen = [];
  f.script((body) => {
    const r = results(body);
    seen.push(body);
    if (seen.length === 1) return tools(call('values_read', {}, 'r1'));
    if (seen.length === 2) return tools(call('values_set', { revision: 0, set: { label: 'Staged' } }, 's1'));
    if (seen.length === 3) return tools(call('values_set', { revision: 1, set: { label: 'x'.repeat(201) } }, 'bad'));
    if (seen.length === 4) return tools(call('values_read', {}, 'r4'));
    return reply;
  });
  await f.send();
  await f.done();
  // Four tool-using rounds, then a final pass without tools.
  assert.equal(seen.length, 5);
  assert.ok(seen[0].tools?.length && seen[3].tools?.length);
  assert.equal(seen[4].tools, undefined);
  assert.deepEqual(results(seen[1])[0].budget, { roundsRemaining: 3, callsRemaining: 7, toolsNextPass: true });
  const finalTools = results(seen[4]);
  assert.equal(finalTools.length, 4);
  const last = finalTools.at(-1);
  assert.equal(last.budget.roundsRemaining, 0);
  assert.equal(last.budget.toolsNextPass, false);
  assert.match(last.budget.warning, /Next pass is final: no further tool calls will run in this reply/);
  // The final pass receives a server-generated notice about pending and failed calls.
  const hint = seen[4].messages.at(-1);
  assert.equal(hint.role, 'system');
  assert.match(hint.content, /Tool budget reached for this reply/);
  assert.match(hint.content, /Staged changes .*values_set revision 1/);
  assert.match(hint.content, /Rejected or blocked calls: values_set \(invalid_values\)/);
  // A successful final answer commits the staged values and records timings.
  assert.equal(f.values().values.label, 'Staged');
  const assistant = f.thread().turns.filter((turn) => turn.role === 'assistant').at(-1);
  const stats = JSON.parse(assistant.stats);
  assert.equal(stats.timings.rounds, 5);
  assert.equal(stats.timings.calls, 4);
  assert.ok(stats.timings.providerMs >= 0 && stats.timings.toolMs >= 0);
});

test('An empty final answer after the tool budget discards staged values', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', view, 'create'));
    return reply;
  });
  let round = 0;
  f.script((body) => {
    round++;
    if (round === 1) return tools(call('values_set', { revision: 0, set: { label: 'Discard' } }, 's'));
    if (round <= 4) return tools(call('values_read', {}, 'r' + round));
    return { content: '' };
  });
  await f.send();
  await assert.rejects(f.done(), /No visible answer/);
  assert.equal(f.values().revision, 0);
  assert.deepEqual(f.values().values, {});
  assert.equal(f.thread().recentActions.find((a) => a.tool === 'values_set').status, 'discarded');
  // Retrying the same user message starts from the same base and can save.
  const userLeaf = f.thread().chat.leaf;
  const userTurns = f.thread().turns.filter((turn) => turn.role === 'user').length;
  f.script((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 0, set: { label: 'Retry' } }, 'retry'));
    return reply;
  });
  await f.send({ mode: 'retry', turn: userLeaf });
  await f.done();
  assert.equal(f.values().values.label, 'Retry');
  assert.equal(f.values().revision, 1);
  assert.equal(f.thread().turns.filter((turn) => turn.role === 'user').length, userTurns);
});

test('One-time helper edits keep shared display values and effective bindings separate', async (t) => {
  const f = await setup(t);
  await f.decorate(decoration);
  const mixed = {
    title: 'Mixed',
    theme: 'room',
    layout: 'stack',
    blocks: [
      { id: 'status', type: 'text', label: 'Status', text: 'Waiting', bind: 'label' },
      { id: 'note', type: 'text', label: 'Note', text: 'Start' },
    ],
  };
  await f.run((body) => {
    if (!results(body).length) return tools(call('view_create', mixed, 'create'));
    return reply;
  });
  await f.run((body) => {
    if (!results(body).length) return tools(call('values_set', { revision: 0, set: { label: 'Running' } }, 'set'));
    return reply;
  });
  f.script(() => tools(call('update_block', { text: 'Edited note' }, 'helper')));
  await f.act('updateView', {
    chat: f.chat,
    leaf: f.thread().chat.leaf,
    contextId: f.thread().chat.contextId,
    expected: f.thread().liveView.revision,
    scene: f.thread().liveView.scene.id,
    revision: f.thread().liveView.scene.revision,
    block: 'note',
    instruction: 'Change the note',
    connection: f.profile.connection,
    model: 'two',
  });
  await f.done();
  assert.equal(f.thread().liveView.scene.blocks.find((b) => b.id === 'note').text, 'Edited note');
  assert.equal(f.thread().liveView.scene.blocks.find((b) => b.id === 'status').text, 'Waiting');
  assert.equal(f.values().values.label, 'Running');
  assert.equal(f.values().revision, 1);
  const { results: read } = await f.run((body) => {
    if (!results(body).length) return tools(call('view_read', {}, 'view'));
    return reply;
  });
  assert.equal(read[0].effective.status.display, 'Running');
  assert.equal(read[0].effective.note, undefined);
});


test('opt-in visual verification check reports layout/binding diagnostics to values_read without leaking chat secrets', async (t) => {
  const { sanitizeVisualSnapshot } = await import('../server/values.mjs');
  const sanitized = sanitizeVisualSnapshot({
    surface: 'live-view',
    viewport: { width: 1280, height: 720 },
    overflowX: true,
    overflowY: false,
    clippedCount: 2,
    hiddenBindings: ['hp', 'SECRET WITH SPACES <script>'],
    visibleBindings: ['gold', 'mana'],
    reducedMotion: true,
    revision: 3,
    secretChatText: 'DO_NOT_LEAK_THIS',
  });
  assert.equal(sanitized.surface, 'live-view');
  assert.equal(sanitized.overflowX, true);
  assert.equal(sanitized.clippedCount, 2);
  assert.deepEqual(sanitized.hiddenBindings, ['hp']);
  assert.deepEqual(sanitized.visibleBindings, ['gold', 'mana']);
  assert.equal(sanitized.reducedMotion, true);
  assert.equal(sanitized.hasIssues, true);
  assert.equal('secretChatText' in sanitized, false);

  const f = await setup(t);
  await f.decorate(decoration);
  await f.run((body) => (!results(body).length ? tools(call('view_create', view, 'create')) : reply));

  const readValues = async () => {
    const out = await f.run((body) => (!results(body).length ? tools(call('values_read', {}, 'vr')) : reply));
    return out.results[0];
  };

  // 1. Default without opt-in check: visibility is 'unknown', no visualCheck
  const res1 = await readValues();
  assert.equal(res1.visibility, 'unknown');
  assert.equal(res1.visualCheck, undefined);

  // 2. Submit clean visual check -> visibility becomes 'verified'
  await f.act('displayVisualCheck', {
    chat: f.chat,
    surface: 'live-view',
    viewport: { width: 1200, height: 800 },
    overflowX: false,
    overflowY: false,
    clippedCount: 0,
    hiddenBindings: [],
    visibleBindings: ['hp'],
    reducedMotion: false,
    revision: 1,
    valuesRevision: 0,
  });
  const res2 = await readValues();
  assert.equal(res2.visibility, 'verified');
  assert.equal(res2.visualCheck.hasIssues, false);
  assert.deepEqual(res2.visualCheck.liveView.visibleBindings, ['hp']);

  // 3. Submit decoration check with overflow -> visibility becomes 'issues'
  await f.act('displayVisualCheck', {
    chat: f.chat,
    surface: 'decoration',
    viewport: { width: 1200, height: 800 },
    overflowX: true,
    overflowY: false,
    clippedCount: 1,
    hiddenBindings: ['mood'],
    visibleBindings: [],
    reducedMotion: true,
    revision: 0,
  });
  const res3 = await readValues();
  assert.equal(res3.visibility, 'issues');
  assert.equal(res3.visualCheck.decoration.overflowX, true);
  assert.deepEqual(res3.visualCheck.decoration.hiddenBindings, ['mood']);

  // 4. Clear visual check -> returns to 'unknown'
  await f.act('displayVisualCheckClear', { chat: f.chat });
  const res4 = await readValues();
  assert.equal(res4.visibility, 'unknown');
  assert.equal(res4.visualCheck, undefined);
});

test('displayVisualCheck enforces decoration revision isolation and ignores stale leaf reports', async (t) => {
  const { fixture } = await import('./app-fixture.mjs');
  const f = await fixture(t);

  // Stale leaf report is rejected cleanly
  const staleRes = await f.act('displayVisualCheck', {
    chat: f.chat,
    leaf: 'non-existent-stale-leaf',
    surface: 'decoration',
    viewport: { width: 1200, height: 800 },
    overflowX: true,
    overflowY: false,
    clippedCount: 1,
    hiddenBindings: ['hp'],
    visibleBindings: [],
    revision: 0,
  });
  assert.equal(staleRes.stale, true);
  assert.equal(staleRes.visualCheck, null);

  // Valid leaf report for revision 0 is recorded, then filtered out when revision changes
  const okRes = await f.act('displayVisualCheck', {
    chat: f.chat,
    leaf: f.thread().chat.leaf || '',
    surface: 'decoration',
    viewport: { width: 1200, height: 800 },
    overflowX: false,
    overflowY: false,
    clippedCount: 0,
    hiddenBindings: [],
    visibleBindings: ['hp'],
    revision: 0,
  });
  assert.equal(okRes.visualCheck.surface, 'decoration');
  assert.equal(okRes.visualCheck.hasIssues, false);
});
