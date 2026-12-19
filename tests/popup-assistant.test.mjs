import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCore } from '../server/core.mjs';

test('popup assistant answers settings, shortcut, and recent-action questions without loading conversation turns', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-popup-assistant-'));
  const dbPath = path.join(dir, 'bloom.db');
  try {
    const core = createCore(dbPath, { directory: dir });
    const state = core.state();
    const room = state.rooms[0];

    // Record a private room note to ensure it does not leak into assistant replies
    await core.action('note', {
      room: room.id,
      title: 'Private Secret',
      body: 'SUPER_SECRET_PLOT_TWIST_999',
    });

    // Settings question works with zero conversation loaded
    const settingsRes = await core.action('assistantAsk', {
      question: 'How do Settings and connections work?',
      activeApp: 'settings',
    });
    assert.equal(settingsRes.conversationLoaded, false);
    assert.equal(settingsRes.operatorPrivileges, false);
    assert.equal(settingsRes.activeApp, 'settings');
    assert.match(settingsRes.answer, /Settings/i);
    assert.doesNotMatch(settingsRes.answer, /SUPER_SECRET_PLOT_TWIST_999/);

    // Shortcut question
    const shortcutRes = await core.action('assistantAsk', {
      question: 'What are the keyboard shortcuts?',
      activeApp: 'chat',
    });
    assert.equal(shortcutRes.conversationLoaded, false);
    assert.match(shortcutRes.answer, /Alt\+K/);

    // Recent actions question returns bounded action names without message bodies
    const recentRes = await core.action('assistantAsk', {
      question: 'Show recent actions',
      activeApp: 'home',
    });
    assert.equal(recentRes.conversationLoaded, false);
    assert.ok(Array.isArray(recentRes.recentActions));
    assert.ok(recentRes.recentActions.some((a) => a.type === 'note'));
    assert.doesNotMatch(recentRes.answer, /SUPER_SECRET_PLOT_TWIST_999/);

    // Custom assistant configuration persists across restarts and never grants operator privileges
    const saved = await core.action('assistantConfig', {
      name: 'Lantern Guide',
      instructions: 'Keep replies to one crisp sentence.',
    });
    assert.equal(saved.name, 'Lantern Guide');
    assert.equal(saved.operatorPrivileges, false);

    const reopened = createCore(dbPath, { directory: dir });
    assert.equal(reopened.state().assistantConfig.name, 'Lantern Guide');
    assert.equal(reopened.state().assistantConfig.operatorPrivileges, false);
    const afterRestart = await reopened.action('assistantAsk', {
      question: 'How does Inspect work?',
      activeApp: 'chat',
    });
    assert.equal(afterRestart.assistantName, 'Lantern Guide');
    assert.equal(afterRestart.conversationLoaded, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
