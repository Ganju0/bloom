import { isDeepStrictEqual } from 'node:util';
import { randomUUID as uid, createHash } from 'node:crypto';
import { character, editedCard } from './cards.mjs';
import { cardFields, slots } from './app-tools.mjs';

// Every writer, including imports, Studio and the wallpaper menu, invalidates
// an open preview. Avoid hashing every portrait on each state refresh.
export const characterSchema = `
CREATE TABLE IF NOT EXISTS room_edits(room TEXT PRIMARY KEY, revision TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS version_art(version INTEGER,slot TEXT,mime TEXT,bytes BLOB,PRIMARY KEY(version,slot));
CREATE TABLE IF NOT EXISTS version_meta(version INTEGER PRIMARY KEY,rev TEXT NOT NULL,source TEXT NOT NULL,creator_version TEXT);
CREATE TABLE IF NOT EXISTS character_drafts(
  id TEXT PRIMARY KEY, room TEXT NOT NULL, chat TEXT REFERENCES chats ON DELETE CASCADE,
  turn TEXT REFERENCES turns ON DELETE CASCADE, job TEXT UNIQUE,
  permission TEXT, base TEXT, patch TEXT, at INTEGER, status TEXT, version INTEGER, applied TEXT);
CREATE INDEX IF NOT EXISTS drafts_pending ON character_drafts(at) WHERE status='pending';
CREATE INDEX IF NOT EXISTS drafts_chat ON character_drafts(chat,status);
` + ['UPDATE OF card,image ON rooms','INSERT ON wallpapers','UPDATE ON wallpapers','DELETE ON wallpapers']
  .map((event,i)=>`CREATE TRIGGER IF NOT EXISTS character_revision_${i} AFTER ${event} BEGIN
    INSERT INTO room_edits VALUES(${['NEW.id','NEW.room','NEW.room','OLD.room'][i]},lower(hex(randomblob(16))))
      ON CONFLICT(room) DO UPDATE SET revision=excluded.revision;
    END;`).join('\n');

const dayKey = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/**
 * Compute automatic card revision string:
 * - First recorded snapshot -> "1.0"
 * - Same local calendar day -> increment minor ("1.0" -> "1.1")
 * - Different local calendar day -> increment major, reset minor ("1.1" -> "2.0")
 * @param {string | null | undefined} prevRev
 * @param {number | null | undefined} prevAt
 * @param {number} [now]
 */
export function nextRevision(prevRev, prevAt, now = Date.now()) {
  if (!prevRev || !Number.isFinite(prevAt)) return '1.0';
  const m = /^(\d+)\.(\d+)$/.exec(String(prevRev).trim());
  if (!m) return '1.0';
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return dayKey(prevAt) === dayKey(now) ? `${major}.${minor + 1}` : `${major + 1}.0`;
}
const versionSources = new Set(['import', 'user', 'ai', 'restore']);

function check(value,message='Check the character edit arguments.') {
  if (!value) throw Error(message);
  return value;
}
const record = x=>x && typeof x==='object' && !Array.isArray(x);
const keys = (x,allowed)=>record(x) && Object.keys(x).every(k=>allowed.includes(k));
const format = card=>card.spec==='chara_card_v2'?2:3;
const changed = 'Character or artwork changed. Reopen the editor or request a fresh proposal.';
export const proposalLifetime = 24*60*60*1000;

