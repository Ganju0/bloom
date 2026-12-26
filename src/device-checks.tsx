import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { deviceInfo, hostDiagnostics, p95, runChecks } from './device-probe';
import { useDeviceReport, updateReport, retryDeviceReport, clearReport } from './device-reports';
import './device-checks.css';

type HostRun = {
  finishedAt: string;
  results: { check:string; status:string; durationMs?:number; passed?:number; failed?:number; blocked?:number }[];
};
const categories = {
  general:'General', typing:'Slow typing', layout:'Layout or clipping', history:'Lost history',
  stream:'Delayed reply', scroll:'Scroll jump', keyboard:'Keyboard', reconnect:'Connection',
};
const labels: Record<string,string> = {
  matrix:'Browser suite',types:'TypeScript',build:'Build',unit:'Node tests',reconnect:'Reconnect',
  live:'Local model',comfy:'ComfyUI',
};
function Metric({name,value}:{name:string;value:string|number}) {
  return <div className="deviceMetric"><span>{name}</span><strong>{value}</strong></div>;
}

function HostResults() {
  const [host,set] = useState<HostRun|null>();
  const [failed,fail] = useState(false);
  const [version,reload] = useState(0);
  useEffect(()=>{
    let alive = true;
    fail(false);
    api<{host:HostRun|null}>('device-checks')
      .then(r=>{ if (alive) set(r.host); })
      .catch(()=>{ if (alive) fail(true); });
    return ()=>{alive=false;};
  },[version]);
  return <details>
    <summary>Host tests</summary>
    {failed ? <p>Host results unavailable.</p> : host === null ?
      <p>No runs yet. Run <code>./test-bloom.sh --checks</code> on the host.</p> : !host ?
      <small>Reading results…</small> : <>
      <small>{new Date(host.finishedAt).toLocaleString()}</small>
      {host.results.map((r,i)=><Metric key={i} name={labels[r.check] || 'Test'}
        value={r.passed != null ? [r.passed+' passed',r.failed && r.failed+' failed',r.blocked && r.blocked+' blocked']
          .filter(Boolean).join(' · ') : r.status}/>)}
      {host.results.some(r=>r.status!=='passed') &&
        <small>These checks ran separately on the host. See data/diagnostic-runs/latest.json there for details.</small>}
    </>}
    <button onClick={()=>reload(v=>v+1)}>Refresh results</button>
  </details>;
}

