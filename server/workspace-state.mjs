import { modelStats } from './metrics.mjs';
import { character } from './cards.mjs';
import { piGrants } from './app-tools.mjs';
import { storedJson } from './database.mjs';

export function createWorkspaceState({
  all, links, tasks, access, fileToolsAccess, diagnostics, memory, media, live, desktopAppearance,
  trash, studioGrant, groups, stage, connections, modelCatalog, personas, getFilesRevision,
  assistant, installedApps, books, eventRules, getAssistantConfig,
}) {
  return function state() {
    const wallpapers=all("SELECT room,view,revision,mime='text/html' AS live FROM wallpapers");
    const launchers = new Map();
    for (const app of links.decorate(tasks.launchers())) {
      if (!launchers.has(app.room)) launchers.set(app.room, []);
      launchers.get(app.room).push(app);
    }
    const backgrounds=new Map();
    for (const {room,view,revision,live} of wallpapers) {
      if (!backgrounds.has(room)) backgrounds.set(room,{});
      // Image-only pickers show a Live label instead of requesting an HTML file as an image.
      backgrounds.get(room)[String(view)]=live ? null : revision;
    }
    const noteGrants = access.grantsByRoom();
    const fileGrants = fileToolsAccess.grantsByRoom();
    const disclosures = diagnostics.disclosuresByRoom();
    const memProfiles = memory.profiles();
    const studioJobs = media.listJobs();
    const comfyGrants = media.grants();
    const optionsByRoom = new Map(all('SELECT * FROM room_tool_options').map(x=>[x.room,x]));
    const remote = media.getHordeConfig();
    const comfyReady = media.isComfyReady();
    // Waiting batches have no inference job yet. Advertise a stoppable
    // handle without creating a fake generation in statistics or history.
    const waiting = [...live.values()].map(t => t.waiting).filter(Boolean);
    const desktopState = desktopAppearance.state();
    return {
      modelStats: all(modelStats),
      wallpapers,
      desktopAppearances: desktopState.desktopAppearances,
      appVisibility: desktopState.appVisibility,
      desktopConfigs: desktopAppearance.listConfigs(),
      scopedWallpapers: desktopState.scopedWallpapers,
      desktopDecorations: desktopState.desktopDecorations,
      desktopHistoryVersion: desktopState.desktopHistoryVersion,
      trashedChats: trash.list(),
      trashedRooms: all(`SELECT t.room AS id,t.token,t.at,
        coalesce(json_extract(r.card,'$.data.name'),json_extract(r.card,'$.name')) AS name,
        (SELECT count(*) FROM chats WHERE room=t.room) AS chats
        FROM room_trash t JOIN rooms r ON r.id=t.room ORDER BY t.at DESC,t.rowid DESC`),
      rooms: all(
        `SELECT rooms.id,rooms.card,rooms.image IS NOT NULL AS art,hex(substr(rooms.image,1,8))='89504E470D0A1A0A' AS png,
                gr.room AS groupId,openbloom.style,e.revision AS editRevision,g.revision AS grantRevision,g.selection
         FROM rooms LEFT JOIN openbloom ON rooms.id=openbloom.room
         LEFT JOIN group_rooms gr ON gr.room=rooms.id
         LEFT JOIN room_edits e ON e.room=rooms.id
         LEFT JOIN app_grants g ON g.room=rooms.id AND g.app='character' AND g.chat IS NULL
         WHERE rooms.id NOT IN (SELECT room FROM room_trash)
         ORDER BY rooms.rowid`,
      ).map((r) => ({
        id: r.id, art: r.art, png: r.png, card: character(storedJson(r.card)),
        vaultApps: launchers.get(r.id) || [],
        characterGrant: r.grantRevision ? {enabled:true,revision:r.grantRevision,images:r.selection==='images'} : null,
        editRevision: r.editRevision || 'initial',
        backgrounds: backgrounds.get(r.id) || {},
        noteGrants: noteGrants.get(r.id) || [],
        fileGrants: fileGrants.get(r.id) || [],
        memory: memProfiles.get(r.id),
        unlimitedTools: !!optionsByRoom.get(r.id)?.unlimited,
        ...piGrants(optionsByRoom.get(r.id)),
        piCodingModel: storedJson(optionsByRoom.get(r.id)?.pi_model ?? null),
        comfy: studioGrant(r.id, comfyGrants.get(r.id), optionsByRoom.get(r.id) ?? null, remote, comfyReady),
        diagnosticDisclosures: disclosures.get(r.id) || [],
        original: r.style ? storedJson(r.style) : undefined,
        group: r.groupId ? groups.infoForRoom(r.id) : undefined,
      })),
      comfy: {
        url: media.getConfig().url,
        workflows: media.listWorkflows(),
        jobs: studioJobs,
        studioDrafts: media.listStudioDrafts(),
        stabilityMatrix: media.getStabilityMatrix(),
        horde: {
          ...media.getHordeConfig(),
          presets: media.listHordePresets(),
        },
      },
      media: media.listMedia(),
      reactions: stage.list(),
      diagnostics: {
        ...diagnostics.getSettings(),
        disclosures: diagnostics.listDisclosures(30),
      },
      chats: all(`SELECT c.id,c.room,c.title,c.leaf,c.updated,v.id AS contextId,
        coalesce(json_extract(v.data,'$.persona'),c.persona) AS persona,
        coalesce(json_extract(v.data,'$.note'),c.note) AS note
        FROM chats c LEFT JOIN turn_context t ON t.turn=c.leaf LEFT JOIN context_versions v ON v.id=t.revision
        WHERE c.room NOT IN (SELECT room FROM room_trash) AND c.id NOT IN (SELECT chat FROM chat_trash)
        ORDER BY c.updated DESC,c.rowid DESC`),
      connections: all("SELECT id,name,url,models,provider,limits,capabilities,router,runtime,thinking,(key != '') AS hasKey " + connections).map(
        ({ limits, capabilities, router, runtime, thinking, ...c }) => ({
          ...modelCatalog({provider: c.provider, runtime, capabilities}),
          ...(router && { router }),
          ...c,
          ...(limits && { limits: storedJson(limits) }),
          ...(thinking && { thinkingLevels: storedJson(thinking) }),
          provider: c.provider ?? 'custom',
          hasKey: !!c.hasKey,
          models: storedJson(c.models),
        }),
      ),
      favoriteModels: all('SELECT ref FROM model_favorites WHERE starred=1 ORDER BY ref').map((r) => r.ref),
      customModels: all(
        'SELECT id,name,connection,model,tuning,updated FROM custom_models ORDER BY updated DESC, name COLLATE NOCASE',
      ).map((m) => ({
        id: m.id,
        name: m.name,
        connection: m.connection,
        model: m.model,
        tuning: storedJson(m.tuning || '{}'),
        updated: m.updated,
      })),
      jobs: waiting.concat(all(
        "SELECT j.*,m.connection,m.preset FROM jobs j LEFT JOIN job_models m ON m.job=j.id WHERE j.status='running' OR (j.rowid IN (SELECT max(rowid) FROM jobs GROUP BY chat) AND (j.chat IS NULL OR j.chat NOT IN (SELECT chat FROM chat_trash)))",
      ).filter(job => !live.get(job.chat)?.waiting).map((job) => {
        const task = live.get(job.chat);
        const running = task?.job === job.id && job.status === 'running';
        const queue = running && task.total > 1
          ? { position: task.position, total: task.total }
          : task?.waitingForSlot ? { waiting: true, position: 1, total: 1 } : null;
        return {
          ...job,
          ...(queue && { queue }),
          ...(running && task.progress && { progress: task.progress }),
        };
      })),
      personas: personas.list(),
      basePersona: personas.baseName(),
      filesRevision: getFilesRevision(),
      activeJobs: (() => {
        const out = [];
        const activeStudio = studioJobs.filter(j => ['queued','running','waiting','pending'].includes(j.status));
        const activeApps = tasks.listActive();
        if (!live.size && !activeApps.length && !activeStudio.length) return assistant.jobs().sort((a,b) => b.at-a.at);
        const roomNames = new Map(all('SELECT id,card FROM rooms').map((r) => { const c = storedJson(r.card); return [r.id, c.data?.name || c.name || 'Room']; }));
        const chatRows = new Map(all('SELECT id,room,title FROM chats').map((c) => [c.id, c]));
        for (const [chatId, task] of live.entries()) {
          const ch = chatRows.get(chatId);
          const id = task.job || task.comparison || task.queueId || chatId;
          const kind = task.comparison
            ? 'compare'
            : task.mode === 'summary'
              ? 'summary'
              : task.mode === 'title'
                ? 'title'
                : task.mode === 'helper'
                  ? 'helper'
                  : 'chat';
          const status = task.waiting || task.waitingForSlot ? 'queued' : 'running';
          out.push({
            id,
            kind,
            status,
            label: task.label || (kind === 'compare' ? 'Model comparison' : kind === 'summary' ? 'Chat summary' : kind === 'helper' ? 'Live view helper' : ch?.title || 'Chat reply'),
            room: ch?.room || null,
            roomName: ch?.room ? roomNames.get(ch.room) || 'Room' : 'Room',
            chat: chatId,
            chatTitle: ch?.title || null,
            model: task.model || '',
            at: task.startedAt || Date.now(),
          });
        }
        out.push(...assistant.jobs());
        for (const cj of activeStudio) {
          out.push({
            id: cj.id,
            kind: 'comfy',
            status: cj.status === 'running' ? 'running' : 'queued',
            label: cj.workflowName || (cj.source === 'horde' ? 'AI Horde image' : 'Media Studio job'),
            room: cj.room || null,
            roomName: cj.room ? roomNames.get(cj.room) || 'Room' : 'Studio',
            chat: cj.chat || null,
            chatTitle: cj.chat ? chatRows.get(cj.chat)?.title || null : null,
            model: cj.source === 'horde' ? 'AI Horde' : 'ComfyUI',
            at: cj.created || cj.at || Date.now(),
          });
        }
        for (const vt of activeApps) {
          out.push({
            id: vt.id,
            kind: 'vault',
            status: vt.status === 'running' ? 'running' : 'queued',
            label: vt.label || 'App model task',
            room: vt.room || null,
            roomName: vt.room ? roomNames.get(vt.room) || 'Room' : 'App',
            chat: null,
            chatTitle: null,
            model: vt.label || '',
            at: vt.at || Date.now(),
          });
        }
        return out.sort((a, b) => b.at - a.at);
      })(),
      installedApps: installedApps.list(),
      lorebooks: books.list(),
      trashedNotes: all('SELECT token,room,title,at FROM note_trash WHERE room NOT IN (SELECT room FROM room_trash) ORDER BY at DESC,rowid DESC'),
      notes: all('SELECT * FROM notes WHERE room NOT IN (SELECT room FROM room_trash) ORDER BY title'),
      eventRules: eventRules.list(),
      eventRuleRuns: eventRules.listRuns(),
      assistantConfig: getAssistantConfig(),
    };
  };
}
