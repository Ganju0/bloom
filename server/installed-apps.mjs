import { randomUUID } from 'node:crypto';
import { BUILTIN_APP_IDS, pausedBuiltins as mapPausedBuiltins } from './app-tools.mjs';

export const installedAppsSchema = `
CREATE TABLE IF NOT EXISTS installed_apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'background',
  builtin INTEGER NOT NULL DEFAULT 0,
  version TEXT NOT NULL DEFAULT '1.0.0',
  author TEXT NOT NULL DEFAULT 'Bloom',
  description TEXT NOT NULL DEFAULT '',
  rules_json TEXT NOT NULL DEFAULT '[]',
  access_json TEXT NOT NULL DEFAULT '[]',
  paused INTEGER NOT NULL DEFAULT 0,
  last_run_at INTEGER,
  installed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);`;

const KINDS = new Set(['window', 'background', 'hybrid']);

const BUILTIN_APPS = [
  {
    id: 'builtin-notes-tools',
    name: 'Notes lookup',
    kind: 'background',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Lets tool-capable models list and read explicitly permitted room notes on request.',
    rules: [
      {
        trigger: 'Model tool call (notes_list / notes_read)',
        condition: 'Active Notes access grant for this chat or room',
        effect: 'Return bounded titles or excerpts and record a redacted receipt',
      },
    ],
    access: ['Room notes (opt-in per chat or room)', 'Activity receipts'],
  },
  {
    id: 'builtin-character-edit',
    name: 'AI character editing',
    kind: 'background',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Allows models to propose reversible character card and artwork updates for owner review.',
    rules: [
      {
        trigger: 'Model character edit proposal',
        condition: 'AI character editing enabled for the character',
        effect: 'Queue an expiring 24-hour review card before modifying card data',
      },
    ],
    access: ['Character card fields (opt-in)', 'Room & shared Gallery metadata (when image access enabled)'],
  },
  {
    id: 'builtin-live-views',
    name: 'Live views',
    kind: 'hybrid',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Lets models build and patch structured native live views (meters, stats, maps, lists, and choices) and update named shared display values above or beside chat by default.',
    rules: [
      {
        trigger: 'Model view create/patch or shared value tool call',
        condition: 'Ordinary solo chat; Live views is not paused (shared values also need Desktop styling)',
        effect: 'Apply atomic, constrained scene updates to the branch view or named values to bound fields after a reply',
      },
    ],
    access: ['Branch scene state and shared display values (on by default, pausable)'],
  },
  {
    id: 'builtin-canvas',
    name: 'Sandboxed Canvas',
    kind: 'window',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Runs sandboxed HTML. Installed apps can receive one approved reply or suggest a message for review.',
    rules: [
      {
        trigger: 'Canvas submits a structured result',
        condition: 'Owner confirms sending the result',
        effect: 'Attach one structured result to the next reply',
      },
      {
        trigger: 'App chat in an installed HTML window',
        condition: 'Owner chooses a reply or confirms a message with Canvas unpaused',
        effect: 'Share one visible reply. Pause ends sharing and cancels queued app messages.',
      },
    ],
    access: ['Private branch or app save', 'One reply in the selected chat, on approval'],
  },
  {
    id: 'builtin-media-studio',
    name: 'Media Studio',
    kind: 'hybrid',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Generates images with local ComfyUI workflows or AI Horde and stores outputs in the room Gallery.',
    rules: [
      {
        trigger: 'Manual run or approved AI media request',
        condition: 'Local ComfyUI endpoint or AI Horde configured',
        effect: 'Queue workflow job, save outputs and 256 px thumbnails',
      },
    ],
    access: ['Local ComfyUI server or AI Horde', 'Room Gallery & optional wallpaper'],
  },
  {
    id: 'builtin-chat-extensions',
    name: 'Chat Extensions',
    kind: 'background',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Applies scoped per-run prompt and sampler extensions (such as randomized temperature ranges) and records exact values in Prompt & settings.',
    rules: [
      {
        trigger: 'Before reply or comparison dispatch',
        condition: 'Extension enabled on branch, chat, or comparison variant',
        effect: 'Draws validated parameter value once per run and records it in Prompt & settings',
      },
    ],
    access: ['Generation parameters (validated copy)', 'Prompt & settings run log'],
  },
  {
    id: 'builtin-memory',
    name: 'Character Memory',
    kind: 'background',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Stores and recalls character-scoped memories across chats when enabled.',
    rules: [
      {
        trigger: 'Model memory tool call',
        condition: 'Memory enabled for this chat',
        effect: 'Save or search isolated character memories with audit notices',
      },
    ],
    access: ['Character memory store (isolated per character)'],
  },
  {
    id: 'builtin-files-tools',
    name: 'Scoped Files',
    kind: 'background',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Lets models use permitted .md and .txt documents with File History. Share one HTML upload as read-only source for the next reply from Files.',
    rules: [
      {
        trigger: 'Model calls files_list, files_read, files_edit or files_write during a reply',
        condition: 'Explicit per-chat or per-room file grant active and not paused',
        effect: 'Returns bounded slices, stages a reviewable diff proposal, or saves directly with automatic history backup',
      },
    ],
    access: ['Shared .md/.txt files (opt-in)', 'Selected HTML source for one reply', 'Activity receipts & File History'],
  },
  {
    id: 'builtin-desktop-styling',
    name: 'Desktop styling',
    kind: 'background',
    version: '1.0.0',
    author: 'Bloom',
    description: 'Lets models cosmetically style this chat or room desktop (palette, wallpaper, transparent HTML decorations, and named shared display values bound into them) by default. Every change is versioned with Undo.',
    rules: [
      {
        trigger: 'Model calls desktop_read, desktop_update, desktop_config or shared value tools',
        condition: 'Ordinary solo chat; Desktop styling is not paused (shared values also need Live views)',
        effect: 'Applies cosmetic styling or bound value updates with a versioned snapshot for 1-tap Undo',
      },
    ],
    access: ['Desktop appearance, saved desktops, wallpaper, decoration HTML and bound shared display values in this chat or room. Changes have Undo.'],
  },
];

