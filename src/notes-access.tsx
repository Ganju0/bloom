import { AppActivity } from './activity';
import { CharacterAccess } from './character-edit';
import { useState, type ReactNode } from 'react';
import { notesGrant, fileGrant } from '../server/app-tools.mjs';
import { FileAccess, describeFileGrant } from './file-access';
import { api, type Chat, type DiagnosticDisclosure, type DiagnosticState, type InstalledApp, type Note, type NoteGrant, type Room, type Thread } from './api';
import { LinkRow, Switch, usePage } from './menus';
import { Btn, Icon } from './ui';

type Props = {
  character: Room;
  chat: Chat;
  chats: Chat[];
  notes: Note[];
  thread: Thread;
  model: string;
  supported?: string[];
  comparing?: boolean;
  diagnostics?: DiagnosticState;
  hordeBase?: string;
  installedApps?: InstalledApp[];
  refresh: () => Promise<void>;
};

const labels = {once:'Next reply',chat:'This chat until revoked',room:'All chats until revoked'};
function describe(grant?:NoteGrant){
  if(!grant) return 'Off';
  if(!grant.enabled) return 'In use for one reply';
  return labels[grant.scope]+' · '+grant.notes.length+(grant.notes.length===1?' note':' notes');
}

export function AppPermissions({access,children}:{access:Props;children:ReactNode}) {
  const [editing,show]=useState<'notes'|'files'|'diagnostics'|''>('');
  const [inspecting,inspect]=useState(false);
  const [status,tell]=useState('');
  const [comfyBusy,setComfyBusy]=useState(false);
  const active=notesGrant(access.character.noteGrants,access.chat.id);
  const elsewhere=!active && access.character.noteGrants?.length;
  const activeFiles=fileGrant(access.character.fileGrants,access.chat.id);
  const filesElsewhere=!activeFiles && access.character.fileGrants?.length;
  const pendingFileProposals=(access.thread.fileProposals||[]).filter(p=>p.status==='pending').length;
  const comfy=access.character.comfy||{enabled:true,confirm:false,active:false};
  const diag=access.diagnostics;
  const diagDisclosures=access.character.diagnosticDisclosures
    ?? (diag?.disclosures||[]).filter((d)=>d.room===access.character.id);
  const diagDetail=diag?.enabled
    ? (diagDisclosures.length ? `On · ${diagDisclosures.length} ${diagDisclosures.length===1?'disclosure':'disclosures'}` : 'On · Ready')
    : 'Off';
  async function updateComfy(patch:{enabled?:boolean;confirm?:boolean;horde?:boolean;unlimited?:boolean;piWebApps?:boolean}) {
    setComfyBusy(true);
    try {
      tell('');
      if ('horde' in patch || 'unlimited' in patch || 'piWebApps' in patch)
        await api('roomToolOptions',{room:access.character.id,baseUrl:access.hordeBase,...patch});
      else await api('comfyGrant',{room:access.character.id,...patch});
      await access.refresh();
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Could not update tool access.');
    } finally {
      setComfyBusy(false);
    }
  }
  if(inspecting) return <AppActivity {...access} room={access.character} back={()=>inspect(false)}/>;
  if(editing==='notes') return <NotesAccess {...access} close={text=>{tell(text);show('');}}/>;
  if(editing==='files') return <FileAccess character={access.character} chat={access.chat} thread={access.thread} refresh={access.refresh} close={text=>{tell(text);show('');}}/>;
  if(editing==='diagnostics') return <JobDiagnosticsSettings room={access.character.id} diagnostics={diag} disclosures={diagDisclosures} refresh={access.refresh} close={text=>{tell(text);show('');}}/>;
  return <div>
    <h3>AI access · {access.character.card.name}</h3>
    <div className="group toolGrants">
      <LinkRow label="Permissions & activity" icon="Activity" detail={'Chat · '+access.chat.title} run={()=>inspect(true)}/>
      <LinkRow label="Notes access" icon="FileText" detail={elsewhere?'Off here · Active in other chats':describe(active)}
        run={()=>{tell('');show('notes');}}/>
      <LinkRow label="Files access" icon="FolderOpen" detail={filesElsewhere ? 'Off here · Active in other chats' + (pendingFileProposals ? ` · ${pendingFileProposals} pending` : '') : describeFileGrant(activeFiles, pendingFileProposals)}
        run={()=>{tell('');show('files');}}/>
      <Switch
        label="ComfyUI tools"
        icon="Images"
        detail="Manage workflows and create media"
        checked={comfy.enabled}
        change={(enabled)=>{ if(!comfyBusy) void updateComfy({enabled}); }}
      />
      {comfy.enabled && (
        <Switch
          label="Ask before running"
          detail="Approve each ComfyUI job before it starts"
          checked={comfy.confirm}
          change={(confirm)=>{ if(!comfyBusy) void updateComfy({confirm}); }}
        />
      )}
      {comfy.hordeReady && <Switch
        label="AI Horde tools"
        detail={comfy.horde ? 'You approve each prompt and image sent to community workers.' : 'Off · This character cannot request remote jobs.'}
        checked={!!comfy.horde}
        change={(horde)=>{ if(!comfyBusy) void updateComfy({horde}); }}
      />}
      <Switch
        label="Pi web app builder"
        icon="CodeXml"
        detail="Let this character ask Pi Agent to build or update web apps"
        checked={!!access.character.piWebApps}
        change={(piWebApps)=>{ if(!comfyBusy) void updateComfy({piWebApps}); }}
      />
      <Switch
        label="Unlimited tool calls"
        detail={access.character.unlimitedTools ? 'Long runs can cost more. Use Stop to interrupt.' : 'Limit of 4 rounds and 8 calls per reply'}
        checked={!!access.character.unlimitedTools}
        change={(unlimited)=>{ if(!comfyBusy) void updateComfy({unlimited}); }}
      />
    </div>
    <CharacterAccess key={access.character.id} room={access.character} refresh={access.refresh}/>
    {status && <small role="status">{status}</small>}
    <h3>OS &amp; diagnostics</h3>
    <div className="group">
      <LinkRow label="Job diagnostics" icon="Activity" detail={diagDetail}
        run={()=>{tell('');show('diagnostics');}}/>
    </div>
    {children}
  </div>;
}

