import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCore } from '../server/core.mjs';

function makeTempCore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-event-rules-'));
  const dbPath = path.join(dir, 'bloom.db');
  const core = createCore(dbPath, { directory: dir });
  return { dir, dbPath, core };
}

test('reactive event rules handle phrase_match (add_note), timer, and app_event with zero model calls and survive restart', async () => {
  const { dir, dbPath, core } = makeTempCore();
  try {
    const initial = core.state();
    const roomA = initial.rooms[0];
    assert.ok(roomA, 'default room should exist');

    // 1. Phrase match -> add_note with zero model calls
    const phraseRule = await core.action('eventRuleCreate', {
      room: roomA.id,
      name: 'Track promises',
      author: 'Journal helper',
      trigger: 'phrase_match',
      pattern: 'I promise',
      condition: { caseSensitive: false, minLength: 5 },
      effect: 'add_note',
      effectConfig: { title: 'Promises', body: 'Owner made a promise in chat.' },
      cooldownMs: 10000,
      callBudget: 5,
    });
    assert.equal(phraseRule.author, 'Journal helper');
    assert.match(phraseRule.disclosure.leavesBloom, /zero model calls/i);
    assert.match(phraseRule.disclosure.startsBy, /I promise/);
    assert.match(phraseRule.disclosure.canChange, /Promises/);

    const t0 = 1_700_000_000_000;
    const miss = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA.id,
      text: 'Just saying hello today.',
      now: t0,
    });
    assert.equal(miss.matched.length, 0);
    assert.equal(miss.modelCalls, 0);

    const hit = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA.id,
      text: 'I PROMISE to review the lantern notes tonight.',
      now: t0,
    });
    assert.equal(hit.matched.length, 1);
    assert.equal(hit.modelCalls, 0);
    assert.equal(hit.matched[0].output.effect, 'add_note');

    const notesAfter = core.state().notes.filter((n) => n.room === roomA.id && n.title === 'Promises');
    assert.equal(notesAfter.length, 1);
    assert.match(notesAfter[0].body, /Owner made a promise/);

    // Cooldown prevents immediate re-trigger
    const duringCooldown = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA.id,
      text: 'I promise again immediately.',
      now: t0 + 3000,
    });
    assert.equal(duringCooldown.matched.length, 0);
    assert.match(duringCooldown.skipped[0].reason, /Cooldown active/);

    // After cooldown expires, it fires again and appends to the note
    const afterCooldown = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA.id,
      text: 'I promise after cooldown.',
      now: t0 + 15000,
    });
    assert.equal(afterCooldown.matched.length, 1);

    // 2. Timer rule (one-shot dueAt)
    const timerRule = await core.action('eventRuleCreate', {
      room: roomA.id,
      name: 'Evening reminder',
      author: 'owner',
      trigger: 'timer',
      pattern: 'lantern-check',
      condition: { dueAt: t0 + 60000 },
      effect: 'queue_notice',
      effectConfig: { notice: 'Check the lantern room notes.' },
      maxReplies: 2,
      callBudget: 2,
    });

    const early = await core.action('eventRuleFire', {
      trigger: 'timer',
      room: roomA.id,
      now: t0 + 30000,
    });
    assert.equal(early.matched.length, 0);

    const due = await core.action('eventRuleFire', {
      trigger: 'timer',
      room: roomA.id,
      now: t0 + 60000,
    });
    assert.equal(due.matched.length, 1);
    assert.equal(due.modelCalls, 0);
    assert.equal(due.matched[0].output.notice, 'Check the lantern room notes.');

    // One-shot timer does not fire twice
    const afterDue = await core.action('eventRuleFire', {
      trigger: 'timer',
      room: roomA.id,
      now: t0 + 120000,
    });
    assert.equal(afterDue.matched.length, 0);

    // 3. App-defined event rule with payload condition
    await core.action('eventRuleCreate', {
      room: roomA.id,
      name: 'Low food alert',
      author: 'Campfire Game',
      trigger: 'app_event',
      pattern: 'supplies_changed',
      condition: { appName: 'campfire', key: 'food', equals: 0 },
      effect: 'queue_notice',
      effectConfig: { notice: 'The party ran out of food!' },
      maxReplies: 1,
      callBudget: 5,
    });

    const wrongPayload = await core.action('eventRuleFire', {
      trigger: 'app_event',
      room: roomA.id,
      appName: 'campfire',
      eventName: 'supplies_changed',
      payload: { food: 3 },
      now: t0 + 1000,
    });
    assert.equal(wrongPayload.matched.length, 0);

    const lowFood = await core.action('eventRuleFire', {
      trigger: 'app_event',
      room: roomA.id,
      appName: 'campfire',
      eventName: 'supplies_changed',
      payload: { food: 0 },
      now: t0 + 2000,
    });
    assert.equal(lowFood.matched.length, 1);
    assert.equal(lowFood.matched[0].output.notice, 'The party ran out of food!');

    // Reply limit reached blocks second notice
    const replyCap = await core.action('eventRuleFire', {
      trigger: 'app_event',
      room: roomA.id,
      appName: 'campfire',
      eventName: 'supplies_changed',
      payload: { food: 0 },
      now: t0 + 3000,
    });
    assert.equal(replyCap.matched.length, 0);
    assert.match(replyCap.skipped[0].reason, /Reply limit reached/);

    // Persistence across restart
    const reopened = createCore(dbPath, { directory: dir });
    const persisted = reopened.state().eventRules;
    assert.equal(persisted.length, 3);
    assert.ok(persisted.some((r) => r.id === timerRule.id && r.callsUsed === 1));
    assert.ok(reopened.state().eventRuleRuns.length >= 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reactive event rules enforce pause, call budget, reset, room isolation, and deletion', async () => {
  const { dir, core } = makeTempCore();
  try {
    const roomA = core.state().rooms[0].id;
    const rule = await core.action('eventRuleCreate', {
      room: roomA,
      name: 'Budgeted rule',
      author: 'owner',
      trigger: 'phrase_match',
      pattern: 'ping',
      effect: 'queue_notice',
      effectConfig: { notice: 'Pong!' },
      callBudget: 1,
      maxReplies: 5,
    });

    // Pause blocks execution
    await core.action('eventRulePause', { id: rule.id, paused: true });
    const pausedRes = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA,
      text: 'ping',
      now: 1000,
    });
    assert.equal(pausedRes.matched.length, 0);
    assert.match(pausedRes.skipped[0].reason, /paused/i);

    // Resume allows 1 execution
    await core.action('eventRulePause', { id: rule.id, paused: false });
    const otherRoom = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: 'some-other-room',
      text: 'ping',
      now: 2000,
    });
    assert.equal(otherRoom.matched.length, 0);

    const first = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA,
      text: 'ping',
      now: 3000,
    });
    assert.equal(first.matched.length, 1);

    // Budget exhausted blocks second execution
    const exhausted = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA,
      text: 'ping',
      now: 4000,
    });
    assert.equal(exhausted.matched.length, 0);
    assert.match(exhausted.skipped[0].reason, /Call budget exhausted/);

    // Reset budget re-arms rule
    await core.action('eventRuleResetBudget', { id: rule.id });
    const rearmed = await core.action('eventRuleFire', {
      trigger: 'phrase_match',
      room: roomA,
      text: 'ping',
      now: 5000,
    });
    assert.equal(rearmed.matched.length, 1);

    // Delete removes rule
    await core.action('eventRuleDelete', { id: rule.id });
    assert.equal(core.state().eventRules.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ordinary chat phrase_match creates one local note with zero extra inference and resists preview, edits, retry, Stop, and duplicate replay (F-03)', async (t) => {
  const { fixture, reply } = await import('./app-fixture.mjs');
  const f = await fixture(t);

  const rule = await f.act('eventRuleCreate', {
    room: f.room,
    name: 'Promise watcher',
    trigger: 'phrase_match',
    pattern: 'I promise',
    effect: 'add_note',
    effectConfig: { title: 'Promises', body: 'Check the harbor tonight' },
    callBudget: 5,
  });

  const promiseNotes = () => f.core().state().notes.filter((n) => n.room === f.room && n.title === 'Promises');
  const executedRuns = () => f.core().state().eventRuleRuns.filter((r) => r.ruleId === rule.id && r.status === 'executed');

  // 1. Preview (inspect) must NOT fire the rule
  await f.act('inspect', { ...f.prompt(), text: 'I promise to check the harbor.' });
  assert.equal(promiseNotes().length, 0, 'preview must not create a note');
  assert.equal(executedRuns().length, 0, 'preview must not record a rule run');

  // 2. Ordinary sent message creates exactly one local note with zero extra model calls
  f.script(() => reply);
  await f.send({ text: 'I promise to check the harbor tonight.' });
  await f.done();
  assert.equal(f.requests.length, 1, 'ordinary send must make only the 1 normal reply request (zero extra inference)');
  assert.equal(promiseNotes().length, 1, 'phrase_match must create one local note');
  assert.equal(promiseNotes()[0].body, 'Check the harbor tonight');
  assert.equal(executedRuns().length, 1);

  // Capture the committed user turn ID and verify duplicate eventId replay is ignored (including across restart)
  const sentUserTurn = f.thread().turns.find((turn) => turn.role === 'user');
  const dedupeId = `send:${f.chat}:${sentUserTurn.id}`;
  const dup1 = await f.act('eventRuleFire', {
    trigger: 'phrase_match',
    room: f.room,
    chat: f.chat,
    text: 'I promise to check the harbor tonight.',
    eventId: dedupeId,
  });
  assert.equal(dup1.matched.length, 0, 'duplicate eventId must not execute twice');
  assert.equal(promiseNotes()[0].body, 'Check the harbor tonight');

  // 3. Editing the sent message must NOT repeat the action
  await f.act('edit', { chat: f.chat, turn: sentUserTurn.id, text: 'I promise again to check the harbor.' });
  assert.equal(executedRuns().length, 1, 'editing a message must not repeat the rule');
  assert.equal(promiseNotes()[0].body, 'Check the harbor tonight');

  // 4. Regenerating the assistant reply must NOT repeat the action
  const assistantTurn = f.thread().turns.find((turn) => turn.role === 'assistant' && turn.parent === sentUserTurn.id);
  await f.act('generate', {
    chat: f.chat,
    mode: 'regen',
    turn: assistantTurn.id,
    leaf: f.thread().chat.leaf,
    contextId: f.thread().chat.contextId,
    profile: f.profile,
  });
  await f.done();
  assert.equal(executedRuns().length, 1, 'regen must not repeat the rule');

  // 5. Paused rule must NOT fire on a new matching message
  await f.act('eventRulePause', { id: rule.id, paused: true });
  await f.send({ text: 'I promise a second time while paused.' });
  await f.done();
  assert.equal(executedRuns().length, 1, 'paused rule must not fire on new message');
  await f.act('eventRulePause', { id: rule.id, paused: false });

  // 6. Stop during generation: message fires once on commit; Stop + retry must not fire a second time
  let releaseStream;
  f.script(
    () =>
      new Promise((resolve, reject) => {
        releaseStream = { resolve, reject };
      }),
  );
  const { job: stoppedJob } = await f.send({ text: 'I promise before pressing Stop.' });
  assert.equal(executedRuns().length, 2, 'committed send should fire once before provider responds');
  await f.act('stop', { chat: f.chat, job: stoppedJob });
  for (let i = 0; i < 100 && f.core().state().jobs.some((j) => j.status === 'running'); i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  f.script(() => reply);
  await f.act('generate', {
    chat: f.chat,
    mode: 'retry',
    leaf: f.thread().chat.leaf,
    contextId: f.thread().chat.contextId,
    profile: f.profile,
  });
  await f.done();
  assert.equal(executedRuns().length, 2, 'Stop + retry must not repeat the phrase rule');

  // 7. Duplicate eventId protection survives restart
  await f.restart();
  const dupAfterRestart = await f.act('eventRuleFire', {
    trigger: 'phrase_match',
    room: f.room,
    chat: f.chat,
    text: 'I promise to check the harbor tonight.',
    eventId: dedupeId,
  });
  assert.equal(dupAfterRestart.matched.length, 0, 'duplicate eventId must stay blocked after restart');

  // 8. One-shot timer fires once when due and never repeats on subsequent ticks
  const dueAt = Date.now() - 1000;
  const timerRule = await f.act('eventRuleCreate', {
    room: f.room,
    name: 'Harbor bell',
    trigger: 'timer',
    pattern: 'bell',
    condition: { dueAt },
    effect: 'queue_notice',
    effectConfig: { notice: 'Harbor bell rang' },
  });
  const tick1 = await f.act('eventRuleTick', { now: Date.now() });
  assert.equal(tick1.matched.filter((m) => m.ruleId === timerRule.id).length, 1);
  const tick2 = await f.act('eventRuleTick', { now: Date.now() + 5000 });
  assert.equal(tick2.matched.filter((m) => m.ruleId === timerRule.id).length, 0);
});

