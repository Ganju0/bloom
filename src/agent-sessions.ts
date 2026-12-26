import { useEffect, useState } from 'react';
import type { ConversationTurn } from './ovis-transcript';

export type Provider='codex'|'agy';
export const labels={codex:'Codex',agy:'Antigravity'};
export type Choice={id:string;label:string};
export type Question={id:string;title:string;detail?:string;options?:(Choice & {deny?:boolean})[];
  questions?:{id:string;label:string;choices:string[]}[]};
export type Session={id:string;link?:string;draft?:boolean;provider:Provider;title:string;folder:string;state:string;updated:number};
export type Detail=Session & {
  model?:string;effort?:string;models:(Choice & {efforts?:string[]})[];efforts?:Choice[];
  tokens?:{used:number;size:number};
  questions:Question[];connected:boolean;outside?:boolean;error?:string;runId?:string;
};
export type Message=ConversationTurn & {seq:number};
type Snapshot={
  listRevision?:string;usageRevision?:Record<Provider,number>;
  requested?:string;libraryEpoch:string;sessions:Session[];allHistory?:boolean;root:string;codex:boolean;agy:boolean;version:string;
  cursor?:string;sameTurns?:boolean;patch?:{from:number;prefix?:number;parts:Message['parts']};
  detail?:Detail;turns?:Message[];older?:boolean;delta?:number;unchanged?:boolean;
};

type WireSnapshot = Omit<Snapshot,'sessions'> & {sessions?: Session[]};
export async function getAgentState(query:Record<string,string>,signal?:AbortSignal):Promise<WireSnapshot> {
  const response=await fetch('/api/agents/sync?'+new URLSearchParams(query),{headers:{'X-Bloom':'1'},signal});
  if (response.status===404) throw Error('Agents is unavailable on this host.');
  if (!response.ok) throw Error('Reconnecting to Bloom…');
  return response.json();
}

// Only the current request waits. Hidden tabs and closed windows own no agent process.
export function useAgentSessions(id:string) {
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [offline,setOffline]=useState('');
  const [refresh,reload]=useState(0);
  useEffect(()=>{
    let controller:AbortController;
    let retry:number;
    let since='',after='',cursor='';
    let tail: Message | undefined;
    let list='', sessions:Session[]=[];
    function pause(){controller?.abort();window.clearTimeout(retry);}
    function resume(){
      pause();
      if (document.hidden) return;
      controller=new AbortController();
      const {signal}=controller;
      async function read(){
        if (signal.aborted) return;
        try {
          const response=await getAgentState({id,since,after,cursor,list,textDelta:'1'},signal);
          if (signal.aborted) return;
          setOffline('');
          if (!response.unchanged) {
            if (response.sessions) {
              list=response.listRevision || '';
              sessions=response.sessions;
            }
            const next:Snapshot={...response,sessions};
            // Resolve append-only patches against exactly the cursor we
            // requested. React may still be processing the previous update.
            if (next.patch) {
              const {from, prefix, parts} = next.patch;
              const prior = tail?.parts[from];
              const first = parts[0];
              if (!tail || from > tail.parts.length || (prefix &&
                  (prior?.kind !== 'text' || first?.kind !== 'text' || prior.text.length !== prefix))) {
                since = after = cursor = '';
                tail = undefined;
                return void read();
              }
              const suffix = prefix && prior?.kind === 'text' && first?.kind === 'text'
                ? [{ ...first, text: prior.text + first.text }, ...parts.slice(1)]
                : parts;
              tail = { ...tail, parts: [...tail.parts.slice(0,from), ...suffix] };
            } else if (next.turns) {
              tail = next.turns.at(-1);
            }
            const patched = next.patch && tail;
            next.requested=id;
            since=next.version;
            cursor=next.cursor||'';
            if (next.turns) after=String(next.turns.at(-1)?.seq||'');
            setSnapshot(last=>{
              if (!last?.turns || last.detail?.id!==id) return next;
              if (next.sameTurns) return {...next,older:last.older,turns:last.turns};
              if (patched) return {...next,older:last.older,turns:[...last.turns.slice(0,-1),patched]};
              if (!next.delta) return next;
              return {...next,older:last.older,turns:[...last.turns.slice(0,-1),...next.turns!]};
            });
          }
          void read();
        } catch (e) {
          if (signal.aborted) return;
          setOffline(e instanceof TypeError?'Reconnecting to Bloom…':(e as Error).message);
          retry=window.setTimeout(read,2500);
        }
      }
      void read();
    }
    resume();
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('online',resume);
    return ()=>{
      pause();
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('online',resume);
    };
  },[id,refresh]);
  async function earlier() {
    const before=snapshot?.turns?.[0]?.seq;
    if (!before) return;
    const page=await getAgentState({id,before:String(before)});
    setSnapshot(last=>last?.detail?.id===id && last.turns?.[0]?.seq===before
      ? {...last,older:page.older,turns:[...page.turns!,...last.turns]}:last);
  }
  return {snapshot,offline,refresh:()=>reload(n=>n+1),earlier};
}
