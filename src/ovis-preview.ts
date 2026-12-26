import type { ConversationTurn } from './ovis-transcript';

// Tab-local, display-only excerpts. No pane transcript goes into preferences,
// the Bloom database or another device's session.
type Line = { role:ConversationTurn['role']; text:string };
type Preview = { machine:string; key:string; id?:string; lines:Line[] };
const storageKey = 'bloom-a.ovis.dialogue.v1';
const limit = 32_000;
function read(): Preview[] {
  try {
    const entries:Preview[] = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
    return entries.slice(-8).filter(e=>e && typeof e.key==='string' && Array.isArray(e.lines));
  } catch { return []; }
}
function write(entries:Preview[]) {
  try {
    if (entries.length) sessionStorage.setItem(storageKey,JSON.stringify(entries.slice(-8)));
    else sessionStorage.removeItem(storageKey);
  } catch { /* The live view still works with storage disabled. */ }
}

export function pruneDialogue(machine:string,live:Set<string>) {
  const entries = read();
  const keep = entries.filter(e=>e.machine!==machine || live.has(e.key));
  if (entries.length!==keep.length) write(keep);
}

export function previewDialogue(key:string) {
  const entry = read().find(e=>e.key===key);
  if (!entry) return;
  const turns:ConversationTurn[] = [];
  for (const line of entry.lines.slice(-32)) {
    if (typeof line?.text!=='string' || (line.role!=='user' && line.role!=='assistant')) return;
    turns.push({role:line.role, ts:null, parts:[{kind:'text',text:line.text}]});
  }
  if (turns.length) return {source:'codex-transcript',preview:true,history_id:entry.id,turns};
}

export function rememberDialogue(machine:string,key:string,turns:ConversationTurn[],id?:string) {
  const lines:Line[] = [];
  let remaining = limit;
  for (let i=turns.length-1;i>=0 && lines.length<32 && remaining>0;i--) {
    const turn = turns[i];
    if (turn.role!=='user' && turn.role!=='assistant') continue;
    let text = '';
    for (const part of turn.parts) {
      if (part.kind!=='text' || typeof part.text!=='string') continue;
      if (text) text+='\n';
      text += part.text.slice(0,remaining+1-text.length);
      if (text.length>=remaining) break;
    }
    if (!text.trim()) continue;
    if (text.length>remaining) {
      if (lines.length) break;
      text=text.slice(0,remaining-1)+'…';
    }
    lines.unshift({role:turn.role,text});
    remaining-=text.length;
  }
  const entries = read();
  const previous = entries.find(e=>e.key===key);
  if (previous?.id===id && JSON.stringify(previous?.lines)===JSON.stringify(lines)) return;
  const keep = entries.filter(e=>e.key!==key);
  if (lines.length) keep.push({machine,key,id,lines});
  if (lines.length || previous) write(keep);
}
