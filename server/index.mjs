import { artworkPalettes } from './artwork-palettes.mjs';
import { sakuraArtwork, wallpaperSource } from './starters.mjs';
import { canvasIssueBridge } from './canvas-issues.mjs';
import { viewerBridge } from './vault-chat.mjs';
import { safeMediaHeaders, sendMedia } from './media-response.mjs';
import { bundleUrls, canvasBridge, extractCanvasHtml, vaultSaveRevision } from './canvas.mjs';
import { deviceDiagnostics, devicePulse } from './device-diagnostics.mjs';
import { planDocuments } from './plan-documents.mjs';
import { fontLibrary } from './fonts.mjs';
import { encodeCardPng } from './cards.mjs';
import { lanServer } from './lan.mjs';
import { ownerAccess } from './owner-access.mjs';
import { nameStarterPersonas } from './personas.mjs';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, freemem, totalmem, cpus, loadavg, uptime } from 'node:os';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { snapshot } from './openbloom.mjs';
import { createCore } from './core.mjs';
import { publicBundles, sendSnapshot } from './delivery.mjs';
import { appCommandLimit, eventStream } from './events.mjs';
import { createAgents } from './agents.mjs';
import { createOvisBridge } from './ovis.mjs';
import { createLlamaSwapBridge } from './llamaswap.mjs';

export function systemInfo() {
  return new Promise((resolve) => {
    const info = {
      cpu: cpus()[0]?.model,
      load: loadavg()[0],
      free: freemem(),
      total: totalmem(),
      uptime: uptime(),
      gpu: [],
    };
    execFile(
      'nvidia-smi',
      [
        '--query-gpu=name,memory.used,memory.total,temperature.gpu,utilization.gpu',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 2500 },
      (err, output) => {
        if (!err)
          info.gpu = output
            .trim()
            .split('\n')
            .map((line) => line.split(', '));
        resolve(info);
      },
    );
  });
}

