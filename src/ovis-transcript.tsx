import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { prose } from './prose';

type ConversationPart =
  | { kind: 'text'; text: string; phase?: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool' | 'tool_use' | 'tool_call';
      name: string;
      summary?: string;
      input?: string;
      output?: string;
      error?: boolean;
      state?: string;
    }
  | { kind: 'image'; media_type: string; ref: string }
  | { kind: 'compact'; text: string }
  | { kind: 'notice'; text: string; source?: string }
  | { kind: 'shell'; command: string; stdout?: string; stderr?: string }
  | { kind: 'task_result';
      tasks: { id: string; title: string; status: string; result?: string }[];
    }
  | { kind: 'skill'; skill: { name: string; status: string } };
export type ConversationTurn = { role: 'user' | 'assistant'; ts: string | null; parts: ConversationPart[] };

// The browser still parses and lays out the children of a closed disclosure
// when it is mounted. Keep large output strings out of the DOM until opened.
function ActivityDetail({title, children}:{title:string; children:ReactNode}) {
  const [open,setOpen] = useState(false);
  return <details className="ovisPart" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{title}</summary>
    {open && children}
  </details>;
}

function PartView({
  part,
  paneId,
  machineId,
}: {
  part: ConversationPart;
  paneId: string;
  machineId: string;
}) {
  if (part.kind === 'text')
    return (
      <div className="ovisText prose">
        {prose(String(part.text ?? ''), { allowHtmlCode: true })}
      </div>
    );
  if (part.kind === 'thinking')
    return (
      <ActivityDetail title="Thinking">
        <pre>{String(part.text ?? '')}</pre>
      </ActivityDetail>
    );
  if (part.kind === 'tool' || part.kind === 'tool_use' || part.kind === 'tool_call') {
    const summary = [part.name, part.summary, part.error ? 'error' : part.state]
      .filter(Boolean)
      .join(' · ');
    return (
      <ActivityDetail title={summary || 'Tool call'}>
        {part.input ? <pre>{String(part.input)}</pre> : null}
        {part.output ? <pre>{String(part.output)}</pre> : null}
      </ActivityDetail>
    );
  }
  if (part.kind === 'image')
    return (
      <img
        className="ovisImage"
        decoding="async"
        loading="lazy"
        alt="Conversation image"
        src={
          '/api/ovis/image?pane_id=' +
          encodeURIComponent(paneId) +
          '&machine_id=' +
          encodeURIComponent(machineId) +
          '&ref=' +
          encodeURIComponent(String(part.ref ?? ''))
        }
      />
    );
  if (part.kind === 'compact')
    return <div className="ovisNotice">Compacted: {String(part.text ?? '')}</div>;
  if (part.kind === 'notice')
    return <div className="ovisNotice">{String(part.text ?? '')}</div>;
  if (part.kind === 'shell')
    return (
      <ActivityDetail title={'$ '+String(part.command ?? '')}>
        <pre>{`${part.stdout ?? ''}${part.stderr ?? ''}`}</pre>
      </ActivityDetail>
    );
  if (part.kind === 'task_result') {
    const tasks = Array.isArray(part.tasks) ? part.tasks : [];
    return (
      <div className="ovisNotice">
        {tasks.map((task) => (
          <div key={task.id}>
            {task.title || task.id} · {task.status}
            {task.result ? ` — ${task.result}` : ''}
          </div>
        ))}
      </div>
    );
  }
  if (part.kind === 'skill') {
    const skill = part.skill;
    return (
      <div className="ovisNotice">
        Skill {skill?.name || 'unknown'} · {skill?.status || ''}
      </div>
    );
  }
  return null;
}

type TranscriptPane = { paneId: string; machineId: string };

// Poll responses are fresh JSON, including all previous messages. Compare only
// when a new list arrives so a growing reply doesn't reparse older Markdown.
const TurnView = memo(function TurnView({
  turn, paneId, machineId,
}: TranscriptPane & { turn: ConversationTurn }) {
  return (
    <div className={turn.role === 'user' ? 'ovisTurn user' : 'ovisTurn assistant'}>
      {turn.role === 'user' ? (
        <div className="ovisBubble">
          {turn.parts.map((part, index) =>
            part.kind === 'text' ? (
              <PartView key={index} part={part} paneId={paneId} machineId={machineId} />
            ) : null,
          )}
        </div>
      ) : (
        turn.parts.map((part, index) => (
          <PartView key={index} part={part} paneId={paneId} machineId={machineId} />
        ))
      )}
    </div>
  );
}, (previous, next) =>
  previous.paneId === next.paneId && previous.machineId === next.machineId &&
  (previous.turn === next.turn || JSON.stringify(previous.turn) === JSON.stringify(next.turn)),
);


function isActivity(part: ConversationPart) {
  return ['tool','tool_call','tool_use','shell','task_result','skill','thinking'].includes(part.kind);
}