test('upgrade preserves old run receipts and makes event deduplication durable', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const { dir, dbPath, core } = makeTempCore();
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const room = core.state().rooms[0].id;
  const rule = await core.action('eventRuleCreate',{room,name:'Gate',trigger:'phrase_match',pattern:'open',
    effect:'queue_notice',effectConfig:{notice:'Hello'}});
  const event = {room,trigger:'phrase_match',text:'open'};
  await core.action('eventRuleFire',event);
  await core.close();
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA user_version=0; DROP INDEX event_rule_runs_dedupe; ALTER TABLE event_rule_runs DROP COLUMN event_id');
  db.close();
  const upgraded = createCore(dbPath,{directory:dir});
  t.after(()=>upgraded.close());
  assert.ok(upgraded.state().eventRuleRuns.some(r=>r.ruleId===rule.id && r.eventId===null));
  const replay = {...event,eventId:'after-upgrade'};
  assert.equal((await upgraded.action('eventRuleFire',replay)).matched.length,1);
  assert.equal((await upgraded.action('eventRuleFire',replay)).matched.length,0);
});

test('automatic timers wait one interval and only run their own scheduled event', async t => {
  const { core,dir } = makeTempCore();
  t.after(async()=>{await core.close();fs.rmSync(dir,{recursive:true,force:true});});
  const room=core.state().rooms[0].id;
  const create = name=>core.action('eventRuleCreate',{room,name,trigger:'timer',pattern:name,
    condition:{intervalMs:60000},effect:'queue_notice',effectConfig:{notice:name},callBudget:1});
  const timers=[await create('one'),await create('two')];
  const tick = now=>core.action('eventRuleTick',{now});
  const start=timers[1].createdAt;
  assert.equal((await tick(start)).matched.length,0);
  const {matched}=await tick(start+60000);
  assert.equal(matched.length,2);
  for (const m of matched) assert.ok(m.eventId.startsWith('timer:'+m.ruleId+':'));
  await tick(start+120000);
  assert.equal(core.state().eventRuleRuns.length,2);
});
