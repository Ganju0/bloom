import { bindGesture } from './gesture';
import type { Initiative, Trigger } from './initiative';
import { useLayoutEffect, type RefObject } from 'react';
import type { Chat } from './api';
import { canvasIssues } from '../server/canvas-issues.mjs';

const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
export const liveClient=uid();
type Surface={
  kind:'app'|'canvas'; id:string; room:string; version:string|number; title:string;
  onIssue?:(kind:string)=>void; flush?:()=>Promise<void>; chat?:string; leaf?:string|null; enabled:boolean; branchLinked?:boolean;
};
type Action={name:string;description:string};
type Frame={
  instance:string; element:HTMLIFrameElement; scope:Surface; actions:Action[]; issue?:string;
};
type Desktop={room:string;chat:string;leaf:string;mobile:boolean;windows:string[];paused:boolean;
  initiative:Initiative;interact:(instance:string,text:string)=>void};
type Event={kind:string;target:string;at:number};
type Command={chat:string;instance:string;action:string;args:object;request:string};
const frames=new Set<Frame>();
let current:Desktop|undefined;
let recent:Event[]=[];
// A ticket may outlive its window. Keep only identifiers, never the iframe or its callbacks.
type Target = Pick<Surface,'kind'|'id'|'room'|'version'|'branchLinked'> & {instance:string};
let ticket:{canCheck:boolean;request:string;chat:string;leaf:string;reply?:string;frames:Target[]}|undefined;

function record(kind:string,target:string){
  if (recent[0]?.target===target && recent[0].kind===kind) recent.shift();
  recent=[{kind,target,at:Date.now()},...recent].slice(0,3);
}

export function updateDesktop(next:Desktop) {
  if (current?.chat!==next.chat||current?.room!==next.room||current?.leaf!==next.leaf) recent=[];
  if (ticket && (next.chat!==ticket.chat ||
      (ticket.reply && next.leaf!==ticket.leaf && next.leaf!==ticket.reply))) ticket=undefined;
  if (ticket && next.paused) ticket.frames=[];
  if (current && current.chat===next.chat && current.leaf===next.leaf) {
    for(const id of next.windows) if (!current.windows.includes(id)) record('opened',id);
  }
  current=next;
}

export function noteWindowUse(key?:string) {
  if (key && current?.windows.includes(key)) record('used',key);
}

// Only this hook can associate a sandbox message with a window. An app
// cannot identify another frame as its source or provide its own room ID.
export function useLiveFrame(ref:RefObject<HTMLIFrameElement|null>,scope:Surface,key:string|number) {
  useLayoutEffect(()=>{
    const element=ref.current;
    if (!element) return;
    const frame:Frame={scope,element,actions:[],instance:uid()};
    frames.add(frame);
    function receive(e:MessageEvent) {
      if(e.origin!=='null'||!element||e.source!==element.contentWindow||!element.isConnected) return;
      const {type,actions,kind,value}=e.data||{};
      if (type==='bloom:actions' && Array.isArray(actions)) {
        frame.actions=actions.slice(0,8).filter(a=>typeof a?.name==='string' && a.name.length<=40 &&
          typeof a.description==='string' && a.description.length<=160).map(({name,description})=>({name,description}));
      } else if(type==='bloom:canvas-issue' && canvasIssues.includes(kind)) {
        frame.issue=kind;
        if (frame.scope.enabled) {
          frame.scope.onIssue?.(kind);
          record('reported error',frame.instance);
        }
      } else if(type==='bloom:expose' && frame.scope.enabled && element.ownerDocument.activeElement===element) {
        record(value===null?'cleared selection':'selection changed',frame.instance);
      }
    }
    const unbind=bindGesture(element,text=>{
      const desk=current;
      if(!desk || document.hidden || !frames.has(frame) || !available(frame,desk)) return;
      const {chat,room,leaf}=desk;
      // Let synchronous save and expose messages enter the write queue.
      setTimeout(()=>{
        if(current && current.chat===chat && current.room===room && current.leaf===leaf &&
            !document.hidden && frames.has(frame) && available(frame,current)) current.interact(frame.instance,text);
      },0);
    });
    const onFocus=()=>record('used',frame.instance);
    element.addEventListener('focus',onFocus);
    window.addEventListener('message',receive);
    return ()=>{
      unbind();
      frames.delete(frame);
      element.removeEventListener('focus',onFocus);
      window.removeEventListener('message',receive);
    };
  },[ref,key,scope.kind,scope.id,scope.version,scope.room]);
  useLayoutEffect(()=>{
    for(const f of frames) if(f.element===ref.current) f.scope=scope;
  });
}

function available(f:Frame,desktop:Desktop) {
  const {scope:s,element}=f;
  if(desktop.paused||!s.enabled||s.chat!==desktop.chat||s.room!==desktop.room||
    (s.leaf||'')!==(desktop.leaf||'')||!element.isConnected||!element.getClientRects().length)return false;
  if(s.kind==='app') return desktop.windows.includes('vault-'+s.id);
  if (element.closest('.window')) return true;
  const rect=element.getBoundingClientRect();
  return rect.bottom>0&&rect.top<innerHeight&&rect.right>0&&rect.left<innerWidth;
}

