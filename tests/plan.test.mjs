import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCore } from '../server/core.mjs';
import { parsePlan, readPlan } from '../server/plan.mjs';
import { documentHTML } from '../plan-html.mjs';

test('Entire project plan renders with unique stable topics and no comments in printable HTML', () => {
  const sections = readPlan();
  assert.ok(sections.length >= 27);
  const html = documentHTML(sections);
  assert.equal(readFileSync(new URL('../public/project-plan.html', import.meta.url), 'utf8'), html);
  for (const section of sections) {
    assert.ok(html.includes('href="#' + section.id + '"'));
    assert.ok(html.includes('id="' + section.id + '"'));
  }
  assert.throws(() => parsePlan('## Group\n### Missing id'));
  const t = '\n### Topic\n<!-- demo | Planned | Source -->\nGoal\n\nToday • Status\n\nNext • Verify';
  assert.throws(() => parsePlan('## Group' + t + t));
  assert.ok(documentHTML([{ ...sections[0], goal: '<script>' }]).includes('&lt;script&gt;'));
});
test('Plan feedback survives restarts, stays out of chat and detects conflicting edits', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-test-'));
  const file = join(dir, 'bloom.db'),
    events = [];
  let db = createCore(file, { changed: (...args) => events.push(args) });
  t.after(async () => {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const write = (p) => db.action('plan-comment', p);
  const body = 'My private planning note';
  await assert.rejects(write({ operation: 'add', body, topic: 'bad-topic' }), /Unknown/);
  await assert.rejects(write({ operation: 'add', body: ' ', topic: 'phone' }), /Write/);
  const { id } = await write({ operation: 'add', topic: 'phone', body });
  assert.deepEqual(events, [['', 'plan']]);
  assert.ok(!JSON.stringify(db.state()).includes(body));
  for (const c of db.state().chats) assert.ok(!JSON.stringify(db.thread(c.id)).includes(body));
  await db.close();
  db = createCore(file);
  assert.equal(db.planComments()[0].body, body);
  await write({ operation: 'edit', id, revision: 1, body: 'New text' });
  await assert.rejects(write({ operation: 'delete', id, revision: 1 }), /changed/);
  await write({ operation: 'resolve', id, revision: 2, resolved: true });
  assert.equal(db.planComments()[0].resolved, 1);
  await write({ operation: 'resolve', id, revision: 3, resolved: false });
  assert.equal(db.planComments()[0].body, 'New text');
  await write({ operation: 'delete', id, revision: 4 });
  assert.equal(db.planComments().length, 0);
});
