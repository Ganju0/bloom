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
    assert.ok(core.vaultApp(savedV1.id).html.includes('Dice v1'));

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
    assert.equal(core.vaultApp(savedV1.id), null);
    assert.equal(core.canvasLibrary(roomA, chat2).trashedApps.length, 1);
    await core.action('vaultRestoreApp', { room: roomA, appId: savedV1.id });
    assert.ok(core.vaultApp(savedV1.id));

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

    const vaultRes = await get(`/vault-app?id=${encodeURIComponent(savedV1.id)}`);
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
    await core.close();
    const reopened = createCore(join(dir, 'bloom.db'));
    const reopenedApp = reopened.vaultApp(savedV1.id);
    assert.ok(reopenedApp);
    assert.equal(reopenedApp.version, 3);
    assert.deepEqual(JSON.parse(reopenedApp.state), { vaultSecret: 'VAULT_PRIVATE_STATE_DO_NOT_LEAK' });
    await reopened.close();
  } finally {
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
