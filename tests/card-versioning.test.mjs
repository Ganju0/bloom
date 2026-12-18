import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';
import { nextRevision } from '../server/character-edits.mjs';

test('nextRevision increments minor on same local day and major on a later day', () => {
  const day1Morning = new Date(2026, 11, 18, 9, 0, 0).getTime();
  const day1Evening = new Date(2026, 11, 18, 22, 30, 0).getTime();
  const day2Morning = new Date(2026, 11, 19, 8, 15, 0).getTime();
  const day2Night = new Date(2026, 11, 19, 23, 45, 0).getTime();

  assert.equal(nextRevision(null, null, day1Morning), '1.0');
  assert.equal(nextRevision('1.0', day1Morning, day1Evening), '1.1');
  assert.equal(nextRevision('1.1', day1Evening, day2Morning), '2.0');
  assert.equal(nextRevision('2.0', day2Morning, day2Night), '2.1');
});

test('card saves record automatic revisions, preserve creator character_version, and track sources separately', async (t) => {
  const core = createCore(':memory:');
  t.after(() => core.close());

  const day1 = new Date(2026, 11, 18, 10, 0, 0).getTime();
  const day1Later = new Date(2026, 11, 18, 14, 0, 0).getTime();
  const day2 = new Date(2026, 11, 19, 10, 0, 0).getTime();

  const { room } = await core.action('saveCard', {
    version: 3,
    fields: {
      name: 'Aria',
      description: 'Original imported card',
      character_version: 'v3-creator-2026',
    },
  });

  // Save 1 (import update on day 1 -> rev 1.0)
  await core.action('saveCard', {
    room,
    version: 3,
    source: 'import',
    at: day1,
    fields: {
      name: 'Aria',
      description: 'Updated via import',
      character_version: 'v3-creator-2026',
    },
  });

  // Save 2 (same-day user edit -> rev 1.1)
  await core.action('saveCard', {
    room,
    version: 3,
    at: day1Later,
    fields: {
      name: 'Aria',
      description: 'User refinement',
      character_version: 'v3-creator-2026',
    },
  });

  // Save 3 (next-day restore -> rev 2.0)
  const beforeRestore = core.versions(room);
  assert.equal(beforeRestore.length, 2);
  assert.equal(beforeRestore[0].rev, '1.1');
  assert.equal(beforeRestore[0].source, 'user');
  assert.equal(beforeRestore[0].creatorVersion, 'v3-creator-2026');
  assert.equal(beforeRestore[1].rev, '1.0');
  assert.equal(beforeRestore[1].source, 'import');
  assert.equal(beforeRestore[1].creatorVersion, 'v3-creator-2026');

  await core.action('restoreCard', {
    room,
    version: beforeRestore[1].id,
    at: day2,
  });

  const afterRestore = core.versions(room);
  assert.equal(afterRestore.length, 3);
  assert.equal(afterRestore[0].rev, '2.0');
  assert.equal(afterRestore[0].source, 'restore');
  assert.equal(afterRestore[0].creatorVersion, 'v3-creator-2026');

  // Creator's own character_version string on the active card remains untouched
  const exported = JSON.parse(core.exportCard(room));
  assert.equal(exported.data.character_version, 'v3-creator-2026');
});
