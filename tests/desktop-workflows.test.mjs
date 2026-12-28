import assert from 'node:assert/strict';
import test from 'node:test';
import { call, fixture, reply, results, tools } from './app-fixture.mjs';
import { resolveDesktopAppearance, readableSurface, surfaceStyle } from '../src/desktop-appearance.mjs';
import { themeCSSGuide } from '../server/theme-css.mjs';
import { themeLibrary } from '../server/theme-library.mjs';
import { launchNames } from '../server/presentation.mjs';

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
  assert.deepEqual(surfaceStyle(theme, 'composer'), { color: '#123456', opacity: 0, blur: 42 });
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

test('desktop_read advertises only native launchers separately from style targets and room apps', async t => {
  const { act, invoke, room } = await modelTools(t);
  const { app } = await act('vaultSaveApp', { room, title: 'Weather', html: '<html>Weather</html>' });
  const desktop = await invoke('desktop_read');
  assert.deepEqual(desktop.launchNames, launchNames);
  assert.equal(desktop.launchNames.rooms, 'Characters');
  assert.equal(desktop.roomApps[0].id, app.id);
  for (const id of ['agents', 'pi', 'ovis', 'diagnostics', 'taskbar', 'windows']) {
    assert.ok(desktop.surfaceTargets.includes(id));
    assert.ok(!Object.hasOwn(desktop.launchNames, id));
  }
  for (const [id, title] of Object.entries(desktop.launchNames)) {
    const result = await invoke('desktop_open', { app: id });
    assert.equal(result.status, 'requested');
    assert.equal(result.app, title);
  }
  await act('appPause', { id: 'builtin-canvas', paused: true });
  const paused = await invoke('desktop_read');
  assert.deepEqual(paused.launchNames, launchNames);
  assert.equal(paused.roomApps, undefined);
});

test('desktop materials inherit across scopes and survive presets, restart, history and saved layouts', async t => {
  const { act, invoke, core, chat, room, other, restart } = await modelTools(t);
  const target = { room, chat, scope: 'chat' };
  const choose = (scope, theme) => act('desktopAppearance', { room, chat, scope, theme });
  const read = async () => (await invoke('desktop_read')).appearance;
  const resolved = (id = room) => resolveDesktopAppearance({
    data: core().state(), room: { id }, chatId: id === room ? chat : undefined,
  }).theme;
  assert.equal((await read()).material, 'glass');
  const glass = await act('desktopConfigSave', { ...target, name: 'Original' });
  await choose('room', { material: 'matte', surfaces: { taskbar: { material: 'glass', blur: 19 } } });
  const defaults = await act('desktopSaveDefaultTheme', { ...target, sourceScope: 'room' });
  assert.equal(resolved(other).material, 'matte');
  assert.deepEqual(resolved(other).surfaces.taskbar, { material: 'glass', blur: 19 });
  await choose('room', { material: 'terminal' });
  await choose('chat', { material: 'glass', surfaces: { taskbar: { material: 'matte' } } });
  assert.equal(resolved().material, 'glass');
  assert.deepEqual(resolved().surfaces.taskbar, { material: 'matte', blur: 19 });
  await choose('chat', { material: null, surfaces: { taskbar: { material: null } } });
  assert.equal(resolved().material, 'terminal');
  assert.deepEqual(resolved().surfaces.taskbar, { material: 'glass', blur: 19 });
  assert.ok((await invoke('desktop_update', { preset: 'nord' })).ok);
  const saved = await act('desktopConfigSave', { ...target, name: 'Console' });
  assert.equal(saved.config.theme.material, 'terminal');
  const change = await invoke('desktop_update', { style: { material: 'matte' } });
  assert.equal((await read()).material, 'matte');
  await act('desktopUndo', { chat, room, entryId: change.historyId, mode: 'undo' });
  assert.equal(resolved().material, 'terminal');
  await act('resetDesktopAppearance', { room, scope: 'room' });
  assert.equal((await read()).material, 'matte');
  await restart();
  await act('desktopConfigApply', { ...target, id: saved.config.id });
  assert.equal(resolved().material, 'terminal');
  assert.equal(resolved().surface, '#2e3440');
  await choose('chat', { surface: '', popup: '' });
  assert.equal(resolved().surface, '');
  assert.equal(resolved().popup, '');
  assert.equal(resolved().material, 'terminal');
  await invoke('desktop_update', { preset: 'nord' });
  await invoke('desktop_update', { preset: 'auto' });
  assert.equal(resolved().surface, '');
  assert.equal(resolved().popup, '');
  assert.equal(resolved().material, 'terminal');
  await act('desktopConfigApply', { ...target, id: glass.config.id });
  assert.equal((await read()).material, 'glass');
  await act('resetDesktopAppearance', target);
  assert.equal((await read()).material, 'matte');
  await act('desktopResetDefaultTheme', { expectedRevision: defaults.revision });
  assert.equal((await read()).material, 'glass');
});

