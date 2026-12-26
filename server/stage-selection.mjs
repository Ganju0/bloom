import { visibleReply } from './transcript.mjs';

// The host supplies one room's current cues in newest-first order. Never use
// user input, another branch, hidden reasoning or embedded app code as a cue.
export function stageClip(clips, thread, writing) {
  let idle, match, reply;
  for (const clip of clips) {
    if (!clip.enabled) continue;
    if (clip.trigger==='idle') idle=clip;
    if (writing && clip.trigger==='writing') return clip;
    if (writing || clip.trigger!=='reply' || clip.phrase.length<=(match?.phrase.length||0)) continue;
    if (reply===undefined) {
      const leaf=thread.turns.find(t=>t.id===thread.chat.leaf);
      if (leaf?.role==='assistant') reply=visibleReply(leaf.content||'').toLowerCase();
      else reply='';
    }
    if (reply.includes(clip.phrase.toLowerCase())) match=clip;
  }
  return match||idle;
}