export function characterEdits({one,all,run,media,parseImage,validateImage,onArtwork,onPath,isPaused=()=>false}) {
  function revision(room) {
    return one('SELECT revision FROM room_edits WHERE room=?',room)?.revision || 'initial';
  }
  function grant(room) {
    const row=one("SELECT revision,selection FROM app_grants WHERE room=? AND app='character'",room);
    return row ? {enabled:true,revision:row.revision,images:row.selection==='images'} : null;
  }
  function configure({room,expected,mode}) {
    check(one('SELECT 1 FROM rooms WHERE id=?',room),'Unknown character.');
    check((grant(room)?.revision ?? null)===expected,'Character access changed. Reopen the editor.');
    check(['off','card','images'].includes(mode));
    run("DELETE FROM app_grants WHERE room=? AND app='character'",room);
    run("DELETE FROM character_drafts WHERE room=? AND status='pending'",room);
    // Previously queued model generations may still complete in Studio.
    if(mode!=='off') run("DELETE FROM comfy_job_options WHERE job IN (SELECT id FROM comfy_jobs WHERE room=? AND turn IS NOT NULL AND status NOT IN ('done','failed'))",room);
    if(mode!=='off') run("INSERT INTO app_grants VALUES(?,?,'character',NULL,'room',?,NULL)",uid(),room,mode);
  }
  function snapshot(room,affected=[],source='user',now=Date.now()) {
    const src = versionSources.has(source) ? source : 'user';
    const ts = Number.isFinite(now) ? now : Date.now();
    const prev = one(
      `SELECT v.at, m.rev FROM versions v LEFT JOIN version_meta m ON m.version=v.rowid
       WHERE v.room=? ORDER BY v.rowid DESC LIMIT 1`,
      room,
    );
    const rev = nextRevision(prev?.rev, prev?.at, ts);
    const row = one('SELECT card FROM rooms WHERE id=?', room);
    const creatorVersion = row ? String(character(JSON.parse(row.card)).character_version || '') : '';
    const id=run('INSERT INTO versions SELECT id,?,card FROM rooms WHERE id=?',ts,room).lastInsertRowid;
    run('INSERT INTO version_meta VALUES(?,?,?,?)',id,rev,src,creatorVersion);
    for(const slot of affected) {
      if(slot==='portrait') run("INSERT INTO version_art SELECT ?,'portrait',NULL,image FROM rooms WHERE id=?",id,room);
      else run('INSERT INTO version_art SELECT ?,?,mime,bytes FROM (SELECT 1) LEFT JOIN wallpapers ON room=? AND view=?',id,slot,room,slot);
    }
    return id;
  }
  function artwork(room,images,manual=false,attachment=null) {
    check(keys(images,slots));
    const result={};
    const hashes={};
    for(const [slot,id] of Object.entries(images)) {
      check(typeof id==='string');
      if(id==='reset') {result[slot]=null;continue;}
      if(!manual && id==='attachment') {
        check(attachment,'No image attached to this request.');
        const file=check(one('SELECT mime,bytes FROM pictures WHERE turn=?',attachment),'Attachment unavailable.');
        result[slot]=validateImage(file.mime,Buffer.from(file.bytes));
      } else if(manual && id.startsWith('data:')) result[slot]=parseImage(id);
      else {
        const error='Choose an available image from this character’s Gallery.';
        check(id.length<=80 && one("SELECT 1 FROM media_assets WHERE id=? AND kind='image' AND (room=? OR shared_global=1)",id,room),error);
        const file=check(media.readMedia(id),error);
        check(file.bytes.length<=8*1024*1024,'Choose an image up to 8 MB.');
        result[slot]=validateImage(file.asset.mime,Buffer.from(file.bytes));
      }
      hashes[slot]=createHash('sha256').update(result[slot].bytes).digest('hex');
    }
    return {result,hashes};
  }
  function write(room,card,images,initial=false,source='user',now=Date.now()) {
    const version=initial?null:snapshot(room,Object.keys(images),source,now);
    if(card) run('UPDATE rooms SET card=? WHERE id=?',JSON.stringify(card),room);
    for(const [slot,file] of Object.entries(images)) {
      if(file?.bytes) onArtwork?.(file.bytes);
      if(slot==='portrait') run('UPDATE rooms SET image=? WHERE id=?',file?.bytes ?? null,room);
      else if(file?.bytes) run('INSERT OR REPLACE INTO wallpapers VALUES(?,?,?,?,?)',room,slot,uid(),file.mime,file.bytes);
      else run('DELETE FROM wallpapers WHERE room=? AND view=?',room,slot);
    }
    return version;
  }
  function save(room,card,{images={},expectedRevision,source,at},initial=false) {
    if(expectedRevision!==undefined) check(revision(room)===expectedRevision,changed);
    write(room,card,artwork(room,images,true).result,initial,source==='import'?'import':'user',at);
  }
  // Compare exactly the card and artwork slots that restore would write.
  // Keep large artwork in SQLite and load one version only on explicit review.
  function compare({room, version}) {
    check(typeof room==='string' && Number.isSafeInteger(version));
    const row = check(one(`SELECT r.card AS current, v.card AS saved FROM versions v
      JOIN rooms r ON r.id=v.room WHERE v.room=? AND v.rowid=?`, room, version), 'Version unavailable.');
    const current = JSON.parse(row.current);
    const saved = JSON.parse(row.saved);
    const fields = [];
    function compareFields(a, b, envelope) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const before = Object.hasOwn(a,key) ? a[key] : undefined;
        const after = Object.hasOwn(b,key) ? b[key] : undefined;
        if (!isDeepStrictEqual(before, after)) fields.push({key, envelope, before, after});
      }
    }
    const metadata = card => {
      if (!card.data) return {};
      const {data, ...rest} = card;
      return rest;
    };
    compareFields(character(current), character(saved), false);
    compareFields(metadata(current), metadata(saved), true);
    const artwork = all(`SELECT a.slot,
      CASE
        WHEN (a.bytes IS NULL OR length(a.bytes) = 0) THEN 'none'
        WHEN a.mime='text/html' THEN 'live'
        ELSE 'image' END AS preview,
      CASE
        WHEN a.bytes IS CASE WHEN a.slot='portrait' THEN r.image ELSE w.bytes END
          AND a.mime IS w.mime THEN 'Unchanged'
        WHEN (a.bytes IS NULL OR length(a.bytes) = 0) THEN 'Reset' ELSE 'Restore saved image' END AS effect
      FROM version_art a JOIN rooms r ON r.id=?
      LEFT JOIN wallpapers w ON w.room=r.id AND w.view=a.slot WHERE a.version=?`, room, version);
    return {revision:revision(room), fields, artwork};
  }
  function restore({room,version,expectedRevision = undefined,at = undefined}) {
    if(expectedRevision!==undefined) check(revision(room)===expectedRevision,changed);
    const saved=check(one('SELECT card FROM versions WHERE rowid=? AND room=?',version,room),'Version unavailable.');
    const images=Object.fromEntries(all('SELECT * FROM version_art WHERE version=?',version).map(row=>[row.slot,row]));
    write(room,JSON.parse(saved.card),images,false,'restore',at);
  }
  function prepare(room,{fields={},version,images={}},permission,attachment) {
    check(keys(fields,Object.keys(cardFields)));
    if ('group_only_greetings' in fields) {
      check(Array.isArray(fields.group_only_greetings) && fields.group_only_greetings.every(s=>typeof s==='string'));
    }
    check(keys(images,slots) && (permission.images || !Object.keys(images).length),'Artwork access is off.');
    const old=JSON.parse(one('SELECT card FROM rooms WHERE id=?',room).card);
    const before=character(old);
    const card=Object.keys(fields).length || version!==undefined ?
      editedCard(structuredClone(old),fields,version===undefined?format(old):version) : old;
    const after=character(card);
    const changes=[];
    if(format(old)!==format(card)) changes.push({field:'version',before:format(old),after:format(card)});
    for(const field of Object.keys(cardFields)) {
      if(JSON.stringify(before[field])===JSON.stringify(after[field])) continue;
      // The card encoder supplies empty defaults when upgrading legacy cards.
      if(!Object.hasOwn(fields,field) && before[field]===undefined &&
        ['""','[]','{}'].includes(JSON.stringify(after[field]))) continue;
      changes.push({field,before:before[field],after:after[field]});
    }
    check(changes.length || Object.keys(images).length,'No character changes requested.');
    return {card,changes,images,...artwork(room,images,false,attachment)};
  }
  function session(chat,job,turn,permission,signal,recordCall,messages) {
    const room=chat.room;
    const parent=permission && one("SELECT u.id FROM turns t JOIN turns u ON u.id=t.parent WHERE t.id=? AND u.role='user' AND u.chat=?",turn,chat.id)?.id;
    const attachment=parent && messages?.some(m=>m.image===parent)?parent:null;
    const cache=new Map();
    const valid=()=>!!permission && !isPaused() && !signal.aborted && grant(room)?.revision===permission.revision &&
      revision(room)===permission.base;
    function execute(call,args,offered) {
      const tool=call.function.name;
      try {
        check(!isPaused(),'AI character editing is paused.');
        check(offered && valid() && one("SELECT 1 FROM jobs WHERE id=? AND status='running'",job),'Character access unavailable or changed.');
        const signature=JSON.stringify([tool,args]);
        if(call.id && cache.has(call.id)) {
          const prior=cache.get(call.id);
          check(prior.signature===signature,'Repeated tool ID with different arguments.');
          return prior.value;
        }
        let value, summary;
        if(tool==='character_read') {
          check(keys(args,['field','offset']) && typeof args.field==='string' && Object.hasOwn(cardFields,args.field));
          const {field,offset=0}=args;
          check(Number.isSafeInteger(offset) && offset>=0);
          const card=JSON.parse(one('SELECT card FROM rooms WHERE id=?',room).card);
          const json=JSON.stringify(character(card)[field] ?? null);
          let text=json.slice(offset,offset+6000);
          if (/[\uD800-\uDBFF]$/.test(text)) text=text.slice(0,-1);
          value={field,version:format(card),text,nextOffset:offset+text.length<json.length?offset+text.length:null};
          summary='Read '+field;
        } else if(tool==='character_images') {
          check(permission.images && keys(args,['before']) && (args.before===undefined || (typeof args.before==='string' && args.before.length<200)));
          const page=media.gallery({room,kind:'image',before:args.before});
          value={images:page.items.filter(a=>['image/png','image/jpeg','image/webp'].includes(a.mime) && a.sizeBytes<=8*1024*1024)
            .map(a=>({id:a.id,createdAt:a.createdAt,source:a.workflowId?'generated':'uploaded'})),next:page.next};
          summary='Listed '+value.images.length+' Gallery images';
        } else {
          check(tool==='character_propose' && keys(args,['fields','version','images']) && JSON.stringify(args).length<=200000);
          check(!one('SELECT 1 FROM character_drafts WHERE job=?',job),'One proposal per reply. Combine changes in a single proposal.');
          const {hashes,changes,images}=prepare(room,args,permission,attachment);
          const id=uid();
          run("INSERT INTO character_drafts VALUES(?,?,?,?,?,?,?,?,?,'pending',NULL,NULL)",
            id,room,chat.id,turn,job,permission.revision,permission.base,JSON.stringify({args,hashes,attachment}),Date.now());
          value={staged:true,requiresApproval:true};
          summary='Proposed '+[...changes.map(c=>c.field),...Object.keys(images)].join(', ');
        }
        if(call.id) cache.set(call.id,{signature,value});
        recordCall({tool,status:'ok',summary,at:Date.now()});
        return value;
      } catch(error) {
        recordCall({tool,status:'blocked',summary:error.message,at:Date.now()});
        return {error:error.message};
      }
    }
    return {valid,execute};
  }
  function finish(job,status) {
    if(status!=='done') run("DELETE FROM character_drafts WHERE job=? AND status='pending'",job);
    run("DELETE FROM character_drafts WHERE status='pending' AND at<?",Date.now()-proposalLifetime);
  }
  function list(chat) {
    const current=revision(chat.room);
    return all(`SELECT d.id,d.turn,d.status,d.base,d.applied,d.at FROM character_drafts d
      JOIN jobs j ON j.id=d.job WHERE d.chat=? AND j.status='done'`,chat.id)
      .map(({id,turn,status,base,applied,at})=>({id,turn,status,
        stale:status==='pending'?base!==current || at<Date.now()-proposalLifetime:applied!==current}));
  }
  function decide(chat,id,action) {
    const d=check(one(`SELECT d.* FROM character_drafts d JOIN jobs j ON j.id=d.job
      WHERE d.id=? AND d.room=? AND d.chat=? AND j.status='done'`,id,chat.room,chat.id),'Proposal unavailable.');
    const room=chat.room;
    const decision=status=>run("UPDATE app_activity SET status=? WHERE job=? AND tool='character_propose' AND status IN ('staged','applied')",status,d.job);
    check(onPath(chat,d.turn),'Open the original branch first.');
    if(action==='undoCharacterEdit') {
      check(d.status==='applied' && revision(room)===d.applied,changed);
      restore({room,version:d.version});
      run("UPDATE character_drafts SET status='undone' WHERE id=?",id);
      decision('undone');
      return {};
    }
    check(d.status==='pending','Already reviewed.');
    if(action==='rejectCharacterEdit') {
      decision('rejected');
      run('DELETE FROM character_drafts WHERE id=?',id);
      return {};
    }
    const permission=grant(room);
    check(permission?.revision===d.permission && revision(room)===d.base && d.at>=Date.now()-proposalLifetime,changed);
    const {args,hashes,attachment}=JSON.parse(d.patch);
    const proposal=prepare(room,args,permission,attachment);
    check(JSON.stringify(hashes)===JSON.stringify(proposal.hashes),'Gallery image changed.');
    if(action==='reviewCharacterEdit') return {changes:proposal.changes,images:proposal.images,attachment};
    check(action==='approveCharacterEdit');
    check(!isPaused(),'AI character editing is paused.');
    const version=write(room,proposal.card,proposal.result,false,'ai');
    decision('applied');
    run("UPDATE character_drafts SET status='applied',patch=NULL,version=?,applied=? WHERE id=?",version,revision(room),id);
    return {};
  }
  function versionArt(room, version, slot) {
    if (typeof room !== 'string' || !Number.isSafeInteger(version) || !slots.includes(slot)) return null;
    const row = one(
      `SELECT a.mime, a.bytes FROM version_art a
       JOIN versions v ON v.rowid=a.version
       WHERE v.room=? AND a.version=? AND a.slot=?`,
      room,
      version,
      slot,
    );
    if (!row?.bytes?.length || row.mime === 'text/html') return null;
    const bytes = Buffer.from(row.bytes);
    const mime =
      row.mime ||
      (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        ? 'image/jpeg'
        : bytes.length >= 12 &&
            bytes[0] === 0x52 &&
            bytes[1] === 0x49 &&
            bytes[2] === 0x46 &&
            bytes[3] === 0x46 &&
            bytes[8] === 0x57 &&
            bytes[9] === 0x45 &&
            bytes[10] === 0x42 &&
            bytes[11] === 0x50
          ? 'image/webp'
          : bytes.length >= 8 &&
              bytes[0] === 0x89 &&
              bytes[1] === 0x50 &&
              bytes[2] === 0x4e &&
              bytes[3] === 0x47 &&
              bytes[4] === 0x0d &&
              bytes[5] === 0x0a &&
              bytes[6] === 0x1a &&
              bytes[7] === 0x0a
            ? 'image/png'
            : bytes.length >= 6 &&
                bytes[0] === 0x47 &&
                bytes[1] === 0x49 &&
                bytes[2] === 0x46 &&
                bytes[3] === 0x38 &&
                (bytes[4] === 0x37 || bytes[4] === 0x39) &&
                bytes[5] === 0x61
              ? 'image/gif'
              : 'application/octet-stream');
    return { mime, bytes };
  }
  return {revision,grant,configure,session,snapshot,save,compare,restore,list,finish,decide,versionArt};
}