function JobDiagnosticsSettings({room,diagnostics,disclosures,refresh,close}:{room:string;diagnostics?:DiagnosticState;disclosures:DiagnosticDisclosure[];refresh:()=>Promise<void>;close:(text:string)=>void}) {
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const enabled=!!diagnostics?.enabled;
  async function toggle(next:boolean){
    setBusy(true);setErr('');
    try{
      await api('diagnosticSettings',{room,enabled:next,expectedRevision:diagnostics?.revision});
      await refresh();
    }catch(e){
      setErr(e instanceof Error?e.message:'Could not update job diagnostics.');
    }finally{setBusy(false);}
  }
  return <div className="stack">
    <div className="row">
      <Btn icon="ArrowLeft" label="Back" run={()=>close('')}/>
      <strong>Job diagnostics</strong>
    </div>
    <small>
      Default off. Allows previewing and sending a redacted summary of one failed Media Studio job to a chosen model.
      Excludes raw logs, stack traces, arbitrary error text, prompts, attachments, paths, URLs, credentials and other jobs.
    </small>
    <div className="group">
      <Switch
        label="Allow single-job diagnostics"
        detail="Requires per-job preview and approval. Grants no workflow edit, retry or host access."
        checked={enabled}
        change={toggle}
      />
    </div>
    {busy && <small>Saving…</small>}
    {err && <small role="alert">{err}</small>}
    <div className="stack compact">
      <strong>Disclosure activity</strong>
      {!disclosures.length ? (
        <small>No diagnostic disclosures yet.</small>
      ) : (
        disclosures.map(d=>(
          <div className="stack compact noteReceipt" key={d.id}>
            <div className="row">
              <strong>{d.workflowName}</strong>
              <i/>
              <small>{d.destinationRemote?'Remote':'Local'} · {d.status}</small>
            </div>
            <small>{d.summary}</small>
            <small>{d.destinationLabel} · {new Date(d.createdAt).toLocaleString()}</small>
          </div>
        ))
      )}
    </div>
  </div>;
}

type Source = {changed?:boolean;title?:string;content?:string};
function Receipt({chat,entry}:{chat:string;entry:NonNullable<Thread['appActivity']>[number]}) {
  const [sources,set]=useState<Source[]>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState(false);
  async function toggle(){
    if(sources) return set(undefined);
    wait(true);fail(false);
    try {set(await api<Source[]>('noteReceipt',{chat,receipt:entry.receipt}));}
    catch {fail(true);}
    finally {wait(false);}
  }
  return <div className="stack compact noteReceipt">
    <div className="row">
      <div><strong>{entry.summary}</strong><br/><small>{new Date(entry.at).toLocaleString()}</small></div>
      <i/>
      {entry.status==='ok' && <button disabled={busy} aria-expanded={!!sources} onClick={toggle}>
        {sources?'Hide':'View'}</button>}
    </div>
    {error && <small role="alert">Could not load this lookup.</small>}
    {sources?.length===0 && <small>No matching notes.</small>}
    {sources?.map((source,i)=>source.changed ?
      <small key={i}>Note changed or unavailable. Original text was not retained.</small> :
      <div key={i}><strong>{source.title}</strong>
        {source.content!==undefined && <pre>{source.content||'Empty note'}</pre>}
      </div>)}
  </div>;
}

