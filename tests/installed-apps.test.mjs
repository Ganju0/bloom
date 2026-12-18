import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCore } from '../server/core.mjs';

test('installed apps registry seeds built-ins, installs custom tools, persists pause/resume across restart, and protects built-ins from removal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-apps-'));
  const dbPath = join(dir, 'bloom.db');
  try {
    const core = createCore(dbPath, { directory: dir });
    const initial = core.state().installedApps;
    assert.ok(Array.isArray(initial) && initial.length >= 6, 'built-in tools should be seeded');
    assert.ok(initial.some((a) => a.id === 'builtin-notes-tools' && a.kind === 'background' && a.builtin));
    assert.ok(initial.some((a) => a.id === 'builtin-canvas' && a.kind === 'window' && a.builtin));

    // Built-ins can be paused/resumed, never removed
    const pausedBuiltin = await core.action('appPause', { id: 'builtin-notes-tools', paused: true });
    assert.equal(pausedBuiltin.paused, true);
    await assert.rejects(() => core.action('appRemove', { id: 'builtin-notes-tools' }), /paused, not removed/i);

    // Install custom background tool with rules, version, author, access
    const created = await core.action('appInstall', {
      name: 'Promise watcher',
      kind: 'background',
      version: '0.2.1',
      author: 'Sakura',
      rules: [{ trigger: 'On new message', condition: 'Contains promise', effect: 'Create reminder note' }],
      access: ['Room notes', 'Chat reminders'],
    });
    assert.equal(created.name, 'Promise watcher');
    assert.equal(created.kind, 'background');
    assert.equal(created.version, '0.2.1');
    assert.equal(created.author, 'Sakura');
    assert.equal(created.builtin, false);
    assert.equal(created.paused, false);
    assert.equal(created.rules.length, 1);
    assert.deepEqual(created.access, ['Room notes', 'Chat reminders']);

    // Pause custom tool and verify persistence across restart
    await core.action('appPause', { id: created.id, paused: true });
    const reopened = createCore(dbPath, { directory: dir });
    const afterRestart = reopened.state().installedApps;
    const foundCustom = afterRestart.find((a) => a.id === created.id);
    assert.ok(foundCustom && foundCustom.paused === true && foundCustom.version === '0.2.1');
    const foundBuiltin = afterRestart.find((a) => a.id === 'builtin-notes-tools');
    assert.ok(foundBuiltin && foundBuiltin.paused === true);

    // Resume and remove custom tool
    await reopened.action('appPause', { id: created.id, paused: false });
    await reopened.action('appRemove', { id: created.id });
    assert.equal(reopened.state().installedApps.find((a) => a.id === created.id), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
