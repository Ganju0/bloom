import { planDocuments } from './plan-documents.mjs';
import { encodeCardPng } from './cards.mjs';
import { lanServer } from './lan.mjs';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, freemem, totalmem, cpus, loadavg, uptime } from 'node:os';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { snapshot } from './openbloom.mjs';
import { createCore } from './core.mjs';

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
  directory = process.env.BLOOM_A_DATA || join(homedir(), '.bloom-a'),
  starters,
  fetcher,
  reports,
} = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const clients = new Set();
  let seq = 0;
  function changed(chat, event = 'change', patch) {
    const record = 'id: ' + ++seq + '\ndata: ' + JSON.stringify({ chat, event, patch }) + '\n\n';
    for (const res of clients) res.write(record);
  }
  const core = createCore(join(directory, 'bloom.db'), { starters, fetcher, changed });
  const documents = planDocuments(directory, changed, reports);
  async function handle(req, res) {
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const url = new URL(req.url, 'http://local');
      const path = url.pathname;
      if (req.method === 'POST' && path.startsWith('/api/')) {
        if (req.headers['x-bloom'] !== '1') return json({ error: 'Use the Bloom client.' }, 403);
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          if ((size += chunk.length) > 24 * 1024 * 1024)
            throw Error('Maximum upload size is 24 MB.');
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        if (path === '/api/plan-upload')
          return json(documents.save(url.searchParams.get('name'), body));
        if (path === '/api/plan-remove') {
          const { id, modified } = JSON.parse(body.toString());
          return json(documents.remove(id, modified));
        }
        return json(
          await core.action(
            path.slice(5),
            path === '/api/import' ? body : JSON.parse(body.toString()),
          ),
        );
      }
      if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
      const id = url.searchParams.get('id');
      if (path === '/api/plan-documents') return json(documents.list());
      if (path === '/api/plan-document') return json(documents.read(id));
      if (path === '/api/plan-comments') return json(core.planComments());
      if (path === '/api/state') return json(core.state());
      if (path === '/api/thread') return json(core.thread(id));
      if (path === '/api/system') return json(await systemInfo());
      if (path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
        res.write('retry: 1500\ndata: {"event":"sync"}\n\n');
        clients.add(res);
        const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000);
        res.on('close', () => {
          clients.delete(res);
          clearInterval(heartbeat);
        });
        return;
      }
      if (path === '/canvas') {
        const t = core.canvas(id);
        const html = t?.content.match(/```html\s*\n([\s\S]*?)```/i)?.[1];
        if (!html) return json({ error: 'No HTML in this reply' }, 404);
        const state = (t.state || 'null').replaceAll('<', '\\u003c');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
        });
        return res.end(
          `<!doctype html><script>window.bloom={state:${state},save(state){this.state=state;parent.postMessage({type:'bloom:save',state},'*')}}</script>` +
            html,
        );
      }
      if (path === '/api/versions') return json(core.versions(id));
      if (path === '/api/card.png') {
        const png = encodeCardPng(core.art(id), JSON.parse(core.exportCard(id)));
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(png);
      }
      if (path === '/api/card') return json(JSON.parse(core.exportCard(id)));
      if (path === '/api/wallpaper') {
        const scene = core.wallpaper(id);
        if (!scene) return json({ error: 'No live wallpaper.' }, 404);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        });
        return res.end(scene);
      }
      if (path === '/api/picture' || path === '/api/background') {
        const image =
          path === '/api/background'
            ? core.background(id, url.searchParams.get('view'))
            : core.picture(id);
        if (!image) return json({ error: 'Image unavailable.' }, 404);
        res.writeHead(200, { 'Content-Type': image.mime });
        return res.end(image.bytes);
      }
      if (path === '/api/art') {
        const art = core.art(id, url.searchParams.get('view'));
        if (!art) return json({ error: 'No artwork.' }, 404);
        res.writeHead(200, {
          'Content-Type': art[0] === 0xff ? 'image/jpeg' : 'image/png',
          'Cache-Control': 'private,max-age=86400',
        });
        return res.end(art);
      }
      const name = path === '/' ? 'index.html' : path.slice(1);
      const mime = {
        '.html': 'text/html; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.txt': 'text/plain',
      }[extname(name)];
      if (!mime || !/^[\w.-]+$/.test(name)) return json({ error: 'Not found' }, 404);
      const bytes = readFileSync(new URL('../public/' + name, import.meta.url));
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Security-Policy':
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      });
      res.end(bytes);
    } catch (e) {
      json(
        { error: e.code === 'ENOENT' ? 'Not found' : e.message },
        e.code === 'ENOENT' ? 404 : 400,
      );
    }
  }
  return {
    handle,
    core,
    close: async () => {
      for (const res of clients) res.end();
      await core.close();
    },
  };
}

export async function start({
  makeLan = lanServer,
  directory = process.env.BLOOM_A_DATA || join(homedir(), '.bloom-a'),
} = {}) {
  const port = Number(process.env.PORT || 3003);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const service = app({ directory });
  let server;
  const shutdown = async () => {
    if (server?.listening) server.close();
    await service.close();
    server?.closeAllConnections();
  };
  try {
    if (process.env.BLOOM_A_IMPORT_LOCAL === '1' && existsSync(snapshot)) {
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
    lan.describe(server.address().port);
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
