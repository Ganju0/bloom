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
