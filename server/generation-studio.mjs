// @ts-check
import { ensure } from './validation.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { randomUUID as uid } from 'node:crypto';

export function createStudioTool({
  run, transaction, history, edits, installedApps, media, validateWallpaperAsset,
}) {
  return async function executeStudio({ fn, args }, { chat, answer, controller, job, permission, liveComfy }) {
    let payload, entryLog;
    let stateChanged = false;
    if ((fn==='comfy_set_wallpaper' || ((fn==='comfy_generate' || fn==='horde_generate') && args?.setWallpaper)) &&
        (permission || edits.grant(chat.room))) throw Error('Wallpaper requires character artwork review.');
    if (fn === 'comfy_list_workflows') {
      const workflows = media.listWorkflows().map((w) => ({
        id: w.id,
        name: w.name,
        kind: w.kind,
        source: w.source,
        notes: w.notes,
        presets: w.presets.map((pr) => pr.name),
        bindings: w.bindings.map((b) => ({
          key: b.key,
          label: b.label,
          slot: b.slot,
          type: b.type,
          section: b.section,
          default: b.default,
          ...(b.options ? { options: b.options.slice(0, 30) } : {}),
        })),
      }));
      payload = { configured: !!media.getConfig().url, count: workflows.length, workflows };
      entryLog = { tool: fn, status: 'ok', summary: workflows.length + ' workflows', at: Date.now() };
    } else if (fn === 'comfy_inspect_workflow') {
      const inspected = await media.inspectWorkflow(args.workflowId);
      payload = {
        id: inspected.id,
        name: inspected.name,
        kind: inspected.kind,
        notes: inspected.notes,
        bindings: inspected.bindings,
        presets: inspected.presets,
        nodes: inspected.nodes.slice(0, 120),
      };
      entryLog = {
        tool: fn,
        workflow: inspected.name,
        status: 'ok',
        summary: inspected.nodes.length + ' inputs',
        at: Date.now(),
      };
    } else if (fn === 'comfy_import_workflow') {
      const imported = await media.importWorkflow({
        name: args.name,
        workflowJson: args.workflowJson,
        bindings: args.bindings,
        source: 'import',
      });
      stateChanged = true;
      payload = {
        imported: true,
        workflowId: imported.id,
        name: imported.name,
        kind: imported.kind,
        bindings: imported.bindings,
      };
      entryLog = {
        tool: fn,
        workflow: imported.name,
        status: 'ok',
        summary: imported.bindings.length + ' UI fields mapped',
        at: Date.now(),
      };
    } else if (fn === 'comfy_configure_ui') {
      const updated = await media.configureWorkflow({
        id: args.workflowId,
        name: args.name,
        bindings: args.bindings,
        presets: args.presets,
      });
      stateChanged = true;
      payload = {
        configured: true,
        workflowId: updated.id,
        name: updated.name,
        bindings: updated.bindings,
        presets: updated.presets,
      };
      entryLog = {
        tool: fn,
        workflow: updated.name,
        status: 'ok',
        summary: updated.bindings.length + ' UI fields',
        at: Date.now(),
      };
    } else if (fn === 'comfy_list_models') {
      const found = media.searchModels({
        query: args.query,
        category: args.category,
        limit: 30,
      });
      payload = found;
      entryLog = {
        tool: fn,
        status: 'ok',
        summary: found.configured ? found.count + ' models' : 'Stability Matrix not configured',
        at: Date.now(),
      };
    } else if (fn === 'comfy_list_media') {
      const items = media.listRoomMedia(chat.room, args.limit).map((a) => ({
        id: a.id,
        kind: a.kind,
        url: '/api/media?id=' + encodeURIComponent(a.id),
        prompt: a.prompt,
        workflowName: a.workflowName,
        createdAt: a.createdAt,
      }));
      payload = { count: items.length, media: items };
      entryLog = { tool: fn, status: 'ok', summary: items.length + ' items', at: Date.now() };
    } else if (fn === 'comfy_send_to_studio') {
      const draft = media.saveStudioDraft({
        room: chat.room,
        workflowId: args.workflowId,
        values: args.values || {},
        preset: args.preset,
        chat: chat.id,
        turn: answer,
        openStudio: !!args.openStudio,
      });
      payload = {
        sent: true,
        draftId: draft.id,
        workflow: draft.workflowName,
        values: draft.values,
      };
      entryLog = {
        tool: fn,
        workflow: draft.workflowName,
        status: 'ok',
        summary: 'Sent to Media Studio',
        prompt: draft.promptText,
        at: Date.now(),
      };
    } else if (fn === 'comfy_set_wallpaper') {
      const viewArg = ['desktop', 'mobile', 'both'].includes(args.view) ? args.view : 'both';
      const views = viewArg === 'both' ? ['desktop', 'mobile'] : [viewArg];
      if (args.reset) {
        transaction(() => {
          for (const v of views) run('DELETE FROM wallpapers WHERE room=? AND view=?', chat.room, v);
        });
        stateChanged = true;
        payload = { reset: true, views };
        entryLog = { tool: fn, status: 'ok', summary: 'Reset wallpaper (' + viewArg + ')', at: Date.now() };
      } else {
        const targetId =
          args.mediaId ||
          media.listRoomMedia(chat.room, 20).find((a) => a.kind === 'image')?.id;
        ensure(targetId, 'No image available in this room’s Gallery.');
        const found = validateWallpaperAsset(chat.room, targetId);
        transaction(() => {
          for (const v of views) {
            run(
              'INSERT OR REPLACE INTO wallpapers VALUES(?,?,?,?,?)',
              chat.room,
              v,
              uid(),
              found.asset.mime,
              found.bytes,
            );
          }
        });
        stateChanged = true;
        payload = { applied: true, mediaId: targetId, views };
        entryLog = {
          tool: fn,
          status: 'ok',
          summary: 'Wallpaper set (' + viewArg + ')',
          at: Date.now(),
        };
      }
    } else if (fn === 'comfy_generate') {
      ensure(!installedApps.isPaused(BUILTIN_APP_IDS.comfy), 'Media Studio is paused.');
      const wp = ['both', 'desktop', 'mobile'].includes(args.setWallpaper)
        ? args.setWallpaper
        : null;
      const created = media.createJob({
        room: chat.room,
        workflowId: args.workflowId,
        values: args.values || {},
        preset: args.preset,
        rawOverrides: args.rawOverrides || {},
        chat: chat.id,
        turn: answer,
        awaitApproval: liveComfy.confirm,
        setWallpaper: wp,
      });
      history.record(chat.id,job,answer,fn,'queued',{media:created.id});
      let submitOutcome = null;
      if (!liveComfy.confirm) {
        submitOutcome = await media.awaitJobSubmission(created.id);
      }
      if (submitOutcome && !submitOutcome.ok) {
        payload = {
          error: submitOutcome.error,
          jobId: created.id,
          status: 'failed',
          workflow: created.workflowName,
        };
        entryLog = {
          tool: fn,
          workflow: created.workflowName,
          status: 'error',
          error: submitOutcome.error,
          prompt: created.promptText,
          at: Date.now(),
        };
      } else if (args.wait && !liveComfy.confirm) {
        const done = await media.awaitJobCompletion(created.id, controller.signal);
        if (!done.ok) {
          payload = {
            error: done.error || 'Media generation did not complete.',
            jobId: created.id,
            ...(submitOutcome?.promptId ? { promptId: submitOutcome.promptId } : {}),
            status: done.status,
            workflow: created.workflowName,
          };
          entryLog = {
            tool: fn,
            workflow: created.workflowName,
            status: 'error',
            error: payload.error,
            prompt: created.promptText,
            at: Date.now(),
          };
        } else {
          payload = {
            jobId: created.id,
            ...(submitOutcome?.promptId ? { promptId: submitOutcome.promptId } : {}),
            status: 'done',
            workflow: created.workflowName,
            applied: created.values,
            media: done.media,
            ...(wp ? { setWallpaper: wp } : {}),
          };
          entryLog = {
            tool: fn,
            workflow: created.workflowName,
            status: 'ok',
            summary:
              done.media.length +
              (done.media.length === 1 ? ' item ready' : ' items ready') +
              (wp ? ' · wallpaper' : ''),
            prompt: created.promptText,
            at: Date.now(),
          };
        }
      } else {
        payload = {
          jobId: created.id,
          ...(submitOutcome?.promptId ? { promptId: submitOutcome.promptId } : {}),
          status: created.status,
          workflow: created.workflowName,
          applied: created.values,
          ...(wp ? { setWallpaper: wp } : {}),
        };
        entryLog = {
          tool: fn,
          workflow: created.workflowName,
          status: 'ok',
          summary:
            (created.status === 'awaiting_approval' ? 'Waiting for approval' : 'Queued') +
            (wp ? ' · wallpaper' : ''),
          prompt: created.promptText,
          at: Date.now(),
        };
      }
    } else if (fn === 'horde_list_models') {
      const found = await media.listHordeModels({
        query: args.query,
        limit: args.limit || 20,
      });
      payload = found;
      entryLog = {
        tool: fn,
        status: 'ok',
        summary: found.models.length + ' active models',
        at: Date.now(),
      };
    } else if (fn === 'horde_list_styles') {
      const found = await media.listHordeStyles({
        query: args.query,
        limit: args.limit || 15,
      });
      payload = found;
      entryLog = {
        tool: fn,
        status: 'ok',
        summary: found.styles.length + ' styles',
        at: Date.now(),
      };
    } else if (fn === 'horde_send_to_studio') {
      const { preset, openStudio, ...vals } = args || {};
      const draft = media.saveHordeStudioDraft({
        room: chat.room,
        values: vals,
        preset,
        chat: chat.id,
        turn: answer,
        openStudio: !!openStudio,
      });
      payload = {
        sent: true,
        draftId: draft.id,
        backend: 'horde',
        model: draft.workflowName,
        values: draft.values,
      };
      entryLog = {
        tool: fn,
        workflow: draft.workflowName,
        status: 'ok',
        summary: 'Sent AI Horde draft to Media Studio',
        prompt: draft.promptText,
        at: Date.now(),
      };
    } else if (fn === 'horde_generate') {
      const wp = ['both', 'desktop', 'mobile'].includes(args.setWallpaper)
        ? args.setWallpaper
        : null;
      const { preset, setWallpaper: _sw, ...vals } = args || {};
      const created = media.createHordeJob({
        room: chat.room, values: vals, preset, chat: chat.id, turn: answer,
        awaitApproval: true, setWallpaper: wp,
      });
      history.record(chat.id, job, answer, fn, 'queued', { media: created.id });
      payload = { jobId: created.id, backend:'horde', status:created.status,
        model:created.workflowName, applied:created.values, ...(wp ? {setWallpaper:wp} : {}) };
      entryLog = {tool:fn,workflow:created.workflowName,status:'ok',summary:'Waiting for approval',
        prompt:created.promptText, at:Date.now()};
    } else {
      throw Error("Unknown Studio tool.");
    }
    return {payload, entryLog, stateChanged};
  };
}
