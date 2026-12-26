import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { fetchAgyUsage, fetchCodexUsage } from './usage.mjs';

export class OvisError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'OvisError';
    this.status = status;
    this.code = code;
  }
}

function parseEnvFile(text) {
  const vars = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    )
      value = value.slice(1, -1);
    vars[key] = value;
  }
  return vars;
}

function readEnvLayers(dir) {
  const vars = {};
  for (const name of ['env', '.env']) {
    const file = join(dir, name);
    if (existsSync(file)) Object.assign(vars, parseEnvFile(readFileSync(file, 'utf8')));
  }
  return vars;
}

export function ovisSettings() {
  const home = process.env.HOME || homedir();
  const xdg = process.env.XDG_CONFIG_HOME || join(home, '.config');
  const configDirs = [
    process.env.OVIS_CONFIG_DIR,
    process.env.HERDR_PLUGIN_CONFIG_DIR,
    join(xdg, 'herdr/plugins/config/devswha.ovis'),
    join(home, '.config/herdr/plugins/config/devswha.ovis'),
    join(home, '.config-herdr-top/herdr/plugins/config/devswha.ovis'),
  ].filter(Boolean);
  let vars = {};
  if (process.env.OVIS_ENV_FILE && existsSync(process.env.OVIS_ENV_FILE))
    vars = parseEnvFile(readFileSync(process.env.OVIS_ENV_FILE, 'utf8'));
  else {
    for (const dir of configDirs) {
      if (!existsSync(dir)) continue;
      vars = readEnvLayers(dir);
      break;
    }
  }
  const url = (process.env.OVIS_URL || `http://127.0.0.1:${vars.PORT || 7317}`).replace(/\/+$/, '');
  const token = process.env.OVIS_TOKEN || vars.OVIS_TOKEN || '';
  const sockets = [
    process.env.HERDR_SOCKET,
    process.env.HERDR_SOCKET_PATH,
    vars.HERDR_SOCKET,
    join(xdg, 'herdr/herdr.sock'),
    join(home, '.config-herdr-top/herdr/herdr.sock'),
    join(home, '.config/herdr/herdr.sock'),
  ].filter(Boolean);
  const herdrSocket = sockets.find((path) => existsSync(path)) || sockets[0] || '';
  return { url, token, herdrSocket };
}

let herdrSeq = 0;

export function herdrCall(method, params, socketPath, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    if (!socketPath)
      return reject(
        Object.assign(new Error('No herdr socket found. Start Herdr or set HERDR_SOCKET.'), {
          code: 'herdr_unavailable',
        }),
      );
    const id = `bloom-ovis-${Date.now().toString(36)}-${++herdrSeq}`;
    const socket = net.connect(socketPath);
    let settled = false;
    let buffer = '';
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(
      () =>
        finish(
          Object.assign(new Error(`herdr ${method} timed out after ${timeoutMs}ms`), {
            code: 'timeout',
          }),
        ),
      timeoutMs,
    );
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(JSON.stringify({ id, method, params }) + '\n');
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (;;) {
        const end = buffer.indexOf('\n');
        if (end < 0) return;
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        let frame;
        try {
          frame = JSON.parse(line);
        } catch {
          finish(Object.assign(new Error('herdr sent an invalid reply.'), { code: 'bad_frame' }));
          return;
        }
        if (frame?.id !== id && !(frame?.error && (frame.id === '' || frame.id === undefined))) continue;
        if (frame?.error) {
          finish(
            Object.assign(new Error(String(frame.error.message || 'herdr error')), {
              code: String(frame.error.code || 'herdr_error'),
            }),
          );
          return;
        }
        finish(null, frame?.result);
        return;
      }
    });
    socket.on('error', (error) => {
      finish(
        Object.assign(
          new Error(`Cannot reach herdr (${(error && 'code' in error && error.code) || 'connection failed'}).`),
          { code: 'connect_failed' },
        ),
      );
    });
    socket.on('close', () => {
      finish(
        Object.assign(new Error(`herdr closed the connection before answering ${method}.`), {
          code: 'closed',
        }),
      );
    });
  });
}

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function herdrStatus(code) {
  if (['agent_blocked', 'agent_not_found', 'agent_not_ready', 'invalid_request'].includes(code))
    return 409;
  if (code === 'connect_failed' || code === 'closed' || code === 'socket_error') return 502;
  if (code === 'timeout') return 504;
  return 502;
}

