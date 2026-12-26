import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { Provider } from './agent-sessions';

export type SavedThread={
  provider:Provider;link:string;title:string;folder:string;updated:number;
  ticket:string|null;active:boolean;external?:boolean;
};
type Page={items:SavedThread[];cursor?:string;outside?:boolean};
type Source=Page & {loading?:boolean;error?:string};
export const providers:Provider[]=['codex','agy'];

// Browse provider metadata independently so one slow CLI cannot hold up the
// host sessions or the other provider. Never open a thread as part of listing.
export function useAgentLibrary(codex:boolean,agy:boolean,epoch?:string) {
  const [sources,set]=useState<Record<Provider,Source>>({codex:{items:[]},agy:{items:[]}});
  const lastRefresh=useRef(0);
  const generation=useRef({codex:0,agy:0});
  async function load(provider:Provider,cursor?:string) {
    const token=++generation.current[provider];
    const update=(fn:(page:Source)=>Source)=>set(prev=>({...prev,[provider]:fn(prev[provider])}));
    update(page=>({...page,loading:true,error:''}));
    try {
      const result=await api<Page>('agents/list',{provider,cursor,scope:'library'});
      if (generation.current[provider]!==token) return;
      update(page=>{
        const rows=new Map((cursor?page.items:[]).map(item=>[item.link,item]));
        for (const item of result.items) rows.set(item.link,{...item,provider});
        return {items:[...rows.values()],cursor:result.cursor,outside:result.outside||!!cursor&&page.outside};
      });
    } catch(e) {
      if (generation.current[provider]!==token) return;
      update(page=>({...page,loading:false,error:(e as Error).message}));
    }
  }
  function refresh() {
    if (!epoch) return;
    lastRefresh.current=Date.now();
    if (codex) void load('codex');
    if (agy) void load('agy');
  }
  function refreshIfStale() {
    if (!document.hidden && Date.now()-lastRefresh.current>=5*60_000) refresh();
  }
  useEffect(()=>{
    set({codex:{items:[]},agy:{items:[]}});
    refresh();
    document.addEventListener('visibilitychange',refreshIfStale);
    return ()=>{
      for (const provider of providers) generation.current[provider]++;
      document.removeEventListener('visibilitychange',refreshIfStale);
    };
  },[codex,agy,epoch]);
  return {sources,refresh,refreshIfStale,load,supported:!!epoch};
}
