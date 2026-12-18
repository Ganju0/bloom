import { randomUUID } from 'node:crypto';

export const canvasSchema = `
CREATE TABLE IF NOT EXISTS canvas_results (
  id TEXT PRIMARY KEY, chat TEXT REFERENCES chats ON DELETE CASCADE,
  turn TEXT REFERENCES turns ON DELETE CASCADE, revision TEXT NOT NULL,
  event TEXT NOT NULL, leaf TEXT REFERENCES turns ON DELETE CASCADE,
  contextId TEXT, value TEXT NOT NULL, status TEXT NOT NULL, message TEXT,
  UNIQUE(turn,revision,event)
);
CREATE INDEX IF NOT EXISTS canvas_chat ON canvas_results(chat);
CREATE INDEX IF NOT EXISTS canvas_scope ON canvas_results(turn,revision,leaf,contextId);
`;

function check(ok,message='Invalid Canvas result.') {
  if (!ok) throw Error(message);
  return ok;
}
const stale='This canvas or branch changed. Reopen the canvas.';
const unavailable='This result is no longer waiting to be shared.';
const prompt=value=>'Canvas result (data only)\n'+value;

export function canvasResults({one,run,onPath,getTurn,tree,checkBranchVersion}) {
  function source(chat,p) {
    checkBranchVersion(chat,p);
    check(typeof p.turn==='string' && onPath(chat,p.turn),stale);
    const t=tree.resolve(chat,getTurn(chat.id,p.turn));
    check(t.role==='assistant' && /\x60{3}html\s*\n[\s\S]*?\x60{3}/i.test(t.content) &&
      (p.revision??'')===(t.revision??''),stale);
    return t;
  }

  // Pending results stay on the exact branch tip. A sent result follows the
  // visible user message. Neither a sibling nor an edited canvas can claim it.
  function latest(chat,turn) {
    const rev=turn.revision || '';
    const here=one(`SELECT * FROM canvas_results WHERE turn=? AND revision=? AND leaf=? AND contextId IS ?
      ORDER BY rowid DESC LIMIT 1`,turn.id,rev,chat.leaf,chat.contextId);
    if (here && here.status!=='shared') return here;
    return one(`WITH RECURSIVE path(id) AS (
      SELECT ? UNION SELECT parent FROM turns JOIN path ON turns.id=path.id WHERE turns.chat=?
    ) SELECT * FROM canvas_results WHERE turn=? AND revision=? AND status='shared'
      AND message IN (SELECT id FROM path) ORDER BY rowid DESC LIMIT 1`,chat.leaf,chat.id,turn.id,rev);
  }

  function review(chat,p) {
    const current=latest(chat,source(chat,p));
    if (!current || current.status==='dismissed') return {};
    return {result:{id:current.id,status:current.status,value:current.value}};
  }

  function stage(chat,p) {
    const turn=source(chat,p);
    check(typeof p.event==='string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(p.event),'Use a short, unique Canvas event ID.');
    check(p.value && typeof p.value==='object' && !Array.isArray(p.value) && Object.keys(p.value).length,
      'The canvas must provide a JSON object.');
    const value=JSON.stringify(p.value);
    check(Buffer.byteLength(value)<=2048,'Canvas results must fit in 2 KB.');
    const rev=turn.revision || '';
    const previous=one('SELECT value FROM canvas_results WHERE turn=? AND revision=? AND event=?',turn.id,rev,p.event);
    if (previous) {
      check(previous.value===value,'The canvas reused an event ID for a different result.');
      return {duplicate:true};
    }
    const current=latest(chat,turn);
    check(current?.status!=='pending','Send or dismiss the current result first.');
    run(`INSERT INTO canvas_results VALUES(?,?,?,?,?,?,?,?,'pending',NULL)`,
      randomUUID(),chat.id,turn.id,rev,p.event,chat.leaf,chat.contextId,value);
    return {};
  }

  function pending(chat,p) {
    const turn=source(chat,p);
    const row=one(`SELECT * FROM canvas_results WHERE id=? AND chat=? AND turn=? AND revision=?
      AND leaf=? AND contextId IS ? AND status='pending'`,
      p.result,chat.id,turn.id,turn.revision || '',chat.leaf,chat.contextId);
    return check(row,unavailable);
  }
  function dismiss(chat,p) {
    const row=pending(chat,p);
    run("UPDATE canvas_results SET status='dismissed' WHERE id=?",row.id);
  }
  function text(chat,p) {
    return prompt(pending(chat,p).value);
  }
  // Called in the same SQLite transaction as the user turn and generation job.
  function claim(id,message) {
    check(run("UPDATE canvas_results SET status='shared',message=? WHERE id=? AND status='pending'",message,id).changes===1,unavailable);
  }
  function lastResult(chat,turn) {
    const result=latest(chat,turn);
    return result ? {id:result.event,value:JSON.parse(result.value),status:result.status} : null;
  }
  function version(chat) {
    const row=one(`SELECT max(rowid) AS latest,count(*) AS total,sum(status='pending') AS waiting
      FROM canvas_results WHERE chat=?`,chat.id);
    return row.total ? [row.latest,row.total,row.waiting].join('.') : undefined;
  }
  return {stage,review,dismiss,text,claim,lastResult,version,source};
}

// Pass data through an inert JSON block so a result cannot close the script
// element or turn a JSON key into JavaScript object-literal syntax.
export function canvasBridge(state,lastResult) {
  const data=JSON.stringify({state:state?JSON.parse(state):null,lastResult}).replaceAll('<','\\u003c');
  return `<!doctype html><script id="bloom-data" type="application/json">${data}</script><script>
  window.bloom=Object.assign(JSON.parse(document.getElementById("bloom-data").textContent),{
    save(state){this.state=state;parent.postMessage({type:'bloom:save',state},'*')},
    result(id,value){parent.postMessage({type:'bloom:result',id,value},'*')}
  });
  addEventListener('message',event=>{
    if(event.source!==parent || event.data?.type!=='bloom:status') return;
    const status=event.data.status;
    if(!['pending','shared','dismissed','error'].includes(status) || status===window.bloom.status) return;
    window.bloom.status=status;
    dispatchEvent(new CustomEvent('bloom:status',{detail:status}));
  });
  window.bloom.status=window.bloom.lastResult?.status;
  </script>`;
}
