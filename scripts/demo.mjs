// An optional, disposable tour. No user databases, host agents or live providers.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installExamples } from '../server/web-app-examples.mjs';
import { starterProfiles } from '../server/starters.mjs';
import { app } from '../server/index.mjs';
import { lanServer } from '../server/lan.mjs';

process.env.BLOOM_AGENTS = '0';
process.env.BLOOM_OVIS = '0';
// A demo restart can keep the original sample conversation and TLS certificate.
// Only accept a temporary demo ID. Never accept a path to a real installation.
const resume = process.env.BLOOM_DEMO_RESUME;
if (resume && !/^[a-zA-Z0-9]{6}$/.test(resume)) throw Error('Invalid demo ID');
const directory = resume ? join(tmpdir(),'bloom-b-demo-'+resume) : mkdtempSync(join(tmpdir(), 'bloom-b-demo-'));
if (resume) {
  const path=join(directory,'bloom.db');
  if (realpathSync(path)!==path) throw Error('Invalid demo location');
  const db=new DatabaseSync(path,{readOnly:true});
  const sources=db.prepare('SELECT name,url FROM connections').all();
  db.close();
  if(sources.length!==1 || sources[0].name!=='Scripted demo' || sources[0].url!=='https://demo.invalid/v1')
    throw Error('This is not a demo database');
}
const bay = readFileSync(new URL('../docs/examples/driftwood-bay.html',import.meta.url),'utf8');
const lighthouse = readFileSync(new URL('../docs/examples/night-watch.html',import.meta.url),'utf8');
const checklist = readFileSync(new URL('../docs/examples/checklist.html',import.meta.url),'utf8');
const map = `<title>Ferry log</title><style>
body{background:radial-gradient(ellipse at 30% 0,#224958,#0c1828 75%);margin:0;color:#f8e8c6;font:16px system-ui;min-height:100vh;display:grid;place-content:center}
main{padding:24px;max-width:450px}small{color:#8cd1cf;font-weight:600;letter-spacing:.16em}h1{font:36px Georgia}
button{border:1px solid #ffffff35;background:#172834;color:#e3f7f6;padding:13px 16px;border-radius:12px;cursor:pointer;margin:0 4px 6px 0;font:inherit}
button[aria-pressed=true]{background:#b3dfd3;color:#103337}p{line-height:1.55;min-height:5em}svg{width:100%;display:block;margin:12px auto}
</style><main><small>FERRY 07 · NIGHT SHIFT</small><h1>Between islands</h1>
<svg viewBox="0 0 410 95"><path stroke="#73bebd" stroke-width="2" stroke-dasharray="5 6" fill="none" d="M25 45Q125 127 203 46T385 42"/>
<g fill="#ffe3a7"><circle cx="25" cy="45" r="6"/><circle cx="203" cy="46" r="6"/><circle cx="385" cy="42" r="6"/></g></svg>
<button>Dock</button><button>Deck</button><button>Radio room</button><p></p></main>
<script>
const stops=['The ferry has sailed. Someone left a brass key tied to a length of green string.','Sakura lifts the lantern. A pair of wet footprints leads up to the radio room.','A voice on channel seven gives the coordinates of an island that isn’t on your chart.'];
const choices=Array.from(document.querySelectorAll('button'));
function show(i){choices.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));document.querySelector('p').textContent=stops[i]}
choices.forEach((b,i)=>b.onclick=()=>{show(i);window.bloom.save({stop:i})});
show(window.bloom.state?.stop||0);
</script>`;
const voices = ['Demo · Sakura', 'Demo · Navigator'];
const scene = [
  ['*I lower the lantern.* The paint on the door is fresh. Do you still have that little brass key?',
    'The engine cuts out. *I reach for your hand.* Did you hear someone calling from the upper deck?',
    'A voice comes over the radio. *I stare at the dial.* That was my voice. How long have we been out here?'],
  ['23:05 · East deck. Three wet footprints, no return trail. Try the radio room.',
    '23:11 · A second ferry is approaching. Its registration number matches ours.',
    '23:19 · A distress call on channel seven gives our exact position.'],
];
const index = [0,0];
function callTool(name, args) {
  const message={tool_calls:[{id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
  return Response.json({choices:[{message,finish_reason:'tool_calls'}]});
}

// Keep commands deliberate. A question such as "Is the beacon on?" only reads it.
function watchRequest(query) {
  const text=query.toLowerCase().trim()
    .replace(/^(?:sakura[, ]+)?(?:(?:can|could|would) you )?(?:please )?/,'')
    .replace(/(?:,? please)?[.!?]*$/,'')
    .replace(/\b(?:the )?(?:lighthouse|beacon)\b/,'beacon');
  if (/^beacon (on|off)$/.test(text) && query.trim().endsWith('?')) return 'read';
  if (/^(?:light beacon|(?:turn|switch) (?:beacon on|on beacon)|beacon on)$/.test(text)) return 'on';
  if (/^(?:extinguish beacon|(?:turn|switch) (?:beacon off|off beacon)|beacon off)$/.test(text)) return 'off';
  if (/\b(beacon|code|signal)\b/i.test(query) ||
      (/\b(lighthouse|night watch)\b/i.test(query) && /\b(is|read|status|state|lit)\b/i.test(query))) return 'read';
}

function watchReply(name, data) {
  if (name==='app_action') {
    const state=data.result?.beacon;
    if (!data.error && data.app==='Night Watch' && data.status==='completed' &&
        data.action==='setBeacon' && ['on','off'].includes(state))
      return state==='on' ? '*A beam crosses the water.* The beacon is **on**.' :
        '*The shore fades into the dark.* The beacon is **off**.';
    return 'I couldn’t confirm the switch. Check the beacon in Night Watch.';
  }
  const {code,beacon}=data.selection || {};
  if (data.error || name!=='app_read' || data.app!=='Night Watch' ||
      typeof code!=='string' || !/^\d{4}$/.test(code) || !['on','off'].includes(beacon))
    return 'I can’t read the signal. Keep Night Watch visible and ask again.';
  return 'The signal code is **'+code+'**. The beacon is **'+beacon+'**.';
}

function sceneExample(query) {
  const desktop='Open App menu → Use as desktop, then choose Dialogue.';
  if (/\b(?:lighthouse|night watch)\b/i.test(query)) {
    const hint='Try “What’s the code?” or “Light the beacon”.';
    if (/\bcanvas\b/i.test(query)) return [hint,lighthouse];
    return [desktop+' '+hint,'<!-- bloom:app -->\n'+lighthouse];
  }
  if (/\bdriftwood bay\b/i.test(query)) return [desktop,'<!-- bloom:app -->\n'+bay];
  if (/\bchecklist\b/i.test(query)) return ['Choose a few sample models. Ask “What’s checked?” whenever you like.',
    /\b(?:app|install|installed)\b/i.test(query) ? '<!-- bloom:app -->\n'+checklist : checklist];
  if (/\bmap\b/i.test(query)) return ['Here’s the ferry log.',map];
}

function initiativeReply(last, query, result, offered) {
  if (last.role === 'tool' && last.name === 'check_back')
    return result?.error ? 'I couldn’t schedule that. Try 5 to 300 seconds.' : 'I’ll check back shortly.';
  if (last.role !== 'user') return;
  if (query.includes('[Desktop · Scheduled check-in')) return 'I’m back. How’s the coffee?';
  const seconds = query.match(/check back in (\d+) seconds/i)?.[1];
  const next = /check back when I open (?:an|the next) app/i.test(query);
  if (seconds || next) {
    if (!offered('check_back')) return 'Choose Proactive in the Chat menu to let me check back.';
    return callTool('check_back', seconds ? {seconds:Number(seconds)} : {when:'next_app'});
  }
  if (query.includes('[Desktop · Opened Moonrise Café]')) return 'I’ll take the counter. What can I make you?';
  if (query.includes('[Desktop · Opened ')) return 'What are we looking at?';
}

const fetcher = async (url, options) => {
  if (url.endsWith('/models')) return Response.json({data:voices.map(id=>({id,context_length:16384}))});
  if (!url.endsWith('/chat/completions')) return Response.json({});
  const body=JSON.parse(options.body);
  const voice = body.model === voices[1] ? 1 : 0;
  const last=body.messages.at(-1);
  const query=typeof last?.content==='string' ? last.content : '';
  const offered=name=>body.tools?.some(t=>t.function.name===name);
  const watch=last.role==='user' && watchRequest(query);
  let content,example;
  const result=last.role==='tool' ? JSON.parse(query) : null;
  const choices=/\b(checked|selected)\b/i;
  const initiative=initiativeReply(last,query,result,offered);
  const order=body.messages.findLast(m=>m.role==='user')?.content;
  const drink=typeof order==='string' && order.match(/\[Moonrise Café · Ordered a (cappuccino|matcha latte|honey chai)\]/)?.[1];
  if (initiative instanceof Response) return initiative;
  if (initiative) {
    content=initiative;
  } else if (drink && (last.role==='user'||last.role==='tool')) {
    const app='Moonrise Café';
    if (last.role==='user' && offered('app_read')) return callTool('app_read',{app});
    if (last.name==='app_read' && result?.app===app && result.selection?.drink===drink &&
        result.selection.status==='ordered' && offered('app_action'))
      return callTool('app_action',{app,action:'serveDrink',args:{drink}});
    content=last.name==='app_action' && result?.app===app && result.action==='serveDrink' &&
      result.status==='completed' && result.result?.drink===drink && result.result.status==='served' ?
      'I slide a warm cup across the counter. One '+drink+' for you.' :
      'I couldn’t serve that order. Check the counter in Moonrise Café.';
  } else if (query.startsWith('Starfall · Bellwater')) {
    content=query.includes('You just said') ?
      query.includes('own voice') ? 'Then it remembers you. The bell sank a hundred years ago, but last night it rang with your voice.' :
        'My mother taught me that song before Bellwater sank. Listen for a second voice beneath mine.' :
      ['Follow the steps down to the water. Do you see the light under the last one?',
       'The light is rising. Give me your hand before the bell sounds again.',
       'There, behind the glass. That is our old city, and every clock is still running.']
        [body.messages.filter(m=>m.role==='assistant').length % 3];
  } else if (query.startsWith('Rewrite this image prompt in under 80 words.')) {
    const subject=query.split('\n\n').at(-1);
    content=subject+' A thin rim of reflected light skims the subject. Frame it just left of center, with the distant harbor softened by sea mist.';
  } else if (result && last.name==='app_action' && result.app==='Wayfarer') {
    content=result.status==='completed' && result.result?.selected==='Moon Pearl' ?
      'Two Moon Pearls added. You now have **'+result.result.quantity+'**.' : 'Check the satchel in Wayfarer.';
  } else if (last.role==='user' && /^(?:(?:in wayfarer,?|please) )*add (?:two|2) moon pearls(?: to (?:my pack|wayfarer))?[.!]?$/i.test(query.trim())) {
    if (offered('app_action')) return callTool('app_action',{app:'Wayfarer',action:'addItem',args:{name:'Moon Pearl',quantity:2}});
    content='Open Wayfarer and keep it visible, then ask “Add two Moon Pearls”.';
  } else if (result && (last.name==='canvas_read'||choices.test(body.messages.findLast(m=>m.role==='user')?.content))) {
    const data=result.selection?.selected;
    const rows=['Lark 3 GiB','Finch 7 GiB','Tern 11 GiB'].filter(row=>Array.isArray(data)&&data.includes(row));
    const total=rows.reduce((n,row)=>n+Number(row.split(' ')[1]),0);
    content=result.error ? 'Keep one Practice cleanup window open and ask again.' :
      rows.length ? rows.join(', ')+' · **'+total+' GiB** in total.' : 'No checked rows in Practice cleanup.';
  } else if (last.role==='tool') {
    content=watchReply(last.name,result);
  } else if (choices.test(query)) {
    if (offered('app_read') && body.messages.some(m=>m.role==='system' && m.content.includes('"name":"Practice cleanup"')))
      return callTool('app_read',{app:'Practice cleanup'});
    if (offered('canvas_read')) return callTool('canvas_read',{selectionOnly:true});
    content='Open Practice cleanup to check the selected models.';
  } else if (watch) {
    const app='Night Watch';
    if (watch==='read' && offered('app_read')) return callTool('app_read',{app});
    if (watch!=='read' && offered('app_action')) return callTool('app_action',{app,action:'setBeacon',args:{on:watch==='on'}});
    content='I can’t reach the beacon. Open Night Watch and keep it visible while we talk.';
  } else {
    example=last.role==='user' && sceneExample(query);
    content = example ? example[0]+'\n\x60\x60\x60html\n'+example[1]+'\n\x60\x60\x60' : scene[voice][index[voice]++ % scene[voice].length];
  }
  if (!body.stream) return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  const encoder = new TextEncoder();
  const pieces = example ? [content] : content.match(/\S+\s*/gu);
  return new Response(new ReadableStream({
    async pull(stream) {
      await new Promise(resolve=>setTimeout(resolve,115));
      if (options.signal?.aborted || !pieces.length) {
        stream.enqueue(encoder.encode('data: [DONE]\n\n'));
        stream.close();
        return;
      }
      const part = JSON.stringify({choices:[{delta:{content:pieces.shift()}}]});
      stream.enqueue(encoder.encode('data: '+part+'\n\n'));
    },
  }),{headers:{'Content-Type':'text/event-stream'}});
};
const starter = starterProfiles().find(p => p.source === 'sakura');
const service = app({
  directory, reports:join(directory,'reports'), fetcher,
  readSystem:()=>({cpu:'Demo',load:0,free:0,total:0,uptime:0,gpu:[]}),
  starters:[{...starter,style:{configured:false},card:{
    name:'Sakura', first_mes:'*The last ferry leaves the dock.* I brought the lantern. Where do we go first?\n\n**Shared demo** · Send “map” for the ferry log, “lighthouse” for an app desktop, or “checklist” to try a selection. Studio compares two scripted voices. Use sample text only. Nothing here connects to your real models or files.'
  }}],
});
const { core } = service;
const {id:chat,room}=core.state().chats[0];
await installExamples(core,room);
if(!resume) await core.action('renameChat',{chat,title:'Demo · Last ferry'});
const connection=resume ? core.state().connections[0].id :
  (await core.action('connect',{name:'Scripted demo',url:'https://demo.invalid/v1'})).connection;
const script = `{
  const key="bloom-a.model", ref=${JSON.stringify(connection + ':')};
  if (!localStorage.getItem(key)?.includes(ref)) localStorage.setItem(key,JSON.stringify(ref+${JSON.stringify(voices[0])}));
}`;
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  .replace('<html lang="en">','<html lang="en" data-demo>')
  .replace('Bloom B</title>','Bloom B · Shared demo</title><script src="/demo.js"></script>');
const reads = new Set(['/bloom.js','/bloom.css','/icons.svg','/canvas','/vault-app','/try-bloom.html','/ten-steps.html','/desktop-styles.html','/app-access.html','/workspace-review.html','/bloom-study.html','/project-plan.html',
  '/sample-wayfarer.jpg','/sample-darkroom.jpg','/sample-starfall.jpg','/sample-moonrise.jpg',
  ...'desktop-history state thread events turn-bodies webApps system portrait picture background artwork art wallpaper decoration canvas-library media versions card memories gallery plan-comments plan-documents'.split(' ').map(k=>'/api/'+k), '/api/vault-download']);
const writes = new Set(('desktopAppearance resetDesktopAppearance desktopSaveDefaultTheme desktopResetDefaultTheme desktopUndo desktopConfigSave desktopConfigDelete desktopConfigApply generate stop compare inspect new select renameChat edit messageHistory restoreMessage branch branchThinking greeting searchTurns turnPage note deleteNote restoreNote probe refreshAll game canvasExpose canvasReview canvasIssue canvasResult canvasHide canvasUnhide canvasSaveVersions canvasRestoreSave canvasClearSave webAppInstall vaultSaveApp vaultSaveState vaultSetBranchLinked vaultAppVersions vaultListWorldSaves vaultExpose vaultSelection vaultBindChat vaultSend vaultFollow vaultReply vaultRevoke vaultLinkRead vaultLinkShare vaultLinkUndo vaultLinkClear vaultTaskRun vaultTaskStop vaultTaskResult app-command').split(' ').map(k=>'/api/'+k));
const {server,describe}=lanServer(directory,(req,res)=>{
  let pathname;
  try { pathname=new URL(req.url,'https://demo.invalid').pathname; }
  catch { res.writeHead(400); return res.end(); }
  if (req.method==='GET' && (pathname==='/' || pathname==='/index.html' || pathname==='/demo.js')) {
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':pathname==='/demo.js'?'text/javascript':'text/html; charset=utf-8',
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"});
    return res.end(pathname==='/demo.js'?script:html);
  }
  // A demo can only discover builds staged in its own temporary apps directory.
  if ((['GET','HEAD'].includes(req.method) && pathname.startsWith('/web-app/')) ||
      (req.method==='GET' && (reads.has(pathname)||pathname.startsWith('/vault-app-asset/')||pathname.startsWith('/fonts/'))) ||
      (req.method==='POST' && writes.has(pathname))) return service.handle(req,res);
  res.writeHead(403,{'Content-Type':'application/json'});
  res.end(JSON.stringify({error:'Unavailable in the shared demo. Open the full installation to use this feature.'}));
});
server.listen(Number(process.env.BLOOM_DEMO_PORT||3005),'0.0.0.0',()=>describe(server.address().port));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{
  server.close();
  server.closeAllConnections();
  await service.close();
});
