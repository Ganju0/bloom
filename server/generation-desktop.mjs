// @ts-check
import { decorationBindings } from './values.mjs';
import { ensure } from './validation.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { DESKTOP_PRESETS } from './desktop-appearance.mjs';
import { desktopSurfaces, mergeSurfaces } from './desktop-surfaces.mjs';

export function createDesktopTool({
  transaction, desktopAppearance, installedApps, getRoom, media, all,
  validateWallpaperAsset, presenter,
}) {
  return function executeDesktop({ fn, args, parseError, overBudget, offered }, { chat, answer, canvasDraft }) {
    let payload, entryLog;
    let stateChanged = false;
    if (parseError) {
      payload = { error: parseError };
      entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
    } else if (installedApps.isPaused(BUILTIN_APP_IDS.desktop)) {
      payload = { error: 'Desktop styling is paused.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (overBudget) {
      payload = { error: 'Tool call limit reached for this turn.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (!offered) {
      payload = { error: 'This action was not offered for this reply.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else {
      try {
        const actorName = getRoom(chat.room).card.name || 'Assistant';
        const meta = { actor: actorName, actorKind: 'ai', chatTurn: answer };
        if (fn === 'desktop_open') {
          const target=presenter.resolve(chat.room,args.app);
          ensure(!canvasDraft.open || canvasDraft.open===target.key,'One app can come forward per reply.');
          canvasDraft.open=target.key;
          payload={status:'requested',app:target.title,note:'Opens on devices viewing this chat after the reply. Visibility is not confirmed.'};
          installedApps.recordRun(BUILTIN_APP_IDS.desktop);
          entryLog={tool:fn,status:'ok',summary:'Request app window',at:Date.now()};
        } else if (fn === 'desktop_read' && args.decoration != null) {
          payload = desktopAppearance.decorationPage(chat, args.decoration, args.offset);
          installedApps.recordRun(BUILTIN_APP_IDS.desktop);
          entryLog = { tool: fn, status: 'ok', summary: 'Read decoration HTML', readDecoration: true, at: Date.now() };
        } else if (fn === 'desktop_read') {
          const st = desktopAppearance.state();
          const { decorationScope, decorationBindings } = desktopAppearance.promptAccess(chat);
          const galleryImages = media
            .listRoomMedia(chat.room, 20)
            .filter((a) => a.kind === 'image')
            .map((a) => ({
              id: a.id,
              url: '/api/media?id=' + encodeURIComponent(a.id),
              prompt: a.prompt || '',
              createdAt: a.createdAt,
            }));
          payload = {
            room: chat.room,
            chat: chat.id,
            presets: Object.keys(DESKTOP_PRESETS),
            ...(!installedApps.isPaused(BUILTIN_APP_IDS.canvas) && { roomApps:presenter.roomApps(chat.room).slice(0,40) }),
            ...desktopAppearance.configNames(chat.room, args.configOffset),
            ...(decorationScope && { activeDecoration: {
              source: decorationScope,
              boundNames: decorationBindings || [],
              read: { name: 'desktop_read', arguments: { decoration: 'chat' } },
              edit: 'This result is metadata only. Read the HTML, then call desktop_update with decorationRevision and decorationEdits. view_patch only changes the separate panel; values_set updates bound data-bloom elements without editing the HTML.',
            } }),
            appearance: {
              room: st.desktopAppearances.rooms[chat.room]?.data || null,
              chat: st.desktopAppearances.chats[chat.id]?.data || null,
            },
            wallpapers: {
              room: all("SELECT view,revision,mime='text/html' AS live FROM wallpapers WHERE room=?", chat.room),
              chat: st.scopedWallpapers.filter((w) => w.scopeType === 'chat' && w.scopeId === chat.id),
            },
            decorations: {
              room: st.desktopDecorations.find((d) => d.scopeType === 'room' && d.scopeId === chat.room) || null,
              chat: st.desktopDecorations.find((d) => d.scopeType === 'chat' && d.scopeId === chat.id) || null,
            },
            galleryImages,
          };
          installedApps.recordRun(BUILTIN_APP_IDS.desktop);
          entryLog = { tool: fn, status: 'ok', summary: 'Read desktop settings', at: Date.now() };
        } else if (fn === 'desktop_config') {
          payload = transaction(() => {
            ensure(!installedApps.isPaused(BUILTIN_APP_IDS.desktop), 'Desktop styling is paused.');
            return desktopAppearance.characterConfig(chat, args, meta);
          });
          stateChanged = true;
          installedApps.recordRun(BUILTIN_APP_IDS.desktop);
          const summary = args.action === 'save' ? 'Save desktop' : 'Apply desktop';
          entryLog = { tool: fn, status: 'ok', summary, at: Date.now() };
        } else if (fn === 'desktop_update') {
          const scope = args.scope === 'room' ? 'room' : 'chat';
          const preset = typeof args.preset === 'string' && Object.hasOwn(DESKTOP_PRESETS, args.preset)
            ? DESKTOP_PRESETS[args.preset]
            : null;
          const styleObj = args.style && typeof args.style === 'object' ? args.style : {};
          const lookPatch = { ...(preset?.look || {}) };
          const themePatch = { ...(preset?.theme || {}) };
          for (const k of ['accent', 'autoTint', 'opacity', 'mobile', 'blur', 'bubble', 'frost', 'cards', 'font', 'size']) {
            if (styleObj[k] !== undefined) lookPatch[k] = styleObj[k];
          }
          if (styleObj.accent !== undefined && styleObj.autoTint === undefined) lookPatch.autoTint = false;
          for (const k of ['surface', 'popup', 'menuOpacity', 'popOpacity', 'menuBlur', 'popBlur']) {
            if (styleObj[k] !== undefined) themePatch[k] = styleObj[k];
          }
          if (args.surfaceStyle !== undefined) {
            const { target, reset, ...patch } = args.surfaceStyle || {};
            ensure(desktopSurfaces.includes(target), 'Choose a desktop surface or app window.');
            ensure(reset === undefined || typeof reset === 'boolean', 'Choose true or false for reset.');
            const style = mergeSurfaces({ [target]: patch })[target];
            ensure((reset === true && !Object.keys(patch).length) ||
              (reset !== true && style && Object.keys(patch).every(k => patch[k] === style[k])),
              'Choose a color, opacity from 82 to 100, blur from 0 to 42 or reset.');
            themePatch.surfaces = { [target]: reset ? null : style };
          }
          let wallpaperSpec = null;
          if (args.wallpaper && typeof args.wallpaper === 'object') {
            const wp = args.wallpaper;
            const display = ['desktop', 'mobile', 'both'].includes(wp.display) ? wp.display : 'both';
            const views = display === 'both' ? ['desktop', 'mobile'] : [display];
            if (wp.action === 'reset') {
              wallpaperSpec = { views, mime: '', bytes: null };
            } else if (wp.action === 'gallery') {
              ensure(typeof wp.mediaId === 'string' && wp.mediaId.trim(), 'Provide a Gallery mediaId.');
              const found = validateWallpaperAsset(chat.room, wp.mediaId.trim());
              wallpaperSpec = { views, mime: found.asset.mime, bytes: found.bytes };
            } else if (wp.action === 'html') {
              const html = desktopAppearance.validateHtml(
                wp.html,
                desktopAppearance.MAX_HTML_WALLPAPER_BYTES,
                'Wallpaper',
              );
              // Only a decoration has the isolated, allowlisted display bridge.
              // A successful wallpaper write here would freeze the fallback text.
              ensure(!decorationBindings(html).length,
                'Nothing changed. Wallpaper HTML cannot receive data-bloom values. Retry desktop_update with the dynamic HTML in the top-level decoration string. Keep only the background in wallpaper.html or omit wallpaper.');
              wallpaperSpec = { views, mime: 'text/html', bytes: Buffer.from(html, 'utf8') };
            } else {
              throw Error('Choose wallpaper action "gallery", "html", or "reset".');
            }
            const framePatch = {};
            if (wp.fit !== undefined) framePatch.fit = wp.fit;
            if (wp.x !== undefined) framePatch.x = wp.x;
            if (wp.y !== undefined) framePatch.y = wp.y;
            if (wp.zoom !== undefined) framePatch.zoom = wp.zoom;
            if (Object.keys(framePatch).length && wp.action !== 'reset') {
              lookPatch.frames = Object.fromEntries(views.map((v) => [v, framePatch]));
            }
          }
          const hasDeco = args.decoration !== undefined || args.decorationEdits !== undefined;
          const hasLook = Object.keys(lookPatch).length > 0;
          const hasTheme = Object.keys(themePatch).length > 0;
          ensure(hasLook || hasTheme || wallpaperSpec || hasDeco, 'Provide preset, style, wallpaper, or decoration.');
          const actionKind =
            wallpaperSpec && !hasLook && !hasTheme && !hasDeco
              ? 'wallpaper'
              : hasDeco && !hasLook && !hasTheme && !wallpaperSpec
                ? 'decoration'
                : 'style';
          const fallbackSummary =
            args.preset
              ? `Applied ${args.preset} theme`
              : wallpaperSpec
                ? wallpaperSpec.bytes === null
                  ? 'Reset wallpaper'
                  : wallpaperSpec.mime === 'text/html'
                    ? 'Applied live HTML wallpaper'
                    : 'Applied Gallery wallpaper'
                : args.decorationEdits !== undefined
                  ? 'Edited desktop decoration'
                : hasDeco
                  ? !String(args.decoration || '').trim()
                    ? 'Cleared decoration'
                    : 'Added ambient decoration'
                  : 'Styled desktop';
          const summary = args.summary || fallbackSummary;
          const saved = transaction(() => {
            ensure(!installedApps.isPaused(BUILTIN_APP_IDS.desktop), 'Desktop styling is paused.');
            return desktopAppearance.applyComposite(
              {
                scope,
                room: chat.room,
                chat: chat.id,
                ...(hasLook ? { look: lookPatch } : {}),
                ...(hasTheme ? { theme: themePatch } : {}),
                ...(wallpaperSpec ? { wallpaper: wallpaperSpec } : {}),
                decoration: args.decoration,
                decorationRevision: args.decorationRevision,
                decorationEdits: args.decorationEdits,
              },
              { ...meta, action: actionKind, summary },
            );
          });
          stateChanged = true;
          installedApps.recordRun(BUILTIN_APP_IDS.desktop);
          const receipt = hasDeco
            ? !saved.decorationChanged ? 'Decoration unchanged'
              : (saved.decorationRevision ? 'Edit ' : 'Clear ') + scope + ' decoration'
            : 'Update desktop settings';
          payload = { ok: true, scope, revision: saved.revision, historyId: saved.historyId,
            summary: receipt, decorationChanged: !!saved.decorationChanged,
            ...(hasDeco && { decorationRevision: saved.decorationRevision }) };
          entryLog = { tool: fn, status: 'ok', summary: receipt, at: Date.now() };
        } else {
          payload = { error: 'Unknown desktop tool: ' + fn };
          entryLog = { tool: fn, status: 'error', error: payload.error, at: Date.now() };
        }
      } catch (toolError) {
        const msg = toolError instanceof Error ? toolError.message : String(toolError);
        payload = { error: msg };
        entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
      }
    }
    return {payload, entryLog, stateChanged};
  };
}