function NotesAccess({character,chat,chats,notes,thread,refresh,close}:Props & {close:(text:string)=>void}) {
  const activity=thread.appActivity;
  const grants=character.noteGrants||[];
  const [history,showHistory]=useState(false);
  const current:NoteGrant|undefined=notesGrant(grants,chat.id);
  const [initial,reset]=useState(grants);
  const [scope,duration]=useState<NoteGrant['scope']>(current?.scope||'once');
  const [selected,choose]=useState<string[]>(current?.notes||[]);
  const [query,search]=useState('');
  const [busy,wait]=useState(false);
  const [issue,error]=useState('');
  const expected=initial.map(g=>g.revision);
  const stale=expected.join()!==grants.map(g=>g.revision).join();
  const matches=notes.filter(n=>n.title.toLowerCase().includes(query.trim().toLowerCase()));
  const page=usePage(matches,10);
  const changed=current?.scope!==scope || selected.length!==current.notes.length ||
    selected.some(id=>!current.notes.includes(id));
  const replaces=scope==='room' && grants.some(g=>g.chat!==null);
  const others=grants.filter(g=>g.chat && g.chat!==chat.id);
  const otherPage=usePage(others,8);
  async function apply(off=false,target=chat.id){
    if(busy || stale) return;
    wait(true);error('');
    try {
      await api('notesAccess',{room:character.id,chat:target,expected,scope:off?'off':scope,notes:off?[]:selected});
      await refresh();
      close(off?'Access revoked':'Access saved');
    } catch(e) {
      error(e instanceof Error?e.message:'Could not update access.');
      await refresh().catch(()=>{});
    } finally {wait(false);}
  }
  function reload(){
    reset(grants);choose(current?.notes||[]);duration(current?.scope||'once');error('');
  }
  return <div className="stack notesAccess">
    <div className="row">
      <Btn label="Back to apps" icon="ArrowLeft" disabled={busy} run={()=>close('')}/>
      <strong className="accessTitle">Notes access</strong>
      <button aria-pressed={history} onClick={()=>showHistory(!history)}>{history?'Access':'Activity'}</button>
      {current && !stale && !history && <button disabled={busy} onClick={()=>void apply(true)}>Revoke</button>}
    </div>
    <small>Current access · {describe(current)}</small>
    {history ? <>
      <strong>Recent lookups · {chat.title}</strong>
      {!activity?.length ? <small>No lookups yet.</small> : activity.map(entry=>
        <Receipt key={entry.receipt} chat={chat.id} entry={entry}/>)}
    </> : <>
    <small>{character.card.name} can request selected notes and future edits through your model provider. Files and drafts stay private.</small>
    {!!others.length && !stale && <details>
      <summary>Other chats with access · {others.length}</summary>
      {otherPage.rows.map(g=>{
        const title=chats.find(c=>c.id===g.chat)?.title||'Untitled chat';
        return <div key={g.revision} className="row noteReceipt">
          <div><strong>{title}</strong><br/><small>{describe(g)}</small></div>
          <i/><button disabled={busy} aria-label={'Revoke access for '+title}
            onClick={()=>void apply(true,g.chat!)}>Revoke</button>
        </div>;
      })}
      {otherPage.controls}
    </details>}
    {stale ? <div role="alert" className="stack">
      Access changed. Review the current settings.
      <button onClick={reload}>Review access</button>
    </div> : !notes.length ? <p>Save a note in this room to make it available here.</p> :
      current && !current.enabled ? <small role="status">This permission expires when the reply ends.</small> : <>
        <label>Allow reading for
          <select value={scope} disabled={busy} onChange={e=>duration(e.target.value as NoteGrant['scope'])}>
            <option value="once">Next reply in this chat</option>
            <option value="chat">This chat until revoked</option>
            <option value="room">All chats with this character</option>
          </select>
        </label>
        <small>{scope==='room' ? 'All chats with '+character.card.name : 'Chat · '+chat.title}
          {replaces?' · Replaces existing chat permissions.':current?.scope==='room' && scope!=='room'?
            ' · Removes access from other chats.':''}</small>
        {notes.length>10 && <input type="search" aria-label="Find notes" placeholder="Find notes by title"
          value={query} onChange={e=>{search(e.target.value);page.reset();}}/>}
        <div className="group">
          {page.rows.map(n=><button key={n.id} className="settingRow" role="checkbox" aria-checked={selected.includes(n.id)}
            disabled={busy} onClick={()=>choose(prev=>prev.includes(n.id)?prev.filter(id=>id!==n.id):[...prev,n.id])}>
            <Icon name={selected.includes(n.id)?'Check':'Square'}/><span>{n.title}</span>
          </button>)}
        </div>
        {!matches.length && <small>No matching titles.</small>}
        {page.controls}
        <div className="row">
          <small>{selected.length} selected</small><i/>
          <button className="primary" disabled={busy||!selected.length||!changed}
            onClick={()=>void apply()}>{current?'Save changes':'Allow reading'}</button>
        </div>
      </>}
    {issue && <small role="alert">{issue}</small>}
    </>}
  </div>;
}
