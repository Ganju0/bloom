// An optional, disposable tour. No user databases, host agents or live providers.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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
const lighthouse = readFileSync(new URL('../docs/examples/driftwood-bay.html',import.meta.url),'utf8');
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
const fetcher = async (url, options) => {
  if (url.endsWith('/models')) return Response.json({data:voices.map(id=>({id,context_length:16384}))});
  if (!url.endsWith('/chat/completions')) return Response.json({});
  const body=JSON.parse(options.body);
  const voice = body.model === voices[1] ? 1 : 0;
  const prompt = body.messages?.at(-1)?.content;
  const query=typeof prompt==='string' ? prompt : '';
  const example=/\blighthouse\b/i.test(query) ? ['Open App menu → Use as desktop, then choose Dialogue.','<!-- bloom:app -->\n'+lighthouse]
    : /\bchecklist\b/i.test(query) ? ['Choose a few sample models. Ask “What’s checked?” whenever you like.',checklist]
    : /\bmap\b/i.test(query) ? ['Here’s the ferry log.',map] : null;
  let content;
  if(body.messages.at(-1)?.role==='tool'){
    const data=JSON.parse(query).selection?.selected;
    const rows=['Lark 3 GiB','Finch 7 GiB','Tern 11 GiB'].filter(row=>Array.isArray(data)&&data.includes(row));
    const total=rows.reduce((n,row)=>n+Number(row.split(' ')[1]),0);
    content=rows.length ? rows.join(', ')+' · **'+total+' GiB** in total.' : 'No checked rows on the latest Canvas.';
  } else if (/\b(checked|selected)\b/i.test(query) && body.tools?.some(t=>t.function.name==='canvas_read')) {
    const message={tool_calls:[{id:'selection',type:'function',function:{name:'canvas_read',arguments:'{"selectionOnly":true}'}}]};
    return Response.json({choices:[{message,finish_reason:'tool_calls'}]});
  } else content = example ? example[0]+'\n\x60\x60\x60html\n'+example[1]+'\n\x60\x60\x60' : scene[voice][index[voice]++ % scene[voice].length];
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
const starter = JSON.parse(readFileSync(new URL('../server/starters.json', import.meta.url)))[0];
const service = app({
  directory, reports:join(directory,'reports'), fetcher,
  readSystem:()=>({cpu:'Demo',load:0,free:0,total:0,uptime:0,gpu:[]}),
  starters:[{...starter,live:null,style:{configured:false},card:{
    name:'Sakura', first_mes:'*The last ferry leaves the dock.* I brought the lantern. Where do we go first?\n\n**Shared demo** · Send “map” for the ferry log, “lighthouse” for an app desktop, or “checklist” to try a selection. Studio compares two scripted voices. Use sample text only. Nothing here connects to your real models or files.'
  }}],
});
const { core } = service;
const {id:chat}=core.state().chats[0];
if(!resume) await core.action('renameChat',{chat,title:'Demo · Last ferry'});
const connection=resume ? core.state().connections[0].id :
  (await core.action('connect',{name:'Scripted demo',url:'https://demo.invalid/v1'})).connection;
const script = `{
  const key="bloom-a.model", ref=${JSON.stringify(connection + ':')};
  if (!localStorage.getItem(key)?.includes(ref)) localStorage.setItem(key,JSON.stringify(ref+${JSON.stringify(voices[0])}));
}`;
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  .replace('Bloom B</title>','Bloom B · Shared demo</title><script src="/demo.js"></script>');
const reads = new Set(['/bloom.js','/bloom.css','/icons.svg','/canvas','/vault-app','/try-bloom.html','/project-plan.html',
  ...'state thread events turn-bodies system portrait picture background artwork art wallpaper decoration canvas-library media versions card memories gallery plan-comments plan-documents'.split(' ').map(k=>'/api/'+k)]);
const writes = new Set(('generate stop compare inspect new select renameChat edit messageHistory restoreMessage branch branchThinking greeting searchTurns turnPage note deleteNote restoreNote probe refreshAll game canvasExpose canvasReview canvasIssue canvasResult canvasHide canvasUnhide canvasSaveVersions canvasRestoreSave canvasClearSave vaultSaveApp vaultSaveState vaultAppVersions vaultListWorldSaves').split(' ').map(k=>'/api/'+k));
const {server,describe}=lanServer(directory,(req,res)=>{
  let pathname;
  try { pathname=new URL(req.url,'https://demo.invalid').pathname; }
  catch { res.writeHead(400); return res.end(); }
  if (req.method==='GET' && (pathname==='/' || pathname==='/index.html' || pathname==='/demo.js')) {
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':pathname==='/demo.js'?'text/javascript':'text/html; charset=utf-8',
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"});
    return res.end(pathname==='/demo.js'?script:html);
  }
  if ((req.method==='GET' && (reads.has(pathname)||pathname.startsWith('/fonts/'))) ||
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