function req(ok, message) {
  if (!ok) throw Error(message);
}

function cleanRules(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, 12)
    .map((r) => ({
      trigger: String(r?.trigger || '').trim().slice(0, 140),
      condition: String(r?.condition || '').trim().slice(0, 140),
      effect: String(r?.effect || '').trim().slice(0, 200),
    }))
    .filter((r) => r.trigger || r.effect);
}

function cleanAccess(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, 12)
    .map((x) => String(x || '').trim().slice(0, 120))
    .filter(Boolean);
}

export function installedAppsStore({ one, all, run }) {
  function seedBuiltins() {
    const now = Date.now();
    for (const app of BUILTIN_APPS) {
      if (!one('SELECT 1 FROM installed_apps WHERE id=?', app.id)) {
        run(
          `INSERT INTO installed_apps
            (id, name, kind, builtin, version, author, description, rules_json, access_json, paused, last_run_at, installed_at, updated_at)
           VALUES (?,?,?,1,?,?,?,?,?,0,NULL,?,?)`,
          app.id,
          app.name,
          app.kind,
          app.version,
          app.author,
          app.description,
          JSON.stringify(app.rules),
          JSON.stringify(app.access),
          now,
          now,
        );
      }
    }
  }

  seedBuiltins();
  // Refresh the shipped description without resetting the owner's Pause setting.
  const canvas = BUILTIN_APPS.find(app => app.id === 'builtin-canvas');
  run('UPDATE installed_apps SET description=?,rules_json=?,access_json=? WHERE id=? AND builtin=1',
    canvas.description, JSON.stringify(canvas.rules), JSON.stringify(canvas.access), canvas.id);
  for (const id of ['builtin-live-views', 'builtin-desktop-styling']) {
    const app = BUILTIN_APPS.find(entry => entry.id === id);
    run('UPDATE installed_apps SET description=?,rules_json=?,access_json=? WHERE id=? AND builtin=1',
      app.description, JSON.stringify(app.rules), JSON.stringify(app.access), app.id);
  }

  function format(row) {
    let rules = [];
    let access = [];
    try {
      rules = JSON.parse(row.rules_json || '[]');
    } catch {}
    try {
      access = JSON.parse(row.access_json || '[]');
    } catch {}
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      builtin: Boolean(row.builtin),
      version: row.version,
      author: row.author,
      description: row.description,
      rules,
      access,
      paused: Boolean(row.paused),
      lastRunAt: row.last_run_at ?? null,
      installedAt: row.installed_at,
      updatedAt: row.updated_at,
    };
  }

  function builtinLastRuns() {
    return {
      'builtin-notes-tools':
        one("SELECT MAX(at) AS at FROM app_activity WHERE tool IN ('notes_read','notes_list') AND status='ok'")?.at || null,
      'builtin-chat-extensions':
        one('SELECT MAX(updated) AS at FROM chat_extensions WHERE last_effect IS NOT NULL')?.at || null,
      'builtin-memory':
        one("SELECT MAX(at) AS at FROM app_activity WHERE tool IN ('memory_search','memory_save','memory_update','memory_delete') AND status='ok'")?.at || null,
      'builtin-character-edit':
        one(`SELECT MAX(a.at) AS at
          FROM app_activity a
          LEFT JOIN jobs j ON j.id=a.job AND j.chat=a.chat
          LEFT JOIN character_drafts d ON d.job=a.job AND d.chat=a.chat
          WHERE (a.tool IN ('character_read','character_images') AND a.status='ok')
             OR (a.tool='character_propose' AND (
               a.status IN ('applied','undone')
               OR (a.status='staged' AND d.status='pending' AND j.status='done')
             ))`)?.at || null,
      'builtin-live-views':
        one("SELECT MAX(at) AS at FROM app_activity WHERE (tool IN ('view_read','values_read') AND status='ok') OR (tool IN ('view_create','view_patch','values_set') AND status='saved')")?.at || null,
      'builtin-media-studio':
        one(`SELECT MAX(a.at) AS at
          FROM app_activity a
          LEFT JOIN comfy_jobs m ON a.tool IN ('comfy_generate','horde_generate') AND m.id=json_extract(a.sources,'$.media')
            AND m.chat=a.chat AND m.turn=a.turn
          WHERE (a.tool IN ('horde_list_models','horde_list_styles','horde_send_to_studio','comfy_list_workflows','comfy_inspect_workflow','comfy_import_workflow','comfy_configure_ui','comfy_list_models','comfy_list_media','comfy_send_to_studio','comfy_set_wallpaper') AND a.status='ok')
             OR (a.tool IN ('comfy_generate','horde_generate') AND m.status='done')`)?.at || null,
      'builtin-canvas':
        one("SELECT MAX(at) AS at FROM app_activity WHERE tool IN ('canvas_share','vault_follow','vault_send') AND status='shared'")?.at || null,
      'builtin-files-tools':
        one("SELECT MAX(at) AS at FROM app_activity WHERE tool IN ('files_list','files_read','files_edit') AND status IN ('ok','proposed','saved','applied')")?.at || null,
    };
  }

  function list() {
    // Surface latest successful activity timestamp for every built-in app from redacted app_activity.
    const latest = builtinLastRuns();
    return all('SELECT * FROM installed_apps ORDER BY builtin ASC, paused ASC, name COLLATE NOCASE ASC').map((row) => {
      const item = format(row);
      const activityAt = latest[item.id] ?? null;
      if (activityAt && (!item.lastRunAt || activityAt > item.lastRunAt)) {
        item.lastRunAt = activityAt;
      }
      return item;
    });
  }

  function install({ name = undefined, kind = 'background', version = '1.0.0', author = 'Owner', description = '', rules = [], access = [] } = {}) {
    const cleanName = String(name || '').trim().slice(0, 80);
    req(cleanName.length >= 1, 'Enter a name for the tool.');
    const cleanKind = KINDS.has(kind) ? kind : 'background';
    const cleanVersion = String(version || '1.0.0').trim().slice(0, 32) || '1.0.0';
    const cleanAuthor = String(author || 'Owner').trim().slice(0, 80) || 'Owner';
    const cleanDesc = String(description || '').trim().slice(0, 300);
    const id = 'app-' + randomUUID().slice(0, 8);
    const now = Date.now();
    run(
      `INSERT INTO installed_apps
        (id, name, kind, builtin, version, author, description, rules_json, access_json, paused, last_run_at, installed_at, updated_at)
       VALUES (?,?,?,0,?,?,?,?,?,0,NULL,?,?)`,
      id,
      cleanName,
      cleanKind,
      cleanVersion,
      cleanAuthor,
      cleanDesc,
      JSON.stringify(cleanRules(rules)),
      JSON.stringify(cleanAccess(access)),
      now,
      now,
    );
    return format(one('SELECT * FROM installed_apps WHERE id=?', id));
  }

  function setPaused(id, paused) {
    const row = one('SELECT * FROM installed_apps WHERE id=?', id);
    req(row, 'Installed app not found.');
    const now = Date.now();
    run('UPDATE installed_apps SET paused=?, updated_at=? WHERE id=?', paused ? 1 : 0, now, id);
    return format(one('SELECT * FROM installed_apps WHERE id=?', id));
  }

  function recordRun(id, at = Date.now()) {
    const row = one('SELECT 1 FROM installed_apps WHERE id=?', id);
    if (!row) return;
    run('UPDATE installed_apps SET last_run_at=?, updated_at=? WHERE id=?', at, at, id);
  }

  function remove(id) {
    const row = one('SELECT * FROM installed_apps WHERE id=?', id);
    req(row, 'Installed app not found.');
    req(!row.builtin, 'Built-in Bloom tools can be paused, not removed.');
    run('DELETE FROM installed_apps WHERE id=?', id);
    return { id };
  }

  function isPaused(id) {
    return Boolean(one('SELECT paused FROM installed_apps WHERE id=?', id)?.paused);
  }

  function pausedBuiltins() {
    return mapPausedBuiltins(all('SELECT id, paused FROM installed_apps WHERE builtin=1'));
  }

  return { list, install, setPaused, recordRun, remove, isPaused, pausedBuiltins, BUILTIN_APP_IDS };
}
