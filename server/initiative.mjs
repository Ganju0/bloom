// A check-in belongs to the browser that sent the turn. There is no background
// worker. Only a fresh request from that browser can start a follow-up.
import { randomUUID } from 'node:crypto';
import { ensure } from './validation.mjs';
import { launchNames } from './presentation.mjs';

export const activityModel='bloom:activity';
const cleanLabel=s=>s.replace(/[\x00-\x1f\x7f<>\[\]`{}]/g,' ').replace(/\s+/g,' ').trim();

export function planCheck(args) {
  if (args.when==='next_app' && args.seconds===undefined) return {when:'next_app'};
  if (Number.isSafeInteger(args.seconds) && args.seconds>=5 && args.seconds<=300 && args.when===undefined)
    return {seconds:args.seconds};
  return {error:'Choose seconds from 5 to 300 or when="next_app", not both.'};
}

export function createInitiative(now=Date.now) {
  const waiting=new Map();
  const cooldowns=new Map();
  function clear(chat) {
    if (chat) waiting.delete(chat);
    else waiting.clear();
  }
  function sweep() {
    for (const [id,item] of waiting) if (item.until<now()) waiting.delete(id);
    for (const [id,until] of cooldowns) if (until<=now()) cooldowns.delete(id);
  }
  function schedule(chat,leaf,workspace,plan,model) {
    sweep();
    const key=randomUUID();
    const delay=(plan.seconds||0)*1000;
    const due=now()+delay;
    waiting.set(chat,{key,leaf,model,client:workspace.client,due,until:due+(delay?10000:300000),onOpen:!delay});
    return {client:workspace.client,request:workspace.request,key,delay,leaf};
  }
  // Called before append inside the ordinary turn transaction. Resolve all
  // titles from the validated workspace, never from the sandbox.
  function describe(chat,workspace,event,model) {
    sweep();
    ensure(workspace,'That desktop is no longer available.');
    const current=event.kind==='check';
    if (current) {
      const pending=waiting.get(chat.id);
      ensure(workspace.proactive && pending && pending.key===event.key && pending.client===workspace.client &&
        pending.leaf===chat.leaf && pending.model===model && now()>=pending.due &&
        pending.onOpen===!!event.target,'That check-in has expired.');
      workspace.proactive=false; // A check-in can use tools, but cannot call itself.
      if (!pending.onOpen) return '[Desktop · Scheduled check-in]';
    }
    if (event.kind==='interact') {
      const frame=workspace.frames.find(f=>f.instance===event.instance);
      ensure(frame,'This app must be visible in the current chat.');
      ensure(typeof event.text==='string' && event.text.length<=240 && cleanLabel(event.text),'Choose a short app action.');
      return '['+(cleanLabel(frame.title)||'App')+' · '+cleanLabel(event.text)+']';
    }
    ensure(current || (event.kind==='opened' && ['reactive','proactive'].includes(workspace.initiative)),
      'Desktop reactions are off for this chat.');
    ensure(current || !cooldowns.has(chat.id),'A recent app already started a reply.');
    const title=workspace.frames.find(f=>f.kind==='app' && 'vault-'+f.id===event.target)?.title ||
      (workspace.windows.includes(event.target) && launchNames[event.target]);
    ensure(title,'The app is no longer open.');
    return '[Desktop · '+(current?'Scheduled check-in · ':'')+'Opened '+cleanLabel(title)+']';
  }
  function started(chat,event) {
    waiting.delete(chat);
    if (event?.kind==='opened'||event?.target) cooldowns.set(chat,now()+15000);
  }
  return {clear,schedule,describe,started};
}
