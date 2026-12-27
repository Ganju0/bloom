import { useLayoutEffect, useRef, useState } from 'react';
import { usePref, type Job } from './api';
import { matchesWorkspace, cancelCheck } from './live-frame';

export type Initiative='interactive'|'reactive'|'proactive';
export type Trigger={kind:'interact';instance:string;text:string}
  |{kind:'opened';target:string}|{kind:'check';key:string;target?:string};
type Check={chat:string;request:string;key:string;delay:number;leaf:string};
type Desktop={
  chat:string; leaf:string; model:string; available:boolean; job?:Job;
  send:(event:Trigger,valid:()=>boolean)=>Promise<void>;
  report:(message:string)=>void;
};

// Only the visible primary chat can initiate a reply. No listener polls a model.
// Capturing the destination here also prevents an old timer following a fork.
export function useInitiative(desk:Desktop) {
  const [levels,setLevels]=usePref<Record<string,Initiative>>('b.initiative',{});
  const level=levels[desk.chat]||'interactive';
  const latest=useRef(desk);
  const epoch=useRef(0);
  const openTimer=useRef<number|undefined>(undefined);
  const wakeTimer=useRef<number|undefined>(undefined);
  const waiting=useRef<Check|undefined>(undefined);
  const [pending,setPending]=useState('');
  const sending=useRef(false);
  const move=useRef<{event:Trigger;job:string;leaf:string}|undefined>(undefined);
  const fireLatest=useRef(fire);
  const cooldowns=useRef(new Map<string,number>());

  function cancel() {
    cancelCheck();
    ++epoch.current;
    clearTimeout(openTimer.current);
    clearTimeout(wakeTimer.current);
    move.current=undefined;
    waiting.current=undefined;
    setPending('');
  }

  function valid() {
    const current=latest.current;
    return current.available && !document.hidden && current.job?.status!=='running' &&
      current.chat===desk.chat && current.leaf===desk.leaf && current.model===desk.model;
  }

  async function fire(event:Trigger) {
    const running=desk.job?.status==='running';
    // A greeting can still be streaming when the player makes a move.
    // Hold just that gesture until this exact reply succeeds on this path.
    if (event.kind==='interact' && desk.available && !document.hidden && !move.current &&
        desk.job?.mode==='send' && running && desk.job.target===desk.leaf) {
      move.current={event,job:desk.job.id,leaf:desk.leaf};
      return;
    }
    if (!valid()||sending.current) {
      if(event.kind==='interact') desk.report(running || sending.current
        ? 'Wait for the current reply, then try again.' : 'Choose a model in the current chat to play.');
      return;
    }
    cancel();
    const visit=epoch.current;
    sending.current=true;
    try {
      await latest.current.send(event,()=>epoch.current===visit && valid());
    } catch (e) {
      if (epoch.current===visit && valid()) desk.report(e instanceof Error ? e.message : String(e));
    } finally { sending.current=false; }
  }

  function opened(target:string) {
    if (level==='interactive' || !valid() || sending.current) return;
    // Only deliberate launcher / task-switcher choices. Never restored
    // layouts, window focus, a character command, or an app repaint.
    clearTimeout(openTimer.current);
    const visit=epoch.current;
    openTimer.current=window.setTimeout(()=>{
      if (visit!==epoch.current || !valid()) return;
      const check=waiting.current;
      const onOpen=check && !check.delay && check.leaf===desk.leaf;
      if (!onOpen && Date.now()<(cooldowns.current.get(desk.chat)||0)) return;
      cooldowns.current.set(desk.chat,Date.now()+15000);
      void fire(onOpen ? {kind:'check',key:check.key,target} : {kind:'opened',target});
    },1200);
  }

  useLayoutEffect(()=>{
    // A fast local model can finish before the new leaf reaches React.
    if(latest.current.leaf!==desk.leaf && waiting.current && waiting.current.leaf!==desk.leaf) cancel();
    latest.current=desk;
    fireLatest.current=fire;
    const held=move.current;
    if (!held) return;
    if (!desk.available || desk.job?.id!==held.job || desk.leaf!==held.leaf) move.current=undefined;
    else if (desk.job.status!=='running') {
      move.current=undefined;
      if (desk.job.status==='done') void fire(held.event);
    }
  });
  useLayoutEffect(()=>{
    function receive(e:Event) {
      const info=(e as CustomEvent<Check>).detail;
      if (level!=='proactive'||move.current||!desk.available||document.hidden||desk.chat!==info.chat||
          !matchesWorkspace(info.request,info.chat)) return;
      cancel();
      waiting.current=info;
      setPending(info.delay?'Check-in scheduled':'Waiting for the next app');
      wakeTimer.current=window.setTimeout(()=>{
        const current=latest.current;
        if (waiting.current!==info || !info.delay || current.leaf!==info.leaf || !current.available ||
            current.job?.status==='running' || document.hidden) return cancel();
        void fireLatest.current({kind:'check',key:info.key});
      },info.delay||300000);
    }
    function hide(){ if (document.hidden) cancel(); }
    window.addEventListener('bloom-check-back',receive);
    window.addEventListener('bloom-cancel-checks',cancel);
    window.addEventListener('pagehide',cancel);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      cancel();
      window.removeEventListener('bloom-check-back',receive);
      window.removeEventListener('bloom-cancel-checks',cancel);
      window.removeEventListener('pagehide',cancel);
      document.removeEventListener('visibilitychange',hide);
    };
  },[desk.chat,desk.model,level,desk.available]);

  return {level,pending,cancel,opened,interact:(instance:string,text:string)=>void fire({kind:'interact',instance,text}),
    change(value:Initiative){
      cancel();
      setLevels(prev=>({...prev,[desk.chat]:value}));
    }};
}
