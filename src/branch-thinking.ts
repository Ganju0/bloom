import { useRef, useState } from 'react';
import { api, type BranchThinking, type Thread, type Tuning } from './api';

export function thinkingOf({thinking,reasoning_effort,reasoning_budget}: Tuning): BranchThinking {
  return {thinking,reasoning_effort,reasoning_budget};
}
function key(thread:Thread, model:string) {
  return JSON.stringify([thread.chat.id,thread.chat.leaf,model]);
}

type SavedThinking = {
  chat: Thread['chat'];
  model: string;
  value: BranchThinking | null;
  expected: string | null;
  revision: string | null;
};

// Acknowledge the exact leaf we wrote, even when a concurrent snapshot read
// was superseded. A later edit on a different device always wins.
export function withSavedThinking<T extends Thread | undefined>(thread: T, saved: SavedThinking): T {
  if (!thread || thread.chat.id !== saved.chat.id || thread.chat.leaf !== saved.chat.leaf ||
      thread.chat.contextId !== saved.chat.contextId ||
      (thread.thinking?.[saved.model]?.revision ?? null) !== saved.expected) return thread;
  const thinking = { ...thread.thinking };
  if (saved.revision && saved.value) thinking[saved.model] = { revision: saved.revision, value: saved.value };
  else delete thinking[saved.model];
  return { ...thread, thinking };
}

// Slider changes can arrive faster than a host round trip. Only coalesce
// edits targeting the same model and leaf, with the first observed version.
export function useBranchThinking(acknowledge: (saved: SavedThinking) => void) {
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
        const submitted=queue.get(id) ?? null;
        const result=await api<{revision:string|null}>('branchThinking',{
          chat,leaf,contextId,local,model,value:submitted,revision,
        });
        // Never make the next input wait on a full transcript fetch.
        // The normal change event will reconcile all connected panes.
        acknowledge({ chat: thread.chat, model, value: submitted, expected: revision, revision: result.revision });
        revision=result.revision;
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