export function app({
  directory = process.env.BLOOM_B_DATA || join(homedir(), '.bloom-b'),
  requireOwner = false,
  starters = undefined,
  fetcher = undefined,
  reports = undefined,
  diagnostics = false,
  ovis = undefined, agentOptions = undefined,
  readSystem = systemInfo,
} = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Polling clients can share a running hardware probe. Always retry on the
  // next read after it settles, including if the host utility failed.
  let probe;
  const systemSnapshot = () => probe ??= Promise.resolve().then(readSystem).finally(() => { probe = undefined; });
  const events = eventStream();
  const palette = artworkPalettes();
  const bundle = publicBundles();
  const core = createCore(join(directory, 'bloom.db'), {
    starters,
    fetcher,
    changed: events.changed,
    onArtwork: bytes => { void palette(bytes); },
    sendAppCommand: events.sendAppCommand,
    directory,
  });
  const access = ownerAccess(join(directory, 'bloom.db'), requireOwner, Date.now, nameStarterPersonas);
  const devices = diagnostics ? deviceDiagnostics(typeof diagnostics === 'string' ? diagnostics : undefined) : null;
  const documents = planDocuments(directory, events.changed, reports);
  const fonts = fontLibrary(directory, events.changed);
  const ovisBridge = ovis || (process.env.BLOOM_OVIS==='1' ? createOvisBridge() : null);
  const agents = process.env.BLOOM_AGENTS==='0' ? null : createAgents(directory,agentOptions);
  const llamaSwap = createLlamaSwapBridge({
    getConnections: core.llamaSwapConnections,
    onModelReady: core.probeLlamaSwap,
    fetcher: fetcher || fetch,
    changed: events.changed,
  });
  async function handle(req, res) {
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      const url = new URL(req.url, 'http://local');
      const gate = access ? await access.check(req,res,url,json) : null;
      if (access && !gate) return;
      const path = gate?.path || url.pathname;
      if (req.method === 'GET' || req.method === 'HEAD') {
        const art = sakuraArtwork(path);
        if (art) {
          const scene = path === '/sakura.html';
          res.writeHead(200, {
            'Content-Type': scene ? 'text/html; charset=utf-8' : 'image/jpeg',
            'Cache-Control': 'public, max-age=3600',
            'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
          });
          return res.end(req.method === 'HEAD' ? undefined : art);
        }
      }
      const frameDirectory = prefix => gate?.assetPrefix?.(prefix) ?? prefix;
      const injectHead = (source, headSnippet) => {
        const html = typeof source === 'string' ? source : Buffer.from(source).toString('utf8');
        if (/<head\b[^>]*>/i.test(html)) {
          return html.replace(/<head\b[^>]*>/i, (m) => m + headSnippet);
        }
        if (/<html\b[^>]*>/i.test(html)) {
          return html.replace(/<html\b[^>]*>/i, (m) => m + '<head>' + headSnippet + '</head>');
        }
        if (/<!doctype\b[^>]*>/i.test(html)) {
          return html.replace(/<!doctype\b[^>]*>/i, (m) => m + headSnippet);
        }
        return '<!doctype html><html><head>' + headSnippet + '</head><body>' + html + '</body></html>';
      };
      const injectTail = (source, snippet) => /<\/body\s*>/i.test(source)
        ? source.replace(/<\/body\s*>/i, (m) => snippet + m)
        : source + snippet;
      // Only named values bound in this frame's markup are ever posted to it.
      // The frame validates its parent, identity, session and revision before
      // writing textContent. Scripts cannot reach Bloom's state directly.
      const decorationValuesScript = (room, scope, chatId) => {
        const boot = JSON.stringify({ room, scope, chat: scope === 'chat' ? chatId : '', session: randomUUID() }).replace(/</g, '\\u003c');
        return `<script data-bloom-values>(function(){
var boot=${boot};
var fallback=new WeakMap();
var NAME=/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
function collect(){
  var nodes=document.querySelectorAll('[data-bloom]');
  var names=Object.create(null);
  for(var i=0;i<nodes.length;i++){
    var name=nodes[i].getAttribute('data-bloom');
    if(name&&NAME.test(name))names[name]=true;
  }
  return {nodes:nodes,names:names};
}
function apply(data){
  if(!data||data.type!=='bloom:values')return;
  if(data.session!==boot.session||data.room!==boot.room||data.scope!==boot.scope||data.chat!==boot.chat)return;
  if(!Number.isInteger(data.revision)||data.revision<0)return;
  var values=data.values;
  if(!values||typeof values!=='object'||Array.isArray(values))return;
  var bound=collect();
  for(var j=0;j<bound.nodes.length;j++){
    var node=bound.nodes[j],name=node.getAttribute('data-bloom');
    var value=bound.names[name]&&Object.prototype.hasOwnProperty.call(values,name)?values[name]:null;
    if(typeof value==='string'||typeof value==='number'){
      if(!fallback.has(node))fallback.set(node,node.textContent);
      node.textContent=String(value);
    }else if(fallback.has(node)){
      // A persistent room frame must not carry a previous branch's value.
      node.textContent=fallback.get(node);
      fallback.delete(node);
    }
  }
}
window.addEventListener('message',function(event){
  if(event.source!==window.parent)return;
  apply(event.data);
});
function ready(){
  window.parent.postMessage({type:'bloom:values-ready',room:boot.room,scope:boot.scope,chat:boot.chat,session:boot.session},'*');
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);
else ready();
})();</script>`;
      };
      // CSP ignores query strings. Give each room its own media path instead of
      // opening the general Gallery endpoint to scripts in an opaque frame.
      const renderCanvas = (room, source, bridge = '', vaultAppId = '', customBundlePrefix = '') => {
        const host = String(req.headers?.host || '');
        const validHost = /^[a-zA-Z0-9.\[\]:-]+$/.test(host);
        const scheme = req.socket?.encrypted ? 'https://' : 'http://';
        const mediaPrefix = '/api/media/room/' + encodeURIComponent(room) + '/';
        let html = typeof source === 'string' ? source : Buffer.from(source).toString('utf8');
        const prefix = /^[\w-]+$/.test(room) && (html.includes(mediaPrefix) || html.includes('/api/media?id='))
          ? frameDirectory(mediaPrefix) : mediaPrefix;
        html = html.replaceAll(mediaPrefix,prefix).replace(/\/api\/media\?id=([a-zA-Z0-9_-]+)/g,
          (_, asset) => prefix + asset);
        const origin = validHost && /^[\w-]+$/.test(room) && html.includes(prefix)
          ? scheme + host + prefix + ' ' : '';
        let bundlePrefix = customBundlePrefix
          ? customBundlePrefix
          : vaultAppId && /^[\w-]+$/.test(vaultAppId)
            ? '/vault-app-asset/' + encodeURIComponent(vaultAppId) + '/'
            : '';
        if (bundlePrefix && html.includes(bundlePrefix)) {
          const scoped = frameDirectory(bundlePrefix);
          html = html.replaceAll(bundlePrefix,scoped);
          bundlePrefix = scoped;
        }
        const bundleOrigin = validHost && bundlePrefix && html.includes(bundlePrefix)
          ? scheme + host + bundlePrefix : '';
        const sources = origin + (bundleOrigin ? bundleOrigin + ' ' : '') + 'data: blob:';
        const scriptSrc = bundleOrigin ? `'unsafe-inline' ${bundleOrigin}` : "'unsafe-inline'";
        const styleSrc = bundleOrigin ? `'unsafe-inline' ${bundleOrigin}` : "'unsafe-inline'";
        const extraSrc = bundleOrigin ? `; font-src ${bundleOrigin} data: blob:; connect-src ${bundleOrigin}` : '';
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Origin-Agent-Cluster': '?1',
          'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src ${scriptSrc}; style-src ${styleSrc}; img-src ${sources}; media-src ${sources}${extraSrc}; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
        });
        return res.end(bridge + html);
      };
      const embedded = /^\/api\/media\/room\/([\w-]+)\/([\w-]+)$/.exec(path);
      if (embedded && (req.method === 'GET' || req.method === 'HEAD')) {
        const media = await core.openMedia(embedded[2],embedded[1]);
        if (!media) return json({error:'Media unavailable.'},404);
        return await sendMedia(req,res,media,{cache:false});
      }
      if (path.startsWith('/api/ovis/') && !ovisBridge) return json({error:'Ovis is retired.'},404);
      if (path.startsWith('/api/agents/')) {
        if (!agents) return json({error:'Agents disabled by the host.'},404);
        const {origin,host}=req.headers;
        if (req.headers['x-bloom']!=='1' || (origin && origin!=='https://'+host) ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))
          return json({error:'Use the Bloom client.'},403);
        if (req.method==='GET' && path==='/api/agents/sync') {
          const snapshot=await agents.sync(Object.fromEntries(url.searchParams),res);
          if (!res.destroyed) return json(snapshot);
          return;
        }
        if (req.method!=='POST') return json({error:'Method not allowed.'},405);
        const chunks=[];
        let size=0;
        for await (const chunk of req) {
          if ((size+=chunk.length)>512000) return json({error:'Prompt too long.'},413);
          chunks.push(chunk);
        }
        return json(await agents.action(path.slice('/api/agents/'.length),JSON.parse(Buffer.concat(chunks).toString())));
      }
      if (path === '/api/device-checks') {
        if (!devices) return json({error:'Device reports disabled.'},404);
        if (req.method === 'GET') {
          if (url.search === '?pulse') return devicePulse(res);
          if (url.search === '?ping') return json({ok:true});
          return json({host: devices.host()});
        }
        if (req.method !== 'POST') return json({error:'Method not allowed'},405);
        if (req.headers['x-bloom'] !== '1') return json({error:'Use the Bloom client.'},403);
        const parts = [];
        let size = 0;
        for await (const chunk of req) {
          if ((size += chunk.length) > 65536) return json({error:'Report too large.'},413);
          parts.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); }
        catch { return json({error:'Invalid report.'},400); }
        const result = devices.save(body);
        return result.retry ? json({error:'Try again shortly.'},429) : json(result);
      }
      if (req.method === 'POST' && path.startsWith('/api/')) {
        if (req.headers['x-bloom'] !== '1') return json({ error: 'Use the Bloom client.' }, 403);
        const chunks = [];
        let size = 0;
        const appCommand = path === '/api/app-command';
        // A new character can include three base64 encoded 8 MiB images; Files accepts up to 50 MB.
        const limit = path === '/api/file-upload' ? 50 : path === '/api/saveCard' ? 34 : 24;
        for await (const chunk of req) {
          size += chunk.length;
          if (appCommand && size > appCommandLimit) return json({ error: 'App response too large.' }, 413);
          if (size > limit * 1024 * 1024)
            throw Error('Maximum upload size is '+limit+' MB.');
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        if (appCommand) {
          let data;
          try { data = JSON.parse(body.toString()); }
          catch { return json({ error: 'Invalid app response.' }, 400); }
          return json(events.appCommand(data));
        }
        if (path.startsWith('/api/ovis/') && (await ovisBridge.handle(req, res, url, body)))
          return;
        if (path.startsWith('/api/llamaswap/') && (await llamaSwap.handle(req, res, url, body)))
          return;
        if (path === '/api/plan-upload')
          return json(documents.save(url.searchParams.get('name'), body));
        if (path === '/api/plan-remove') {
          const { id, modified } = JSON.parse(body.toString());
          return json(documents.remove(id, modified));
        }
        if (path === '/api/font-upload')
          return json(fonts.save(url.searchParams.get('name'), body));
        if (path === '/api/font-remove') {
          const { id } = JSON.parse(body.toString());
          return json(fonts.remove(id));
        }
        if (path === '/api/file-upload')
          return json(core.uploadFile(url.searchParams.get('name') || 'file', body));
        if (path === '/api/media-upload') {
          const room = url.searchParams.get('room');
          const name = url.searchParams.get('name') || 'upload.png';
          const mime = req.headers?.['content-type'] || '';
          return json(core.uploadMedia(room, name, body, mime));
        }
        const result = await core.action(
          path.slice(5),
          path === '/api/import' ? body : JSON.parse(body.toString()),
        );
        if (path === '/api/turnPage' || path === '/api/searchTurns') return await sendSnapshot(req,res,result);
        return json(result);
      }
      // Give the entry a real directory URL. Relative imports, CSS and
      // WebAssembly fetches then work without rewriting compiled code.
      const web = /^\/web-app\/([\w-]+)\/([1-9]\d*)\/(.+)$/.exec(path);
      if (web && web[3] !== 'index.html' && (req.method === 'GET' || req.method === 'HEAD')) {
        const digest = core.webAssetDigest(web[1],Number(web[2]));
        if (!digest) return json({error:'Web App asset unavailable.'},404);
        return await core.builds.serve(req,res,digest,web[3]);
      }
      if (path === '/api/media' && (req.method === 'GET' || req.method === 'HEAD')) {
        const thumb = url.searchParams.get('thumb') === '1' || url.searchParams.get('thumb') === 'true';
        if (thumb) {
          const found = core.readMedia(url.searchParams.get('id'), { thumb: true });
          if (!found) return json({ error: 'Media unavailable.' }, 404);
          const { asset, bytes, isThumb } = found;
          res.writeHead(200, {
            ...safeMediaHeaders(asset.mime),
            'Content-Length': String(bytes.length),
            'Cache-Control': access ? 'no-store' : 'private,max-age=86400',
            'X-Bloom-Thumb': isThumb ? '1' : '0',
          });
          return req.method === 'HEAD' ? res.end() : res.end(bytes);
        }
        const media = await core.openMedia(url.searchParams.get('id'));
        if (!media) return json({ error: 'Media unavailable.' }, 404);
        return await sendMedia(req, res, media, {cache:!access});
      }
      if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
      const id = url.searchParams.get('id');
      if (path === '/api/file-raw') {
        const file = core.readRawFile(url.searchParams.get('name') || '');
        const download = url.searchParams.get('download') === '1';
        const inlineOk = !download && /^image\/(png|jpeg|webp|gif|avif)$/.test(file.mime);
        const safeFallback = file.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        res.writeHead(200, {
          'Content-Type': inlineOk ? file.mime : 'application/octet-stream',
          'Content-Length': String(file.bytes.length),
          'Content-Disposition': `${inlineOk ? 'inline' : 'attachment'}; filename="${safeFallback}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        });
        return res.end(file.bytes);
      }
      if (path === '/api/webApps') return json({apps:await core.builds.list()});
      if (path === '/api/plan-documents') return json(documents.list());
      if (path === '/api/plan-document') return json(documents.read(id));
      if (path === '/api/plan-comments') return json(core.planComments());
      if (path === '/api/memories') return json(core.memories(id, url.searchParams.get('q') || ''));
      if (path === '/api/comfy-status') return json(await core.comfyStatus());
      if (path === '/api/comfy-workflow') return json(await core.comfyWorkflow(id));
      if (path === '/api/horde-status') return json(await core.hordeStatus());
      if (path === '/api/horde-models') return json(await core.hordeModels(Object.fromEntries(url.searchParams)));
      if (path === '/api/horde-styles') return json(await core.hordeStyles(Object.fromEntries(url.searchParams)));
      if (path === '/api/gallery') return json(core.gallery(Object.fromEntries(url.searchParams)));
      if (path === '/api/state') return await sendSnapshot(req,res,{ ...core.state(), fonts: fonts.list() });
      if (path === '/api/font') {
        const font = fonts.read(id);
        if (!font) return json({ error: 'Font unavailable.' }, 404);
        res.writeHead(200, {
          'Content-Type': font.mime,
          'Cache-Control': access ? 'no-store' : 'private,max-age=86400',
        });
        return res.end(font.bytes);
      }
      if (path === '/api/thread') return await sendSnapshot(req,res,core.thread(id, {
        leaf: url.searchParams.get('leaf') || undefined,
        compact: url.searchParams.get('compact') === '1',
        pageSize: url.searchParams.get('pageSize') || undefined,
      }));
      if (path === '/api/turn-bodies') {
        const chatId = url.searchParams.get('chat') || id;
        if (!chatId) return json({ error: 'Missing chat parameter.' }, 400);
        const idsParam = url.searchParams.get('ids');
        const ids = idsParam ? idsParam.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
        const out = core.turnBodies(chatId, {
          leaf: url.searchParams.get('leaf') || undefined,
          ids,
          before: url.searchParams.get('before') || undefined,
          limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
        });
        if (!out) return json({ error: 'Chat not found.' }, 404);
        if (out.error) return json({ error: out.error }, out.status || 400);
        return await sendSnapshot(req,res,out);
      }
      if (path === '/api/system') return json(await systemSnapshot());
      if (path.startsWith('/api/ovis/') && (await ovisBridge.handle(req, res, url, null))) return;
      if (path.startsWith('/api/llamaswap/') && (await llamaSwap.handle(req, res, url, null)))
        return;
      if (path === '/api/events')
        return events.subscribe(req.headers?.['last-event-id'] ?? url.searchParams.get('since'), res,
          url.searchParams.get('append') === '1', url.searchParams.get('client'));
      if (path === '/canvas') {
        const t = core.canvas(id, url.searchParams.get('leaf') || undefined);
        const html = extractCanvasHtml(t?.content);
        if (!html) return json({ error: 'No HTML in this reply' }, 404);
        return renderCanvas(t.room,html,canvasBridge(t.state,t.lastResult,t.exposed)+canvasIssueBridge);
      }
      if (path === '/vault-app' || web) {
        const roomParam = (url.searchParams.get('room') || '').trim();
        if (!roomParam) return json({ error: 'Saved app not found.' }, 404);
        const app = core.vaultApp(id, roomParam, url.searchParams.get('chat') || '', url.searchParams.get('leaf') || '');
        if (!app || !!app.build !== !!web || (web && (web[1] !== id || web[2] !== String(app.version))) ||
            (url.searchParams.has('v') && url.searchParams.get('v') !== String(app.version)))
          return json({ error: 'Saved app not found.' }, 404);
        const bridge = url.searchParams.get('viewer') === '1' ? viewerBridge(app.version) : '';
        const reloadToken = url.searchParams.get('r') || '0';
        const revPayload = JSON.stringify({
          type: 'bloom:vault-loaded',
          appId: app.id,
          saveRevision: vaultSaveRevision(app,url.searchParams.get('chat'),url.searchParams.get('leaf')),
          worldSaveId: app.world_save_id,
          worldSaveRevision: app.world_save_revision,
          reloadKey: reloadToken,
        }).replace(/</g, '\\u003c');
        const revBridge = `<script>parent.postMessage(${revPayload},'*')</script>`;
        const sdk = canvasBridge(app.state, null, app.exposed) + canvasIssueBridge + revBridge + bridge;
        if (!web) return renderCanvas(app.room,app.html,sdk,app.id);
        const host = String(req.headers.host || '');
        if (!/^[a-zA-Z0-9.\[\]:-]+$/.test(host)) return json({error:'Invalid host.'},400);
        const base = '/web-app/' + web[1] + '/' + web[2] + '/';
        const directory = frameDirectory(base);
        const assets = (req.socket?.encrypted ? 'https://' : 'http://') + host + directory;
        let source;
        try { source = await core.builds.entry(app.build.digest); }
        catch { return json({error:'Build missing. Update from folder or restore a version.'},404); }
        // The host remains off limits. Only this installed build gains local
        // fetch, WebAssembly compilation and user-initiated mouse capture.
        res.writeHead(200, {
          'Content-Type':'text/html; charset=utf-8',
          'Referrer-Policy':'no-referrer',
          'Content-Security-Policy':[
            "sandbox allow-scripts allow-pointer-lock", "default-src 'none'",
            `script-src 'unsafe-inline' 'wasm-unsafe-eval' ${assets}`,
            `style-src 'unsafe-inline' ${assets}`, `connect-src ${assets} blob: data:`,
            ...['img','media','font'].map(kind=>`${kind}-src ${assets} data: blob:`),
            "worker-src 'none'", "form-action 'none'", access ? 'base-uri ' + assets : "base-uri 'none'", "frame-ancestors 'self'",
          ].join('; '),
        });
        // Initialize the private interaction port before any application script.
        return res.end((access ? '<base href="' + directory + '">' : '') + sdk + source);
      }
      if (path === '/vault-app-asset' || path.startsWith('/vault-app-asset/')) {
        let assetAppId = id;
        let assetPath = url.searchParams.get('path') || '';
        if (path.startsWith('/vault-app-asset/')) {
          const rest = path.slice('/vault-app-asset/'.length);
          const slash = rest.indexOf('/');
          if (slash <= 0) return json({ error: 'App asset not found.' }, 404);
          try {
            assetAppId = decodeURIComponent(rest.slice(0, slash));
            assetPath = rest.slice(slash + 1).split('/').map(decodeURIComponent).join('/');
          } catch {
            return json({ error: 'App asset not found.' }, 404);
          }
        }
        const file = core.vaultAppFile(assetAppId, assetPath);
        if (!file) return json({ error: 'App asset not found.' }, 404);
        res.writeHead(200, {
          'content-type': file.mime,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
        });
        res.end(file.content);
        return;
      }
      if (path === '/vault-edit-preview' || path.startsWith('/vault-edit-asset/')) {
        const asset = path.startsWith('/vault-edit-asset/');
        const [appId,room,v,editId,...parts]=asset ? path.slice('/vault-edit-asset/'.length).split('/')
          : [id,url.searchParams.get('room'),url.searchParams.get('v'),url.searchParams.get('edit')];
        const preview=core.vaultEditPreview({appId,room,version:Number(v),editId});
        if (!preview) return json({ error:'Edit preview unavailable.' },404);
        if (asset) {
          let file;
          try { file=preview.files.get(parts.map(decodeURIComponent).join('/')); } catch {}
          if (!file) return json({error:'Preview file unavailable.'},404);
          res.writeHead(200,{'Content-Type':file.mime,'Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
          return res.end(file.content);
        }
        // The viewer has no listening host here. Preview clicks cannot send
        // messages, change real saves, request tools or share app selections.
        const prefix='/vault-edit-asset/'+[appId,room,v,editId].join('/')+'/';
        const ready=`<script>addEventListener('load',()=>setTimeout(()=>parent.postMessage({type:'bloom:preview-ready'},'*'),260),{once:true})</script>`;
        return renderCanvas(preview.room,bundleUrls(preview.html,preview.files.keys(),prefix),
          canvasBridge(null,null,null)+canvasIssueBridge+viewerBridge(0)+ready,'',prefix);
      }
      if (path === '/pi-canvas') {
        const preview = core.piCanvasPreview(id, Number(url.searchParams.get('revision')));
        if (!preview) return json({ error: 'Canvas unavailable.' }, 404);
        const report = `<script>
          const report = message => parent.postMessage({type:'bloom:pi-error',message:String(message).slice(0,320)},'*');
          addEventListener('error', e => report(e.message || 'Script failed'), {once:true});
          addEventListener('unhandledrejection', e => report(e.reason?.message || 'Promise rejected'), {once:true});
        </script>`;
        return renderCanvas('', preview.html, canvasBridge(null, preview.lastResult) + report);
      }
      if (path === '/pi-proposal-preview') {
        const preview = core.piProposalPreview(id);
        if (!preview) return json({ error: 'Proposal preview unavailable.' }, 404);
        const propAssetPrefix =
          preview.hasAssets && id && /^[\w-]+$/.test(id)
            ? '/pi-proposal-asset/' + encodeURIComponent(id) + '/'
            : '';
        return renderCanvas(preview.room, preview.html, canvasBridge(preview.state, null, null)+viewerBridge(0), '', propAssetPrefix);
      }
      if (path.startsWith('/pi-proposal-asset/')) {
        const rest = path.slice('/pi-proposal-asset/'.length);
        const slash = rest.indexOf('/');
        if (slash <= 0) return json({ error: 'Proposal asset not found.' }, 404);
        let propId = '';
        let assetPath = '';
        try {
          propId = decodeURIComponent(rest.slice(0, slash));
          assetPath = rest.slice(slash + 1).split('/').map(decodeURIComponent).join('/');
        } catch {
          return json({ error: 'Proposal asset not found.' }, 404);
        }
        const file = core.piProposalAsset(propId, assetPath);
        if (!file) return json({ error: 'Proposal asset not found.' }, 404);
        res.writeHead(200, {
          'content-type': file.mime,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
        });
        res.end(file.content);
        return;
      }
      if (path === '/api/canvas-library') {
        return json(core.canvasLibrary(url.searchParams.get('room') || '', url.searchParams.get('chat') || ''));
      }
      if (path === '/api/canvas-download' || path === '/api/vault-download') {
        const file = path === '/api/canvas-download' ? core.canvasDownload(id) : core.vaultDownload(id);
        if (!file) return json({ error: 'App download unavailable.' }, 404);
        res.writeHead(200, {
          'Content-Type': file.filename.endsWith('.bloom.json') ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
          'Content-Disposition': `attachment; filename="${file.filename}"`,
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(file.html);
      }
      if (path === '/api/versions') return json(core.versions(id));
      if (path === '/api/card.charx') {
        const bytes = core.exportCharx(id);
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment' });
        return res.end(bytes);
      }
      if (path === '/api/card.png') {
        const png = encodeCardPng(core.art(id), JSON.parse(core.exportCard(id)));
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(png);
      }
      if (path === '/api/card') return json(JSON.parse(core.exportCard(id)));
      if (path === '/api/desktop-history') {
        return json(core.desktopHistory(id, url.searchParams.get('chat') || '', Number(url.searchParams.get('limit'))));
      }
      if (path === '/api/decoration') {
        const scope = url.searchParams.get('scope') || 'chat';
        const chatId = url.searchParams.get('chat') || '';
        const deco = core.decoration(id, scope, chatId);
        if (!deco) return json({ error: 'No desktop decoration.' }, 404);
        const transparentHead =
          '<meta name="color-scheme" content="dark"><style>:root,html,body{color-scheme:dark!important;background:transparent!important;background-color:transparent!important;overflow:hidden!important;pointer-events:none!important;margin:0;width:100%;height:100%;}</style>';
        return renderCanvas(id, injectTail(injectHead(deco.html, transparentHead), decorationValuesScript(id, scope, chatId)));
      }
      if (path === '/api/wallpaper') {
        const scope = url.searchParams.get('scope') || 'room';
        const chatId = url.searchParams.get('chat') || '';
        const scene = core.wallpaper(id, url.searchParams.get('view'), scope, chatId);
        if (!scene) return json({ error: 'No live wallpaper.' }, 404);
        const wallHead =
          '<meta name="color-scheme" content="dark"><style>:root,html,body{color-scheme:dark;margin:0;width:100%;height:100%;overflow:hidden;}</style>';
        return renderCanvas(id, injectHead(wallpaperSource(scene), wallHead));
      }
      if (['/api/picture', '/api/background', '/api/portrait'].includes(path)) {
        const scope = url.searchParams.get('scope') || 'room';
        const chatId = url.searchParams.get('chat') || '';
        const image =
          path === '/api/background'
            ? core.background(id, url.searchParams.get('view'), scope, chatId)
            : path === '/api/portrait' ? core.portrait(id) : core.picture(id);
        if (!image) return json({ error: 'Image unavailable.' }, 404);
        if (path === '/api/background' && url.searchParams.get('palette') === '1') return json(await palette(image.bytes));
        res.writeHead(200, { 'Content-Type': image.mime });
        return res.end(image.bytes);
      }
      if (path === '/api/group-member-art') {
        const art = core.groupMemberArt(id);
        if (!art) return json({ error: 'No artwork.' }, 404);
        res.writeHead(200, {
          'Content-Type': art[0] === 0xff ? 'image/jpeg' : art[0] === 0x52 ? 'image/webp' : 'image/png',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': access ? 'no-store' : 'private,max-age=86400',
        });
        return res.end(art);
      }
      if (path === '/api/art') {
        const art = core.art(id, url.searchParams.get('view'));
        if (!art) return json({ error: 'No artwork.' }, 404);
        if (url.searchParams.get('palette') === '1') return json(await palette(art));
        res.writeHead(200, {
          'Content-Type': art[0] === 0xff ? 'image/jpeg' : art[0] === 0x52 ? 'image/webp' : 'image/png',
          'Cache-Control': access ? 'no-store' : 'private,max-age=86400',
        });
        return res.end(art);
      }
      if (path === '/api/version-art') {
        const room = url.searchParams.get('room') || '';
        const version = Number(url.searchParams.get('version'));
        const slot = url.searchParams.get('slot') || '';
        const image = core.versionArt(room, version, slot);
        if (!image) return json({ error: 'Version artwork unavailable.' }, 404);
        res.writeHead(200, {
          ...safeMediaHeaders(image.mime),
          'Content-Length': String(image.bytes.length),
          'Cache-Control': access ? 'no-store' : 'private,max-age=86400',
        });
        return res.end(image.bytes);
      }
      if (path.startsWith('/fonts/')) {
        const file = path.slice(7);
        if (!/^[\w-]+\.woff2$/.test(file)) return json({ error: 'Not found' }, 404);
        const bytes = readFileSync(new URL('../public/fonts/' + file, import.meta.url));
        res.writeHead(200, {
          'Content-Type': 'font/woff2',
          'Cache-Control': 'public,max-age=86400',
        });
        return res.end(bytes);
      }
      const name = path === '/' ? 'index.html' : path.slice(1);
      const mime = {
        '.html': 'text/html; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.jpg': 'image/jpeg',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.txt': 'text/plain',
      }[extname(name)];
      if (!mime || !/^[\w.-]+$/.test(name)) return json({ error: 'Not found' }, 404);
      const headers = {
        'Content-Type': mime,
        'Content-Security-Policy':
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      };
      if (name === 'bloom.js' || name === 'bloom.css') return await bundle(name,req,res,headers);
      let bytes = readFileSync(new URL('../public/' + name, import.meta.url));
      if (gate?.screen && name === 'index.html') {
        bytes = Buffer.from(injectHead(bytes,'<meta name="bloom-access" content="'+gate.screen+'">'));
      }
      if (ovisBridge && name === 'index.html') {
        bytes = Buffer.from(injectHead(bytes,'<meta name="bloom-legacy-ovis" content="enabled">'));
      }
      if (devices && name === 'index.html') {
        bytes = Buffer.from(bytes.toString('utf8').replace('<head>', '<head><meta name="bloom-diagnostics" content="enabled">'));
      }
      res.writeHead(200, headers);
      res.end(bytes);
    } catch (e) {
      json(
        { error: e.code === 'ENOENT' ? 'Not found' : e.message },
        e.code === 'ENOENT' ? 404 : (e.code === 'AGENT_CONFLICT' || e.code === 'FILE_CONFLICT' || e.code === 'WORLD_SAVE_CONFLICT') ? 409 : 400,
      );
    }
  }
  return {
    handle,
    core,
    access,
    close: async () => {
      access?.close();
      agents?.close();
      llamaSwap.close();
      events.close();
      await core.close();
    },
  };
}

export async function start({
  makeLan = lanServer,
  requireOwner = process.env.NODE_ENV !== 'development',
  directory = process.env.BLOOM_B_DATA || join(homedir(), '.bloom-b'),
} = {}) {
  const port = Number(process.env.PORT || 3004);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const historyFile=new URL('../data/agent-history',import.meta.url);
  const history=process.env.BLOOM_AGENT_HISTORY??(existsSync(historyFile)?readFileSync(historyFile,'utf8').trim():'project');
  const service = app({ directory, requireOwner, diagnostics: process.env.BLOOM_DIAGNOSTICS === '1',agentOptions:{history} });
  let server;
  let bootRefreshTimer;
  let catalogTimer;
  const shutdown = async () => {
    clearTimeout(bootRefreshTimer);
    clearInterval(catalogTimer);
    if (server?.listening) server.close();
    await service.close();
    server?.closeAllConnections();
  };
  try {
    if (process.env.BLOOM_B_IMPORT_LOCAL === '1' && existsSync(snapshot)) {
      const count = service.core.importProfiles(JSON.parse(readFileSync(snapshot, 'utf8')));
      if (count) console.log('Added ' + count + ' OpenBloom characters.');
    }
    const lan = makeLan(directory, service.handle);
    server = lan.server;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const autoSync = () => void service.core.action('refreshAll', { minAgeMs: 25000 }).catch(() => {});
    bootRefreshTimer = setTimeout(autoSync, 1500);
    bootRefreshTimer.unref();
    catalogTimer = setInterval(autoSync, 30000);
    catalogTimer.unref();
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing LAN listener address.');
    lan.describe(address.port, !!service.access);
    if (service.access && !service.access.hasOwner())
      console.log('Set up Bloom now on a trusted network. The first person to create an account becomes the owner.');
    if (history==='all' && process.env.BLOOM_AGENTS!=='0') console.log('Agents • Saved history across folders is visible to connected devices.');
    if (process.env.BLOOM_DIAGNOSTICS === '1') console.log('Device reports enabled. Open Recents or Apps → System tools → Diagnostics.');
    for (const name of ['SIGTERM', 'SIGINT']) process.once(name, shutdown);
  } catch (e) {
    await shutdown();
    throw e;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  start().catch((e) => {
    console.error('Could not start Bloom: ' + e.message);
    process.exitCode = 1;
  });
}