test('characters inspect, customize and reset individual desktop surfaces without affecting other controls', async t => {
  const { act, invoke, core, room, chat, other, requests } = await modelTools(t);
  const addApp = async (id, title) => (await act('vaultSaveApp', { room: id, title, html: '<html>Hi</html>' })).app;
  const app = await addApp(room, 'Weather');
  const foreign = await addApp(other, 'Private');
  const key = 'vault-' + app.id;
  const apply = style => invoke('desktop_update', { style });
  const read = () => invoke('desktop_read');
  const saved = () => core().state().desktopAppearances.chats[chat];
  const surfaces = {
    windows: { material: 'matte' }, notes: { material: 'terminal', color: '#562a84' },
    dialogue: { material: 'paper', opacity: 93 }, composer: { color: '#0e1324' },
    popup: { blur: 20, opacity: 10 }, taskbar: { material: 'terminal' }, [key]: { color: '#113355' },
  };
  const available = await read();
  const schema = requests[0].tools.find(t => t.function.name === 'desktop_update').function.parameters;
  assert.deepEqual(schema.properties.style.properties.material.enum, ['glass', 'matte', 'paper', 'terminal']);
  assert.deepEqual(available.materials, schema.properties.style.properties.material.enum);
  assert.equal(available.roomApps.find(a => a.id === app.id).surface, key);
  for (const id of ['windows', 'notes', 'dialogue', 'composer', 'popup', 'taskbar']) {
    assert.ok(available.surfaceTargets.includes(id));
  }
  assert.ok((await apply({ material: 'paper' })).ok);
  assert.ok((await apply({ accent: '#4e261e', surfaces })).ok);
  const customized = (await read()).appearance;
  assert.equal(customized.material, 'paper');
  assert.equal(saved().data.look.accent, '#4e261e');
  assert.deepEqual(customized.surfaces, surfaces);
  const before = saved();
  for (const invalid of [
    { material: 'unknown' }, { surfaces: [] }, { surfaces: { foo: null } },
    { surfaces: { dialogue: { material: 'unknown' } } }, { surfaces: { notes: { opacity: -1 } } },
    { surfaces: { popup: { color: '#123456', css: 'x' } } },
    { surfaces: { ['vault-' + foreign.id]: { color: '#eeeeee' } } },
  ]) {
    assert.ok((await apply({ accent: '#cc3377', ...invalid })).error);
    assert.deepEqual(saved(), before);
  }
  await assert.rejects(act('desktopAppearance', { room, chat, scope: 'chat', theme: { material: 'unknown' } }));
  await assert.rejects(act('desktopAppearance', { room, chat, scope: 'chat',
    theme: { surfaces: { dialogue: { material: 'unknown' } } } }));
  assert.deepEqual(saved(), before);
  assert.ok((await apply({ surfaces: { dialogue: null, notes: { material: null }, [key]: null } })).ok);
  assert.deepEqual((await read()).appearance.surfaces, {
    windows: surfaces.windows, notes: { color: '#562a84' }, composer: surfaces.composer,
    popup: surfaces.popup, taskbar: surfaces.taskbar,
  });
  assert.ok((await invoke('desktop_update', { surfaceStyle: { target: 'dialogue', material: 'terminal' } })).ok);
  assert.equal((await read()).appearance.surfaces.dialogue.material, 'terminal');
});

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

