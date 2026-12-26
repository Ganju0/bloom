import { randomUUID } from 'node:crypto';

// One timeline per room and cue. Removing access to a clip must never make
// a previous clip start playing, so choose the latest row before filtering.
export const stageSchema = `
CREATE TABLE IF NOT EXISTS stage_versions(
  id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  cue TEXT NOT NULL, phrase TEXT NOT NULL, asset TEXT REFERENCES media_assets ON DELETE SET NULL,
  prompt TEXT NOT NULL, enabled INTEGER NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stage_room_cue ON stage_versions(room,cue);
`;

function check(ok, message) { if (!ok) throw Error(message); }
function cueOf({trigger, phrase}) {
  if (trigger==='idle' || trigger==='writing') return {cue:trigger,phrase:''};
  check(trigger==='reply' && typeof phrase==='string' && phrase.trim() && phrase.length<=80,
    'Enter up to 80 characters to match in a reply.');
  return {cue:'reply:'+phrase.trim().toLowerCase(),phrase:phrase.trim()};
}

export function createStage({one,all,run}) {
  const available=` FROM stage_versions s JOIN media_assets a ON a.id=s.asset
    WHERE (a.room=s.room OR a.shared_global=1) AND a.kind='video'
      AND s.room NOT IN (SELECT room FROM room_trash)`;
  const latest=" AND s.rowid=(SELECT max(rowid) FROM stage_versions v WHERE v.room=s.room AND v.cue=s.cue)";
  const format=({cue,enabled,...row})=>({...row,trigger:cue.startsWith('reply:')?'reply':cue,enabled:!!enabled});

  function list() {
    return all('SELECT s.id,s.room,s.cue,s.phrase,s.asset,s.enabled,s.at'+available+latest+
      ' ORDER BY s.rowid DESC').map(format);
  }

  function history(input) {
    const {cue}=cueOf(input);
    // Request one extra item to tell the UI whether older prompts exist.
    const args=[input.room,cue];
    let cursor='';
    if (input.before!=null) {
      const before=one('SELECT rowid FROM stage_versions WHERE room=? AND cue=? AND id=?',...args,input.before);
      check(before,'Reopen the reaction to see its history.');
      cursor=' AND s.rowid<?';
      args.push(before.rowid);
    }
    return all('SELECT s.*'+available+' AND s.room=? AND s.cue=?'+cursor+' ORDER BY s.rowid DESC LIMIT 21',...args).map(format);
  }

  function save(input) {
    const {room,asset,prompt,expected,enabled}=input;
    const {cue,phrase}=cueOf(input);
    const old=one('SELECT s.id'+available+latest+' AND s.room=? AND s.cue=?',room,cue);
    check((old?.id??null)===expected,'This reaction changed. Reopen Reactions before saving.');
    check(typeof asset==='string' && one("SELECT 1 FROM media_assets WHERE id=? AND kind='video' AND (room=? OR shared_global=1)",asset,room),
      'Choose a video available in this room.');
    check(typeof prompt==='string' && prompt.length<=16000 && typeof enabled==='boolean','Check the reaction prompt and playback.');
    const id=randomUUID();
    run('INSERT INTO stage_versions(id,room,cue,phrase,asset,prompt,enabled,at) VALUES(?,?,?,?,?,?,?,?)',
      id,room,cue,phrase,asset,prompt,Number(enabled),Date.now());
    return {id};
  }
  return {list,history,save};
}