export function DeviceChecks({recording,start,stop}:{
  recording:boolean;
  start:()=>void;
  stop:()=>void;
}) {
  const sample = useRef<HTMLDivElement>(null);
  const current = useRef<AbortController | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const times = useRef<number[]>([]);
  const {latest,retrying,volatile,queued} = useDeviceReport();
  const payload = latest?.report;
  const {checks = {}, events = [], keyboard = 'untested', issue = 'general'} = payload ?? {};
  const receipt = latest?.receipt;
  const offline = checks.rttMs == null;
  const [busy,working] = useState(false);
  const [problem,error] = useState('');
  const [device,setDevice] = useState(deviceInfo);
  const [sampleText,resetSample] = useState(0);
  useEffect(()=>{
    const refresh = ()=>setDevice(deviceInfo());
    window.addEventListener('resize',refresh);
    return ()=>{
      window.removeEventListener('resize',refresh);
      current.current?.abort();
    };
  },[]);
  async function run(){
    if (!sample.current || busy) return;
    const job = new AbortController();
    current.current = job;
    error(''); working(true);
    try {
      const result = await runChecks(sample.current,job.signal);
      if (!job.signal.aborted) {
        times.current=[];
        resetSample(n=>n+1);
        updateReport({checks:result.checks},true);
      }
    } catch {
      if (!job.signal.aborted) error('Keep this window visible and run checks again.');
    } finally {
      job.abort();
      if (current.current === job) { current.current=null; working(false); }
    }
  }
  function input(){
    const time = performance.now();
    const before = editor.current!.getBoundingClientRect().top;
    const history = times.current;
    requestAnimationFrame(()=>{
      const box = editor.current?.getBoundingClientRect();
      if (!box || history !== times.current) return;
      const view = window.visualViewport;
      const bottom = view ? view.offsetTop+view.height : innerHeight;
      history.push(Math.round(performance.now()-time));
      if (history.length>200) history.shift();
      updateReport({checks:{typingP95:p95(history),typingCount:history.length,
        keyboardHeight:Math.round(view?.height ?? innerHeight),
        keyboardOverlap:Math.max(0,Math.ceil(box.bottom-bottom)),
        keyboardScroll:Math.max(checks.keyboardScroll||0,Math.round(Math.abs(box.top-before)))}},false,1000);
    });
  }
  function download(){
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    a.href=url;
    a.download='bloom-device-'+Date.now()+'.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  const keyTimes = events.filter(e=>e[1]==='input').map(e=>e[3]);
  const count = (kind:string)=>events.filter(e=>e[1]===kind).length;
  const hasData = events.length>0 || Object.keys(checks).length>0;
  return <div className="deviceChecks">
    <div className="stack">
      <div className="deviceHeadline">
        <h3>This device</h3>
        <small>{device.engine} · {device.width} × {device.height}</small>
      </div>
      <div className="deviceActions">
        <button className={recording?'':'primary'} disabled={recording}
          onClick={()=>busy ? current.current?.abort() : void run()}>{busy?'Cancel checks':'Run checks'}</button>
        <button className={recording?'primary':''} disabled={busy} onClick={recording?stop:start}>
          {recording?'Finish recording':events.length?'Record again':'Start recording'}
        </button>
      </div>
      {hasData && !busy && !recording && <div className="deviceActions">
        <span role="status">{!hostDiagnostics ? 'Only on this device' : receipt ? 'Saved · '+receipt :
          retrying ? 'Retrying…' : 'Saving…'}</span>
        <button onClick={()=>document.getElementById('device-report')?.scrollIntoView({block:'start'})}>
          View report
        </button>
      </div>}
      {retrying && !!queued && <div className="deviceActions">
        <small>Host unavailable. {queued} pending. Keep this tab open.</small>
        <button onClick={retryDeviceReport}>Retry now</button>
      </div>}
      {volatile && !receipt && <small role="alert">Tab storage unavailable. Download before refreshing.</small>}
      <small>{recording?'Recording the last minute. Finish here or in Recents or Apps.':
        hostDiagnostics ? 'Checks, feedback and finished recordings save automatically to this host. No typed text, messages or screenshots.':
        'Results stay in this tab. Recording keeps the last minute of timings and app names.'}</small>
      <div className="deviceBench" hidden={!busy} aria-hidden="true">
        <div ref={sample} className="deviceScroll">
          {busy && Array.from({length:200},(_,i)=><div key={i}>{i+1} · Scrolling a sample conversation</div>)}
        </div>
      </div>
      {busy && <small role="status">Checking scroll and delivery…</small>}
      {!busy && checks.barHeight != null && <div className="group">
        <Metric name="Bottom bar" value={checks.barHeight+' px'}/>
        <Metric name="Space below bar" value={checks.bottomGap+' px'}/>
        {!!checks.safeBottom && <Metric name="Browser bottom inset" value={checks.safeBottom+' px'}/>}
        <Metric name="Reachable controls" value={checks.reachable}/>
        <Metric name="Clipped controls" value={checks.clipped}/>
        <Metric name="Page overflow" value={checks.overflow+' px'}/>
        <Metric name="Scroll with glass" value={checks.glassFps+' fps'}/>
        <Metric name="Solid background" value={checks.solidFps+' fps'}/>
        <Metric name="Bloom connection" value={offline?'Unavailable':checks.rttMs+' ms'}/>
        {!offline && checks.chunks != null && <Metric name="Three stream updates" value={checks.deliveryMs<150?'Arrived together':checks.deliveryMs+' ms total'}/>}
        {checks.memoryMB != null && <Metric name="Used JS heap" value={checks.memoryMB+' MB'}/>}
      </div>}
      <div className="stack compact">
        <h3>Keyboard</h3>
        <label>Type a few words, then dismiss the keyboard.
          <textarea key={sampleText} aria-label="Typing sample" rows={2} onInput={input}
            autoComplete="off" ref={editor} disabled={busy} placeholder="Try a short sentence"/>
        </label>
        {!!checks.typingCount && <>
          <Metric name="Input to next frame · p95" value={checks.typingP95+' ms'}/>
          <Metric name="Field below viewport" value={checks.keyboardOverlap+' px'}/>
          <div className="deviceActions" role="group" aria-label="Keyboard behavior">
            <button aria-pressed={keyboard==='ok'} onClick={()=>{updateReport({keyboard:'ok',issue:issue==='keyboard'?'general':issue});}}>Looks good</button>
            <button aria-pressed={keyboard==='problem'} onClick={()=>{updateReport({keyboard:'problem',issue:'keyboard'});}}>Had trouble</button>
          </div>
        </>}
      </div>
    </div>
    <div className="stack">
      {hasData && !busy && !recording && <>
        <h3 id="device-report">Device report</h3>
        {!!events.length && <div className="group">
          <Metric name="Recorded events" value={events.length}/>
          {!!keyTimes.length && <Metric name="Typing · p95" value={p95(keyTimes)+' ms'}/>}
          {checks.inputDispatchP95 != null && <Metric name="Input handlers · p95" value={checks.inputDispatchP95+' ms'}/>}
          {checks.longTasks != null && <Metric name="Long browser tasks" value={checks.longTasks}/>}
          <Metric name="Frame gaps ≥ 50 ms" value={count('frameGap')}/>
          {events.some(e=>e[2]==='ovis') && <>
            <Metric name="Ovis history restores" value={count('restored')}/>
            <Metric name="Ovis transcript fallbacks" value={count('fallback')}/>
          </>}
          <Metric name="Chat updates received" value={count('checkpoint')}/>
          <Metric name="Reply frames observed" value={count('replyFrame')}/>
          <Metric name="Errors" value={count('error')+count('failed')}/>
        </div>}
        <label>What happened?
          <select aria-label="Report category" value={issue}
            onChange={e=>{updateReport({issue:e.target.value});}}>
            {Object.entries(categories).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <details>
          <summary>Review report</summary>
          <small>Events list milliseconds from start, event type, app and measurement. Input measures time to the next frame callback. Handler time covers event dispatch. Browser tasks over 50 ms appear when supported.</small>
          <pre>{JSON.stringify(payload,null,1)}</pre>
        </details>
        <div className="deviceActions">
          <button onClick={download}>Download JSON</button>
        </div>
        {!!receipt && <small role="status">Saved on this Bloom host. Share code <strong>{receipt}</strong> with the person checking the report.</small>}
        <button className="quiet" onClick={()=>{
          clearReport(); resetSample(n=>n+1); times.current=[]; error('');
        }}>Clear results</button>
      </>}
      {!!problem && <small role="alert">{problem}</small>}
      {hostDiagnostics && <HostResults/>}
    </div>
  </div>;
}