// Pane numbers can be reused after a Herdr restart. Give the browser an
// opaque continuity marker, never a raw agent session path or identifier.
function codexScope(snapshot, pane) {
  const lifetime = snapshot.herdr_lifetime || snapshot.finish_epoch;
  if (!lifetime || !pane.terminal_id || (pane.agent && pane.agent !== 'codex')) return null;
  const session = pane.agent_session;
  if (session?.agent && session.agent !== 'codex') return null;
  return createHash('sha256').update(JSON.stringify([
    lifetime, pane.terminal_id, session?.kind, session?.value,
  ])).digest('hex');
}

export function createOvisBridge(options = {}) {
  const doFetch = options.fetch || ((input, init) => fetch(input, init));
  const callHerdr = options.herdrCall || herdrCall;
  const settings = options.settings || ovisSettings;
  const readAgyUsage = options.agyUsage || fetchAgyUsage;
  const readCodexUsage = options.codexUsage || fetchCodexUsage;
  function cachedUsage(read) {
    let cache = null;
    let inflight = null;
    return async (force = false) => {
      if (!force && cache && Date.now() - cache.at < 120000) return cache.value;
      if (!inflight) {
        // A failed refresh must not resurrect a stale percentage on the next tab change.
        cache = null;
        inflight = Promise.resolve().then(() => read())
          .then((value) => {
            if (value?.available) cache = { at: Date.now(), value };
            return value;
          })
          .finally(() => {
            inflight = null;
          });
      }
      return await inflight;
    };
  }
  const agyUsage = cachedUsage(readAgyUsage);
  const codexUsage = cachedUsage(readCodexUsage);

  async function request(path, init = {}, allow304 = false) {
    const { url, token } = settings();
    if (!token)
      throw new OvisError(
        503,
        'ovis_not_configured',
        'No Ovis token found. Start the Ovis herdr plugin or set OVIS_TOKEN.',
      );
    const timeout = init.timeoutMs || 20000;
    let response;
    try {
      response = await doFetch(url + path, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      const reason = error?.cause?.code || error?.code || 'connection failed';
      throw new OvisError(502, 'ovis_unavailable', `Cannot reach Ovis (${reason}).`);
    }
    if (allow304 && response.status === 304) return response;
    if (!response.ok) {
      let code = 'ovis_error';
      let message = `Ovis answered ${response.status}`;
      try {
        const body = await response.json();
        if (body?.error?.code) code = String(body.error.code);
        if (body?.error?.message) message = String(body.error.message);
      } catch {}
      throw new OvisError(response.status, code, message);
    }
    return response;
  }

  async function getJson(path, headers) {
    const response = await request(path, headers ? { headers } : {});
    return await response.json();
  }

  async function postJson(path, body) {
    const response = await request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  function machinePath(machineId, path) {
    const id = String(machineId || 'local').trim() || 'local';
    return id === 'local' ? `/api/${path}` : `/api/machines/${encodeURIComponent(id)}/${path}`;
  }

  async function session(machineId) {
    const body = await getJson(machinePath(machineId, 'session'));
    const snapshot = body?.snapshot || {};
    return {
      workspaces: (snapshot.workspaces || []).map((workspace) => ({
        id: workspace.workspace_id,
        label: workspace.label ?? workspace.workspace_id,
        number: workspace.number ?? 0,
        focused: !!workspace.focused,
        activeTab: workspace.active_tab_id ?? null,
        agentStatus: workspace.agent_status ?? 'unknown',
        paneCount: workspace.pane_count ?? 0,
        tabCount: workspace.tab_count ?? 0,
      })),
      tabs: (snapshot.tabs || []).map((tab) => ({
        id: tab.tab_id,
        workspaceId: tab.workspace_id,
        label: tab.label ?? tab.tab_id,
        number: tab.number ?? 0,
        agentStatus: tab.agent_status ?? 'unknown',
      })),
      panes: (snapshot.panes || []).map((pane) => ({
        id: pane.pane_id,
        codexScope: codexScope(snapshot, pane),
        workspaceId: pane.workspace_id,
        tabId: pane.tab_id,
        agent: pane.agent ?? null,
        status: pane.agent_status ?? 'unknown',
        cwd: pane.foreground_cwd || pane.cwd || '',
        title: pane.terminal_title_stripped || pane.terminal_title || '',
        label: pane.label ?? null,
        focused: !!pane.focused,
        revision: pane.revision ?? null,
        scroll: pane.scroll
          ? {
              offset: pane.scroll.offset_from_bottom ?? 0,
              max: pane.scroll.max_offset_from_bottom ?? 0,
              rows: pane.scroll.viewport_rows ?? 0,
            }
          : null,
        backgroundTasks: pane.background_tasks ?? 0,
        plan: pane.plan
          ? {
              done: pane.plan.done ?? 0,
              total: pane.plan.total ?? 0,
              current: pane.plan.current ?? null,
            }
          : null,
      })),
    };
  }

  async function conversation(paneId, ifNoneMatch, machineId) {
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    const headers = {};
    if (ifNoneMatch) headers['if-none-match'] = ifNoneMatch;
    const response = await request(
      machinePath(machineId, `pane/conversation?pane_id=${encodeURIComponent(paneId)}`),
      { headers },
      true,
    );
    if (response.status === 304)
      return { status: 304, etag: response.headers.get('etag') || ifNoneMatch || '' };
    return {
      status: 200,
      etag: response.headers.get('etag') || '',
      body: await response.json(),
    };
  }

  async function machines() {
    const body = await getJson('/api/machines');
    return {
      machines: (body?.machines || []).map((machine) => ({
        id: String(machine.id || ''),
        name: String(machine.name || machine.id || ''),
        kind: String(machine.kind || 'local'),
        enabled: machine.enabled !== false,
        state: String(machine.state || 'unknown'),
        error: machine.error ? String(machine.error) : null,
        workspaces: machine.snapshot?.workspaces?.length ?? 0,
        focusedWorkspace: machine.snapshot?.focused_workspace_id ?? null,
      })),
    };
  }

  async function workspace(payload) {
    const machineId = String(payload?.machine_id || 'local').trim() || 'local';
    const action = String(payload?.action || '');
    if (action === 'create') {
      const body = {};
      const cwd = String(payload?.cwd || '').trim();
      const label = String(payload?.label || '').trim();
      if (cwd) body.cwd = cwd;
      if (label) body.label = label;
      const created = await postJson(machinePath(machineId, 'workspace/create'), body);
      return {
        workspace_id: created?.workspace_id ?? null,
        pane_id: created?.pane_id ?? null,
      };
    }
    const workspaceId = String(payload?.workspace_id || '').trim();
    if (!workspaceId) throw new OvisError(400, 'missing_workspace_id', 'workspace_id is required');
    if (action === 'rename') {
      const label = String(payload?.label || '').trim();
      if (!label) throw new OvisError(400, 'missing_label', 'Workspace name is required.');
      await postJson(machinePath(machineId, 'workspace/rename'), {
        workspace_id: workspaceId,
        label,
      });
      return { ok: true };
    }
    if (action === 'close') {
      await postJson(machinePath(machineId, 'workspace/close'), { workspace_id: workspaceId });
      return { ok: true };
    }
    throw new OvisError(400, 'invalid_action', 'Unknown workspace action.');
  }

  async function machineUpdate(payload) {
    const id = String(payload?.id || '').trim();
    if (!id) throw new OvisError(400, 'missing_machine_id', 'id is required');
    if (typeof payload?.enabled !== 'boolean')
      throw new OvisError(400, 'missing_enabled', 'enabled must be boolean');
    await request(`/api/machines/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-herdr-machine': '1' },
      body: JSON.stringify({ enabled: payload.enabled }),
    });
    return { ok: true };
  }

  async function prompt(paneId, machineId) {
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    return await getJson(
      machinePath(machineId, `pane/prompt?pane_id=${encodeURIComponent(paneId)}`),
    );
  }

  async function read(paneId, lines, machineId) {
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    const count = Math.max(1, Math.min(2000, Number(lines) || 200));
    const query = `pane_id=${encodeURIComponent(paneId)}&source=recent_unwrapped&format=text&lines=${count}`;
    let body;
    try {
      body = await getJson(machinePath(machineId, `pane/read?${query}`));
    } catch (error) {
      if (!(error instanceof OvisError) || error.code !== 'invalid_request') throw error;
      body = await getJson(
        machinePath(
          machineId,
          `pane/read?pane_id=${encodeURIComponent(paneId)}&source=recent&format=text&lines=${count}`,
        ),
      );
    }
    return { text: body?.read?.text ?? '' };
  }

  async function send(payload) {
    const paneId = String(payload?.pane_id || '').trim();
    const machineId = String(payload?.machine_id || 'local').trim() || 'local';
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    const text = String(payload?.text ?? '')
      .replace(/[\r\n]+$/, '')
      .replace(/\r\n?/g, '\n');
    if (!text.trim()) throw new OvisError(400, 'empty_message', 'Message is empty.');
    if (text.length > 20000)
      throw new OvisError(400, 'message_too_long', 'Message is longer than 20,000 characters.');
    if (payload?.agent && machineId === 'local') {
      try {
        await callHerdr(
          'agent.prompt',
          { target: paneId, text },
          settings().herdrSocket,
        );
      } catch (error) {
        throw new OvisError(
          herdrStatus(error?.code),
          String(error?.code || 'herdr_error'),
          String(error?.message || error),
        );
      }
    } else {
      await postJson(machinePath(machineId, 'pane/input'), {
        pane_id: paneId,
        text: text + '\r',
      });
    }
    return { ok: true };
  }

  async function input(payload) {
    const paneId = String(payload?.pane_id || '').trim();
    const machineId = String(payload?.machine_id || 'local').trim() || 'local';
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    if (typeof payload?.text !== 'string')
      throw new OvisError(400, 'missing_text', 'text is required');
    const text = payload.enter === false ? payload.text : payload.text + '\r';
    await postJson(machinePath(machineId, 'pane/input'), { pane_id: paneId, text });
    return { ok: true };
  }

  async function keys(payload) {
    const paneId = String(payload?.pane_id || '').trim();
    const machineId = String(payload?.machine_id || 'local').trim() || 'local';
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    if (!Array.isArray(payload?.keys) || !payload.keys.every((key) => typeof key === 'string'))
      throw new OvisError(400, 'missing_keys', 'keys must be an array of strings');
    await postJson(machinePath(machineId, 'pane/keys'), { pane_id: paneId, keys: payload.keys });
    return { ok: true };
  }

  async function promptAnswer(payload) {
    const paneId = String(payload?.pane_id || '').trim();
    const machineId = String(payload?.machine_id || 'local').trim() || 'local';
    const promptId = String(payload?.prompt_id || '').trim();
    if (!paneId) throw new OvisError(400, 'missing_pane_id', 'pane_id is required');
    if (!promptId) throw new OvisError(400, 'missing_prompt_id', 'prompt_id is required');
    const body = { pane_id: paneId, prompt_id: promptId };
    for (const key of [
      'option_index',
      'option_indices',
      'custom_text',
      'step_back',
      'step_index',
      'draft',
    ])
      if (payload[key] !== undefined) body[key] = payload[key];
    await postJson(machinePath(machineId, 'pane/prompt/answer'), body);
    return { ok: true };
  }

  async function handle(req, res, url, rawBody) {
    try {
      const path = url.pathname;
      if (req.method === 'GET') {
        if (path === '/api/ovis/session') {
          json(res, 200, await session(url.searchParams.get('machine_id') || 'local'));
          return true;
        }
        if (path === '/api/ovis/conversation') {
          const result = await conversation(
            url.searchParams.get('pane_id') || '',
            req.headers?.['if-none-match'] || '',
            url.searchParams.get('machine_id') || 'local',
          );
          if (result.status === 304) {
            res.writeHead(304, { 'Cache-Control': 'no-store' });
            res.end();
            return true;
          }
          json(res, 200, result.body, result.etag ? { ETag: result.etag } : {});
          return true;
        }
        if (path === '/api/ovis/prompt') {
          json(
            res,
            200,
            await prompt(
              url.searchParams.get('pane_id') || '',
              url.searchParams.get('machine_id') || 'local',
            ),
          );
          return true;
        }
        if (path === '/api/ovis/machines') {
          json(res, 200, await machines());
          return true;
        }
        if (path === '/api/ovis/read') {
          json(
            res,
            200,
            await read(
              url.searchParams.get('pane_id') || '',
              url.searchParams.get('lines'),
              url.searchParams.get('machine_id') || 'local',
            ),
          );
          return true;
        }
        if (path === '/api/ovis/image') {
          const paneId = url.searchParams.get('pane_id') || '';
          const ref = url.searchParams.get('ref') || '';
          if (!paneId || !ref)
            throw new OvisError(400, 'missing_parameter', 'pane_id and ref are required');
          const response = await request(
            machinePath(
              url.searchParams.get('machine_id') || 'local',
              `pane/conversation/image?pane_id=${encodeURIComponent(paneId)}&ref=${encodeURIComponent(ref)}`,
            ),
          );
          const bytes = Buffer.from(await response.arrayBuffer());
          res.writeHead(200, {
            'Content-Type': response.headers.get('content-type') || 'application/octet-stream',
            'Cache-Control': 'private,max-age=86400',
          });
          res.end(bytes);
          return true;
        }
        if (path === '/api/ovis/health') {
          json(res, 200, await getJson('/api/health'));
          return true;
        }
        if (path === '/api/ovis/agy-usage') {
          json(res, 200, await agyUsage(url.searchParams.get('refresh') === '1'));
          return true;
        }
        if (path === '/api/ovis/codex-usage') {
          json(res, 200, await codexUsage(url.searchParams.get('refresh') === '1'));
          return true;
        }
        return false;
      }
      if (req.method === 'POST') {
        let payload = {};
        if (rawBody?.length) {
          try {
            payload = JSON.parse(rawBody.toString());
          } catch {
            throw new OvisError(400, 'invalid_json', 'Invalid JSON body.');
          }
        }
        if (path === '/api/ovis/send') {
          json(res, 200, await send(payload));
          return true;
        }
        if (path === '/api/ovis/input') {
          json(res, 200, await input(payload));
          return true;
        }
        if (path === '/api/ovis/keys') {
          json(res, 200, await keys(payload));
          return true;
        }
        if (path === '/api/ovis/prompt-answer') {
          json(res, 200, await promptAnswer(payload));
          return true;
        }
        if (path === '/api/ovis/workspace') {
          json(res, 200, await workspace(payload));
          return true;
        }
        if (path === '/api/ovis/machine') {
          json(res, 200, await machineUpdate(payload));
          return true;
        }
        return false;
      }
      return false;
    } catch (error) {
      const status = error instanceof OvisError ? error.status : 500;
      const code = error instanceof OvisError ? error.code : 'ovis_error';
      const raw = String(error?.message || 'Ovis request failed.');
      const message = raw
        .replace(/https?:\/\/[^\s'"]+/gi, '[redacted-url]')
        .replace(/(?:[A-Za-z]:\\|\/(?:home|Users|var|tmp|run|etc|opt|srv)\/)[^\s'"`:]+/g, '[redacted-path]');
      json(res, status, { error: { code, message } });
      return true;
    }
  }

  return { handle };
}
