// @ts-check
import { ensure } from './validation.mjs';

export function desktopCommands({
  getRoom, reviewedCanvas, transaction, desktopAppearance, validateWallpaperAsset, parseImage,
  publish,
}) {
  return {
    htmlWallpaper(p) {
      let result = {};
      getRoom(p.room);
      ensure(['desktop','mobile','both'].includes(p.view), 'Unknown display.');
      ensure(typeof p.reviewedHtml === 'string', 'Review the wallpaper first.');
      const bytes = Buffer.from(reviewedCanvas(p));
      ensure(bytes.length <= 512 * 1024, 'Keep HTML wallpapers under 512 KB.');
      const views = p.view === 'both' ? ['desktop','mobile'] : [p.view];
      result = transaction(() =>
        desktopAppearance.setRoomWallpaper(
          { roomId: p.room, views, mime: 'text/html', bytes },
          { summary: 'Applied HTML wallpaper' },
        ),
      );
      return publish(p, result);
    },
    appVisibility: p => publish(p, transaction(() => desktopAppearance.setVisibility(p))),
    desktopAppearance: p => publish(p, transaction(() => desktopAppearance.save(p))),
    resetDesktopAppearance: p => publish(p, transaction(() => desktopAppearance.reset(p))),
    desktopSaveDefaultTheme: p => publish(p, transaction(() => desktopAppearance.saveAsDefaultTheme(p))),
    desktopResetDefaultTheme: p => publish(p, transaction(() => desktopAppearance.resetDefaultTheme(p))),
    desktopDecoration: p => publish(p, transaction(() => desktopAppearance.setDecoration(p))),
    desktopUndo: p => publish(p, transaction(() => desktopAppearance.undo(p))),
    desktopConfigSave: p => publish(p, transaction(() => desktopAppearance.saveConfig(p))),
    desktopConfigList: p => ({configs: desktopAppearance.listConfigs(p.room)}),
    desktopConfigApply: p => publish(p, transaction(() => desktopAppearance.applyConfig(p))),
    desktopConfigDelete: p => publish(p, transaction(() => desktopAppearance.deleteConfig(p))),
    wallpaper(p) {
      let result = {};
      ensure(['desktop', 'mobile'].includes(p.view), 'Unknown display.');
      const scope = p.scope || 'room';
      if (scope === 'room') {
        getRoom(p.room);
        if (p.image === null) {
          result = transaction(() =>
            desktopAppearance.setRoomWallpaper(
              { roomId: p.room, views: [p.view], mime: '', bytes: null },
              { summary: `Reset ${p.view} wallpaper` },
            ),
          );
        } else if (p.mediaId) {
          const found = validateWallpaperAsset(p.room, p.mediaId);
          result = transaction(() =>
            desktopAppearance.setRoomWallpaper(
              { roomId: p.room, views: [p.view], mime: found.asset.mime, bytes: found.bytes },
              { summary: `Updated ${p.view} wallpaper` },
            ),
          );
        } else {
          const { mime, bytes } = parseImage(p.image);
          result = transaction(() =>
            desktopAppearance.setRoomWallpaper(
              { roomId: p.room, views: [p.view], mime, bytes },
              { summary: `Updated ${p.view} wallpaper` },
            ),
          );
        }
      } else {
        ensure(scope === 'chat', 'Wallpapers can only be scoped to a room or chat.');
        const target = desktopAppearance.resolveTarget({ ...p, scope });
        if (p.image === null) {
          result = transaction(() =>
            desktopAppearance.setScopedWallpaper({ ...target, view: p.view, mime: '', bytes: null }),
          );
        } else if (p.mediaId) {
          const found = validateWallpaperAsset(target.roomId, p.mediaId);
          result = transaction(() =>
            desktopAppearance.setScopedWallpaper({
              ...target,
              view: p.view,
              mime: found.asset.mime,
              bytes: found.bytes,
            }),
          );
        } else {
          const { mime, bytes } = parseImage(p.image);
          result = transaction(() =>
            desktopAppearance.setScopedWallpaper({ ...target, view: p.view, mime, bytes }),
          );
        }
      }
      return publish(p, result);
    },
  };
}
