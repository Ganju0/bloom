import { useState } from 'react';
import { promptTools } from '../server/prompt.mjs';
import { fileGrant, notesGrant, pausedBuiltins } from '../server/app-tools.mjs';
import { branch, type FileGrant, type InstalledApp, type NoteGrant, type Room, type Thread } from './api';
import { Btn } from './ui';
import './activity.css';

type Props = {
  room: Room;
  thread: Thread;
  installedApps?: InstalledApp[];
  model: string;
  supported?: string[];
  comparing?: boolean;
  back: () => void;
  fromChat?: boolean;
  stop?: {label:string;run:()=>void};
};

const names: Record<string,string> = {
  notes:'Notes', files:'Scoped Files', character:'Character', view:'Live view', memory:'Memory',
  comfy:'Media Studio', horde:'AI Horde', canvas:'Canvas', desktop:'Desktop styling', pi:'Pi web app builder', job:'Job diagnostics', unknown:'Other',
};

function Permissions({room,thread,installedApps,model,supported,comparing}:Props) {
  const note:NoteGrant|undefined=notesGrant(room.noteGrants,thread.chat.id);
  const fileAccess:FileGrant|undefined=fileGrant(room.fileGrants,thread.chat.id);
  const card=room.characterGrant;
  const studio=room.comfy;
  const paused=pausedBuiltins(installedApps);
  const duration={once:'Next reply',chat:'This chat',room:'All chats'};
  const tools=model && !comparing && !room.group ? promptTools(room.memory,studio?.active ? studio : null,
    supported,note,card,thread.liveView,paused,fileAccess,{enabled:true},thread.displayValues,room.piWebApps ? {enabled:true} : null).tools : null;
  const availability=comparing ? 'Comparisons run without tools.' :
    !model ? 'Choose a model to use tools.' :
    supported && !supported.includes('tools') ? 'This model reports no tool support.' :
    tools ? 'Ordinary replies can use '+tools.length+' tools if the provider accepts them.' :
    'No app tools are enabled for the next reply.';
  const rows=[
    ['Notes',paused.notes ? (note ? 'Paused · grant kept' : 'Paused')
      : note ? note.enabled ? duration[note.scope]+' · '+note.notes.length+' selected' : 'In use this reply'
      : room.noteGrants?.length ? 'Off here' : 'Off',
      'With access, the provider can receive selected titles and passages on request, including future edits. No writes.',
      'Settings → Apps → Notes access'],
    ['Scoped Files',paused.files ? (fileAccess ? 'Paused · grant kept' : 'Paused')
      : fileAccess ? fileAccess.enabled
        ? duration[fileAccess.scope]+' · '+fileAccess.files.length+' selected · '+(fileAccess.mode==='direct'?'Direct edit':fileAccess.mode==='propose'?'Propose edits':'Read only')
        : 'In use this reply'
      : room.fileGrants?.length ? 'Off here' : 'Off',
      'With access, the provider can read selected Shared Files (.md/.txt) on request. Propose mode stages diffs for your approval; Direct mode writes immediately.',
      'Chat menu → Scoped files'],
    ['Character editing',paused.character ? (card ? 'Paused · grant kept' : 'Paused')
      : card ? card.images?'Card + images':'Card only' : 'Off',
      'When enabled, the provider can read saved fields including prompts and creator notes, across all chats. Image access adds Gallery references and artwork proposals. You review each edit in chat.',
      'Settings → Apps → AI character editing'],
    ['Live view',paused.view ? 'Paused' : 'On by default',
      'The model can build and update structured native views (meters, stats, maps, lists, and choices) and named shared display values on each branch. Only successful replies save changes. Private fields stay local unless you add them to a message and send it.',
      'Settings → Apps → Live views'],
    ['Memory',paused.memory ? (room.memory?.enabled ? 'Paused · grant kept' : 'Paused')
      : room.memory?.enabled?'All chats':'Off',
      'When enabled, the provider receives your memory instructions. The model can search, save, change and delete memories across this character’s chats. Searches can send matching entries to the provider. This grants no transcript access.',
      'Characters → Edit → Memory'],
    ['Media Studio',paused.comfy ? (studio?.enabled ? 'Paused · grant kept' : 'Paused')
      : !studio?.enabled?'Off':!studio.active || (studio.horde && !studio.comfyReady)?'On when set up':studio.confirm?'Ask to generate':'Can generate directly',
      'When enabled across this character’s chats, the model can inspect and import workflows, configure controls, list models and Gallery media, prepare drafts and request generation. The provider can receive workflow inputs and Gallery prompts. '+
      (card?'Character editing blocks direct Studio wallpaper changes.':'Studio access allows direct wallpaper changes. Approval for generation is separate.'),
      'Settings → Apps → ComfyUI tools'],
    ...(studio?.hordeReady ? [['AI Horde', paused.comfy ? 'Paused' : studio.horde ? 'Ask to generate' : 'Off',
      'Each approved job sends the prompt and any source image to external workers. The model can browse Gallery media, models and styles and prepare drafts. '+
      (card?'Wallpaper changes need artwork review.':'The model can apply a Gallery image as wallpaper.'),
      'Settings → Apps → AI Horde tools'] as const] : []),
    ['Canvas',paused.canvas ? 'Paused' : 'Review each time',
      'Only Send to chat shares the displayed result and requests one reply without tools. The widget can include saved data in its offer. Private saves stay out of prompts.',
      'Review below the widget'],
    ['Pi web app builder',paused.canvas ? (room.piWebApps ? 'Paused · grant kept' : 'Paused') : room.piWebApps ? 'Delegates to Pi · review each app' : 'Off',
      'When enabled, this character can list room web apps and ask Pi to build or update single- or multi-file web apps. Raw code stays in Pi’s session and nothing installs until you apply the proposal.',
      'Settings → Apps → Pi web app builder'],
    ['Desktop styling',paused.desktop ? 'Paused' : 'On by default',
      'Cosmetic only. Models can style this chat or room (palette, glass, font, Gallery or live HTML wallpaper, ambient transparent decoration and bound shared display values). Every change is versioned with Undo.',
      'Wallpaper → Theme & desktop history'],
  ];
  return <>
    <small>{model && !comparing && <strong>{model} · </strong>}{availability} Hiding apps leaves access unchanged.</small>
    <div className="permissionRows">
      {rows.map(([name,state,scope,manage])=><details key={name}>
        <summary><span>{name}</span><strong>{state}</strong></summary>
        <p>{scope}</p><small>{manage}</small>
      </details>)}
    </div>
    {tools && <details className="toolNames">
      <summary>Tools for an ordinary reply</summary>
      <code>{tools.map(t=>t.function.name).join(', ')}</code>
    </details>}
    <small>No automatic turns. Comparisons, repeated regenerations and continuations omit tools. Unselected files, Ovis, terminal access and raw logs stay outside model tools.</small>
  </>;
}

