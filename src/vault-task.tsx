import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Connection, type ModelChoice, type VaultApp } from './api';

export type TaskProps = {
  choices: ModelChoice[];
  preferred?: string;
  connections: Connection[];
};
type ReviewProps = TaskProps & {
  app: Pick<VaultApp,'id'|'room'|'version'|'task'|'title'>;
  port: MessagePort;
  initial: string;
  sync: () => Promise<unknown>;
  close: () => void;
};

const labels = {
  running:'Running', queued:'Queued', done:'Complete', interrupted:'Interrupted by a restart',
  cancelled:'Cancelled', failed:'No result. Check the model and try again.',
};

export function TaskPanel({app,port,initial,choices,preferred,connections,sync,close}:ReviewProps) {
  const task = app.task;
  const busy = task?.status==='queued' || task?.status==='running';
  const [review,show] = useState(!task || !!initial);
  const [text,edit] = useState(initial);
  const [limit,cap] = useState('512');
  const initialModel = choices.find(c=>c.id===preferred) || choices[0];
  const [selected,choose] = useState(initialModel);
  const [endpoint,setEndpoint] = useState(()=>connections.find(c=>c.id===initialModel?.connectionId)?.url);
  const [pending,wait] = useState(false);
  const [error,report] = useState('');
  const [delivered,mark] = useState('');
  const [answer,setAnswer] = useState<{id:string;text:string}>();
  const [approved,approve] = useState('');
  const [approval,setApproval] = useState(()=>crypto.randomUUID());
  const alive = useRef(true);
  const scope = {appId:app.id,room:app.room,version:app.version};
  const current = choices.find(c=>c.id===selected?.id);
  const url = connections.find(c=>c.id===selected?.connectionId)?.url;
  const stale = !url || url!==endpoint || !current || current.custom?.updated!==selected.custom?.updated ||
    current.provider!==selected.provider || current.server!==selected.server;
  const valid = Number.isInteger(+limit) && +limit>0 && +limit<=4096;
  const starting = !!approved && approved!==task?.id;
  const composing = review && !busy && !starting;

  useLayoutEffect(()=>{
    alive.current = true;
    const escape = (e:KeyboardEvent)=>{
      if (e.key==='Escape') { e.stopPropagation(); close(); }
    };
    window.addEventListener('keydown',escape,true);
    return ()=>{ alive.current=false; window.removeEventListener('keydown',escape,true); };
  },[port,close]);

  async function loadResult(id:string,share:boolean) {
    report('');
    wait(true);
    try {
      const answer = await api<{status:string;text:string}>('vaultTaskResult',{...scope,id});
      if (!alive.current) return;
      setAnswer({id,text:answer.text});
      if (share) {
        port.postMessage({type:'task',text:answer.text,status:answer.status});
        mark(id);
      }
    } catch { report('Result unavailable. Reconnect and check this app.'); }
    finally { wait(false); }
  }

  // Automatic delivery belongs only to the panel that submitted this approval.
  useEffect(()=>{
    if (!task || busy || composing || starting) return;
    if (task.available && task.id!==answer?.id) void loadResult(task.id,task.id===approved);
    if (approved) approve('');
  },[task?.id,task?.status,composing,starting]);

  useEffect(()=>{
    if (!starting) return;
    const timer=window.setTimeout(()=>{
      approve('');
      report('Check the latest task before trying again.');
      void sync().catch(()=>{});
    },10000);
    return ()=>window.clearTimeout(timer);
  },[starting]);

  async function submit() {
    if (pending || stale || !valid || !text.trim() || busy) return;
    wait(true);
    report('');
    try {
      const {id} = await api<{id:string}>('vaultTaskRun',{
        ...scope,id:approval,text,limit:+limit,url,
        connection:selected.connectionId,model:selected.baseModel,provider:selected.provider,
        preset:selected.custom?.id,updated:selected.custom?.updated,
      });
      if (!alive.current) return;
      show(false);
      approve(id);
      void sync().catch(()=>{});
    } catch (e) { report((e as Error).message); }
    finally { wait(false); }
  }

  async function stop() {
    if (pending) return;
    wait(true);
    report('');
    try { await api('vaultTaskStop',{...scope,id:task?.id}); }
    catch (e) { report((e as Error).message); }
    finally { wait(false); void sync().catch(()=>{}); }
  }

  return <section aria-label="Model task" className="vaultChat taskPanel">
    <div className="row">
      <button onClick={close}>{composing?'Cancel':'Back to app'}</button>
      <strong>Model task</strong>
    </div>
    {composing ? <>
      <div>Only this text goes to the model. {app.title} gets the answer and can save it.</div>
      <textarea aria-label="Task input" placeholder="What should the model do?" rows={3}
        maxLength={8000} disabled={pending} value={text} onChange={e=>edit(e.target.value)}/>
      {!choices.length ? <div>Add a connection in Models to run a task.</div> : <>
        <select aria-label="Task model" value={stale?'':selected.id} disabled={pending}
          onChange={e=>{
            const next=choices.find(c=>c.id===e.target.value)!;
            choose(next);
            setEndpoint(connections.find(c=>c.id===next.connectionId)?.url);
          }}>
          {stale && <option value="" disabled>Choose an available model</option>}
          {choices.map(c=><option key={c.id} value={c.id}>{c.name} · {c.server}</option>)}
        </select>
        {!stale && <div className="taskInfo">{selected.custom && selected.baseModel+' · '}{url} · Price unknown</div>}
        <div className="row">
          <label>Output limit (tokens) <input type="number" min="1" max="4096" value={limit} disabled={pending}
            onChange={e=>cap(e.target.value)}/></label><i/>
          <button className="primary" disabled={pending || stale || !text.trim() || !valid}
            onClick={()=>void submit()}>{pending?'Starting…':'Run once'}</button>
        </div>
        {!valid && <div>Choose between 1 and 4,096 output tokens.</div>}
      </>}
    </> : <>
      <div role="status">{starting?'Starting…':task && labels[task.status]}{delivered===task?.id && ' · Sent to app'}</div>
      {task && !starting && <>
        <div>{task.label}</div>
        {busy ? <div className="row"><span>Leaving keeps the task running. Return to share the result.</span>
          <button disabled={pending} onClick={()=>void stop()}>Stop</button></div> : <>
          {answer?.id===task.id && <div className="taskAnswer">{answer.text}</div>}
          <div>{task.inputTokens===null && task.outputTokens===null ? 'Usage unavailable' :
            (task.inputTokens??'—')+' input · '+(task.outputTokens??'—')+' output tokens'} · {new Date(task.created).toLocaleTimeString()}</div>
          <div className="row">
            {!!task.available && delivered!==task.id && <button disabled={pending} onClick={()=>void loadResult(task.id,true)}>Share result</button>}
            <i/><button disabled={pending} onClick={()=>{
              setApproval(crypto.randomUUID()); show(true); report(''); edit('');
            }}>New task</button>
          </div>
        </>}
      </>}
    </>}
    {error && <div role="alert">{error}</div>}
  </section>;
}