export function cancelCheck() {
  if (ticket) ticket.canCheck=false;
}

export function matchesWorkspace(request:string,chat:string) {
  return ticket?.canCheck && ticket.request===request && ticket.chat===chat;
}

export async function flushInteraction(trigger:Trigger) {
  if (trigger.kind!=='interact') return;
  const f=[...frames].find(f=>f.instance===trigger.instance);
  if(!f || !current || !available(f,current)) throw Error('Reopen the app to play in this chat.');
  await f.scope.flush?.();
}

export function snapshotWorkspace(chat:Pick<Chat,'id'|'room'|'leaf'>,send=false,trigger?:Trigger) {
  const desk=current;
  if(!desk||desk.room!==chat.room||desk.chat!==chat.id||desk.leaf!==(chat.leaf||'')) return;
  const windows=desk.windows.filter(w=>!w.startsWith('vault-')&&!w.startsWith('canvas-')&&
    !['agents','ovis','pi','diagnostics'].includes(w));
  const priority=(f:Frame)=>trigger?.kind==='interact' ? f.instance===trigger.instance :
    trigger?.target==='vault-'+f.scope.id;
  const active=[...frames].filter(f=>available(f,desk)).sort((a,b)=>
    Number(priority(b))-Number(priority(a)) ||
    Number(b.element===document.activeElement)-Number(a.element===document.activeElement) ||
    Number(!!b.element.closest('[data-desktop]'))-Number(!!a.element.closest('[data-desktop]'))).slice(0,4);
  if (trigger?.kind==='interact' && !active.some(priority)) return;
  if (trigger && trigger.kind!=='interact' && trigger.target && !windows.includes(trigger.target) && !active.some(priority)) return;
  if (!windows.length && !active.length && desk.initiative!=='proactive') return;
  const request=uid();
  if (send) ticket={canCheck:desk.initiative==='proactive',request,chat:chat.id,leaf:desk.leaf,
    frames:active.map(({scope:{kind,id,room,version,branchLinked},instance})=>({kind,id,room,version,branchLinked,instance}))};
  const visible=new Set([...windows,...active.map(f=>f.instance)]);
  return {client:liveClient,request,initiative:desk.initiative,room:desk.room,chat:desk.chat,leaf:desk.leaf,
    device:desk.mobile?'phone':'desktop',windows,
    note:windows.includes('notes')?document.querySelector<HTMLElement>('[data-open-note]')?.dataset.openNote:undefined,
    file:windows.includes('files')?document.querySelector<HTMLElement>('[data-open-file]')?.dataset.openFile:undefined,
    recent:recent.filter(e=>Date.now()-e.at<120000&&visible.has(e.target)).map(({kind,target})=>({kind,target})),
    frames:active.map(({scope,instance,element,actions,issue})=>({
      kind:scope.kind,id:scope.id,version:scope.version,instance,actions,issue,
      desktop:!!element.closest('.standaloneHtml[data-desktop]'),
    }))};
}

export function acceptWorkspace(request:string|undefined,leaf:string|undefined) {
  if(ticket && ticket.request===request) ticket.reply=leaf;
}

export async function receiveAppCommand(command:Command,signal?:AbortSignal):Promise<object> {
  const target=ticket;
  const original=target?.frames.find(f=>f.instance===command.instance);
  if(!original||!target||target.chat!==command.chat||target.request!==command.request)
    throw Error('Message changed.');
  // After a send the client loads the new reply before a branch-linked
  // document is ready. Only allow this exact successor of the sent message.
  for(let n=0;n<50;n++){
    signal?.throwIfAborted();
    const desk=current;
    if(ticket!==target||!desk||desk.chat!==command.chat||desk.paused||document.hidden)
      throw Error('Workspace changed.');
    if(target.reply && desk.leaf===target.reply) {
      const f=[...frames].find(other=>other.instance===original.instance) ?? (original.branchLinked?
        [...frames].find(other=>other.scope.kind==='app'&&other.scope.id===original.id &&
          other.scope.room===original.room&&other.scope.branchLinked&&
          other.scope.version===original.version&&other.scope.leaf===target.reply):undefined);
      if(f && available(f,desk) && f.actions.some(a=>a.name===command.action)) {
        const win=f.element.contentWindow;
        if (!win) break;
        const {port1,port2}=new MessageChannel();
        try {
          return await new Promise<object>((resolve,reject)=>{
            const timer=setTimeout(()=>reject(Error('App did not confirm.')),2400);
            port1.onmessage=async e=>{
              clearTimeout(timer);
              // Allow preceding postMessage saves to enter the write queue.
              await new Promise(r=>setTimeout(r,0));
              try { await f.scope.flush?.() } catch { return reject(Error('App did not save.')) }
              if(signal?.aborted||ticket!==target||!current||!available(f,current)||!frames.has(f)||current.leaf!==target.reply)
                return reject(Error('App changed.'));
              resolve({ok:e.data?.ok===true,value:e.data?.value,selection:e.data?.selection});
            };
            win.postMessage({type:'bloom:action',action:command.action,args:command.args},'*',[port2]);
          });
        } finally {port1.close()}
      }
    }
    await new Promise(r=>setTimeout(r,40));
  }
  throw Error('App unavailable.');
}
