import { createServer as createHttpServer } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { app as createServer } from '../server/index.mjs';
import { sanitizeDownloadFilename } from '../server/canvas.mjs';

const diceHtmlV1 = `<!doctype html><html><head><title>Dice Roller v1</title></head><body><h1>Dice v1</h1></body></html>`;
const diceHtmlV2 = `<!doctype html><html><head><title>Dice Roller v2</title></head><body><h1>Dice v2</h1></body></html>`;

function makeFetcher(htmlReply) {
  const sentPrompts = [];
  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/models')) {
      return Response.json({ data: [{ id: 'canvas-model' }] });
    }
    if (u.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body || '{}');
      sentPrompts.push(body);
      const reply = typeof htmlReply === 'function' ? htmlReply(sentPrompts.length) : htmlReply;
      return Response.json({
        choices: [{ message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
      });
    }
    return new Response('Not found', { status: 404 });
  };
  return { fetcher, sentPrompts };
}

async function waitForIdle(core, chatId) {
  for (let i = 0; i < 80; i++) {
    if (!core.state().jobs.some((j) => j.chat === chatId && j.status === 'running')) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for chat job');
}

async function sendMsg(core, chatId, text, modelRef) {
  const th = core.thread(chatId);
  await core.action('generate', {
    chat: chatId,
    leaf: th.chat.leaf,
    contextId: th.chat.contextId,
    text,
    ...modelRef,
  });
  await waitForIdle(core, chatId);
}

test('sanitizeDownloadFilename strips unsafe characters and appends .html', () => {
  assert.equal(sanitizeDownloadFilename('Dice Roller v1'), 'Dice-Roller-v1.html');
  assert.equal(sanitizeDownloadFilename('../../etc/passwd'), 'etc-passwd.html');
  assert.equal(sanitizeDownloadFilename('   ', 'vault-app'), 'vault-app.html');
  assert.equal(sanitizeDownloadFilename('widget.html'), 'widget.html');
});

test('versioned canvas saves, reversible undo, clear, cap at 50, and branch isolation on fork', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-cv-'));
  try {
    const { fetcher } = makeFetcher('Here is your tool:\n```html\n' + diceHtmlV1 + '\n```');
    const core = createCore(join(dir, 'bloom.db'), { fetcher });
    const room = core.state().rooms[0].id;
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['canvas-model'] });
    const modelRef = { profile: { connection: conn.connection, model: 'canvas-model', context: 16384, reserve: 128 } };
    const chatId = core.state().chats[0].id;

    await sendMsg(core, chatId, 'Build a dice roller', modelRef);

    const thread = core.thread(chatId);
    const turn = thread.turns.find((t) => t.role === 'assistant' && t.content.includes('```html'));
    assert.ok(turn);

    const scope = { chat: chatId, turn: turn.id, leaf: thread.chat.leaf, contextId: thread.chat.contextId, revision: turn.revision };

    // 1. Save v1, duplicate v1 (ignored), then v2, then v3
    await core.action('game', { ...scope, state: { rolls: [4], secretNote: 'PRIVATE_SAVE_1' } });
    await core.action('game', { ...scope, state: { rolls: [4], secretNote: 'PRIVATE_SAVE_1' } });
    await core.action('game', { ...scope, state: { rolls: [4, 6], secretNote: 'PRIVATE_SAVE_2' } });
    await core.action('game', { ...scope, state: { rolls: [4, 6, 2], secretNote: 'PRIVATE_SAVE_3' } });

    const list1 = await core.action('canvasSaveVersions', { chat: chatId, turn: turn.id });
    assert.equal(list1.versions.length, 3, 'duplicate consecutive saves should not add redundant versions');
    assert.deepEqual(JSON.parse(list1.currentState), { rolls: [4, 6, 2], secretNote: 'PRIVATE_SAVE_3' });

    // 2. Undo last save (no versionId) -> restores v2 and records a 'restore' version
    await core.action('canvasRestoreSave', scope);
    const list2 = await core.action('canvasSaveVersions', { chat: chatId, turn: turn.id });
    assert.equal(list2.versions.length, 4);
    assert.equal(list2.versions[0].kind, 'restore');
    assert.deepEqual(JSON.parse(list2.currentState), { rolls: [4, 6], secretNote: 'PRIVATE_SAVE_2' });

    // 3. Clear save -> sets state to null and records 'clear' version; restore brings v1 back!
    await core.action('canvasClearSave', scope);
    assert.equal(core.canvas(turn.id).state, null);
    const list3 = await core.action('canvasSaveVersions', { chat: chatId, turn: turn.id });
    assert.equal(list3.versions[0].kind, 'clear');
    const v1Entry = list3.versions[list3.versions.length - 1];
    await core.action('canvasRestoreSave', { ...scope, versionId: v1Entry.id });
    assert.deepEqual(JSON.parse(core.canvas(turn.id).state), { rolls: [4], secretNote: 'PRIVATE_SAVE_1' });

    // 4. Forking the branch keeps save history independent
    await core.action('branch', {
      chat: chatId,
      turn: turn.id,
      leaf: thread.chat.leaf,
      contextId: thread.chat.contextId,
    });
    const forkedThread = core.thread(chatId);
    const forkedTurn = forkedThread.turns.find((t) => t.id === forkedThread.chat.leaf);
    assert.notEqual(forkedTurn.id, turn.id);
    // Fork inherited current state & version history
    assert.deepEqual(JSON.parse(core.canvas(forkedTurn.id).state), { rolls: [4], secretNote: 'PRIVATE_SAVE_1' });
    const forkVersions = await core.action('canvasSaveVersions', { chat: chatId, turn: forkedTurn.id });
    assert.ok(forkVersions.versions.length >= 5);

    // Mutating the fork does NOT mutate the original sibling turn
    await core.action('game', {
      chat: chatId,
      turn: forkedTurn.id,
      leaf: forkedThread.chat.leaf,
      contextId: forkedThread.chat.contextId,
      revision: forkedTurn.revision,
      state: { rolls: [20], branch: 'fork-only' },
    });
    assert.deepEqual(JSON.parse(core.canvas(turn.id).state), { rolls: [4], secretNote: 'PRIVATE_SAVE_1' });
    assert.deepEqual(JSON.parse(core.canvas(forkedTurn.id).state), { rolls: [20], branch: 'fork-only' });

    // 5. Bounded history cap at 50 versions
    for (let i = 0; i < 55; i++) {
      await core.action('game', {
        chat: chatId,
        turn: forkedTurn.id,
        leaf: forkedThread.chat.leaf,
        contextId: forkedThread.chat.contextId,
        revision: forkedTurn.revision,
        state: { step: i },
      });
    }
    const capped = await core.action('canvasSaveVersions', { chat: chatId, turn: forkedTurn.id });
    assert.equal(capped.versions.length, 50);

    core.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('room-wide canvas library, hide/unhide, HTML Vault versioning/rollback/trash, HTTP endpoints, and zero prompt leakage', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-vault-'));
  try {
    let replyNum = 0;
    const { fetcher, sentPrompts } = makeFetcher(() => {
      replyNum += 1;
      return replyNum === 1
        ? 'v1:\n```html\n' + diceHtmlV1 + '\n```'
        : 'v2:\n```html\n' + diceHtmlV2 + '\n```';
    });
    const service = createServer({ directory: dir, fetcher });
    const { core } = service;
    const roomA = core.state().rooms[0].id;
    const roomB = (await core.action('room', { name: 'Other Room' })).room;
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['canvas-model'] });
    const modelRef = { profile: { connection: conn.connection, model: 'canvas-model', context: 16384, reserve: 128 } };

    const chat1 = core.state().chats.find((c) => c.room === roomA).id;
    await sendMsg(core, chat1, 'Make dice v1', modelRef);
    const turn1 = core.thread(chat1).turns.find((t) => t.role === 'assistant' && t.content.includes('```html'));

    // Second chat in same roomA
    const chat2 = (await core.action('new', { room: roomA })).chat;
    await sendMsg(core, chat2, 'Make dice v2', modelRef);
    const turn2 = core.thread(chat2).turns.find((t) => t.role === 'assistant' && t.content.includes('```html'));

    // Room-wide library from chat2 sees turn2 in chatCanvases and turn1 in roomCanvases
    const lib0 = core.canvasLibrary(roomA, chat2);
    assert.equal(lib0.chatCanvases.length, 1);
    assert.equal(lib0.chatCanvases[0].turnId, turn2.id);
    assert.equal(lib0.roomCanvases.length, 1);
    assert.equal(lib0.roomCanvases[0].turnId, turn1.id);

    // Hide turn2 from Canvas list (chat transcript stays intact!) and restore it
    await core.action('canvasHide', { chat: chat2, turn: turn2.id });
    const libHidden = core.canvasLibrary(roomA, chat2);
    assert.equal(libHidden.chatCanvases.length, 0);
    assert.equal(libHidden.hiddenCanvases.length, 1);
    assert.ok(core.thread(chat2).turns.some((t) => t.id === turn2.id), 'hiding from Canvas must keep chat message intact');
    await core.action('canvasUnhide', { chat: chat2, turn: turn2.id });
    assert.equal(core.canvasLibrary(roomA, chat2).chatCanvases.length, 1);

    // Save turn1 to HTML Vault (v1)
    const savedV1 = (
      await core.action('vaultSaveApp', {
        room: roomA,
        title: 'Dice Roller',
        description: 'Reusable dice widget',
        note: 'First version',
        chat: chat1,
        turn: turn1.id,
      })
    ).app;
    assert.equal(savedV1.version, 1);
    assert.equal(savedV1.title, 'Dice Roller');

    // Cross-room isolation: roomB cannot see or update roomA's Vault app or canvas
    assert.equal(core.canvasLibrary(roomB, '').vaultApps.length, 0);
    await assert.rejects(
      () => core.action('vaultSaveApp', { room: roomB, title: 'Steal', chat: chat1, turn: turn1.id }),
      /another room/i,
    );

    // Update Vault app to v2 from turn2, and reject stale expectedVersion
    const savedV2 = (
      await core.action('vaultSaveApp', {
        room: roomA,
        appId: savedV1.id,
        expectedVersion: 1,
        title: 'Dice Roller Pro',
        note: 'Upgraded to v2',
        chat: chat2,
        turn: turn2.id,
      })
    ).app;
    assert.equal(savedV2.version, 2);

    await assert.rejects(
      () =>
        core.action('vaultSaveApp', {
          room: roomA,
          appId: savedV1.id,
          expectedVersion: 1,
          title: 'Stale overwrite',
          html: diceHtmlV1,
        }),
      /changed elsewhere/i,
    );

    // Rollback to v1 creates non-destructive v3
    const versions = await core.action('vaultAppVersions', { room: roomA, appId: savedV1.id });
    assert.equal(versions.versions.length, 2);
    const v1Ver = versions.versions.find((v) => v.version === 1);
    const rolled = (
      await core.action('vaultRollbackApp', { room: roomA, appId: savedV1.id, versionId: v1Ver.id })
    ).app;
    assert.equal(rolled.version, 3);
    assert.equal(rolled.title, 'Dice Roller');
    assert.ok(core.vaultApp(savedV1.id, roomA).html.includes('Dice v1'));

    // Save Vault app state & verify persistence + zero prompt leakage
    await core.action('vaultSaveState', {
      room: roomA,
      appId: savedV1.id,
      state: { vaultSecret: 'VAULT_PRIVATE_STATE_DO_NOT_LEAK' },
    });

    // Trigger another chat message and assert Vault HTML/state never leak into model prompt
    await sendMsg(core, chat2, 'Say hello', modelRef);
    const lastPrompt = JSON.stringify(sentPrompts[sentPrompts.length - 1]);
    assert.equal(lastPrompt.includes('VAULT_PRIVATE_STATE_DO_NOT_LEAK'), false);
    assert.equal(lastPrompt.includes('Reusable dice widget'), false);

    // Soft delete -> Trash -> Restore
    await core.action('vaultDeleteApp', { room: roomA, appId: savedV1.id, permanent: false });
    assert.equal(core.vaultApp(savedV1.id, roomA), null);
    assert.equal(core.canvasLibrary(roomA, chat2).trashedApps.length, 1);
    await core.action('vaultRestoreApp', { room: roomA, appId: savedV1.id });
    assert.ok(core.vaultApp(savedV1.id, roomA));

    // Exercise the same routes in restricted test environments where Node cannot listen.
    const server = createHttpServer(service.handle);
    let get;
    try {
      await new Promise((resolve, reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
      t.after(() => server.close());
      const base = 'http://127.0.0.1:' + server.address().port;
      get = path => fetch(base + path);
    } catch (err) {
      if (err.code !== 'EPERM') throw err;
      t.diagnostic('Loopback socket denied. Exercising the HTTP handler in process.');
      get = async url => {
        const headers = new Headers();
        let status, body;
        await service.handle({method:'GET',url}, {
          setHeader: (name,value) => headers.set(name,value),
          writeHead(code, fields) {
            status = code;
            for (const [key,val] of Object.entries(fields)) headers.set(key,val);
          },
          end(data) { body = data; },
        });
        return new Response(body, {headers,status});
      };
    }

    await core.action('htmlWallpaper', {
      room:roomA, chat:chat1, turn:turn1.id, view:'mobile', reviewedHtml:diceHtmlV1+'\n',
    });
    const target = '?id=' + encodeURIComponent(roomA) + '&view=mobile';
    const live = await get('/api/wallpaper' + target);
    assert.equal(live.status, 200);
    const policy = live.headers.get('content-security-policy');
    assert.match(policy, /sandbox allow-scripts;/);
    assert.match(policy, /default-src 'none'/);
    const liveBody = (await live.text()).trim();
    assert.match(liveBody, /color-scheme:\s*dark/i);
    assert.ok(liveBody.includes('<h1>Dice v1</h1>'));
    assert.equal((await get('/api/background' + target)).status, 404);

    const noRoomRes = await get(`/vault-app?id=${encodeURIComponent(savedV1.id)}`);
    assert.equal(noRoomRes.status, 404);
    const vaultRes = await get(`/vault-app?id=${encodeURIComponent(savedV1.id)}&room=${encodeURIComponent(roomA)}`);
    assert.equal(vaultRes.status, 200);
    assert.match(vaultRes.headers.get('content-security-policy') || '', /sandbox allow-scripts/);
    const vaultBody = await vaultRes.text();
    assert.ok(vaultBody.includes('Dice v1'));
    assert.ok(vaultBody.includes('VAULT_PRIVATE_STATE_DO_NOT_LEAK'));
    assert.ok(vaultBody.includes("new SubmitEvent('submit'"));

    const dlRes = await get(`/api/vault-download?id=${encodeURIComponent(savedV1.id)}`);
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition') || '', /attachment; filename="Dice-Roller\.html"/);
    assert.equal((await dlRes.text()).trim(), diceHtmlV1);

    const libRes = await get(`/api/canvas-library?room=${encodeURIComponent(roomA)}&chat=${encodeURIComponent(chat2)}`);
    assert.equal(libRes.status, 200);
    const libJson = await libRes.json();
    assert.equal(libJson.vaultApps.length, 1);

    // Persistence across DB reopen
    core.close();
    const reopened = createCore(join(dir, 'bloom.db'));
    const reopenedApp = reopened.vaultApp(savedV1.id, roomA);
    assert.ok(reopenedApp);
    assert.equal(reopenedApp.version, 3);
    assert.deepEqual(JSON.parse(reopenedApp.state), { vaultSecret: 'VAULT_PRIVATE_STATE_DO_NOT_LEAK' });
    await reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('branch-linked vault app saves isolate story branches, inherit ancestors, and survive tree backup/restore', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-branch-save-'));
  const { fetcher } = makeFetcher('Found gold.');
  const core = createCore(join(dir, 'bloom.db'), { fetcher });
  try {
    const initialChat = core.state().chats[0];
    const room = initialChat.room;
    const chatId = initialChat.id;
    const conn = await core.action('connect', { name: 'Local', url: 'http://127.0.0.1:8080/v1', models: ['canvas-model'] });
    const modelRef = { profile: { connection: conn.connection, model: 'canvas-model', context: 16384, reserve: 128 } };
    const rootLeaf = core.thread(chatId).chat.leaf;

    const saved = await core.action('vaultSaveApp', {
      room,
      title: 'Quest Log',
      html: '<!doctype html><html><body>Quest</body></html>',
    });
    const appId = saved.app.id;

    // Seed global save first
    await core.action('vaultSaveState', { room, appId, version: 1, state: { gold: 10, branch: 'root' } });
    assert.deepEqual(JSON.parse(core.vaultApp(appId).state), { gold: 10, branch: 'root' });

    // Enable branch-linked saves -> seeds rootLeaf with current global state
    const linked = await core.action('vaultSetBranchLinked', {
      room,
      appId,
      branchLinked: true,
      chat: chatId,
      leaf: rootLeaf,
    });
    assert.equal(linked.app.branchLinked, true);

    // Create branch A (child of rootLeaf) and branch B (sibling child of rootLeaf)
    await sendMsg(core, chatId, 'Go North', modelRef);
    const turnsAfterA = core.thread(chatId).turns;
    const northUser = turnsAfterA.find((t) => t.content === 'Go North');
    const northReply = turnsAfterA.find((t) => t.parent === northUser.id);
    assert.ok(northUser && northReply);

    await core.action('select', { chat: chatId, turn: rootLeaf });
    await sendMsg(core, chatId, 'Go South', modelRef);
    const turnsAfterB = core.thread(chatId).turns;
    const southUser = turnsAfterB.find((t) => t.content === 'Go South');
    const southReply = turnsAfterB.find((t) => t.parent === southUser.id);
    assert.ok(southUser && southReply);

    // Before saving on branches, both inherit ancestor rootLeaf state
    assert.deepEqual(JSON.parse(core.vaultApp(appId, chatId, northReply.id).state), { gold: 10, branch: 'root' });
    assert.deepEqual(JSON.parse(core.vaultApp(appId, chatId, southReply.id).state), { gold: 10, branch: 'root' });

    // Save distinct states on northUser and southReply
    await core.action('vaultSaveState', { room, appId, version: 1, chat: chatId, leaf: northUser.id, state: { gold: 99, branch: 'north' } });
    await core.action('vaultSaveState', { room, appId, version: 1, chat: chatId, leaf: southReply.id, state: { gold: 5, branch: 'south' } });

    // Child northReply inherits northUser's save; southReply has its own save
    assert.deepEqual(JSON.parse(core.vaultApp(appId, chatId, northReply.id).state), { gold: 99, branch: 'north' });
    assert.deepEqual(JSON.parse(core.vaultApp(appId, chatId, southReply.id).state), { gold: 5, branch: 'south' });

    // Branch-linked app must reject saves without chat/leaf rather than overwriting global state
    await assert.rejects(
      core.action('vaultSaveState', { room, appId, version: 1, state: { gold: 666 } }),
      /active chat branch/i,
    );

    // Tree backup and restore preserves branch-linked saves on the NEW restored chat's remapped turns
    const bk = await core.action('backupTree', { chat: chatId });
    const restored = await core.action('restoreTree', { chat: chatId, id: bk.id });
    assert.ok(restored.chat && restored.chat !== chatId);
    const restoredTurns = core.thread(restored.chat).turns;
    const restoredNorth = restoredTurns.find((t) => t.content === 'Go North');
    const restoredSouth = restoredTurns.find((t) => t.content === 'Go South');
    const restoredSouthReply = restoredTurns.find((t) => t.parent === restoredSouth.id);
    assert.ok(restoredNorth && restoredSouthReply);
    assert.deepEqual(JSON.parse(core.vaultApp(appId, restored.chat, restoredNorth.id).state), { gold: 99, branch: 'north' });
    assert.deepEqual(JSON.parse(core.vaultApp(appId, restored.chat, restoredSouthReply.id).state), { gold: 5, branch: 'south' });

    // Disabling branch-linked promotes active branch state back to global state
    const unlinked = await core.action('vaultSetBranchLinked', {
      room,
      appId,
      branchLinked: false,
      chat: restored.chat,
      leaf: restoredNorth.id,
    });
    assert.equal(unlinked.app.branchLinked, false);
    assert.deepEqual(JSON.parse(core.vaultApp(appId).state), { gold: 99, branch: 'north' });

    // Re-enabling after global edits purges stale branch saves instead of resurrecting them
    await core.action('vaultSaveState', { room, appId, version: 1, state: { gold: 50, branch: 'global-v2' } });
    await core.action('vaultSetBranchLinked', { room, appId, branchLinked: true, chat: chatId, leaf: northUser.id });
    assert.deepEqual(JSON.parse(core.vaultApp(appId, chatId, northUser.id).state), { gold: 50, branch: 'global-v2' });
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shared vault apps across rooms keep single app code/versions with isolated per-room saves and groupClone sharing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-shared-apps-'));
  const { fetcher } = makeFetcher('ok');
  const core = createCore(join(dir, 'bloom.db'), { fetcher });
  try {
    const chatA = core.state().chats[0].id;
    const roomA = core.state().chats[0].room;
    const roomBRes = await core.action('saveCard', { version: 2, fields: { name: 'Tavern', first_mes: 'Welcome.', description: 'A tavern.' } });
    const roomB = roomBRes.room;

    // Create Vault app in Room A with initial save state
    const saved = await core.action('vaultSaveApp', {
      room: roomA,
      title: 'Shared Tracker',
      html: '<!doctype html><html><body>v1</body></html>',
    });
    const appId = saved.app.id;
    await core.action('vaultSaveState', { room: roomA, appId, version: 1, state: { hp: 100, where: 'roomA' } });

    // Share into Room B without duplicating app code/versions
    const shared = await core.action('vaultShareApp', { appId, targetRoom: roomB, fromRoom: roomA, copyState: true });
    assert.equal(shared.app.id, appId);
    assert.equal(shared.app.room, roomB);
    assert.equal(shared.app.homeRoom, roomA);
    assert.equal(shared.app.shared, true);

    // Room B gets copied initial save, then diverges cleanly without affecting Room A
    assert.deepEqual(JSON.parse(core.vaultApp(appId, roomB).state), { hp: 100, where: 'roomA' });
    await core.action('vaultSaveState', { room: roomB, appId, version: 1, state: { hp: 42, where: 'roomB' } });
    assert.deepEqual(JSON.parse(core.vaultApp(appId, roomA).state), { hp: 100, where: 'roomA' });
    assert.deepEqual(JSON.parse(core.vaultApp(appId, roomB).state), { hp: 42, where: 'roomB' });

    // Updating code in home Room A updates version seen by Room B (single source of truth)
    await core.action('vaultSaveApp', {
      room: roomA,
      appId,
      title: 'Shared Tracker',
      html: '<!doctype html><html><body>v2</body></html>',
      note: 'Upgrade to v2',
    });
    assert.equal(core.vaultApp(appId, roomB).version, 2);
    assert.ok(core.vaultApp(appId, roomB).html.includes('v2'));

    // Launchers expose app in both rooms with distinct shared flags
    const st = core.state();
    const launcherA = st.rooms.find((r) => r.id === roomA).vaultApps.find((a) => a.id === appId);
    const launcherB = st.rooms.find((r) => r.id === roomB).vaultApps.find((a) => a.id === appId);
    assert.ok(launcherA && !launcherA.shared);
    assert.ok(launcherB && launcherB.shared && launcherB.homeRoom === roomA);

    // groupClone with apps:true shares the same appId instead of duplicating HTML
    const cloned = await core.action('groupClone', {
      sourceRoom: roomA,
      sourceChat: chatA,
      name: 'Party Room',
      members: [roomA, roomB],
      options: { apps: true },
    });
    const groupRoom = cloned.room;
    const groupLauncher = core.state().rooms.find((r) => r.id === groupRoom).vaultApps.find((a) => a.id === appId);
    assert.ok(groupLauncher, 'groupClone should share the existing appId into the new group room');
    assert.equal(groupLauncher.shared, true);
    assert.deepEqual(JSON.parse(core.vaultApp(appId, groupRoom).state), { hp: 100, where: 'roomA' });

    // Unsharing from Room B removes it there while leaving Room A intact
    await core.action('vaultUnshareApp', { appId, room: roomB });
    assert.equal(core.vaultApp(appId, roomB), null);
    assert.ok(core.vaultApp(appId, roomA));
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shared world saves with room authorization, strict revision guard, 409 conflict code, and independent vaultForkApp', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-world-saves-'));
  const core = createCore(join(dir, 'bloom.db'));
  try {
    const r1 = await core.action('room', { name: 'Innkeeper' });
    const r2 = await core.action('room', { name: 'Blacksmith' });
    const r3 = await core.action('room', { name: 'Outsider' });

    const a1 = await core.action('vaultSaveApp', {
      room: r1.room,
      title: 'Tavern Ledger',
      html: '<html><body><h1>Ledger v1</h1></body></html>',
    });
    const a2 = await core.action('vaultSaveApp', {
      room: r2.room,
      title: 'Forge Ledger',
      html: '<html><body><h1>Forge v1</h1></body></html>',
    });
    const a3 = await core.action('vaultSaveApp', {
      room: r3.room,
      title: 'Outsider Ledger',
      html: '<html><body><h1>Outsider v1</h1></body></html>',
    });

    // Private save on a1 before linking
    await core.action('vaultSaveState', { room: r1.room, appId: a1.app.id, state: { privateGold: 5 }, version: 1 });

    // Create shared world save in r1 (no r2 or r3 membership yet)
    const created = await core.action('vaultCreateWorldSave', {
      room: r1.room,
      name: 'Oakshire Campaign',
      initialState: { gold: 100, day: 1 },
    });
    assert.equal(created.worldSave.revision, 1);
    assert.deepEqual(created.worldSave.rooms, [r1.room]);

    // Unapproved rooms cannot see or link the world save
    const outsiderList = await core.action('vaultListWorldSaves', { room: r3.room });
    assert.equal(outsiderList.worldSaves.some((w) => w.id === created.worldSave.id), false);
    await assert.rejects(
      core.action('vaultLinkWorldSave', { room: r3.room, appId: a3.app.id, worldSaveId: created.worldSave.id }),
      /approved participant/i,
    );

    // Approve r2 as participant and link both r1 and r2 apps
    await core.action('vaultShareWorldSave', {
      room: r1.room,
      worldSaveId: created.worldSave.id,
      targetRoom: r2.room,
    });
    const linked1 = await core.action('vaultLinkWorldSave', {
      room: r1.room,
      appId: a1.app.id,
      worldSaveId: created.worldSave.id,
    });
    assert.equal(linked1.app.worldSaveId, created.worldSave.id);
    await core.action('vaultLinkWorldSave', {
      room: r2.room,
      appId: a2.app.id,
      worldSaveId: created.worldSave.id,
    });

    const list1 = await core.action('vaultListWorldSaves', { room: r1.room });
    assert.equal(list1.worldSaves.find((w) => w.id === created.worldSave.id).linkedAppCount, 2);

    // Launcher metadata exposes worldSaveId/Name/Revision for UI
    const launcher1 = core.state().rooms.find((r) => r.id === r1.room).vaultApps.find((v) => v.id === a1.app.id);
    assert.equal(launcher1.worldSaveId, created.worldSave.id);
    assert.equal(launcher1.worldSaveName, 'Oakshire Campaign');
    assert.equal(launcher1.worldSaveRevision, 1);

    // Strict expectedWorldRevision rejects omitted, null, string, and boolean coercions
    for (const badRev of [undefined, null, '1', true, 1.5]) {
      await assert.rejects(
        core.action('vaultSaveState', {
          room: r1.room,
          appId: a1.app.id,
          state: { gold: 0 },
          version: 1,
          ...(badRev !== undefined ? { expectedWorldRevision: badRev } : {}),
        }),
        /integer expectedWorldRevision/i,
      );
    }

    // Room 1 updates shared world save with expectedWorldRevision=1 -> bumps to 2
    const save1 = await core.action('vaultSaveState', {
      room: r1.room,
      appId: a1.app.id,
      state: { gold: 140, day: 2 },
      version: 1,
      expectedWorldRevision: 1,
    });
    assert.equal(save1.worldSaveRevision, 2);

    // Room 2 immediately sees updated shared world save
    const loaded2 = core.vaultApp(a2.app.id);
    assert.deepEqual(JSON.parse(loaded2.state), { gold: 140, day: 2 });
    assert.equal(loaded2.world_save_revision, 2);

    // Stale-revision conflict guard rejects Room 2 writing with stale revision 1 with WORLD_SAVE_CONFLICT code (409)
    await assert.rejects(
      core.action('vaultSaveState', {
        room: r2.room,
        appId: a2.app.id,
        state: { gold: 999 },
        version: 1,
        expectedWorldRevision: 1,
      }),
      (err) => err?.code === 'WORLD_SAVE_CONFLICT' && /changed elsewhere/i.test(err.message),
    );
    assert.deepEqual(JSON.parse(core.vaultApp(a2.app.id).state), { gold: 140, day: 2 });

    // Unlink Room 1 app -> restores access to its private save without disturbing shared world save
    const unlinked1 = await core.action('vaultLinkWorldSave', {
      room: r1.room,
      appId: a1.app.id,
      worldSaveId: null,
    });
    assert.equal(unlinked1.app.worldSaveId, undefined);
    assert.deepEqual(JSON.parse(core.vaultApp(a1.app.id).state), { privateGold: 5 });
    assert.deepEqual(JSON.parse(core.vaultApp(a2.app.id).state), { gold: 140, day: 2 });

    // Fork a2 into r1 with copyState=true -> independent code & independent save (not linked to shared world)
    const forked = await core.action('vaultForkApp', {
      room: r2.room,
      appId: a2.app.id,
      targetRoom: r1.room,
      title: 'Independent Forge Fork',
      copyState: true,
    });
    assert.equal(forked.app.room, r1.room);
    assert.equal(forked.app.forkedFrom, a2.app.id);
    assert.equal(forked.app.worldSaveId, undefined);
    assert.deepEqual(JSON.parse(core.vaultApp(forked.app.id).state), { gold: 140, day: 2 });

    // Fork with copyState=false starts with null state
    const emptyFork = await core.action('vaultForkApp', {
      room: r2.room,
      appId: a2.app.id,
      copyState: false,
    });
    assert.equal(core.vaultApp(emptyFork.app.id).state, null);

    // Updating code/version on fork does NOT affect source app
    await core.action('vaultSaveApp', {
      room: r1.room,
      appId: forked.app.id,
      title: 'Independent Forge Fork',
      html: '<html><body><h1>Fork v2</h1></body></html>',
    });
    assert.equal(core.vaultApp(forked.app.id).version, 2);
    assert.equal(core.vaultApp(a2.app.id).version, 1);

    // Saving state on fork does NOT mutate shared world save
    await core.action('vaultSaveState', {
      room: r1.room,
      appId: forked.app.id,
      state: { gold: 0, forked: true },
      version: 2,
    });
    assert.deepEqual(JSON.parse(core.vaultApp(a2.app.id).state), { gold: 140, day: 2 });

    // groupClone preserves NULL shared world-save state instead of leaking stale private state
    const emptyWs = await core.action('vaultCreateWorldSave', {
      room: r1.room,
      name: 'Empty World',
      initialState: null,
    });
    await core.action('vaultLinkWorldSave', { room: r1.room, appId: a1.app.id, worldSaveId: emptyWs.worldSave.id });
    assert.equal(core.vaultApp(a1.app.id).state, null);
    const r1Chat = core.state().chats.find((c) => c.room === r1.room).id;
    const cloned = await core.action('groupClone', {
      sourceRoom: r1.room,
      sourceChat: r1Chat,
      extraMembers: [r2.room],
      options: { apps: true },
    });
    const clonedApp = core.state().rooms.find((r) => r.id === cloned.room).vaultApps.find((v) => v.title === 'Tavern Ledger');
    assert.ok(clonedApp);
    assert.equal(core.vaultApp(clonedApp.id).state, null);
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('multi-file HTML Vault bundles, path validation, bundle import/export, and sandboxed /vault-app-asset', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-vault-bundle-'));
  const service = createServer({ directory: dir });
  const { core } = service;
  const httpServer = createHttpServer(service.handle);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const srv = { url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => httpServer.close(r)) };
  try {
    const r1 = await core.action('room', { name: 'Builder' });
    const r2 = await core.action('room', { name: 'Player' });
    const saved = await core.action('vaultSaveApp', {
      room: r1.room,
      title: 'Sprite Studio',
      html: '<html><head><link rel="stylesheet" href="styles/main.css"></head><body><script src="app.js"></script></body></html>',
    });
    const appId = saved.app.id;

    // Add CSS, JS, and JSON bundle files
    await core.action('vaultFilePut', {
      room: r1.room,
      appId,
      path: 'styles/main.css',
      content: 'body { color: #fabd2f; }',
    });
    await core.action('vaultFilePut', {
      room: r1.room,
      appId,
      path: 'app.js',
      content: 'console.log("bundle ready");',
    });
    await core.action('vaultFilePut', {
      room: r1.room,
      appId,
      path: 'data/config.json',
      content: JSON.stringify({ theme: 'retro' }),
    });

    const listed = await core.action('vaultFileList', { room: r1.room, appId });
    assert.equal(listed.files.length, 3);
    assert.deepEqual(listed.files.map((f) => f.path), ['app.js', 'data/config.json', 'styles/main.css']);

    // Reject traversal & unsafe paths & unsupported extensions
    await assert.rejects(
      core.action('vaultFilePut', { room: r1.room, appId, path: '../escape.js', content: 'x' }),
      /Invalid bundle file path/i,
    );
    await assert.rejects(
      core.action('vaultFilePut', { room: r1.room, appId, path: '/etc/passwd', content: 'x' }),
      /Invalid bundle file path/i,
    );
    await assert.rejects(
      core.action('vaultFilePut', { room: r1.room, appId, path: 'evil.exe', content: 'x' }),
      /Unsupported bundle file type/i,
    );

    // Cross-room vaultFileList must reject
    await assert.rejects(
      core.action('vaultFileList', { room: r2.room, appId }),
      /not found in this room/i,
    );

    // Rendered /vault-app rewrites relative bundle URLs to path-scoped /vault-app-asset/<id>/<path>
    // and CSP allowlists that app's asset prefix for scripts, styles, media, fonts, and connect.
    const renderedRes = await fetch(`${srv.url}/vault-app?id=${encodeURIComponent(appId)}&room=${encodeURIComponent(r1.room)}`);
    assert.equal(renderedRes.status, 200);
    const csp = renderedRes.headers.get('content-security-policy') || '';
    const expectedPrefix = `${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/`;
    assert.match(csp, /sandbox allow-scripts; default-src 'none'/);
    assert.ok(csp.includes(`script-src 'unsafe-inline' ${expectedPrefix}`), `CSP missing script-src prefix: ${csp}`);
    assert.ok(csp.includes(`style-src 'unsafe-inline' ${expectedPrefix}`), `CSP missing style-src prefix: ${csp}`);
    assert.ok(csp.includes(`img-src ${expectedPrefix}`), `CSP missing img-src prefix: ${csp}`);
    assert.ok(csp.includes(`connect-src ${expectedPrefix}`), `CSP missing connect-src prefix: ${csp}`);
    const renderedHtml = await renderedRes.text();
    assert.ok(renderedHtml.includes(`/vault-app-asset/${encodeURIComponent(appId)}/styles/main.css`));
    assert.ok(renderedHtml.includes(`/vault-app-asset/${encodeURIComponent(appId)}/app.js`));

    // Live HTTP path-scoped /vault-app-asset/<id>/<path> check with sandbox headers
    const assetRes = await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/styles/main.css`);
    assert.equal(assetRes.status, 200);
    assert.match(assetRes.headers.get('content-type') || '', /text\/css/i);
    assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(assetRes.headers.get('content-security-policy') || '', /sandbox/i);
    assert.equal(await assetRes.text(), 'body { color: #fabd2f; }');

    // Legacy query-string /vault-app-asset?id=&path= remains supported
    const legacyRes = await fetch(`${srv.url}/vault-app-asset?id=${encodeURIComponent(appId)}&path=styles/main.css`);
    assert.equal(legacyRes.status, 200);
    assert.equal(await legacyRes.text(), 'body { color: #fabd2f; }');

    // Traversal over HTTP returns 404
    const badRes = await fetch(`${srv.url}/vault-app-asset?id=${encodeURIComponent(appId)}&path=../secret.css`);
    assert.equal(badRes.status, 404);

    // Export bundle and import into room 2
    const exported = await core.action('vaultBundleExport', { room: r1.room, appId });
    assert.equal(exported.bundle.format, 'bloom-vault-bundle');
    assert.equal(exported.bundle.version, 1);
    assert.equal(exported.bundle.files.length, 3);

    const imported = await core.action('vaultBundleImport', { room: r2.room, bundle: exported.bundle });
    assert.equal(imported.fileCount, 3);
    assert.equal(imported.app.room, r2.room);
    assert.equal(imported.app.fileCount, 3);

    const impAsset = await fetch(`${srv.url}/vault-app-asset?id=${encodeURIComponent(imported.app.id)}&path=data/config.json`);
    assert.equal(impAsset.status, 200);
    assert.deepEqual(await impAsset.json(), { theme: 'retro' });

    // Cloning the room with apps=true preserves vault_app_files on the cloned app
    const cloned = await core.action('groupClone', {
      sourceRoom: r1.room,
      sourceChat: r1.chat,
      name: 'Cloned Bundle Room',
      options: { apps: true },
    });
    const clonedLib = core.canvasLibrary(cloned.room, '');
    assert.equal(clonedLib.vaultApps.length, 1);
    const clonedApp = clonedLib.vaultApps[0];
    assert.equal(clonedApp.id, appId);
    assert.equal(clonedApp.fileCount, 3);
    const clonedAsset = await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(clonedApp.id)}/styles/main.css`);
    assert.equal(clonedAsset.status, 200);
    assert.equal(await clonedAsset.text(), 'body { color: #fabd2f; }');

    // Delete a file & verify 404
    await core.action('vaultFileDelete', { room: r1.room, appId, path: 'app.js' });
    const afterDel = await fetch(`${srv.url}/vault-app-asset?id=${encodeURIComponent(appId)}&path=app.js`);
    assert.equal(afterDel.status, 404);

    // Trashing the app hides its assets over HTTP
    await core.action('vaultDeleteApp', { room: r1.room, appId });
    const trashedRes = await fetch(`${srv.url}/vault-app-asset?id=${encodeURIComponent(appId)}&path=styles/main.css`);
    assert.equal(trashedRes.status, 404);
  } finally {
    await srv.close();
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('vault_links old-schema migration drops triggers, preserves rows, and supports per-room links', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'bloom-vl-mig-'));
  try {
    const dbPath = join(dir, 'bloom.sqlite');
    const pre = new DatabaseSync(dbPath);
    pre.exec(`
      CREATE TABLE rooms(id TEXT PRIMARY KEY, card TEXT NOT NULL, image TEXT);
      INSERT INTO rooms VALUES('r1', '{"data":{"name":"R1"}}', NULL);
      CREATE TABLE vault_apps(
        id TEXT PRIMARY KEY, room TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        html TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, state TEXT, chat_id TEXT,
        source_chat TEXT, source_turn TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
      );
      INSERT INTO vault_apps VALUES('a1','r1','App1','','<html></html>',1,NULL,NULL,NULL,NULL,1,1,NULL);
      INSERT INTO vault_apps VALUES('a2','r1','App2','','<html></html>',1,NULL,NULL,NULL,NULL,1,1,NULL);
      CREATE TABLE vault_links(
        id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
        version INTEGER NOT NULL, action TEXT NOT NULL,
        target TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
        target_version INTEGER NOT NULL, name TEXT NOT NULL, value TEXT, icon TEXT,
        created INTEGER NOT NULL, UNIQUE(source,version,action)
      );
      CREATE TABLE vault_link_revisions(
        app TEXT PRIMARY KEY REFERENCES vault_apps ON DELETE CASCADE,
        revision TEXT NOT NULL
      );
      CREATE TRIGGER vault_links_changed AFTER UPDATE OF version,deleted_at ON vault_apps
      BEGIN
        UPDATE vault_links SET value=NULL WHERE (source=NEW.id OR target=NEW.id) AND value IS NOT NULL;
      END;
      CREATE TRIGGER vault_links_removed BEFORE DELETE ON vault_apps
      BEGIN
        UPDATE vault_links SET value=NULL WHERE source=OLD.id AND value IS NOT NULL;
      END;
      CREATE TRIGGER vault_links_revision AFTER UPDATE OF value ON vault_links
      BEGIN
        INSERT OR REPLACE INTO vault_link_revisions(app,revision) VALUES(NEW.target,hex(randomblob(16)));
      END;
      INSERT INTO vault_links VALUES('l1','a1',1,'act','a2',1,'Name','val',NULL,1);
      INSERT INTO vault_link_revisions VALUES('a2','rev1');
    `);
    pre.close();

    const core = createCore(dbPath);
    try {
      const checkDb = new DatabaseSync(dbPath);
      const linkRow = checkDb.prepare('SELECT id, room, value FROM vault_links WHERE id=?').get('l1');
      assert.equal(linkRow?.room, 'r1');
      assert.equal(linkRow?.value, 'val');
      const revRow = checkDb.prepare('SELECT app, room, revision FROM vault_link_revisions WHERE app=?').get('a2');
      assert.equal(revRow?.room, 'r1');
      assert.equal(revRow?.revision, 'rev1');
      checkDb.close();
    } finally {
      core.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('multi-file HTML Vault version rollback restores bundle files, handles bundle-only edits, single-to-multi rollback, and fork snapshots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-vault-rollback-bundle-'));
  const service = createServer({ directory: dir });
  const { core } = service;
  const httpServer = createHttpServer(service.handle);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const srv = { url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => httpServer.close(r)) };
  try {
    const r1 = await core.action('room', { name: 'Deck Room' });

    // v1: HTML + deck.js + styles.css
    const v1 = await core.action('vaultSaveApp', {
      room: r1.room,
      title: 'Retro Deck',
      note: 'v1 seed',
      html: '<html><head><link rel="stylesheet" href="styles.css"></head><body><h1>V1</h1><script src="deck.js"></script></body></html>',
    });
    const appId = v1.app.id;
    await core.action('vaultFilePut', { room: r1.room, appId, path: 'deck.js', content: 'var v="V1";' });
    await core.action('vaultFilePut', { room: r1.room, appId, path: 'styles.css', content: 'body{color:black}' });

    // v2: changed HTML, changed deck.js, deleted styles.css, added extra.json
    const v2 = await core.action('vaultSaveApp', {
      room: r1.room,
      appId,
      expectedVersion: 1,
      title: 'Retro Deck',
      note: 'v2 edit',
      html: '<html><head></head><body><h1>V2</h1><script src="deck.js"></script></body></html>',
    });
    assert.equal(v2.app.version, 2);
    await core.action('vaultFilePut', { room: r1.room, appId, path: 'deck.js', content: 'var v="V2";' });
    await core.action('vaultFileDelete', { room: r1.room, appId, path: 'styles.css' });
    await core.action('vaultFilePut', { room: r1.room, appId, path: 'extra.json', content: '{"v":2}' });

    const versionsBefore = await core.action('vaultAppVersions', { room: r1.room, appId });
    assert.equal(versionsBefore.versions.length, 2);
    const v1Row = versionsBefore.versions.find((v) => v.version === 1);
    const v2Row = versionsBefore.versions.find((v) => v.version === 2);
    assert.equal(v1Row.fileCount, 2);
    assert.equal(v2Row.fileCount, 2);

    // Rollback to v1 -> creates v3 and restores HTML + deck.js + styles.css, removing extra.json
    const rolledToV1 = await core.action('vaultRollbackApp', { room: r1.room, appId, versionId: v1Row.id });
    assert.equal(rolledToV1.app.version, 3);
    assert.equal(rolledToV1.app.fileCount, 2);

    const htmlAfterV1 = await (await fetch(`${srv.url}/vault-app?id=${encodeURIComponent(appId)}&room=${encodeURIComponent(r1.room)}`)).text();
    assert.ok(htmlAfterV1.includes('<h1>V1</h1>'));
    assert.ok(!htmlAfterV1.includes('<h1>V2</h1>'));

    const deckAfterV1 = await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/deck.js`);
    assert.equal(deckAfterV1.status, 200);
    assert.equal(await deckAfterV1.text(), 'var v="V1";');

    const cssAfterV1 = await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/styles.css`);
    assert.equal(cssAfterV1.status, 200);
    assert.equal(await cssAfterV1.text(), 'body{color:black}');

    const extraAfterV1 = await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/extra.json`);
    assert.equal(extraAfterV1.status, 404);

    // Rollback forward to v2 -> creates v4 and restores v2's HTML + deck.js + extra.json, removing styles.css
    const rolledToV2 = await core.action('vaultRollbackApp', { room: r1.room, appId, versionId: v2Row.id });
    assert.equal(rolledToV2.app.version, 4);
    assert.equal(rolledToV2.app.fileCount, 2);
    assert.equal(await (await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/deck.js`)).text(), 'var v="V2";');
    assert.equal((await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/styles.css`)).status, 404);
    assert.equal(await (await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/extra.json`)).text(), '{"v":2}');

    // Bundle-only change (v5 keeps identical HTML, changes only deck.js) -> rollback to v4 restores deck.js
    const v5 = await core.action('vaultSaveApp', {
      room: r1.room,
      appId,
      expectedVersion: 4,
      title: 'Retro Deck',
      note: 'bundle-only edit',
      html: '<html><head></head><body><h1>V2</h1><script src="deck.js"></script></body></html>',
    });
    assert.equal(v5.app.version, 5);
    await core.action('vaultFilePut', { room: r1.room, appId, path: 'deck.js', content: 'var v="V5_ONLY";' });
    const v4Row = (await core.action('vaultAppVersions', { room: r1.room, appId })).versions.find((v) => v.version === 4);
    await core.action('vaultRollbackApp', { room: r1.room, appId, versionId: v4Row.id });
    assert.equal(await (await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(appId)}/deck.js`)).text(), 'var v="V2";');

    // Forking a multi-file app copies bundle files and snapshots v1
    const forked = await core.action('vaultForkApp', { room: r1.room, appId, title: 'Forked Deck' });
    assert.equal(forked.app.fileCount, 2);
    assert.equal(await (await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(forked.app.id)}/deck.js`)).text(), 'var v="V2";');
    const forkVersions = await core.action('vaultAppVersions', { room: r1.room, appId: forked.app.id });
    assert.equal(forkVersions.versions[0].fileCount, 2);

    // Single-file v1 -> multi-file v2 -> rollback to v1 removes added bundle file
    const singleV1 = await core.action('vaultSaveApp', {
      room: r1.room,
      title: 'Single To Multi',
      html: '<html><body><h1>Single V1</h1></body></html>',
    });
    await core.action('vaultSaveApp', {
      room: r1.room,
      appId: singleV1.app.id,
      expectedVersion: 1,
      title: 'Single To Multi',
      html: '<html><body><h1>Multi V2</h1><script src="app.js"></script></body></html>',
    });
    await core.action('vaultFilePut', { room: r1.room, appId: singleV1.app.id, path: 'app.js', content: 'console.log(2);' });
    const singleV1Row = (await core.action('vaultAppVersions', { room: r1.room, appId: singleV1.app.id })).versions.find((v) => v.version === 1);
    assert.equal(singleV1Row.fileCount, 0);
    const backToSingle = await core.action('vaultRollbackApp', { room: r1.room, appId: singleV1.app.id, versionId: singleV1Row.id });
    assert.equal(backToSingle.app.fileCount, 0);
    assert.equal((await fetch(`${srv.url}/vault-app-asset/${encodeURIComponent(singleV1.app.id)}/app.js`)).status, 404);
  } finally {
    await srv.close();
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('vault_app_versions migration adds files_json column and preserves legacy rollback compatibility', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'bloom-vav-mig-'));
  try {
    const dbPath = join(dir, 'bloom.sqlite');
    const seed = createCore(dbPath);
    const r1 = await seed.action('room', { name: 'Legacy Room' });
    const v1 = await seed.action('vaultSaveApp', {
      room: r1.room,
      title: 'Legacy App',
      html: '<html><body>v1</body></html>',
    });
    await seed.action('vaultSaveApp', {
      room: r1.room,
      appId: v1.app.id,
      expectedVersion: 1,
      title: 'Legacy App',
      html: '<html><body>v2</body></html>',
    });
    seed.close();

    // Downgrade vault_app_versions schema to pre-files_json layout
    const pre = new DatabaseSync(dbPath);
    pre.exec(`
      CREATE TABLE vault_app_versions_old (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        html TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      INSERT INTO vault_app_versions_old(id,app_id,version,title,html,note,created_at)
        SELECT id,app_id,version,title,html,note,created_at FROM vault_app_versions;
      DROP TABLE vault_app_versions;
      ALTER TABLE vault_app_versions_old RENAME TO vault_app_versions;
    `);
    pre.close();

    const core = createCore(dbPath);
    try {
      const versions = await core.action('vaultAppVersions', { room: r1.room, appId: v1.app.id });
      const v1Row = versions.versions.find((v) => v.version === 1);
      assert.ok(v1Row);
      assert.equal(v1Row.fileCount, 0);
      const rolled = await core.action('vaultRollbackApp', { room: r1.room, appId: v1.app.id, versionId: v1Row.id });
      assert.equal(rolled.app.version, 3);
      assert.equal(core.vaultApp(v1.app.id, r1.room).html, '<html><body>v1</body></html>');
    } finally {
      core.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
