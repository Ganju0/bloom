// @ts-check
import { exampleBundle } from './web-app-examples.mjs';
import { ensure } from './validation.mjs';
import { validateHtmlCandidate } from './vault-edit.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { extractCanvasTitle, normalizeBundlePath, vaultSaveRevision } from './canvas.mjs';
import { isUtf8 } from 'node:buffer';

function uploadedBundle(files, file, titles) {
  const htmlFile = /\.html?$/i.test(file?.name);
  ensure(htmlFile || /\.bloom(?: \(\d+\))?\.json$/i.test(file?.name), 'Choose an HTML file or a .bloom.json app.');
  // Allow JSON escaping of 512 KB of HTML plus 1 MB of base64-encoded assets.
  const limit = htmlFile ? 512 * 1024 : 5 * 1024 * 1024;
  ensure(file.bytes <= limit, htmlFile ? 'Choose HTML up to 512 KB.' : 'Choose a package up to 5 MB.');
  const source = files.readRaw(file.name);
  ensure(file.at === source.at && file.bytes === source.bytes.length, 'File changed. Reopen it before installing.');
  ensure(isUtf8(source.bytes) && !source.bytes.includes(0), 'Choose a UTF-8 app file.');
  const text = source.bytes.toString('utf8').replace(/^\uFEFF/, '');
  let bundle;
  if (htmlFile) {
    const title = extractCanvasTitle(text, source.name.replace(/\.html?$/i, ''));
    bundle = { format:'bloom-vault-bundle', version:1, title, html:text, files:[] };
  } else {
    try { bundle = JSON.parse(text); } catch { throw Error('Incomplete or invalid Bloom app package.'); }
    ensure(bundle?.format === 'bloom-vault-bundle' && bundle.version === 1 && bundle.entry === 'index.html'
      && typeof bundle.html === 'string' && typeof bundle.title === 'string' && Array.isArray(bundle.files)
      && bundle.files.length <= 32, 'Choose a package saved with Download app.');
    const paths = new Set(['index.html']);
    for (const entry of bundle.files) {
      const path = normalizeBundlePath(entry?.path);
      ensure(path && path === entry.path && !paths.has(path), 'Invalid or duplicate package file path.');
      paths.add(path);
      ensure(entry.encoding === 'base64' && typeof entry.content === 'string' &&
        Buffer.from(entry.content, 'base64').toString('base64') === entry.content, 'Damaged app file in package.');
    }
  }
  const title = bundle.title.trim().slice(0, 80);
  bundle.title = title;
  for (let n = 2; titles.has(bundle.title); n++) {
    const suffix = ' (' + n + ')';
    bundle.title = title.slice(0, 80 - suffix.length) + suffix;
  }
  return bundle;
}

