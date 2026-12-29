// @ts-check
import { BUILTIN_APP_IDS, piGrants, piToolGrant } from './app-tools.mjs';
import { RepetitionError } from './loop-guard.mjs';
import { execHostBash, defaultHostCwd, readHostFile, writeHostFile, editHostFile } from './pi-host-tools.mjs';

export function createPiTool({ toolOptions, installedApps, getRoom, all, recordCanvasRun, piAgent }) {
  return async function executePi({ fn, args, parseError, overBudget, offered }, { chat, answer, controller, conn, profile, task, yieldChatSlot }) {
    let payload, entryLog;
    let stateChanged = false;
    const grant = piToolGrant(fn);
    if (parseError) {
      payload = { error: parseError };
      entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
    } else if (grant === 'piWebApps' && installedApps.isPaused(BUILTIN_APP_IDS.canvas)) {
      payload = { error: 'HTML apps and Canvas are paused.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (grant && (!task.piAccess?.[grant] || !piGrants(toolOptions(chat.room))[grant])) {
      payload = { error: grant === 'piHost' ? 'Pi Agent & shell is off for this character.' : 'HTML Apps are off for this character.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (overBudget) {
      payload = { error: 'Tool call limit reached for this turn.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (!grant || !offered) {
      payload = { error: 'This action was not offered for this reply.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else {
      task.piAccess.running = grant;
      try {
        controller.signal.throwIfAborted();
        if (fn === 'pi_bash') {
          const res = await execHostBash({
            command: args.command,
            cwd: args.cwd || defaultHostCwd(),
            defaultCwd: defaultHostCwd(),
            timeoutSeconds: args.timeout,
            background: Boolean(args.background),
            signal: controller.signal,
          });
          payload = res;
          entryLog = {
            tool: fn,
            status: 'ok',
            background: Boolean(args.background),
            exitCode: Number.isInteger(res.exit_code) ? res.exit_code : undefined,
            at: Date.now(),
          };
        } else if (fn === 'pi_read') {
          payload = await readHostFile({
            signal: controller.signal,
            path: args.path,
            offset: args.offset,
            limit: args.limit,
            defaultCwd: defaultHostCwd(),
          });
          entryLog = { tool: fn, status: 'ok', at: Date.now() };
        } else if (fn === 'pi_write') {
          payload = await writeHostFile({
            signal: controller.signal,
            path: args.path,
            content: args.content,
            defaultCwd: defaultHostCwd(),
          });
          entryLog = { tool: fn, status: 'ok', at: Date.now() };
        } else if (fn === 'pi_edit') {
          payload = await editHostFile({
            signal: controller.signal,
            path: args.path,
            oldText: args.oldText,
            newText: args.newText,
            edits: args.edits,
            defaultCwd: defaultHostCwd(),
          });
          entryLog = { tool: fn, status: 'ok', at: Date.now() };
        } else if (fn === 'pi_task') {
          const roomCard = getRoom(chat.room).card;
          payload = await piAgent.runTask({
            room: chat.room,
            roomName: roomCard.name || 'Room',
            chatId: chat.id,
            turnId: answer,
            actorName: roomCard.name || 'Character',
            goal: args.goal,
            cwd: args.cwd || defaultHostCwd(),
            conn,
            baseProfile: profile,
            signal: controller.signal,
          });
          entryLog = { tool: fn, status: 'ok', at: Date.now() };
        } else if (fn === 'pi_list_webapps') {
          const appsList = all(
            `SELECT a.id, a.title, a.description, a.version, a.updated_at,
                    (SELECT COUNT(*) FROM vault_app_files f WHERE f.app_id = a.id) AS file_count
             FROM vault_apps a
             WHERE a.room = ? AND a.deleted_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM web_app_builds b WHERE b.app_id=a.id)
             ORDER BY a.updated_at DESC`,
            chat.room,
          ).map((r) => ({
            appId: r.id,
            title: r.title,
            description: r.description || '',
            version: r.version,
            bundleFiles: Number(r.file_count || 0),
            updatedAt: r.updated_at,
          }));
          payload = { count: appsList.length, webApps: appsList };
          entryLog = { tool: fn, status: 'ok', summary: `${appsList.length} HTML app${appsList.length === 1 ? '' : 's'}`, at: Date.now() };
        } else if (fn === 'pi_read_webapp') {
          payload = piAgent.readRoomWebApp({
            room: chat.room,
            appId: args.appId,
            file: args.file,
            map: Boolean(args.map),
            offset: args.offset,
            limit: args.limit,
          });
          entryLog = { tool: fn, status: 'ok', summary: `Read HTML app · ${payload.title} (${payload.file})`, at: Date.now() };
        } else if (fn === 'pi_edit_webapp') {
          const roomCard = getRoom(chat.room).card;
          const updatedApp = piAgent.editRoomWebApp({
            room: chat.room,
            chatId: chat.id,
            turnId: answer,
            actorName: roomCard.name || 'Character',
            appId: args.appId,
            file: args.file,
            oldText: args.oldText,
            newText: args.newText,
            edits: args.edits,
            content: args.content,
            deleteFile: Boolean(args.deleteFile),
            title: args.title,
            summary: args.summary,
          });
          payload = updatedApp;
          recordCanvasRun();
          stateChanged = true;
          entryLog = {
            tool: fn,
            status: 'saved',
            summary: `Edited HTML app · ${updatedApp.title} (v${updatedApp.version})`,
            at: Date.now(),
          };
        } else if (fn === 'pi_build_webapp') {
          const roomCard = getRoom(chat.room).card;
          if (task.piAccess.codingModel !== (toolOptions(chat.room)?.pi_model ?? null))
            throw Error('The coding model changed during this reply. Request the build again.');
          const delegated = await piAgent.runDelegated({
            room: chat.room,
            roomName: roomCard.name || 'Room',
            chatId: chat.id,
            turnId: answer,
            actorName: roomCard.name || 'Character',
            action: args.action,
            appId: args.appId,
            title: args.title,
            goal: args.goal,
            codingModel: task.piAccess.codingModel,
            yieldChatSlot,
            conn,
            baseProfile: profile,
            signal: controller.signal,
          });
          payload = delegated;
          recordCanvasRun();
          if (delegated.status === 'installed') stateChanged = true;
          entryLog = {
            tool: fn,
            status: delegated.status === 'installed' ? 'saved' : delegated.status === 'proposed' ? 'proposed' : 'ok',
            summary:
              delegated.status === 'installed'
                ? `${delegated.kind === 'create' ? 'Installed HTML app' : 'Updated HTML app'} · ${delegated.title}`
                : delegated.status === 'proposed'
                  ? `${delegated.kind === 'create' ? 'Proposed HTML app' : 'Proposed update'} · ${delegated.title}`
                  : 'Pi finished without saving an HTML app',
            at: Date.now(),
          };
        } else {
          payload = { error: 'Unknown Pi tool: ' + fn };
          entryLog = { tool: fn, status: 'error', error: payload.error, at: Date.now() };
        }
        controller.signal.throwIfAborted();
      } catch (toolError) {
        if (controller.signal.aborted) controller.signal.throwIfAborted();
        if (toolError instanceof RepetitionError) throw toolError;
        const msg = toolError instanceof Error ? toolError.message : String(toolError);
        payload = { error: msg };
        entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
      } finally {
        delete task.piAccess.running;
      }
    }
    return {payload, entryLog, stateChanged};
  };
}