test('theme source inherits by scope, stays out of normal tool replies and rejects invalid changes atomically', async t => {
  const { invoke, act, room, chat, core, restart, thread } = await modelTools(t);
  const original = '.taskbar { color: #ffffee; }';
  const custom = '.taskbar { color: #fffaaa; }';
  const read = () => invoke('desktop_read', { css: true });
  const update = css => invoke('desktop_update', { style: { css } });
  const state = () => core().state().desktopAppearances;
  const initial = await read();
  assert.equal(initial.guide, themeCSSGuide);
  assert.equal(initial.css, '');
  assert.equal(initial.source, 'default');
  await act('desktopAppearance', { scope: 'room', room, theme: { css: original } });
  const global = await act('desktopSaveDefaultTheme', { room, sourceScope: 'room' });
  assert.equal(global.data.theme.css, original);
  await act('resetDesktopAppearance', { scope: 'room', room });
  assert.equal((await read()).source, 'global');
  await act('desktopAppearance', { scope: 'room', room, theme: { css: original } });
  assert.ok((await update(custom)).ok);
  await restart();
  assert.equal((await read()).css, custom);
  assert.equal((await invoke('desktop_read', { css: true, scope: 'room' })).css, original);
  const summary = await invoke('desktop_read');
  assert.equal(summary.appearance.hasCSS, true);
  assert.equal(summary.appearance.room.theme.hasCSS, true);
  assert.equal(summary.appearance.chat.theme.hasCSS, true);
  assert.doesNotMatch(JSON.stringify(summary), /#ffffee|#fffaaa|\.taskbar \{/);
  assert.doesNotMatch(JSON.stringify(thread().recentActions), /#ffffee|#fffaaa|\.taskbar \{/);
  const before = state();
  for (const css of [true, '.taskbar { display:none }', '/*' + 'é'.repeat(8191) + '*/']) {
    assert.ok((await invoke('desktop_update', { style: { css, accent: '#ff2233' }, decoration: '<p>New</p>' })).error);
    await assert.rejects(act('desktopAppearance', { scope: 'chat', room, chat, theme: { css } }));
    assert.deepEqual(state(), before);
    assert.ok(!core().decoration(room, 'chat', chat));
  }
  assert.ok((await update('')).ok);
  assert.equal((await read()).css, '');
  assert.equal((await read()).source, 'chat');
  assert.equal((await invoke('desktop_read')).appearance.hasCSS, false);
  assert.ok((await update(null)).ok);
  assert.equal((await read()).css, original);
  assert.equal((await read()).source, 'room');
  assert.ok((await invoke('desktop_update', { preset: 'auto' })).ok);
  assert.equal((await read()).css, '');
});

test('library themes apply by name or ID, allow edits and clear only their own palette on a material switch', async t => {
  const { invoke, core, chat, restart } = await modelTools(t);
  const state = () => core().state().desktopAppearances.chats[chat].data;
  const { library } = await invoke('desktop_read');
  assert.deepEqual(library, themeLibrary.map(({ name, id }) => ({ name, id })));
  assert.equal(new Set(library.map(entry => entry.id)).size, library.length);
  const surfaces = { composer: { material: 'matte', color: '#441122' } };
  assert.ok((await invoke('desktop_update', { style: { surfaces } })).ok);
  for (const [index, entry] of themeLibrary.entries()) {
    const preset = index % 2 ? entry.id : entry.name.toUpperCase();
    assert.ok((await invoke('desktop_update', { preset })).ok, entry.name);
    const { theme, look } = state();
    assert.deepEqual(theme, {
      material: entry.material, css: entry.css, surface: entry.surface, popup: entry.popup, surfaces,
    });
    assert.deepEqual(look, { accent: entry.accent, autoTint: false });
  }
  const selected = themeLibrary.find(entry => entry.material === 'paper');
  assert.ok((await invoke('desktop_update', { preset: selected.name, style: { accent: '#cc3191' } })).ok);
  const name = 'Edited library theme';
  const saved = await invoke('desktop_config', { action: 'save', name });
  await restart();
  assert.equal((await invoke('desktop_read', { css: true })).css, selected.css);
  assert.ok((await invoke('desktop_update', { style: { material: 'terminal' } })).ok);
  assert.deepEqual(state().theme, { material: 'terminal', css: '', surface: '', popup: '', surfaces });
  assert.deepEqual(state().look, { accent: '#cc3191', autoTint: false });
  assert.ok((await invoke('desktop_config', { action: 'style', name, revision: saved.revision })).ok);
  assert.equal(state().theme.css, selected.css);
  assert.equal(state().look.accent, '#cc3191');
  const custom = '.taskbar { color: #ffffee; }';
  assert.ok((await invoke('desktop_update', { preset: selected.id, style: { css: custom } })).ok);
  assert.equal(state().theme.css, custom);
  assert.ok((await invoke('desktop_update', { style: { material: 'glass' } })).ok);
  assert.equal(state().theme.surface, '');
  assert.equal(state().theme.css, '');
  assert.equal(state().look.autoTint, true);
  const previous = state();
  assert.ok((await invoke('desktop_update', { preset: 'Missing preset', style: { css: custom } })).error);
  assert.deepEqual(state(), previous);
});

test('applying a saved style and undoing it preserves the current workspace and artwork revisions', async t => {
  const { act, invoke, room, chat, core, restart, thread } = await modelTools(t);
  const target = { room, chat, scope: 'chat' };
  const css = '.taskbar { color: #ffffee; }';
  const theme = { material: 'paper', css, surface: '#323444', popup: '#202122',
    surfaces: { notes: { material: 'matte' }, taskbar: { color: '#837b53' } } };
  const palette = { accent: '#efba98', autoTint: false };
  const desktop = () => core().state().desktopAppearances.chats[chat];
  await act('desktopAppearance', { ...target, look: { ...palette, size: 24, frames: { mobile: { x: 71 } } }, theme });
  await act('desktopDecoration', { ...target, html: '<i>Old</i>' });
  const { config } = await act('desktopConfigSave', {
    ...target, name: 'Harbour', windows: [{ id: 'notes' }], presentation: { mode: 'dialogue', desktopApp: null },
  });
  const look = { size: 18, cards: true, font: 'Georgia', frames: { mobile: { x: 27 }, desktop: { y: 65 } } };
  const current = { material: 'terminal', css: '.taskbar { color: #fffaaa; }', surfaces: { files: { blur: 9 } } };
  await act('desktopAppearance', { ...target, look, theme: current, replace: true });
  await act('desktopDecoration', { ...target, html: '<i>Current</i>' });
  await act('wallpaper', { ...target, view: 'mobile', image });
  await restart();
  const background = () => {
    const state = core().state();
    return [state.scopedWallpapers, state.desktopDecorations, state.desktopConfigs];
  };
  const original = background();
  const before = thread().chat.leaf;
  const apply = extra => act('desktopConfigApply', {
    ...target, id: config.id, expectedUpdated: config.updatedAt, styleOnly: true,
    currentWindows: [{ id: 'files' }], currentPresentation: { mode: 'studio', desktopApp: null }, ...extra,
  });
  await assert.rejects(apply({ styleOnly: 'true' }));
  await assert.rejects(apply({ expectedUpdated: config.updatedAt - 1 }));
  const result = await apply();
  assert.equal(result.windows, undefined);
  assert.equal(result.presentation, undefined);
  assert.equal(thread().chat.leaf, before);
  assert.deepEqual(desktop().data.theme, theme);
  assert.deepEqual(desktop().data.look, { ...look, ...palette });
  assert.deepEqual(background(), original);
  await act('desktopUndo', { ...target, entryId: result.historyId });
  assert.deepEqual(background(), original);
  assert.deepEqual(desktop().data, { look, theme: current });
  const [saved] = (await invoke('desktop_read')).configs;
  const restore = extra => invoke('desktop_config', { action: 'style', name: saved.name, revision: saved.revision, ...extra });
  assert.ok((await restore({ revision: 'old' })).error);
  assert.ok((await restore()).ok);
  assert.deepEqual(desktop().data.theme, theme);
  assert.deepEqual(desktop().data.look, { ...look, ...palette });
  assert.deepEqual(background(), original);
  assert.ok(thread().recentActions.some(item => item.summary === 'Apply style'));
});

test('a character saves and applies a visual desktop, Undo restores the right bytes, names and scope', async t => {
  const { act, invoke, core, room, chat, restart, thread, profileRoom } = await modelTools(t);
  const name = 'Lantern room';
  const config = (action, extra = {}) => invoke('desktop_config', { action, name, ...extra });
  const decoration = () => core().decoration(room, 'chat', chat)?.html;
  const wallpaper = () => core().background(room, 'mobile', 'chat', chat)?.bytes;
  const history = () => core().desktopHistory(room, chat);
  const style = () => core().state().desktopAppearances.chats[chat]?.data.look.accent;
  const undo = (entryId, mode = 'undo') => act('desktopUndo', { chat, room, entryId, mode });
  await act('wallpaper', { room, chat, scope: 'chat', image, view: 'mobile' });
  const bytes = wallpaper();
  await invoke('desktop_update', { preset: 'nord', decoration: '<b>Lanterns</b>', surfaceStyle: { target: 'composer', blur: 11 } });
  const saved = await config('save');
  assert.equal(saved.ok, true);
  assert.equal(history()[0].actorKind, 'ai');
  assert.equal(history()[0].actor, profileRoom().card.name);
  assert.equal(history()[0].id, saved.historyId);
  const list = await invoke('desktop_read');
  assert.deepEqual(list.configs, [{ name, scope: 'chat', revision: saved.revision }]);
  assert.doesNotMatch(JSON.stringify(list.configs), /Lanterns|html|window|bytes/);
  assert.equal(core().state().desktopConfigs[room][0].appearanceOnly, true);
  await invoke('desktop_update', { preset: 'gruvbox', decoration: '', wallpaper: { action: 'reset' } });
  await restart();
  assert.equal(decoration(), undefined);
  assert.equal(wallpaper(), undefined);
  const applied = await config('apply', { revision: saved.revision });
  assert.equal(applied.ok, true);
  assert.equal(history()[0].id, applied.historyId);
  assert.equal(history()[0].actorKind, 'ai');
  assert.equal(history()[0].scopeType, 'chat');
  assert.equal(style(), '#88c0d0');
  assert.equal(decoration(), '<b>Lanterns</b>');
  assert.deepEqual(wallpaper(), bytes);
  assert.equal(core().state().desktopAppearances.chats[chat].data.theme.surfaces.composer.blur, 11);
  assert.equal(core().state().desktopAppearances.rooms[room], undefined);
  const after = thread();
  assert.ok(after.recentActions.some(item => item.summary === 'Apply desktop'));
  assert.doesNotMatch(JSON.stringify(after.recentActions), /Lanterns|Lantern room/);
  await undo(applied.historyId);
  assert.equal(style(), '#fabd2f');
  assert.equal(wallpaper(), undefined);
  assert.equal(decoration(), undefined);
  await undo(saved.historyId);
  assert.equal(core().state().desktopConfigs[room], undefined);
  assert.equal(style(), '#fabd2f', 'Undo of saving a name leaves the current desktop alone');
  await undo(saved.historyId, 'restore');
  assert.equal(core().state().desktopConfigs[room][0].name, name);
  assert.equal(thread().chat.leaf, after.chat.leaf);
  assert.equal(thread().turns.length, after.turns.length);
  const manual = await act('desktopConfigApply', { room, chat, id: core().state().desktopConfigs[room][0].id });
  assert.equal(manual.windows, undefined);
  assert.equal(decoration(), '<b>Lanterns</b>');
  assert.deepEqual(wallpaper(), bytes);
});

test('manual desktop layouts restore a room app and view across restarts, preserving progress and grants', async t => {
  const { act, core, room, chat, other, restart, thread, profileRoom } = await fixture(t);
  const name = 'Harbor';
  const { app } = await act('vaultSaveApp', { room, title: 'Lantern', html: '<button>Beacon</button>' });
  const presentation = { mode: 'dialogue', desktopApp: 'vault-' + app.id };
  const plain = { mode: 'studio', desktopApp: null };
  const base = { room, scope: 'room', name, windows: [{ id: presentation.desktopApp, hidden: true }, { id: 'settings' }] };
  const save = extra => act('desktopConfigSave', { ...base, presentation, ...extra });
  for (const invalid of [{ ...plain, mode: 'split' }, { ...plain, desktopApp: 'notes' }])
    await assert.rejects(save({ presentation: invalid }), /Choose/);
  await assert.rejects(save({ room: other }), /unavailable/);
  const { config } = await save({ expectedUpdated: null });
  assert.equal(config.windows.length, 1);
  assert.equal(config.windows[0].hidden, true);
  await assert.rejects(save({ expectedUpdated: null }), /changed/);
  await act('vaultSaveState', { room, appId: app.id, version: 1, state: { beacon: 3 } });
  const grants = profileRoom().noteGrants;
  const initial = thread();
  await restart();
  assert.deepEqual(core().state().desktopConfigs[room][0].presentation, presentation);
  const apply = extra => act('desktopConfigApply', { room, scope: 'room', id: config.id, currentPresentation: plain,
    currentWindows: [], expectedUpdated: config.updatedAt, ...extra });
  await assert.rejects(apply({ room: other }), /not found/);
  await assert.rejects(apply({ expectedUpdated: config.updatedAt - 1 }), /changed/);
  const applied = await apply();
  assert.deepEqual(applied.presentation, presentation);
  const history = mode => act('desktopUndo', { room, chat, entryId: applied.historyId, mode });
  const previous = await history('undo');
  assert.deepEqual(previous.windows, []);
  assert.deepEqual(previous.presentation, plain);
  assert.deepEqual((await history('restore')).presentation, presentation);
  const old = await act('desktopConfigSave', { ...base, name: 'Window list' });
  const legacy = await apply({ id: old.config.id, expectedUpdated: old.config.updatedAt });
  assert.deepEqual(legacy.windows, old.config.windows);
  assert.equal(legacy.presentation, undefined);
  assert.deepEqual(JSON.parse(core().vaultApp(app.id, room).state), { beacon: 3 });
  assert.deepEqual(profileRoom().noteGrants, grants);
  assert.equal(thread().chat.leaf, initial.chat.leaf);
  assert.equal(thread().turns.length, initial.turns.length);
  await act('vaultShareApp', { appId: app.id, fromRoom: room, targetRoom: other });
  const shared = await save({ room: other });
  const useOther = () => apply({ id: shared.config.id, room: other, expectedUpdated: shared.config.updatedAt });
  assert.deepEqual((await useOther()).presentation, presentation);
  await act('vaultUnshareApp', { appId: app.id, room: other });
  const missing = { ...presentation, desktopApp: null, missing: true };
  assert.deepEqual((await useOther()).presentation, missing);
  assert.deepEqual((await apply()).presentation, presentation);
  await act('vaultDeleteApp', { room, appId: app.id });
  assert.deepEqual((await apply()).presentation, missing);
  assert.deepEqual((await history('restore')).presentation, missing);
});

test('AI configurations respect owner overwrites, room ownership, manual arrangements, global Pause and rechecks', async t => {
  const { act, invoke, core, room, chat, other, requests, send, done, script } = await modelTools(t);
  const named = args => invoke('desktop_config', args);
  const name = 'Office';
  await act('desktopConfigSave', { room: other, scope: 'room', name: 'Different room' });
  for (const args of [
    { action: 'apply', name: 'Different room' }, { action: 'save', name, room: other },
    { action: 'save', name, scope: 'global' }, { action: 'save', name: '  ' },
    { action: 'save', name: 'a'.repeat(65) }, { action: 'delete', name },
  ]) assert.ok((await named(args)).error);
  assert.deepEqual((await invoke('desktop_read')).configs, []);
  const saved = await named({ action: 'save', scope: 'room', name });
  assert.equal(saved.scope, 'room');
  assert.ok((await named({ action: 'save', name })).error);
  await act('desktopAppearance', { scope: 'room', room, look: { accent: '#317785' } });
  const manual = await act('desktopConfigSave', { room, name, scope: 'room', windows: [{id:'notes'}],
    presentation: { mode: 'dialogue', desktopApp: null } });
  await assert.rejects(act('desktopUndo', { room, entryId: saved.historyId }), /changed/);
  assert.match((await named({ action: 'apply', name, revision: saved.revision })).error, /changed/);
  const applied = await named({ action: 'apply', name });
  assert.equal(applied.ok, true);
  assert.doesNotMatch(JSON.stringify(applied), /notes|windows|presentation|dialogue/);
  const restored = await act('desktopUndo', { room, chat, entryId: applied.historyId, mode: 'restore' });
  assert.equal(restored.windows, undefined);
  assert.equal(restored.presentation, undefined);
  const paused = { id:'builtin-desktop-styling', paused:true };
  script(async body => {
    if (results(body).length) return reply;
    assert.ok(body.tools.some(tool => tool.function.name === 'desktop_config'));
    await act('appPause', paused);
    return tools(call('desktop_config', { action: 'save', name:'Blocked' }, 'denied'));
  });
  await send();
  await done();
  assert.match(results(requests.at(-1))[0].error, /paused/);
  assert.equal(core().state().desktopConfigs[room].length, 1);
  script(() => reply);
  await send();
  await done();
  assert.ok(!requests.at(-1).tools?.some(tool => tool.function.name.startsWith('desktop_')));
  assert.equal((await act('desktopConfigApply', { room, chat, id: manual.config.id })).windows[0].id, 'notes');
});
