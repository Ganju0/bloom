import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

async function propose(t, kind) {
  const f = await fixture(t);
  const reviewedHtml = '<!-- bloom:' + kind + ' --><title>Rain</title><canvas></canvas>\n';
  f.script(() => ({content:'```html\n' + reviewedHtml + '```'}));
  await f.send();
  await f.done();
  assert.ok(f.requests[0].messages.some(m => m.content?.includes('bloom:' + kind)));
  const source = {room:f.room, chat:f.chat, turn:f.thread().chat.leaf, reviewedHtml};
  assert.equal(f.profileRoom().vaultApps.length, kind==='app' ? 1 : 0);
  assert.equal(f.core().wallpaper(f.room, 'mobile'), undefined);
  return {f, source};
}

test('wallpaper requires the reviewed assistant document and persists separately per display', async t => {
  const {f, source} = await propose(t, 'wallpaper');
  const set = values => f.act('htmlWallpaper', {...source, view:'both', ...values});
  await assert.rejects(set({room:f.other}), /another room/);
  await assert.rejects(set({view:'all'}), /Unknown display/);
  await assert.rejects(set({turn:f.thread().turns.find(x => x.role === 'user').id}), /assistant/);
  await assert.rejects(set({reviewedHtml:undefined}), /Review/);
  await assert.rejects(set({reviewedHtml:'stale'}), /changed/);
  await set();
  await f.restart();
  for (const view of ['desktop','mobile']) {
    assert.equal(Buffer.from(f.core().wallpaper(f.room, view)).toString(), source.reviewedHtml);
    assert.equal(f.core().background(f.room,view), undefined);
    assert.equal(f.core().wallpaper(f.other,view), undefined);
  }
  await f.act('wallpaper', {room:f.room,view:'desktop',image:null});
  assert.equal(f.core().wallpaper(f.room,'desktop'), undefined);
  assert.ok(f.core().wallpaper(f.room,'mobile'));
});

test('standalone apps have room-local launchers, independent revisions and reversible removal', async t => {
  const {f, source} = await propose(t, 'app');
  const install = values => f.act('vaultSaveApp', {...source, install:true,title:'Rain',...values});
  await assert.rejects(install({reviewedHtml:undefined}), /Review/);
  await assert.rejects(install({reviewedHtml:'stale'}), /changed/);
  await assert.rejects(install({room:f.other}), /another room/);
  const [app] = f.profileRoom().vaultApps;
  await assert.rejects(install(), /Already installed/);
  await f.restart();
  const launcher = f.profileRoom().vaultApps[0];
  assert.deepEqual({...launcher},{ id: app.id, room: f.room, homeRoom: f.room, shared: false, version: 1, title: 'Rain', sourceTurn: source.turn });
  assert.deepEqual(f.core().state().rooms.find(r => r.id === f.other).vaultApps, []);
  const target = {appId:app.id,room:f.room};
  await install({...target, expectedVersion:1});
  await assert.rejects(f.act('vaultSaveState', {...target, state:{}, version:1}), /changed/);
  await f.act('vaultSaveState', {...target, state:{drops:5}, version:2});
  await f.act('vaultDeleteApp',target);
  assert.deepEqual(f.profileRoom().vaultApps, []);
  await f.act('vaultRestoreApp',target);
  assert.equal(f.profileRoom().vaultApps[0].version,2);
});