export function vaultCommands({
  builds, files, getRoom, reviewedCanvas, one, transaction, canvas, tasks, appEdits, piAgent, changed, newChat,
  getChat, run, values, installedApps, cancel, live, publish,
}) {
  function checkCopySource(p,room) {
    if (!p.copyState || p.branchLinked===undefined) return;
    const app=canvas.getVaultApp(p.appId,room);
    ensure(app && app.version===p.version && Boolean(app.branch_linked)===p.branchLinked &&
      (app.world_save_id ?? null)===(p.worldSaveId ?? null),
      'The app or save mode changed. Check the source before copying.');
  }
  return {
    async webAppInstall(p) {
      ensure(builds, 'Web App folders are unavailable.');
      getRoom(p.room);
      const target = () => {
        if (p.appId !== undefined) {
          const app = one('SELECT version FROM vault_apps WHERE id=? AND room=? AND deleted_at IS NULL',p.appId,p.room);
          ensure(app && app.version === p.expectedVersion && canvas.webBuild(p.appId,app.version)?.id === p.id,
            'Web App changed. Reopen it before updating.');
        } else {
          ensure(!one(`SELECT 1 FROM web_app_builds b JOIN vault_apps a ON a.id=b.app_id AND b.version=a.version
            JOIN vault_app_availability av ON av.app_id=a.id
            WHERE b.folder=? AND av.room=? AND av.enabled=1 AND a.deleted_at IS NULL`,p.id,p.room),
            'Already installed. Use Update from folder in the app menu.');
        }
      };
      ensure(typeof p.id==='string','Choose a Web App folder.');
      target();
      // File I/O runs outside the SQLite transaction. Check again after copying,
      // since another device may have installed, updated or trashed this app.
      const build = await builds.publish(p.id);
      const app = transaction(() => {
        getRoom(p.room);
        target();
        return canvas.saveVaultApp({roomId:p.room,appId:p.appId,expectedVersion:p.expectedVersion,
          title:build.name,description:build.description,note:'Web App · '+build.version,html:''},build);
      });
      if (app.version !== p.expectedVersion) {
        tasks.revokeInvalid();
        changed();
      }
      return {app};
    },
    vaultSaveApp(p) {
      getRoom(p.room);
      if (p.install) ensure(p.chat && p.turn && typeof p.reviewedHtml === 'string', 'Review the app first.');
      let html = typeof p.html === 'string' ? p.html : '';
      let initialState = null;
      let sourceChat = null;
      let sourceTurn = null;
      if (p.chat && p.turn) {
        html = reviewedCanvas(p);
        sourceChat = p.chat;
        sourceTurn = p.turn;
        if (p.install && !p.appId)
          ensure(!one('SELECT 1 FROM vault_apps WHERE room=? AND source_turn=? AND deleted_at IS NULL',
            p.room, p.turn), 'Already installed. Manage versions in Canvas.');
        if (p.includeState !== false) {
          initialState = one('SELECT state FROM games WHERE turn=?', sourceTurn)?.state ?? null;
        }
      }
      if (p.requireValid) {
        const v = validateHtmlCandidate(html);
        ensure(v.valid, v.errors[0] || 'Candidate HTML failed static validation.');
      }
      const app = transaction(() =>
        canvas.saveVaultApp({
          roomId: p.room,
          title: p.title,
          description: p.description || '',
          note: p.note || '',
          appId: p.appId,
          expectedVersion: p.expectedVersion,
          html,
          sourceChat,
          sourceTurn,
          initialState,
        }),
      );
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed(sourceChat || '');
      return { app };
    },
    vaultBindChat(p) {
      const room = getRoom(p.room).id;
      ensure(canvas.isAvailableInRoom(p.appId, room), 'App not found in this room.');
      const appRow = ensure(
        one('SELECT id,room,title,chat_id FROM vault_apps WHERE id=? AND deleted_at IS NULL', p.appId),
        'App not found in this room.',
      );
      let chatId = null;
      if (p.create) {
        chatId = transaction(() => newChat(room, { title: p.title || appRow.title, blank: true }).chat);
      } else if (p.chat) {
        const target = getChat(p.chat);
        ensure(target.room === room, 'Choose a chat from this room.');
        chatId = target.id;
      }
      run(
        `INSERT INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at)
         VALUES(?,?,1,?,?,?)
         ON CONFLICT(app_id,room) DO UPDATE SET chat_id=excluded.chat_id, updated_at=excluded.updated_at`,
        appRow.id,
        room,
        chatId,
        Date.now(),
        Date.now(),
      );
      if (appRow.room === room) run('UPDATE vault_apps SET chat_id=? WHERE id=?', chatId, appRow.id);
      changed(chatId || '');
      return { chatId };
    },
    vaultAppVersions(p) {
      getRoom(p.room);
      return canvas.listVaultAppVersions(p.room, p.appId);
    },
    vaultRollbackApp(p) {
      getRoom(p.room);
      const app = transaction(() => canvas.rollbackVaultApp(p.room, p.appId, p.versionId));
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed();
      return { app };
    },
    vaultSaveState(p) {
      getRoom(p.room);
      const res = transaction(() => {
        const appRow = canvas.getVaultApp(p.appId, p.room);
        ensure(appRow,'Saved app not found in this room.');
        const checked = p.expectedSave !== undefined;
        if (appRow.branch_linked) {
          ensure(p.chat && p.leaf, 'Branch-linked app saves require an active chat branch.');
          if (checked) {
            const chat=getChat(p.chat);
            ensure(chat.room===p.room && chat.leaf===p.leaf && (!appRow.chat_id || appRow.chat_id===p.chat),
              'Branch changed elsewhere. Reload before saving.');
            appRow.state=canvas.readBranchState(p.appId,p.chat,p.leaf,p.room);
          }
        }
        if (checked) ensure(p.expectedSave===vaultSaveRevision(appRow,p.chat,p.leaf),
          'App save changed elsewhere. Reload before saving.');
        const saved=appRow.branch_linked
          ? canvas.saveVaultBranchState(p.room, p.appId, p.chat, p.leaf, p.state, p.version)
          : canvas.saveVaultState(p.room, p.appId, p.state, p.version, p.expectedWorldRevision);
        return checked ? {...saved,saveRevision:vaultSaveRevision(appRow,p.chat,p.leaf,
          p.state==null ? null : JSON.stringify(p.state))} : saved;
      });
      if (res?.worldSaveId) changed();
      return res;
    },
    vaultSelection(p) {
      ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas),'Canvas is paused.');
      return canvas.vaultReview(getChat(p.chat),p);
    },
    vaultExpose(p) {
      ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas),'Canvas is paused.');
      const chat=getChat(p.chat);
      if (live.has(chat.id)) ensure(p.leaf===chat.leaf &&
        one("SELECT 1 FROM jobs WHERE chat=? AND target=? AND status='running' AND mode='send'",chat.id,chat.leaf),
        'Wait for the reply to finish, then reload the app.');
      const result=transaction(()=>canvas.vaultReview(chat,p,true));
      if (result.changed) changed(chat.id,'canvas-selection',{appId:p.appId,room:p.room,leaf:p.branchLinked ? p.leaf : null});
      return result;
    },
    vaultSetBranchLinked(p) {
      getRoom(p.room);
      if (p.chat && p.contextId !== undefined) {
        const chat=getChat(p.chat);
        const row=canvas.getVaultApp(p.appId,p.room);
        ensure(row && row.version===p.version && (!row.chat_id || row.chat_id===p.chat)
          && chat.leaf===p.leaf && chat.contextId===p.contextId && !live.has(chat.id),
          'The app or branch changed. Check the current chat first.');
      }
      const app = transaction(() =>
        canvas.setVaultBranchLinked(p.room, p.appId, p.branchLinked, p.chat || null, p.leaf || null),
      );
      changed();
      return { app };
    },
    vaultListWorldSaves(p) {
      getRoom(p.room);
      return { worldSaves: canvas.listWorldSaves(p.room) };
    },
    vaultCreateWorldSave(p) {
      getRoom(p.room);
      const participantRooms = Array.isArray(p.participantRooms)
        ? p.participantRooms.map((r) => getRoom(r).id)
        : [];
      const worldSave = transaction(() =>
        canvas.createWorldSave({
          roomId: p.room,
          name: p.name,
          initialState: p.initialState ?? null,
          participantRooms,
        }),
      );
      changed();
      return { worldSave };
    },
    vaultShareWorldSave(p) {
      getRoom(p.room);
      getRoom(p.targetRoom);
      const worldSave = transaction(() => canvas.shareWorldSave(p.room, p.worldSaveId, p.targetRoom));
      changed();
      return { worldSave };
    },
    vaultLinkWorldSave(p) {
      getRoom(p.room);
      const app = transaction(() => canvas.linkWorldSave(p.room, p.appId, p.worldSaveId || null));
      changed();
      return { app };
    },
    vaultForkApp(p) {
      getRoom(p.room);
      checkCopySource(p,p.room);
      const targetRoomId = p.targetRoom ? getRoom(p.targetRoom).id : p.room;
      const app = transaction(() =>
        canvas.forkVaultApp(p.room, p.appId, {
          targetRoomId,
          chat: p.chat, leaf: p.leaf,
          title: p.title,
          copyState: p.copyState === true,
        }),
      );
      changed();
      return { app };
    },
    vaultDeleteApp(p) {
      getRoom(p.room);
      const res = transaction(() => canvas.deleteVaultApp(p.room, p.appId, !!p.permanent));
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      changed();
      return res;
    },
    displayVisualCheck(p) {
      const chat = getChat(p.chat);
      if (p.leaf !== undefined && String(p.leaf || '') !== String(chat.leaf || '')) {
        return { visualCheck: null, stale: true };
      }
      const visualCheck = values.recordVisualCheck(chat.id, chat.leaf || '', p);
      return { visualCheck };
    },
    displayVisualCheckClear(p) {
      const chat = getChat(p.chat);
      values.clearVisualCheck(chat.id, chat.leaf || '');
      return { cleared: true };
    },
    vaultRestoreApp(p) {
      getRoom(p.room);
      const app = transaction(() => canvas.restoreVaultApp(p.room, p.appId));
      changed();
      return { app };
    },
    vaultShareApp(p) {
      getRoom(p.targetRoom);
      if (p.fromRoom) getRoom(p.fromRoom);
      checkCopySource(p,p.fromRoom);
      const app = transaction(() =>
        canvas.shareVaultApp(p.appId, p.targetRoom, {
          copyState: Boolean(p.copyState), fromRoom: p.fromRoom || null, overwriteState: Boolean(p.overwriteState),
          chat:p.chat, leaf:p.leaf,
        }),
      );
      changed();
      return { app };
    },
    vaultUnshareApp(p) {
      getRoom(p.room);
      const res = transaction(() => canvas.unshareVaultApp(p.appId, p.room));
      tasks.revokeInvalid();
      changed();
      return res;
    },
    vaultFileList(p) {
      getRoom(p.room);
      return { files: canvas.listVaultAppFiles(p.room, p.appId) };
    },
    vaultFilePut(p) {
      getRoom(p.room);
      const file = transaction(() =>
        canvas.putVaultAppFile(p.room, p.appId, {
          path: p.path,
          mime: p.mime,
          content: p.content,
          encoding: p.encoding,
        }),
      );
      changed();
      return { file };
    },
    vaultFileDelete(p) {
      getRoom(p.room);
      const res = transaction(() => canvas.deleteVaultAppFile(p.room, p.appId, p.path));
      changed();
      return res;
    },
    vaultBundleExport(p) {
      getRoom(p.room);
      return { bundle: canvas.exportVaultBundle(p.room, p.appId) };
    },
    vaultBundleImport(p) {
      getRoom(p.room);
      let bundle = p.bundle;
      if (p.example !== undefined) {
        bundle = exampleBundle(p.example);
        const found = tasks.launchers().find(a => a.room === p.room && a.title === bundle.title);
        if (found) return { app: found, existing: true };
      } else if (p.file !== undefined) {
        const titles = new Set(tasks.launchers().filter(a => a.room === p.room).map(a => a.title));
        bundle = uploadedBundle(files, p.file, titles);
      }
      const imported = transaction(() => canvas.importVaultBundle(p.room, bundle));
      changed();
      return imported;
    },
    appInstall: p => publish(p, installedApps.install(p)),
    async appPause(p) {
      let result = {};
      result = installedApps.setPaused(p.id, Boolean(p.paused));
      tasks.revokeInvalid();
      appEdits.revokeInvalid();
      piAgent.revokeInvalid();
      if (p.id === BUILTIN_APP_IDS.canvas && p.paused)
        await cancel([...live.values()].filter((task) => task.vaultWaiting));
      if (p.id === BUILTIN_APP_IDS.view && p.paused) {
        const helpers = [...live.values()].filter((task) => task.view);
        if (helpers.length) await cancel(helpers);
      }
      return publish(p, result);
    },
    appRemove: p => publish(p, installedApps.remove(p.id)),
  };
}
