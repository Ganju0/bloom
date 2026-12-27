// Names here are ordinary window launchers, never URLs or host commands.
// A launch does not supply input, change permissions or read window contents.
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { canvasIntent } from './canvas-html.mjs';
import { extractCanvasHtml } from './canvas.mjs';
import { ensure } from './validation.mjs';

export const launchNames = {
  rooms:'Characters', models:'Models', llamaswap:'llama-swap', chats:'Chats', media:'Media Studio',
  canvas:'Canvas', lorebooks:'Lorebooks', files:'Files', notes:'Notes', system:'System',
  plan:'Project Plan', themes:'Themes', settings:'Settings',
};

export function createPresenter({one,all,run,canvas,installedApps,history,recordCanvasRun}) {
  const roomApps = room => all(
    `SELECT a.id, a.title FROM vault_app_availability v JOIN vault_apps a ON v.app_id=a.id
      WHERE v.room=? AND v.enabled=1 AND a.deleted_at IS NULL ORDER BY a.created_at DESC,a.id`,room);
  function resolve(room, value) {
    ensure(typeof value==='string' && value.trim() && value.length<=120,'Choose an app name or ID.');
    const key=value.trim().toLowerCase();
    const builtin=Object.entries(launchNames).find(([id,title])=>id===key || title.toLowerCase()===key);
    if (builtin) return {key:builtin[0],title:builtin[1]};
    ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas),'HTML apps and Canvas are paused.');
    const apps=roomApps(room);
    const exact=apps.find(a=>a.id===key || 'vault-'+a.id===key);
    const named=apps.filter(a=>a.title.toLowerCase()===key);
    ensure(exact || named.length===1, named.length>1 ? 'Several apps have that title. Use an ID from desktop_read.' : 'Choose a built-in or an available room app from desktop_read.');
    const {id,title}=exact || named[0];
    return {key:'vault-'+id,title};
  }
  // Caller owns the transaction. Only create a separate, local v1. Repeated
  // requests for the same source can reopen it but never replace saved work.
  function install(chat, turn, html, title = '') {
    ensure(!installedApps.isPaused(BUILTIN_APP_IDS.canvas),'HTML apps and Canvas are paused.');
    const prior=one('SELECT id,title,version FROM vault_apps WHERE room=? AND source_turn=? AND deleted_at IS NULL',chat.room,turn);
    if (prior) {
      ensure(canvas.isAvailableInRoom(prior.id,chat.room),'This linked app is unavailable in this room.');
      return {...prior,existing:true};
    }
    const app=canvas.saveVaultApp({
      roomId:chat.room, title: String(title||'').trim() || html.match(/<title>([\s\S]*?)<\/title>/i)?.[1].replace(/\s+/g,' ').trim() || 'HTML app',
      html, sourceChat:chat.id, sourceTurn:turn,
      initialState:one('SELECT state FROM games WHERE turn=?',turn)?.state ?? null,
      note:'Installed by assistant',
    });
    recordCanvasRun(Date.now());
    return {id:app.id,title:app.title,version:app.version,existing:false};
  }
  function complete(chat,turn,job,text,staged) {
    const html=extractCanvasHtml(text);
    const app=staged.open;
    if (!html) return app ? {turn,app} : undefined;
    if (installedApps.isPaused(BUILTIN_APP_IDS.canvas)) return;
    const intent=canvasIntent(html);
    // Copied markup from canvas_edit may include the source's old marker.
    if (intent==='app' && !staged.html) {
      run('SAVEPOINT install_reply');
      try {
        const saved=install(chat,turn,html);
        history.record(chat.id,job,turn,'canvas_install','ok');
        run('RELEASE install_reply');
        return {turn,app:'vault-'+saved.id};
      } catch {
        run('ROLLBACK TO install_reply');
        run('RELEASE install_reply');
        history.record(chat.id,job,turn,'canvas_install','error');
        return {turn,canvas:true,installFailed:true};
      }
    }
    return {turn,canvas:true,popup:intent==='popup',app};
  }
  return {resolve,roomApps,install,complete};
}