const statuses:Record<string,string>={
  ok:'Completed',done:'Completed',error:'Failed',pending:'Needs review',awaiting_approval:'Needs approval',
  interrupted:'Interrupted · check queue',staged:'Staged',discarded:'Discarded',
  proposed:'Needs review',saved:'Saved',applied:'Applied',rejected:'Discarded',expired:'Expired',
};

function Recent({thread}:{thread:Thread}) {
  const [app,select]=useState('');
  const [current,filter]=useState(false);
  const path=new Map(branch(thread).map((turn,index)=>[turn.id,index+1]));
  const turns=new Set(thread.turns.map(t=>t.id));
  const history=thread.recentActions||[];
  const entries=history.filter(e=>(!current || path.has(e.turn)) && (!app || e.tool.split('_')[0]===app));
  const groups=new Map<string,typeof entries>();
  for(const entry of entries) {
    const key=entry.job || 'event-'+entry.receipt;
    const group=groups.get(key);
    if(group) group.push(entry);
    else groups.set(key,[entry]);
  }
  return <>
    <div className="activityFilters">
      <select aria-label="Filter by app" value={app} onChange={e=>select(e.target.value)}>
        <option value="">All apps</option>
        {Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
      <select aria-label="Filter by branch" value={current?'current':''} onChange={e=>filter(!!e.target.value)}>
        <option value="">All branches</option>
        <option value="current">This branch</option>
      </select>
    </div>
    <small>Latest 30 actions in this chat. Private inputs and results are omitted.</small>
    {!entries.length && <p>{history.length?'No recent matches.':'No app activity yet.'}</p>}
    {Array.from(groups,([key,group])=>{
      const first=group[0];
      const index=path.get(first.turn);
      const where=index?'Message #'+index:turns.has(first.turn)?'Other branch':'Message unavailable';
      return <section className="actionGroup" key={key}>
        <div><strong>{where}</strong><small>{new Date(first.at).toLocaleString()}</small></div>
        {first.reply && first.reply!=='done' && <small>Reply {first.reply}</small>}
        <ol className="activityList">
          {group.map(entry=><li key={entry.receipt}>
            <div><small>{names[entry.tool.split('_')[0]]}</small>
              <strong>{statuses[entry.status]||entry.status}</strong></div>
            <span>{entry.summary}</span>
          </li>)}
        </ol>
      </section>;
    })}
  </>;
}

export function AppActivity(props:Props) {
  const [recent,show]=useState(!!props.fromChat);
  return <section className="appActivity stack" aria-label="Permissions and activity">
    <div className="row">
      <Btn label={props.fromChat?'Back to chat menu':'Back to apps'} icon="ArrowLeft" run={props.back}/>
      <strong>{props.room.card.name} · {props.thread.chat.title}</strong>
      {props.stop && <button onClick={props.stop.run}>{props.stop.label}</button>}
    </div>
    <div className="activityTabs">
      <button aria-pressed={!recent} onClick={()=>show(false)}>Permissions</button>
      <button aria-pressed={recent} onClick={()=>show(true)}>Activity</button>
    </div>
    {recent?<Recent thread={props.thread}/>:<Permissions {...props}/>}
  </section>;
}
