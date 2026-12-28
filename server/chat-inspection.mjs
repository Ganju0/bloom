import { currentWorkspace } from './workspace.mjs';
import { ensure, clean } from './validation.mjs';
import { promptEffort, comparisonReport, promptTools, draftPrompt } from './prompt.mjs';
import { validateEdits, validSummaries, validateContextRules } from './context.mjs';
import { modelProvider, parameters } from './providers.mjs';
import { extractCanvasHtml } from './canvas.mjs';
import { BUILTIN_APP_IDS, piGrants } from './app-tools.mjs';
import { prepareTurnRequest } from './extensions.mjs';
import { storedJson } from './database.mjs';

export function createInspector({
  pathTo, one, tests, prompts, studioGrant, groups, resolveGroupMemberProfile, connections,
  modelCatalog, views, memory, access, edits, installedApps, fileToolsAccess, desktopAppearance,
  valuesAccess, toolOptions, getRoom, withBooks, extensions, canvas, sendAppCommand,
}) {
  return function inspectChat(chat, p) {
    ensure(chat.leaf === p.leaf, 'This conversation changed. Reopen the inspector.');
    const path = pathTo(chat.id, chat.leaf, chat);
    if (p.job) {
      const gsRow = one('SELECT data FROM generation_settings WHERE job=?', p.job);
      const restoredRow = !gsRow ? one('SELECT data FROM restored_runs WHERE id=? AND chat=?', p.job, chat.id) : null;
      const gs = gsRow ? storedJson(gsRow.data) : restoredRow?.data ? storedJson(restoredRow.data) : null;
      const extEffects = gs?.extensionEffects?.length
        ? gs.extensionEffects
        : gs?.settings?.extensionEffects;
      // Each comparison candidate has its own wire parameters, even when
      // its prompt uses a shared frozen transcript.
      const withSettings = (report) => !report || report.unavailable ? report : {
        ...report,
        ...promptEffort(gs?.params ?? gs?.settings?.params),
        ...(extEffects?.length && { extensionEffects: extEffects }),
      };
      const saved = one(`SELECT i.test,i.data FROM comparison_inputs i
        JOIN comparison_sets s ON s.id=i.test WHERE i.job=? AND s.chat=?`, p.job, chat.id);
      if (saved) {
        const group = tests.get(chat.id, saved.test);
        return withSettings(comparisonReport(group.frozen, storedJson(saved.data)));
      }
      const job = one('SELECT target,mode FROM jobs WHERE id=? AND chat=?', p.job, chat.id);
      if (job?.mode === 'compare' && job.target) return withSettings(prompts.get(p.job));
      ensure(
        path.some((turn) => turn.id === job?.target),
        'Choose a reply on the selected branch.',
      );
      return withSettings(prompts.get(p.job));
    }
    if (p.edits !== undefined) {
      const edits = validateEdits(chat, path, p);
      chat.summaries = validSummaries(chat, edits, chat.revisions);
      chat.edits = edits;
    }
    if (p.rules !== undefined) {
      chat.rules = validateContextRules(chat, p);
    }
    const cg = studioGrant(chat.room);
    const isGroupRoom = groups.isGroup(chat.room);
    let groupContext = null;
    let inspectProfile = p.profile;
    let speakerModelFallback = false;
    if (isGroupRoom) {
      const allMembers = groups.listMembers(chat.room, { includeInactive: true });
      const activeMembers = allMembers.filter((m) => m.active);
      const speaker = (p.speakerId && allMembers.find((m) => m.id === p.speakerId && m.active)) || activeMembers[0] || null;
      if (speaker) {
        groupContext = { speaker, members: allMembers };
        const resolvedMember = resolveGroupMemberProfile(speaker, p.profile);
        inspectProfile = resolvedMember.selection;
        speakerModelFallback = resolvedMember.fallback;
      }
    }
    const selected = inspectProfile?.connection && one(
      'SELECT provider,capabilities,runtime,url,router,models ' + connections + ' WHERE id=?', inspectProfile.connection,
    );
    const catalog = selected ? modelCatalog(selected) : {};
    const caps = catalog.capabilities || {};
    const supported = Object.hasOwn(caps, inspectProfile?.model) ? caps[inspectProfile.model] : undefined;
    const engine = selected && storedJson(selected.models).includes(inspectProfile.model)
      ? modelProvider({ ...selected, ...catalog }, inspectProfile.model) : null;
    const params = engine ? parameters(engine, inspectProfile.params || {}, false, supported) : undefined;
    const inspectView = views.access(chat);
    const inspectHasCanvas = path.some((t) => t.role === 'assistant' && Boolean(extractCanvasHtml(t.content)));
    const preview = isGroupRoom
      ? { memory: null, comfy: null, notes: null, character: null, view: null, files: null, desktop: null, values: null, pi: null, canvas: null }
      : promptTools(memory.profile(chat.room), cg.active ? cg : null,
          supported, access.grant(chat), edits.grant(chat.room), inspectView, installedApps.pausedBuiltins(), fileToolsAccess.grant(chat), desktopAppearance.promptAccess(chat), valuesAccess(chat, chat.leaf, inspectView.scene), piGrants(toolOptions(chat.room)), inspectHasCanvas ? { enabled: true } : null);
    const workspace=!isGroupRoom && (!supported || supported.includes("tools")) ? currentWorkspace(p.workspace,{
      one,chat,path,canvas,desktop:preview.desktop,notes:preview.notes,files:preview.files,
      paused:installedApps.pausedBuiltins(),commands:!!sendAppCommand,
    }):null;
    // The sampler builds its example locally. Never return routing keys, frame
    // instances, descriptions, selections or saved state in this projection.
    if (p.workspaceOnly === true) return {
      workspace: workspace && {
        data: workspace.data,
        proactive: workspace.proactive,
        frames: workspace.frames.map(f => ({ actions: f.actions.map(a => a.name) })),
      },
    };
    const draftReport = draftPrompt(
      getRoom(chat.room).card,
      withBooks(chat),
      path,
      inspectProfile,
      p.text?.trim() ? clean(p.text) : '',
      !!p.image,
      preview.memory,
      preview.comfy,
      preview.notes,
      preview.character,
      preview.view,
      preview.files,
      groupContext,
      preview.desktop,
      preview.values,
      preview.pi,
      isGroupRoom ? {present:false} : {...preview.canvas,workspace},
    );
    const extPaused = installedApps.isPaused(BUILTIN_APP_IDS.extensions);
    const activeExts = extensions.activeForPath(chat, path.map((t) => t.id));
    let extensionEffects;
    if (!extPaused && activeExts.length && inspectProfile) {
      const previewTurn = prepareTurnRequest({
        profile: inspectProfile,
        engine: engine || 'compatible',
        supported,
        mode: 'send',
        activeExtensions: activeExts,
        paused: false,
        previewOnly: true,
      });
      if (previewTurn.extensionEffects.length) extensionEffects = previewTurn.extensionEffects;
    }
    return {
      ...draftReport,
      ...(extensionEffects && { extensionEffects }),
      ...promptEffort(params),
      ...(speakerModelFallback && { speakerModelFallback: true }),
    };
  };
}
