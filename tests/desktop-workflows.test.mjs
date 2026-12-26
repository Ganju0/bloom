import assert from 'node:assert/strict';
import test from 'node:test';
import { call, fixture, reply, results, tools } from './app-fixture.mjs';
import { resolveDesktopAppearance, readableSurface, surfaceStyle } from '../src/desktop-appearance.mjs';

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

test('individual window, taskbar, popup and composer settings inherit, snapshot and reset separately', async t => {
  const { act, core, room, chat, restart } = await fixture(t);
  const style = (scope, surfaces) => act('desktopAppearance', { scope, room, chat, theme: { surfaces } });
  const resolved = () => resolveDesktopAppearance({ data: core().state(), room: {id:room}, chatId: chat }).theme;
  await style('room', {
    windows: { color: '#141416', opacity: 87, blur: 4 },
    notes: { blur: 9 },
    taskbar: { color: '#101221', opacity: 100 },
    popup: { color: '#151524' },
    'vault-123': { color: '#221122' },
  });
  await style('chat', {
    composer: { color: '#123456', blur: 100, opacity: -10 },
    notes: { color: '#221155' },
    html: { color: '#002200' },
    ['__proto__']: { opacity: 99 },
  });
  const theme = resolved();
  assert.deepEqual(surfaceStyle(theme, 'notes'), { color: '#221155', opacity: 87, blur: 9 });
  assert.deepEqual(surfaceStyle(theme, 'files'), { color: '#141416', opacity: 87, blur: 4 });
  assert.deepEqual(surfaceStyle(theme, 'composer'), { color: '#123456', opacity: 82, blur: 42 });
  assert.equal(surfaceStyle(theme, 'taskbar').color, '#101221');
  assert.equal(surfaceStyle(theme, 'popup').color, '#151524');
  assert.equal(theme.surfaces.html, undefined);
  assert.equal(Object.hasOwn(theme.surfaces, '__proto__'), false);
  const saved = await act('desktopConfigSave', { room, chat, scope: 'chat', name: 'Lake' });
  const defaults = await act('desktopSaveDefaultTheme', { room, chat, sourceScope: 'chat' });
  assert.equal(defaults.data.theme.surfaces['vault-123'], undefined);
  assert.equal(defaults.data.theme.surfaces.composer.blur, 42);
  await act('desktopResetDefaultTheme', { expectedRevision: defaults.revision });
  await style('chat', { notes: null });
  await restart();
  assert.equal(surfaceStyle(resolved(), 'notes').color, '#141416');
  assert.equal(surfaceStyle(resolved(), 'notes').blur, 9);
  assert.equal(surfaceStyle(resolved(), 'composer').blur, 42);
  await act('desktopConfigApply', { room, chat, id: saved.config.id });
  assert.deepEqual(resolved(), theme);
});

test('surface tint keeps muted text legible over white art, including at the opacity floor', () => {
  const luminance = (hex, opacity) => [1,3,5].reduce((sum, start, i) => {
    const c = 1 - opacity + opacity * parseInt(hex.slice(start, start + 2), 16) / 255;
    const value = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return sum + value * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  assert.equal(readableSurface('#112233', 100), '#112233');
  for (const opacity of [82,90,100]) {
    for (const color of ['#ffffff','#000000','#ff0000','#00ff00','#0000ff','#d8a6b2']) {
      const tint = readableSurface(color, opacity);
      const contrast = (luminance('#c8cbd4',1) + 0.05) / (luminance(tint, opacity / 100) + 0.05);
      assert.ok(contrast >= 4.5, color + ' at ' + opacity);
    }
  }
});

async function modelTools(t) {
  const f = await fixture(t);
  const invoke = async (name, args = {}) => {
    f.script(body => results(body).length ? reply : tools(call(name, args, 'one')));
    await f.send();
    await f.done();
    return results(f.requests.at(-1))[0];
  };
  return { ...f, invoke };
}

test('desktop_update targets one native surface and rejects malformed input atomically', async t => {
  const { invoke, core, chat } = await modelTools(t);
  const update = surfaceStyle => invoke('desktop_update', { surfaceStyle });
  assert.ok((await update({ target: 'notes', color: '#110022', blur: 4 })).ok);
  assert.ok((await update({ target: 'taskbar', opacity: 93 })).ok);
  for (const surface of [{ target: 'body', blur: 1 }, { target: 'notes', color: 'url(image)' },
    { target: 'notes', blur: 200 }, { target: 'notes', reset: true, color: '#995544' }]) {
    assert.ok((await update(surface)).error);
  }
  const styles = () => core().state().desktopAppearances.chats[chat].data.theme.surfaces;
  assert.deepEqual(styles().notes, { color: '#110022', blur: 4 });
  await update({ target: 'notes', reset: true });
  assert.deepEqual(styles(), { taskbar: { opacity: 93 } });
});
