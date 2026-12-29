import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { resolveDesktopAppearance } from '../src/desktop-appearance.mjs';

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

test('3-tier desktop appearance inheritance, 3+1 chats, restart, ownership, stale edit, and reset', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-desktop-appear-'));
  let core = createCore(join(dir, 'bloom.db'), { directory: dir });
  const restart = async () => {
    await core.close();
    core = createCore(join(dir, 'bloom.db'), { directory: dir });
  };
  t.after(async () => {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const st0 = core.state();
  const room = st0.rooms[0];
  const otherRoom = st0.rooms.find((r) => r.id !== room.id);
  assert.ok(room && otherRoom);

  const chat1 = st0.chats.find((c) => c.room === room.id).id;
  const chat2 = (await core.action('new', { room: room.id })).chat;
  const chat3 = (await core.action('new', { room: room.id })).chat;
  const foreignChat = st0.chats.find((c) => c.room === otherRoom.id).id;

  const imgRoom = core.uploadMedia(room.id, 'room-bg.png', PNG_A, 'image/png');
  const imgChat = core.uploadMedia(room.id, 'chat3-bg.png', PNG_B, 'image/png');
  const imgForeign = core.uploadMedia(otherRoom.id, 'foreign.png', PNG_B, 'image/png');

  // 1. Default Bloom resolution starts with automatic accent tinting
  const initial1 = resolveDesktopAppearance({
    data: core.state(),
    room,
    chatId: chat1,
    view: 'desktop',
  });
  assert.equal(initial1.look.autoTint, true);
  assert.equal(initial1.hasChatOverride, false);
  assert.equal(initial1.hasRoomOverride, false);

  // 2. Save a Bloom-wide default, then a room palette + room wallpaper
  const gSave = await core.action('desktopAppearance', {
    scope: 'global',
    look: { accent: '#7aa2f7', autoTint: false },
    theme: { surface: '#1a1b26', popup: '#16161e' },
    expectedRevision: 'initial',
  });
  assert.ok(gSave.revision && gSave.revision !== 'initial');

  const rSave1 = await core.action('desktopAppearance', {
    scope: 'room',
    room: room.id,
    look: { accent: '#88c0d0', autoTint: false, frames: { desktop: { x: 40, y: 60, zoom: 110, fit: 'cover' } } },
    theme: { surface: '#2e3440', popup: '#242933' },
    expectedRevision: 'initial',
  });
  await core.action('wallpaper', {
    scope: 'room',
    room: room.id,
    view: 'desktop',
    mediaId: imgRoom.id,
  });

  // 3. Override chat 3 with its own palette + wallpaper
  const cSave = await core.action('desktopAppearance', {
    scope: 'chat',
    room: room.id,
    chat: chat3,
    look: { size: 8, accent: '#fabd2f', autoTint: false, frames: { desktop: { x: 20, y: 80, zoom: 130, fit: 'contain' } } },
    theme: { surface: '#282828', popup: '#1d2021' },
    expectedRevision: 'initial',
  });
  await core.action('wallpaper', {
    scope: 'chat',
    room: room.id,
    chat: chat3,
    view: 'desktop',
    mediaId: imgChat.id,
  });

  // 4. Change the room default -> chats 1 & 2 follow the new room default; chat 3 keeps its own override!
  const rSave2 = await core.action('desktopAppearance', {
    scope: 'room',
    room: room.id,
    look: { accent: '#cba6f7', autoTint: false },
    theme: { surface: '#1e1e2e', popup: '#181825' },
    expectedRevision: rSave1.revision,
  });

  // 5. Create a 4th chat (while customizing chat 3) -> inherits room default, NOT chat 3's override
  const chat4 = (await core.action('new', { room: room.id })).chat;

  const checkAll = (state) => {
    const r = state.rooms.find((x) => x.id === room.id);
    const d1 = resolveDesktopAppearance({ data: state, room: r, chatId: chat1, view: 'desktop' });
    const d2 = resolveDesktopAppearance({ data: state, room: r, chatId: chat2, view: 'desktop' });
    const d3 = resolveDesktopAppearance({ data: state, room: r, chatId: chat3, view: 'desktop' });
    const d4 = resolveDesktopAppearance({ data: state, room: r, chatId: chat4, view: 'desktop' });
    const df = resolveDesktopAppearance({
      data: state,
      room: state.rooms.find((x) => x.id === otherRoom.id),
      chatId: foreignChat,
      view: 'desktop',
    });

    for (const d of [d1, d2, d4]) {
      assert.equal(d.look.accent, '#cba6f7');
      assert.equal(d.theme.surface, '#1e1e2e');
      assert.equal(d.wallpaper.source, 'room');
      assert.equal(d.hasChatOverride, false);
    }
    assert.equal(d3.look.accent, '#fabd2f');
    assert.equal(d3.look.size, 8);
    assert.equal(d3.theme.surface, '#282828');
    assert.equal(d3.wallpaper.source, 'chat');
    assert.equal(d3.hasChatOverride, true);
    assert.equal(d3.look.frames?.desktop?.fit, 'contain');

    // Other room inherits Bloom global default (not room 1's theme or wallpaper)
    assert.equal(df.look.accent, '#7aa2f7');
    assert.equal(df.theme.surface, '#1a1b26');
    assert.notEqual(df.wallpaper.source, 'chat');
  };

  checkAll(core.state());

  // 6. Restart server -> everything survives cleanly
  await restart();
  checkAll(core.state());

  // 7. Room ownership & artwork isolation checks
  await assert.rejects(
    () =>
      core.action('desktopAppearance', {
        scope: 'chat',
        room: room.id,
        chat: foreignChat,
        look: { accent: '#ff0000' },
      }),
    /this room/i,
  );
  await assert.rejects(
    () =>
      core.action('wallpaper', {
        scope: 'chat',
        room: room.id,
        chat: chat3,
        view: 'desktop',
        mediaId: imgForeign.id,
      }),
    /this room|shared Gallery/i,
  );
  await assert.rejects(
    () =>
      core.action('wallpaper', {
        scope: 'chat',
        room: room.id,
        chat: foreignChat,
        view: 'desktop',
        mediaId: imgChat.id,
      }),
    /this room/i,
  );
  await assert.rejects(
    () =>
      core.action('wallpaper', {
        scope: 'global',
        room: room.id,
        view: 'desktop',
        mediaId: imgRoom.id,
      }),
    /room or chat/i,
  );

  // 8. Stale edit from a second client is rejected
  await assert.rejects(
    () =>
      core.action('desktopAppearance', {
        scope: 'room',
        room: room.id,
        look: { accent: '#00ff00' },
        expectedRevision: rSave1.revision, // stale! current is rSave2.revision
      }),
    /changed|reload/i,
  );

  // 9. Reset wallpaper on chat 3 clears ONLY chat 3's wallpaper, keeping its palette override
  await core.action('wallpaper', {
    scope: 'chat',
    room: room.id,
    chat: chat3,
    view: 'desktop',
    image: null,
  });
  const afterWallReset = resolveDesktopAppearance({
    data: core.state(),
    room: core.state().rooms.find((x) => x.id === room.id),
    chatId: chat3,
    view: 'desktop',
  });
  assert.equal(afterWallReset.wallpaper.source, 'room');
  assert.equal(afterWallReset.look.accent, '#fabd2f');
  assert.equal(afterWallReset.hasChatOverride, true);

  // 10. Reset desktop on chat 3 clears chat override -> inherits room default (leaves turns/runs untouched)
  const turnsBefore = core.thread(chat3).turns.length;
  await core.action('resetDesktopAppearance', {
    scope: 'chat',
    room: room.id,
    chat: chat3,
    expectedRevision: cSave.revision,
  });
  const afterChatReset = resolveDesktopAppearance({
    data: core.state(),
    room: core.state().rooms.find((x) => x.id === room.id),
    chatId: chat3,
    view: 'desktop',
  });
  assert.equal(afterChatReset.hasChatOverride, false);
  assert.equal(afterChatReset.look.accent, '#cba6f7');
  assert.equal(afterChatReset.theme.surface, '#1e1e2e');
  assert.equal(core.thread(chat3).turns.length, turnsBefore);

  // 11. Reset room default -> inherits Bloom global default
  await core.action('resetDesktopAppearance', {
    scope: 'room',
    room: room.id,
    expectedRevision: rSave2.revision,
  });
  const afterRoomReset = resolveDesktopAppearance({
    data: core.state(),
    room: core.state().rooms.find((x) => x.id === room.id),
    chatId: chat1,
    view: 'desktop',
  });
  assert.equal(afterRoomReset.look.accent, '#7aa2f7');
  assert.equal(afterRoomReset.theme.surface, '#1a1b26');

  // 12. Reset Bloom default -> returns to automatically colored glass
  await core.action('resetDesktopAppearance', {
    scope: 'global',
    expectedRevision: gSave.revision,
  });
  const afterGlobalReset = resolveDesktopAppearance({
    data: core.state(),
    room: core.state().rooms.find((x) => x.id === room.id),
    chatId: chat1,
    view: 'desktop',
  });
  assert.equal(afterGlobalReset.look.autoTint, true);
  assert.equal(afterGlobalReset.theme.surface, '');
});

test('default-on AI desktop_read and desktop_update transform chat atomically with versioned Undo/Restore and Pause', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-desktop-ai-'));
  let requests = [];
  let script = () =>
    Response.json({ choices: [{ message: { content: 'Done.' }, finish_reason: 'stop' }] });
  const fetcher = async (url, opts) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'mock-1' }] });
    if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
    const body = JSON.parse(opts.body);
    requests.push(body);
    return script(body);
  };
  let core = createCore(join(dir, 'bloom.db'), { directory: dir, fetcher });
  const restart = async () => {
    await core.close();
    core = createCore(join(dir, 'bloom.db'), { directory: dir, fetcher });
  };
  t.after(async () => {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const conn = await core.action('connect', { name: 'Mock', url: 'https://mock.invalid/v1' });
  const st0 = core.state();
  const room = st0.rooms[0];
  const otherRoom = st0.rooms.find((r) => r.id !== room.id);
  const chat1 = st0.chats.find((c) => c.room === room.id).id;
  const chat2 = (await core.action('new', { room: room.id })).chat;
  const imgRoom = core.uploadMedia(room.id, 'booth.png', PNG_A, 'image/png');
  const imgForeign = core.uploadMedia(otherRoom.id, 'secret.png', PNG_B, 'image/png');
  const profile = { connection: conn.connection, model: 'mock-1', context: 16384, reserve: 512 };

  const waitDone = async (chatId) => {
    for (let i = 0; i < 200; i++) {
      if (!core.state().jobs.some((j) => j.chat === chatId && j.status === 'running')) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error('Job timed out');
  };

  // Verify NO character permissions enabled, yet desktop_read & desktop_update are offered by default
  const preview = await core.action('inspect', {
    chat: chat1,
    leaf: core.thread(chat1).chat.leaf,
    text: 'Make this look like a rainy radio booth',
    profile,
  });
  assert.equal(preview.desktopEnabled, true);

  // Turn 1: AI reads desktop + gallery, attempts foreign image (rejected), then applies atomic palette + wallpaper + rain decoration
  script = (body) => {
    const toolMsgs = body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
    if (!toolMsgs.length) {
      assert.ok(body.tools.some((x) => x.function.name === 'desktop_read'));
      assert.ok(body.tools.some((x) => x.function.name === 'desktop_update'));
      return Response.json({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                { id: 'c1', type: 'function', function: { name: 'desktop_read', arguments: '{}' } },
                {
                  id: 'c2',
                  type: 'function',
                  function: {
                    name: 'desktop_update',
                    arguments: JSON.stringify({
                      wallpaper: { action: 'gallery', mediaId: imgForeign.id },
                    }),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    if (toolMsgs.length === 2) {
      assert.ok(toolMsgs[0].galleryImages.some((g) => g.id === imgRoom.id));
      assert.equal(toolMsgs[0].galleryImages.some((g) => g.id === imgForeign.id), false);
      assert.match(toolMsgs[1].error, /this room|shared Gallery/i);
      return Response.json({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'c3',
                  type: 'function',
                  function: {
                    name: 'desktop_update',
                    arguments: JSON.stringify({
                      preset: 'gruvbox',
                      style: { accent: '#e0a96d', cards: false },
                      wallpaper: { action: 'gallery', mediaId: imgRoom.id, fit: 'cover' },
                      decoration: '<div class="rain">rain</div>',
                      summary: 'Rainy late-night booth',
                    }),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    return Response.json({
      choices: [{ message: { content: 'Welcome to the booth.' }, finish_reason: 'stop' }],
    });
  };

  await core.action('generate', {
    chat: chat1,
    leaf: core.thread(chat1).chat.leaf,
    mode: 'send',
    text: 'Make this look like a rainy radio booth',
    profile,
  });
  await waitDone(chat1);

  const checkBooth = () => {
    const st = core.state();
    const r = st.rooms.find((x) => x.id === room.id);
    const d1 = resolveDesktopAppearance({ data: st, room: r, chatId: chat1, view: 'desktop' });
    const d2 = resolveDesktopAppearance({ data: st, room: r, chatId: chat2, view: 'desktop' });
    assert.equal(d1.look.accent, '#e0a96d');
    assert.equal(d1.look.cards, false);
    assert.equal(d1.theme.surface, '#282828');
    assert.equal(d1.wallpaper.source, 'chat');
    assert.equal(d1.decoration?.source, 'chat');
    assert.ok(core.decoration(room.id, 'chat', chat1)?.html.includes('rain'));
    // Sibling chat 2 stays unaffected (automatic glass, no decoration)
    assert.equal(d2.look.autoTint, true);
    assert.equal(d2.decoration, null);
    assert.notEqual(d2.wallpaper.source, 'chat');
  };
  checkBooth();

  // Survives restart + history recorded
  await restart();
  checkBooth();
  const hist = core.desktopHistory(room.id, chat1);
  assert.ok(hist.length >= 1);
  assert.equal(hist[0].actorKind, 'ai');
  assert.equal(hist[0].summary, 'Rainy late-night booth');
  const boothEntryId = hist[0].id;

  // 1-tap Undo reverts palette, wallpaper, AND decoration atomically
  await core.action('desktopUndo', { room: room.id, chat: chat1, entryId: boothEntryId, mode: 'undo' });
  const afterUndo = resolveDesktopAppearance({
    data: core.state(),
    room: core.state().rooms.find((x) => x.id === room.id),
    chatId: chat1,
    view: 'desktop',
  });
  assert.equal(afterUndo.look.autoTint, true);
  assert.equal(afterUndo.theme.surface, '');
  assert.notEqual(afterUndo.wallpaper.source, 'chat');
  assert.equal(afterUndo.decoration, null);

  // Restore version brings back the exact palette, binary wallpaper blob, AND decoration HTML
  await core.action('desktopUndo', { room: room.id, chat: chat1, entryId: boothEntryId, mode: 'restore' });
  checkBooth();

  // Pausing Desktop styling disables AI desktop tools cleanly while leaving manual edits working
  await core.action('appPause', { id: 'builtin-desktop-styling', paused: true });
  const pausedPreview = await core.action('inspect', {
    chat: chat1,
    leaf: core.thread(chat1).chat.leaf,
    text: 'Change theme',
    profile,
  });
  assert.equal(Boolean(pausedPreview.desktopEnabled), false);
  const beforeReqs = requests.length;
  script = () => Response.json({ choices: [{ message: { content: 'Okay.' }, finish_reason: 'stop' }] });
  await core.action('generate', {
    chat: chat1,
    leaf: core.thread(chat1).chat.leaf,
    mode: 'send',
    text: 'Change theme',
    profile,
  });
  await waitDone(chat1);
  assert.equal(requests[beforeReqs].tools?.some((x) => x.function.name.startsWith('desktop_')) ?? false, false);
});

test('save as default theme copies visual look/chrome to Bloom global default without leaking wallpapers or breaking overrides', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-default-theme-'));
  const core = createCore(join(dir, 'bloom.db'));
  try {
    const roomA = core.state().chats[0].room;
    const chatA = core.state().chats[0].id;
    const roomB = (await core.action('saveCard', { version: 2, fields: { name: 'Library', first_mes: 'Quiet.' } })).room;

    await core.action('desktopAppearance', {
      scope: 'chat',
      room: roomA,
      chat: chatA,
      look: { accent: '#fabd2f', autoTint: false, opacity: 80 },
      theme: { surface: '#282828', popup: '#1d2021' },
    });

    const saved = await core.action('desktopSaveDefaultTheme', {
      sourceScope: 'chat',
      room: roomA,
      chat: chatA,
      expectedRevision: null,
    });
    assert.equal(saved.scopeType, 'global');
    assert.equal(saved.data.look.accent, '#fabd2f');
    assert.equal(saved.data.theme.surface, '#282828');

    const st1 = core.state();
    assert.equal(st1.desktopAppearances.global.data.look.accent, '#fabd2f');
    assert.equal(st1.desktopAppearances.rooms[roomB], undefined);

    await core.action('desktopAppearance', {
      scope: 'chat',
      room: roomA,
      chat: chatA,
      look: { accent: '#ff0000' },
    });
    assert.equal(core.state().desktopAppearances.global.data.look.accent, '#fabd2f');

    await core.action('desktopResetDefaultTheme', { expectedRevision: saved.revision });
    const st2 = core.state();
    assert.equal(st2.desktopAppearances.global, null);
    assert.equal(st2.desktopAppearances.chats[chatA].data.look.accent, '#ff0000');
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('named desktop configurations save and restore look, theme, decoration, and windows with Undo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-named-desktops-'));
  const core = createCore(join(dir, 'bloom.db'));
  try {
    const room = core.state().chats[0].room;
    const chat = core.state().chats[0].id;

    // Room-level mobile frame + chat-level desktop frame to verify deep merge
    await core.action('desktopAppearance', {
      scope: 'room',
      room,
      look: { frames: { mobile: { fit: 'contain', x: 25, y: 75, zoom: 120 } } },
    });
    // Build "Radio Booth" desktop
    await core.action('desktopAppearance', {
      scope: 'chat',
      room,
      chat,
      look: { accent: '#fabd2f', autoTint: false, frames: { desktop: { fit: 'cover', x: 10, y: 20, zoom: 110 } } },
      theme: { surface: '#282828', popup: '#1d2021' },
    });
    await core.action('desktopDecoration', {
      scope: 'chat',
      room,
      chat,
      html: '<!doctype html><html><body><div>ON AIR</div></body></html>',
    });
    const booth = await core.action('desktopConfigSave', {
      room,
      chat,
      scope: 'chat',
      name: 'Radio Booth',
      windows: [
        { id: 'notes', rect: { x: 40, y: 40, w: 500, h: 420 }, hidden: false },
        { id: 'settings', rect: { x: 10, y: 10, w: 400, h: 400 }, hidden: false },
      ],
    });
    assert.equal(booth.config.name, 'Radio Booth');
    assert.equal(booth.config.scope, 'chat');
    assert.equal(booth.updated, false);
    assert.equal(booth.config.hasDecoration, true);
    assert.equal(booth.config.windows.length, 1);
    assert.equal(booth.config.windows[0].id, 'notes');
    assert.equal(booth.config.look.frames?.mobile?.x, 25);
    assert.equal(booth.config.look.frames?.desktop?.x, 10);

    // Overwriting existing name reports updated: true
    const boothUpdated = await core.action('desktopConfigSave', {
      room,
      chat,
      scope: 'chat',
      name: 'Radio Booth',
      windows: [{ id: 'notes', rect: { x: 40, y: 40, w: 500, h: 420 }, hidden: false }],
    });
    assert.equal(boothUpdated.updated, true);

    // Switch to "Troubleshooting Workspace" with extra look.scene to verify replace semantics
    await core.action('desktopAppearance', {
      scope: 'chat',
      room,
      chat,
      look: { accent: '#7aa2f7', autoTint: false, scene: 'crt' },
      theme: { surface: '#1a1b26', popup: '#16161e' },
    });
    await core.action('desktopDecoration', { scope: 'chat', room, chat, html: null });
    const troubleWins = [{ id: 'models', rect: { x: 80, y: 60, w: 530, h: 500 }, hidden: false }];
    await core.action('desktopConfigSave', {
      room,
      chat,
      scope: 'chat',
      name: 'Troubleshooting Workspace',
      windows: troubleWins,
    });

    // Restore "Radio Booth" (replace semantics clear scene: 'crt')
    const restored = await core.action('desktopConfigApply', {
      id: booth.config.id,
      room,
      chat,
      scope: 'chat',
      currentWindows: troubleWins,
    });
    assert.equal(restored.applied, true);
    assert.equal(restored.windows[0].id, 'notes');
    assert.equal(core.state().desktopAppearances.chats[chat].data.look.accent, '#fabd2f');
    assert.equal(core.state().desktopAppearances.chats[chat].data.look.scene, undefined);
    assert.ok(core.decoration(room, 'chat', chat)?.html.includes('ON AIR'));

    // Undo by exact entryId restores "Troubleshooting Workspace" look AND windows cleanly
    const undone = await core.action('desktopUndo', {
      room,
      chat,
      entryId: restored.historyId,
      currentWindows: restored.windows,
    });
    assert.equal(core.state().desktopAppearances.chats[chat].data.look.accent, '#7aa2f7');
    assert.equal(core.state().desktopAppearances.chats[chat].data.look.scene, 'crt');
    assert.equal(undone.windows?.[0]?.id, 'models');

    // Trashed room configs are hidden from global state()
    const tempRoom = core.state().rooms.find((r) => r.id !== room);
    if (tempRoom) {
      await core.action('desktopConfigSave', { room: tempRoom.id, scope: 'room', name: 'Hidden Preset', windows: [] });
      assert.ok(core.state().desktopConfigs[tempRoom.id]?.length === 1);
      await core.action('trashRoom', { room: tempRoom.id, expectedRevision: tempRoom.editRevision });
      assert.equal(core.state().desktopConfigs[tempRoom.id], undefined);
    }

    // Delete saved config
    await core.action('desktopConfigDelete', { id: booth.config.id, room });
    const list = await core.action('desktopConfigList', { room });
    assert.equal(list.configs.some((c) => c.name === 'Radio Booth'), false);
  } finally {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
