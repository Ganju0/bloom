// @ts-check
import { ensure } from './validation.mjs';
import { randomUUID as uid } from 'node:crypto';

export function studioCommands({
  media, getRoom, toolOptions, live, run, transaction, one, studioGrant, stage, validateWallpaperAsset,
  publish,
}) {
  return {
    comfyConfig: async p => publish(p, await media.setConfig(p.url)),
    comfySync: async p => publish(p, await media.syncFromComfy()),
    smConfig: p => publish(p, { stabilityMatrix: media.setStabilityMatrixPath(p.path) }),
    smSyncWorkflows: async p => publish(p, await media.syncStabilityMatrixWorkflows()),
    comfyImport: async p => publish(p, { workflow: await media.importWorkflow(p) }),
    comfyConfigure: async p => publish(p, { workflow: await media.configureWorkflow(p) }),
    comfyDeleteWorkflow: p => publish(p, media.deleteWorkflow(p.id)),
    roomToolOptions(p) {
      let result = {};
      getRoom(p.room);
      const current = toolOptions(p.room);
      const remote = media.getHordeConfig();
      if (p.horde === true) ensure(remote.enabled && p.baseUrl === remote.baseUrl,
        'AI Horde connection changed. Review the endpoint again.');
      const base = typeof p.horde === 'boolean' ? (p.horde ? remote.baseUrl : null) : current?.horde_base;
      const unlimited = typeof p.unlimited === 'boolean' ? p.unlimited : !!current?.unlimited;
      const piWebApps = typeof p.piWebApps === 'boolean' ? p.piWebApps : !!current?.pi_webapps;
      const piHost = typeof p.piHost === 'boolean' ? p.piHost : !!current?.pi_host;
      run(`INSERT INTO room_tool_options(room,horde_base,unlimited,pi_webapps,pi_host) VALUES(?,?,?,?,?)
           ON CONFLICT(room) DO UPDATE SET horde_base=excluded.horde_base, unlimited=excluded.unlimited,
             pi_webapps=excluded.pi_webapps, pi_host=excluded.pi_host`,
        p.room, base ?? null, Number(unlimited), Number(piWebApps), Number(piHost));
      // Only narrow a running reply, even if a second device switches access back on.
      for (const task of live.values()) {
        const pi = task.piAccess;
        if (!pi || pi.room !== p.room) continue;
        if (!piWebApps) pi.piWebApps = false;
        if (!piHost) pi.piHost = false;
        if (pi.running && !pi[pi.running]) task.controller.abort();
      }
      result = {ok:true};
      return publish(p, result);
    },
    comfyGrant: p => publish(p, { comfy: transaction(() => media.setGrant(p.room, p)) }),
    comfyRun: p => publish(p, { job: media.createJob(p) }),
    comfyApprove(p) {
      let result = {};
      const pending = one('SELECT room,turn,backend FROM comfy_jobs WHERE id=?', p.id);
      if (pending?.turn && pending.backend==='horde')
        ensure(studioGrant(pending.room).horde,'AI Horde tools are off for this character.');
      result = { job: media.approveJob(p.id) };
      return publish(p, result);
    },
    comfyDismiss: p => publish(p, { job: media.dismissJob(p.id) }),
    comfyStop: async p => publish(p, await media.stopJob(p.id)),
    comfyClearDraft: p => publish(p, media.clearStudioDraft(p.room, p.id)),
    async hordeConfig(p) {
      let result = {};
      const previousEndpoint=media.getHordeConfig().baseUrl;
      result = await media.setHordeConfig(p || {});
      // Proposals made for one service cannot follow the owner to another.
      if (!result.config.enabled || result.config.baseUrl!==previousEndpoint) {
        transaction(()=>{
          run('UPDATE room_tool_options SET horde_base=NULL WHERE horde_base IS NOT NULL');
          run(`UPDATE comfy_jobs SET status='dismissed', stage='Endpoint changed', updated_at=?
            WHERE backend='horde' AND status='awaiting_approval'`, Date.now());
        });
      }
      return publish(p, result);
    },
    hordeBackend: p => publish(p, media.setActiveBackend(p?.backend)),
    hordeRun: p => publish(p, { job: media.createHordeJob(p || {}) }),
    hordePresetSave: p => publish(p, { preset: media.saveHordePreset(p || {}) }),
    hordePresetDelete: p => publish(p, media.deleteHordePreset(p?.id)),
    stageHistory(p) {
      getRoom(p.room);
      return stage.history(p);
    },
    stageSave(p) {
      let result = {};
      getRoom(p.room);
      result=transaction(()=>stage.save(p));
      return publish(p, result);
    },
    mediaShare: p => publish(p, { asset: media.shareMedia(p.id, p.shared) }),
    mediaDelete: p => publish(p, media.deleteMedia(p.id)),
    mediaUseWallpaper(p) {
      let result = {};
      getRoom(p.room);
      ensure(['desktop', 'mobile'].includes(p.view), 'Unknown display.');
      const found = validateWallpaperAsset(p.room, p.id);
      run(
        'INSERT OR REPLACE INTO wallpapers VALUES(?,?,?,?,?)',
        p.room,
        p.view,
        uid(),
        found.asset.mime,
        found.bytes,
      );
      result = { ok: true };
      return publish(p, result);
    },
  };
}
