import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './app-fixture.mjs';
import { resolveDesktopAppearance } from '../src/desktop-appearance.mjs';

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('group appearance clones both scopes independently, without requiring transcript or app access', async t => {
  const { act, core, chat, room, restart } = await fixture(t);
  const source = { sourceRoom: room, sourceChat: chat };
  const { chat: sibling } = await act('new', { room });
  await act('desktopAppearance', { scope: 'room', room, theme: { popup: '#162736' }, look: { frames: { desktop: { x: 35 } } } });
  await act('desktopAppearance', { scope: 'chat', room, chat, theme: { surface: '#402420' }, look: { frames: { mobile: { y: 65 } } } });
  await act('desktopDecoration', { scope: 'chat', room, chat: sibling, html: '<i>Excluded</i>' });
  for (const scope of ['room', 'chat']) {
    await act('desktopDecoration', { scope, room, chat, html: '<b>' + scope + '</b>' });
    await act('wallpaper', { scope, room, chat, view: scope === 'room' ? 'desktop' : 'mobile', image });
  }
  const named = await act('desktopConfigSave', { scope: 'chat', room, chat, name: 'Private' });
  assert.ok(named.config);
  const copy = await act('groupClone', source);
  const empty = await act('groupClone', { ...source, options: { conversation: false } });
  const without = await act('groupClone', { ...source, options: { appearance: false } });
  await restart();
  const state = core().state();
  const resolve = (p, view) => resolveDesktopAppearance({ data: state, room: state.rooms.find(r => r.id === p.room), chatId: p.chat, view });
  for (const group of [copy, empty]) {
    for (const view of ['mobile', 'desktop']) {
      const dest = resolve(group, view);
      const src = resolve({room,chat}, view);
      assert.deepEqual(dest.look, src.look);
      assert.deepEqual(dest.theme, src.theme);
      assert.equal(dest.wallpaper.source, src.wallpaper.source);
      assert.notEqual(dest.wallpaper.revision, src.wallpaper.revision);
      assert.deepEqual(core().background(group.room, view, dest.wallpaper.source, group.chat).bytes,
        core().background(room, view, src.wallpaper.source, chat).bytes);
      assert.notEqual(dest.decoration.revision, src.decoration.revision);
    }
    assert.equal(core().decoration(group.room, 'room').html, '<b>room</b>');
    assert.equal(core().decoration(group.room, 'chat', group.chat).html, '<b>chat</b>');
    assert.equal(core().desktopHistory(group.room, group.chat).length, 0);
    assert.equal(state.desktopConfigs[group.room], undefined);
  }
  assert.equal(resolve(without, 'mobile').hasChatOverride, false);
  assert.equal(resolve(without, 'desktop').hasRoomOverride, false);
  assert.equal(state.rooms.find(r => r.id === without.room).original, undefined);
  await act('resetDesktopAppearance', { ...copy, scope: 'chat' });
  await act('resetDesktopAppearance', { room, scope: 'room' });
  assert.equal(core().decoration(copy.room, 'room').html, '<b>room</b>');
  assert.equal(core().decoration(room, 'chat', chat).html, '<b>chat</b>');
  assert.equal(core().state().desktopAppearances.rooms[copy.room].data.theme.popup, '#162736');
  assert.equal(core().state().desktopAppearances.chats[chat].data.theme.surface, '#402420');
});

test('launcher visibility inherits until a chat chooses its own list, with separate grants and stale protection', async t => {
  const { core, act, room, chat, other, restart, grant, profileRoom } = await fixture(t);
  const { chat: second } = await act('new', { room });
  await grant('room');
  const originalGrants = profileRoom().noteGrants;
  const list = id => core().state().appVisibility.chats[id]?.hidden ?? core().state().appVisibility.rooms[room]?.hidden;
  const choose = (scope, hidden, expectedRevision = 'initial', extra = {}) =>
    act('appVisibility', { room, chat, scope, hidden, expectedRevision, ...extra });
  const roomEdit = await choose('room', ['notes']);
  assert.deepEqual(list(second), ['notes']);
  await assert.rejects(choose('chat', [], 'initial', { inheritedRevision: 'initial' }), /changed/);
  const own = await choose('chat', [], 'initial', { inheritedRevision: roomEdit.revision });
  const updated = await choose('room', ['files', 'notes'], roomEdit.revision);
  await restart();
  assert.deepEqual(list(chat), []);
  assert.deepEqual(list(second), ['files','notes']);
  await assert.rejects(choose('chat', ['notes']), /changed/);
  await assert.rejects(choose('chat', ['notes'], own.revision, { room: other }), /this room/);
  await assert.rejects(choose('global', ['notes']), /room/);
  await assert.rejects(choose('chat', ['settings'], own.revision), /app/);
  await assert.rejects(choose('chat', ['rooms'], own.revision), /app/);
  await choose('chat', null, own.revision);
  assert.deepEqual(list(chat), ['files','notes']);
  assert.deepEqual(profileRoom().noteGrants, originalGrants);
  await choose('chat', ['pi'], 'initial', { inheritedRevision: updated.revision });
  await act('deleteChat', { chat });
  assert.equal(core().state().appVisibility.chats[chat], undefined);
  assert.deepEqual(list(second), ['files','notes']);
});