function failed(part: ConversationPart) {
  const error = (state?:string) => /error|fail|denied|aborted/i.test(state || '');
  switch(part.kind) {
    case 'tool': case 'tool_call': case 'tool_use': return part.error || error(part.state);
    case 'shell': return Boolean(part.stderr?.trim());
    case 'task_result': return part.tasks?.some(task=>error(task.status));
    case 'skill': return error(part.skill?.status);
    default: return false;
  }
}

function ActivityGroup({parts, ...pane}:TranscriptPane & {parts:ConversationPart[]}) {
  const [open,setOpen] = useState(false);
  const calls = parts.filter(p=>p.kind !== 'thinking').length;
  const errors = parts.filter(failed).length;
  if (parts.length===1 && !calls) return <PartView part={parts[0]} {...pane}/>;
  return (
    <details className="ovisActivity" onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary>
        {calls ? calls + (calls===1 ? ' tool call' : ' tool calls') : 'Thinking'}
        {errors>0 && <strong> · {errors} failed</strong>}
      </summary>
      {open && <div className="ovisActivityList">
        {parts.map((part,index)=><PartView key={index} part={part} {...pane}/>)}
      </div>}
    </details>
  );
}

// Some harnesses emit a turn for each call, others interleave tools with
// paragraphs in one turn. Only dialogue and visible content break a group.
type Row = {key:string;turn:ConversationTurn} | {key:string;activity:ConversationPart[]};
function transcriptRows(turns:ConversationTurn[]):Row[] {
  if (!turns.some(turn=>turn.role==='assistant' && turn.parts.some(isActivity))) {
    return turns.map((turn,i)=>({key:String(i),turn}));
  }
  const rows: Row[] = [];
  let activity: ConversationPart[] = [];
  let start = '';
  function flush() {
    if (!activity.length) return;
    rows.push({key:'activity-'+start,activity});
    activity = [];
  }
  turns.forEach((turn,i)=>{
    if (turn.role==='user' || !turn.parts.some(isActivity)) {
      if (!turn.parts.length && turn.role==='assistant') return;
      flush();
      rows.push({key:String(i),turn});
      return;
    }
    turn.parts.forEach((part,j)=>{
      if (isActivity(part)) {
        if (!activity.length) start = i+'-'+j;
        activity.push(part);
      } else if (part.kind!=='text' || part.text?.trim()) {
        flush();
        rows.push({key:i+'-'+j,turn:{...turn,parts:[part]}});
      }
    });
  });
  flush();
  return rows;
}

// Native history can replace a few lines of terminal text mid-keystroke. Bound
// Markdown, images and layout after grouping calls, without dropping history.
const pageSize = 32;
export const Transcript = memo(function Transcript({
  turns, panelRef, ...pane
}: TranscriptPane & {turns:ConversationTurn[];panelRef:RefObject<HTMLDivElement|null>}) {
  const rows = useMemo(()=>transcriptRows(turns),[turns]);
  const [readingFrom,setReadingFrom] = useState<number | null>(null);
  const latest = Math.max(0,rows.length-pageSize);
  const first = Math.min(latest,readingFrom ?? latest);
  const button = useRef<HTMLButtonElement>(null);
  const anchor = useRef<{el:Element; top:number} | null>(null);

  function earlier() {
    const el = button.current?.nextElementSibling;
    if (!first || !el || anchor.current) return;
    anchor.current = {el,top:el.getBoundingClientRect().top};
    setReadingFrom(Math.max(0,first-pageSize));
  }

  useLayoutEffect(()=>{
    const saved = anchor.current;
    anchor.current = null;
    if (saved && saved.el.isConnected) {
      // Correct only what the browser's own scroll anchoring did not preserve.
      saved.el.parentElement!.scrollTop += saved.el.getBoundingClientRect().top - saved.top;
    }
  },[first]);

  useEffect(()=>{
    const panel = panelRef.current;
    if (!panel) return;
    const scroll = ()=>{
      if (!panel.clientHeight || anchor.current) return;
      if (panel.scrollTop < 60 && panel.scrollHeight > panel.clientHeight+80) earlier();
      else if (panel.scrollHeight-panel.scrollTop-panel.clientHeight > 40) {
        // Freeze the first row when leaving the end, so incoming replies
        // cannot move the message that is being read.
        if (readingFrom === null) setReadingFrom(first);
      } else if (readingFrom !== null) {
        // Returning to live chat releases previously opened history.
        setReadingFrom(null);
      }
    };
    panel.addEventListener('scroll',scroll,{passive:true});
    return ()=>panel.removeEventListener('scroll',scroll);
  },[first,panelRef,readingFrom]);

  return <>
    {first>0 && <button ref={button} className="ovisEarlier" onClick={earlier}>
      Show earlier messages
    </button>}
    {rows.slice(first).map(row=>'activity' in row
      ? <ActivityGroup key={row.key} parts={row.activity} {...pane}/>
      : <TurnView key={row.key} turn={row.turn} {...pane}/>)}
  </>;
});
