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
    const renderedRes = await fetch(`${srv.url}/vault-app?id=${encodeURIComponent(appId)}`);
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
    assert.notEqual(clonedApp.id, appId);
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
