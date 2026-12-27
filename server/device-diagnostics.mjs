// Development-only. The browser can send measurements, never commands or arbitrary files.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRuns = fileURLToPath(new URL('../data/diagnostic-runs/', import.meta.url));
const surfaces = ['chat','agents','ovis','rooms','media','chats','models','system','files','notes','themes','settings','pi',
  'llamaswap','plan','lorebooks','canvas','diagnostics','app','shell'];
const signals = ['input','scroll','frameGap','error','online','offline','visible','hidden','focus',
  'request','response','failed','connected','disconnected','checkpoint','replyFrame','restored','transcript','fallback','resize','switch','keyboard'];
const categories = ['general','typing','layout','history','stream','scroll','keyboard','reconnect'];
const hostChecks = ['build','types','unit','matrix','reconnect','live','comfy'];
const outcomes = ['passed','failed','blocked'];

function requireValue(ok) {
  if (!ok) throw Error('Invalid diagnostic report.');
}

function number(value, max = 1e8) {
  requireValue(Number.isFinite(value) && value >= 0 && value <= max);
  return Math.round(value * 10) / 10;
}

function pick(value, choices) {
  requireValue(choices.includes(value));
  return value;
}

function metrics(row, names) {
  requireValue(row && typeof row === 'object' && !Array.isArray(row));
  return Object.fromEntries(names.filter(k => row[k] != null).map(k => [k, number(row[k])]));
}

export function deviceReport(data) {
  requireValue(data?.version === 1 && Array.isArray(data.events) && data.events.length <= 1024);
  const events = data.events.map(row => {
    requireValue(Array.isArray(row) && row.length === 4);
    return [number(row[0],60000), pick(row[1],signals), pick(row[2],surfaces), number(row[3])];
  });
  const checks = metrics(data.checks, ['rttMs','firstByteMs','deliveryMs','chunks','glassFps','solidFps','glassP95',
    'solidP95','overflow','clipped','reachable','barHeight','bottomGap','memoryMB','sampleWidth','sampleHeight',
    'inputDispatchP95','inputDispatchMax','longTasks','longestTaskMs',
    'safeBottom','viewportHeight','viewportTop','keyboardHeight','keyboardOverlap','typingP95','typingCount','keyboardScroll','frameP95']);
  requireValue(events.length || Object.keys(checks).length);
  return {
    version: 1,
    engine: pick(data.engine, ['Firefox','Chrome','Edge','Safari','Other']),
    width: number(data.width, 50000), height: number(data.height, 50000),
    pixelRatio: number(data.pixelRatio, 64),
    issue: pick(data.issue, categories),
    keyboard: pick(data.keyboard, ['untested','ok','problem']),
    checks, events,
  };
}

export function deviceDiagnostics(folder = defaultRuns) {
  let lastSave = 0;
  // Allow both devices to finish together, then replenish one write per second.
  let budget = 6, updated = Date.now();
  return {
    host() {
      try {
        const host = JSON.parse(readFileSync(join(folder, 'latest.json'), 'utf8'));
        return {
          finishedAt: new Date(host.finishedAt).toISOString(),
          results: host.results.slice(0,24).map(row => ({
            check: pick(row.check,hostChecks),
            status: pick(row.status,outcomes),
            ...metrics(row,['durationMs','passed','failed','blocked']),
          })),
        };
      } catch { return null; }
    },
    save(data) {
      const report = deviceReport(data);
      const now = Date.now();
      const dir = join(folder,'devices');
      const auto = data.autosave;
      let id;
      if (auto !== undefined) {
        requireValue(typeof auto?.key === 'string' && /^[a-f0-9]{32}$/.test(auto.key) &&
          Number.isSafeInteger(auto.revision) && auto.revision > 0);
        // The receipt cannot be used as the write key. Never persist the key itself.
        id = createHash('sha256').update(auto.key).digest('hex');
        try {
          const previous = JSON.parse(readFileSync(join(dir,id+'.json'),'utf8'));
          if (previous.revision >= auto.revision) return {id};
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
        budget = Math.min(6, budget + Math.max(0,now-updated)/1000);
        updated = now;
        if (budget < 1) return {retry:true};
        budget--;
      } else {
        if (now - lastSave < 1000) throw Error('Wait a second before saving another report.');
        id = randomUUID();
        lastSave = now;
      }
      mkdirSync(dir,{recursive:true,mode:0o700});
      const tmp = join(dir,randomUUID()+'.tmp');
      try {
        writeFileSync(tmp, JSON.stringify({
          ...report, revision:auto?.revision, savedAt:new Date(now).toISOString(),
        })+'\n', {mode:0o600,flag:'wx'});
        renameSync(tmp,join(dir,id+'.json'));
      } finally { rmSync(tmp,{force:true}); }
      return {id};
    },
  };
}

// Three small writes at known intervals reveal proxies that buffer a whole response.
// Never start a model or add data to the real event stream.
export function devicePulse(res) {
  res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
  res.flushHeaders?.();
  res.write('data: 1\n\n');
  const middle = setTimeout(() => res.write('data: 2\n\n'), 200);
  const end = setTimeout(() => res.end('data: 3\n\n'), 400);
  res.once('close', () => { clearTimeout(middle); clearTimeout(end); });
}
