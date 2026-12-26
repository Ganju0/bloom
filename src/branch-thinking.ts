import { useRef, useState } from 'react';
import { api, type BranchThinking, type Thread, type Tuning } from './api';

export function thinkingOf({thinking,reasoning_effort,reasoning_budget}: Tuning): BranchThinking {
  return {thinking,reasoning_effort,reasoning_budget};
}
function key(thread:Thread, model:string) {
  return JSON.stringify([thread.chat.id,thread.chat.leaf,model]);
}

// Slider changes can arrive faster than a host round trip. Only coalesce
// edits targeting the same model and leaf, with the first observed version.
export function useBranchThinking() {
  const pending=useRef(new Map<string,BranchThinking|null>());
  const [,render]=useState(0);
  function value(thread:Thread|undefined,model:string) {
    if (!thread) return;
    const id=key(thread,model);
    return pending.current.has(id)?pending.current.get(id):thread.thinking?.[model]?.value;
  }
  async function save(thread:Thread,model:string,next:BranchThinking|null,local:boolean,
    load:(id:string)=>Promise<unknown>,error:(e:unknown)=>void) {
    const {id:chat,leaf,contextId}=thread.chat;
    const id=key(thread,model);
    const queue=pending.current;
    const writing=queue.has(id);
    queue.set(id,next);
    render(n=>n+1);
    if (writing) return;
    let revision:string|null=thread.thinking?.[model]?.revision??null;
    try {
      for (;;) {
        const submitted=queue.get(id);
        const result=await api<{revision:string|null}>('branchThinking',{
          chat,leaf,contextId,local,model,value:submitted,revision,
        });
        revision=result.revision;
        if (queue.get(id)===submitted) await load(chat);
        if (queue.get(id)===submitted) break;
      }
    } catch (e) {
      error(e);
      await load(chat).catch(()=>{});
    } finally {
      queue.delete(id);
      render(n=>n+1);
    }
  }
  return {value,save};
}
