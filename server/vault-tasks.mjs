import { createHash } from 'node:crypto';
import { complete } from './inference.mjs';
import { awaitBase } from './swap-queue.mjs';
import { visibleReply } from './transcript.mjs';

function requireValue(ok, message) {
  if (!ok) throw Error(message);
}

// Only numeric sampler settings and explicit thinking controls can cross from a
// saved preset. Free text, templates, instructions and tools have no path here.
function samplerValues(tuning) {
  const values = {};
  for (const [key, value] of Object.entries(tuning)) {
    if (typeof value === 'number' || (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))))
      values[key] = Number(value);
  }
  if (['on','off'].includes(tuning.thinking))
    values.chat_template_kwargs = {enable_thinking:tuning.thinking === 'on'};
  if (['minimal','low','medium','high','max'].includes(tuning.reasoning_effort))
    values.reasoning_effort = tuning.reasoning_effort;
  return values;
}

export function vaultTasks({db, one, all, run, transaction, viewer, modelQueue, resolveModel, checkConnection,
  fetcher, probe, changed, shutdown, recordCanvasRun}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_tasks(
      id TEXT PRIMARY KEY, app TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL,
      connection TEXT NOT NULL, model TEXT NOT NULL, label TEXT NOT NULL, settings TEXT NOT NULL,
      created INTEGER NOT NULL, finished INTEGER, input_tokens INTEGER, output_tokens INTEGER, result TEXT
    );
    CREATE INDEX IF NOT EXISTS vault_tasks_app ON vault_tasks(app,version);
    UPDATE vault_tasks SET status='interrupted', finished=unixepoch()*1000 WHERE status IN ('queued','running');
    CREATE TRIGGER IF NOT EXISTS clear_old_task_results AFTER UPDATE OF version ON vault_apps
      BEGIN UPDATE vault_tasks SET result=NULL WHERE app=NEW.id; END;
  `);
  const vtCols = all('PRAGMA table_info(vault_tasks)').map(c => c.name);
  if (!vtCols.includes('room')) {
    db.exec("ALTER TABLE vault_tasks ADD COLUMN room TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE vault_tasks SET room = COALESCE((SELECT room FROM vault_apps WHERE id = vault_tasks.app), '') WHERE room = ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS vault_tasks_app_room ON vault_tasks(app,room,version)');
  const active = new Map();

  function themeColorOf(html) {
    if (typeof html !== 'string') return undefined;
    const head = html.slice(0, 4096);
    const m =
      head.match(/<meta\b[^>]*name\s*=\s*["']theme-color["'][^>]*content\s*=\s*["'](#[0-9a-f]{6})["'][^>]*>/i) ||
      head.match(/<meta\b[^>]*content\s*=\s*["'](#[0-9a-f]{6})["'][^>]*name\s*=\s*["']theme-color["'][^>]*>/i);
    return m ? m[1] : undefined;
  }

  // One indexed lookup per launcher within one statement. Never send input,
  // output or the connection profile on the state feed.
  function launchers() {
    return all(`SELECT a.id,av.room AS room,a.room AS homeRoom,a.title,a.version,a.source_turn AS sourceTurn,
      COALESCE(av.chat_id, CASE WHEN av.room = a.room THEN a.chat_id ELSE NULL END) AS chatId,a.branch_linked AS branchLinked,a.html,
      a.world_save_id AS worldSaveId,w.name AS worldSaveName,w.revision AS worldSaveRevision,a.forked_from AS forkedFrom,
      t.id AS taskId,t.status,t.label,t.created,t.finished,t.input_tokens AS inputTokens,
      t.output_tokens AS outputTokens,t.result IS NOT NULL AS available
      FROM vault_app_availability av
      JOIN vault_apps a ON a.id = av.app_id
      LEFT JOIN vault_world_saves w ON w.id = a.world_save_id
      LEFT JOIN vault_tasks t ON t.rowid=(
        SELECT rowid FROM vault_tasks WHERE app=a.id AND room=av.room AND version=a.version ORDER BY rowid DESC LIMIT 1
      ) WHERE av.enabled = 1 AND a.deleted_at IS NULL ORDER BY a.created_at,a.id,av.room`).map(
      ({id,room,homeRoom,title,version,sourceTurn,chatId,branchLinked,html,worldSaveId,worldSaveName,worldSaveRevision,forkedFrom,taskId,...metadata})=>{
        const themeColor = themeColorOf(html);
        return {
          id,room,homeRoom,shared: room !== homeRoom,title,version,sourceTurn,
          ...(chatId && {chatId}),
          ...(branchLinked ? {branchLinked: true} : {}),
          ...(worldSaveId && {worldSaveId, worldSaveName, worldSaveRevision}),
          ...(forkedFrom && {forkedFrom}),
          ...(themeColor && {themeColor}),
          ...(taskId && {task:{id:taskId,...metadata}}),
        };
      },
    );
  }

  function resolve(p) {
    const preset = p.preset ? one('SELECT * FROM custom_models WHERE id=?',p.preset) : null;
    if (p.preset) requireValue(preset && preset.updated===p.updated && preset.connection===p.connection &&
      preset.model===p.model,'Saved model changed. Choose it again.');
    const resolved = resolveModel({
      connection:p.connection, model:p.model, provider:p.provider, preset:p.preset,
      params:preset ? samplerValues(JSON.parse(preset.tuning)) : {}, reserve:p.limit,
    },'task');
    requireValue(resolved.conn.url===p.url,'Connection changed. Choose the model again.');
    const params = resolved.profile.params;
    requireValue((params.max_tokens ?? params.max_completion_tokens)===p.limit,'Model cannot enforce this output limit.');
    const capacity = JSON.parse(resolved.conn.limits || '{}')[p.model];
    requireValue(!capacity || Math.ceil(p.text.length/3)+p.limit+8<=capacity,'Shorten the task or lower the output limit.');
    return {...resolved,label:(preset?.name || p.model)+' · '+resolved.conn.name};
  }

  function start(p) {
    viewer.checkApp(p);
    requireValue(typeof p.id==='string' && /^[a-f0-9-]{36}$/i.test(p.id),'Review this task again.');
    requireValue(typeof p.text==='string' && p.text.trim() && p.text.length<=8000,'Enter up to 8,000 characters.');
    requireValue(Number.isInteger(p.limit) && p.limit>0 && p.limit<=4096,'Choose 1 to 4,096 output tokens.');
    const fingerprint = createHash('sha256').update(JSON.stringify([p.appId,p.version,p.room,p.text,
      p.connection,p.url,p.model,p.provider,p.preset,p.updated,p.limit])).digest('hex');
    const existing = one('SELECT fingerprint FROM vault_tasks WHERE id=?',p.id);
    if (existing) {
      requireValue(existing.fingerprint===fingerprint,'This approval was already used. Review the new task.');
      return {id:p.id};
    }
    const activeKey = `${p.appId}:${p.room}`;
    requireValue(!active.has(activeKey),'A task is already running in this app.');
    const resolved = resolve(p);
    const {conn,profile,label} = resolved;
    const settings = JSON.stringify(profile.params);
    transaction(()=>{
      run(`INSERT INTO vault_tasks(id,app,room,version,fingerprint,status,connection,model,label,settings,created)
        VALUES(?,?,?,?,?,'queued',?,?,?,?,?)`,p.id,p.appId,p.room,p.version,fingerprint,conn.id,p.model,label,settings,Date.now());
      // The host can reshare just the last result. Keep older usage receipts for replay protection.
      run('UPDATE vault_tasks SET result=NULL WHERE app=? AND room=? AND id<>? AND result IS NOT NULL',p.appId,p.room,p.id);
    });
    const controller = new AbortController();
    const {signal} = controller;
    const task = {controller,p};
    active.set(activeKey,task);
    const slot = modelQueue.acquire([{resolved}],signal,modelQueue.ticket(),conn.router!=='llama-swap');
    function recheck() {
      signal.throwIfAborted();
      viewer.checkApp(p);
      checkConnection(conn,p.model);
      const current = resolve(p);
      requireValue(JSON.stringify(current.profile.params)===settings,'Model settings changed.');
    }
    task.done = (async()=>{
      let text='', input=null, output=null;
      function finish(status,result=null,at=Date.now()) {
        run('UPDATE vault_tasks SET status=?,finished=?,input_tokens=?,output_tokens=?,result=? WHERE id=?',
          status,at,input,output,result,p.id);
      }
      try {
        if (slot.ready) await slot.ready;
        recheck();
        if (conn.router==='llama-swap') {
          await awaitBase(fetcher,conn,p.model,signal);
          recheck();
          await probe(conn.id,p.model);
          recheck();
        }
        run("UPDATE vault_tasks SET status='running' WHERE id=?",p.id);
        changed();
        const result = await complete(fetcher,conn,profile,[{role:'user',content:p.text}],false,signal,
          (chunk,_,usage)=>{
            if (typeof chunk==='string') text+=chunk;
            if (Number.isSafeInteger(usage?.prompt_tokens)) input=usage.prompt_tokens;
            if (Number.isSafeInteger(usage?.completion_tokens)) output=usage.completion_tokens;
          });
        recheck();
        const answer = visibleReply(text);
        requireValue(answer && !result.toolCalls.length,'No display text.');
        transaction(()=>{
          const at=Date.now();
          finish('done',answer,at);
          recordCanvasRun(at);
        });
      } catch {
        // Provider failures can contain the input or credentials.
        finish(signal.aborted ? signal.reason===shutdown ? 'interrupted' : 'cancelled' : 'failed');
      } finally {
        if (slot.entry) slot.release();
        active.delete(activeKey);
        changed();
      }
    })();
    if (slot.ready) changed();
    return {id:p.id};
  }

  async function stop(p) {
    viewer.checkApp(p);
    const task = active.get(`${p.appId}:${p.room}`);
    requireValue(task && task.p.id===p.id,'This task has ended.');
    task.controller.abort();
    await task.done;
    return {};
  }

  function result(p) {
    viewer.checkApp(p);
    const row = one("SELECT result FROM vault_tasks WHERE id=? AND app=? AND room=? AND version=? AND status='done'",
      p.id,p.appId,p.room,p.version);
    requireValue(row?.result,'Result unavailable. Check the latest task.');
    return {text:row.result,status:'done'};
  }

  function revokeInvalid() {
    for (const {controller,p} of active.values()) {
      try { viewer.checkApp(p); } catch { controller.abort(); }
    }
  }

  async function close() {
    const tasks = [...active.values()];
    for (const task of tasks) task.controller.abort(shutdown);
    await Promise.all(tasks.map(task=>task.done));
  }
  function listActive() {
    return [...active.values()].map(({ p }) => ({
      id: p.id,
      appId: p.appId,
      room: p.room,
      label: p.label,
      status: one('SELECT status FROM vault_tasks WHERE id=?', p.id)?.status || 'running',
      at: one('SELECT created FROM vault_tasks WHERE id=?', p.id)?.created || Date.now(),
    }));
  }

  async function stopById(id) {
    const entry = [...active.values()].find((t) => t.p.id === id);
    if (!entry) return false;
    entry.controller.abort();
    await entry.done;
    return true;
  }

  return {start,stop,stopById,listActive,result,launchers,revokeInvalid,close};
}
