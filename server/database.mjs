// @ts-check
import { DatabaseSync } from 'node:sqlite';
import { randomUUID as uid } from 'node:crypto';
import { chatTrashSchema } from './chat-trash.mjs';
import { piSchema } from './pi-agent.mjs';
import { desktopAppearanceSchema } from './desktop-appearance.mjs';
import { viewSchema } from './views.mjs';
import { displayValuesSchema } from './values.mjs';
import { canvasSchema } from './canvas.mjs';
import { characterSchema } from './character-edits.mjs';
import { accessSchema } from './app-access.mjs';
import { fileAccessSchema } from './file-access.mjs';
import { installedAppsSchema } from './installed-apps.mjs';
import { eventRulesSchema } from './event-rules.mjs';
import { fileSchema } from './files.mjs';
import { bookSchema } from './books.mjs';
import { comparisons, comparisonSchema } from './comparisons.mjs';
import { personaSchema } from './personas.mjs';
import { stageSchema } from './stage.mjs';
import { mediaSchema } from './media.mjs';
import { diagnosticsSchema } from './diagnostics.mjs';
import { memorySchema } from './memory.mjs';
import { treeSchema } from './trees.mjs';
import { extensionsSchema } from './extensions.mjs';
import { consistencySchema } from './consistency.mjs';
import { groupSchema } from './groups.mjs';
import { metricsSchema, migrate } from './metrics.mjs';

const schema = `
CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,card TEXT NOT NULL,image BLOB);
CREATE TABLE IF NOT EXISTS room_trash(room TEXT PRIMARY KEY REFERENCES rooms,token TEXT NOT NULL,at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS openbloom(room TEXT PRIMARY KEY REFERENCES rooms,source TEXT UNIQUE NOT NULL,style TEXT NOT NULL,desktop BLOB,mobile BLOB,live TEXT);
${personaSchema}
${bookSchema}
${fileSchema}
${accessSchema}
${fileAccessSchema}
CREATE TABLE IF NOT EXISTS persona_details(chat TEXT PRIMARY KEY REFERENCES chats,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS card_assets(room TEXT REFERENCES rooms, path TEXT, bytes BLOB, PRIMARY KEY(room,path));
CREATE TABLE IF NOT EXISTS versions(room TEXT REFERENCES rooms,at INTEGER,card TEXT);
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,room TEXT REFERENCES rooms,title TEXT,leaf TEXT,note TEXT DEFAULT '',persona TEXT DEFAULT 'You',updated INTEGER);
${chatTrashSchema}
CREATE TABLE IF NOT EXISTS instructions(chat TEXT PRIMARY KEY REFERENCES chats,system TEXT,depth INTEGER);
CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,chat TEXT REFERENCES chats,parent TEXT REFERENCES turns,role TEXT,content TEXT,thought TEXT DEFAULT '',model TEXT DEFAULT '',stats TEXT,at INTEGER);
CREATE INDEX IF NOT EXISTS turns_chat ON turns(chat);
CREATE TABLE IF NOT EXISTS connections(id TEXT PRIMARY KEY,name TEXT,url TEXT,key TEXT,models TEXT);
CREATE TABLE IF NOT EXISTS connection_capabilities(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,capabilities TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_runtime(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,runtime TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_limits(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,limits TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_providers(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,provider TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_routers(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,router TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connection_thinking(id TEXT PRIMARY KEY REFERENCES connections ON DELETE CASCADE,thinking TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,chat TEXT REFERENCES chats,target TEXT REFERENCES turns,mode TEXT,model TEXT,status TEXT,error TEXT,at INTEGER);
CREATE INDEX IF NOT EXISTS jobs_chat ON jobs(chat,at);
CREATE TABLE IF NOT EXISTS pending_replies(job TEXT PRIMARY KEY REFERENCES jobs,restore TEXT REFERENCES turns);
${metricsSchema}
${treeSchema}
${extensionsSchema}
${eventRulesSchema}
CREATE TABLE IF NOT EXISTS assistant_settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS reply_recovery(chat TEXT PRIMARY KEY REFERENCES chats,job TEXT REFERENCES jobs,turn TEXT REFERENCES turns ON DELETE CASCADE,contextId TEXT);
CREATE INDEX IF NOT EXISTS turns_parent ON turns(parent);
CREATE TABLE IF NOT EXISTS continuation_forks(job TEXT PRIMARY KEY REFERENCES jobs, source TEXT REFERENCES turns, restore TEXT REFERENCES turns);
CREATE TABLE IF NOT EXISTS wallpapers(room TEXT REFERENCES rooms,view TEXT,revision TEXT,mime TEXT,bytes BLOB,PRIMARY KEY(room,view));
CREATE TABLE IF NOT EXISTS note_trash(token TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,title TEXT NOT NULL,body TEXT NOT NULL,at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS note_trash_room ON note_trash(room,at DESC);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,room TEXT REFERENCES rooms,title TEXT,body TEXT);
CREATE TABLE IF NOT EXISTS pictures(turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, mime TEXT, bytes BLOB);
CREATE TABLE IF NOT EXISTS games(turn TEXT PRIMARY KEY REFERENCES turns,state TEXT);
CREATE TABLE IF NOT EXISTS model_favorites(ref TEXT PRIMARY KEY, starred INTEGER NOT NULL);
${comparisonSchema}
CREATE TABLE IF NOT EXISTS job_models(job TEXT PRIMARY KEY REFERENCES jobs ON DELETE CASCADE, connection TEXT, preset TEXT);
CREATE TABLE IF NOT EXISTS custom_models(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  connection TEXT NOT NULL,
  model TEXT NOT NULL,
  tuning TEXT NOT NULL DEFAULT '{}',
  updated INTEGER NOT NULL
);
${memorySchema}
${consistencySchema}
${groupSchema}
${mediaSchema}
${stageSchema}
${characterSchema}
${canvasSchema}
${piSchema}
${viewSchema}
${displayValuesSchema}
${diagnosticsSchema}
${installedAppsSchema}
${desktopAppearanceSchema}
CREATE TABLE IF NOT EXISTS room_tool_options(
    room TEXT PRIMARY KEY REFERENCES rooms ON DELETE CASCADE,
    horde_base TEXT, unlimited INTEGER NOT NULL DEFAULT 0, pi_webapps INTEGER NOT NULL DEFAULT 0
  );
CREATE TABLE IF NOT EXISTS plan_comments(
 id TEXT PRIMARY KEY, topic TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
 created INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, resolved INTEGER NOT NULL DEFAULT 0);
`;

// Version zero covers both new databases and every unnumbered installation.
// Use only static identifiers and declarations here, never request parameters.
function adoptLegacy({db, one, all, run}) {
  db.exec(schema);
  function add(table, ...columns) {
    const existing = new Set(all('PRAGMA table_info(' + table + ')').map(c => c.name));
    const added = new Set();
    for (const declaration of columns) {
      const name = declaration.split(' ')[0];
      if (!existing.has(name)) {
        db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + declaration);
        added.add(name);
      }
    }
    return added;
  }
  add('vault_apps', 'chat_id TEXT REFERENCES chats ON DELETE SET NULL',
    'branch_linked INTEGER NOT NULL DEFAULT 0',
    'world_save_id TEXT REFERENCES vault_world_saves(id) ON DELETE SET NULL',
    'forked_from TEXT REFERENCES vault_apps(id) ON DELETE SET NULL');
  const versions = add('vault_app_versions', 'files_json TEXT', 'file_count INTEGER NOT NULL DEFAULT 0');
  if (versions.has('file_count'))
    run('UPDATE vault_app_versions SET file_count=json_array_length(files_json) WHERE json_valid(files_json)');
  add('group_members', 'model_connection TEXT', 'model_id TEXT', 'model_preset TEXT');
  add('group_rooms', "turn_order TEXT NOT NULL DEFAULT 'manual'");
  add('room_tool_options', 'pi_webapps INTEGER NOT NULL DEFAULT 0');
  add('diagnostic_approvals', "destination_url TEXT NOT NULL DEFAULT ''");
  add('desktop_configs', "scope TEXT NOT NULL DEFAULT 'chat'", 'wallpapers_json TEXT');
  add('pi_proposals', "kind TEXT NOT NULL DEFAULT 'edit'", "description TEXT NOT NULL DEFAULT ''",
    'files_json TEXT', 'source_chat TEXT', 'source_turn TEXT');
  for (const table of ['comfy_jobs','comfy_studio_drafts'])
    add(table, "backend TEXT NOT NULL DEFAULT 'comfy'");
  add('event_rule_runs', 'event_id TEXT');
  run("CREATE UNIQUE INDEX IF NOT EXISTS event_rule_runs_dedupe ON event_rule_runs(rule_id,event_id) WHERE event_id IS NOT NULL AND status='executed'");
  if (!all('PRAGMA table_info(consistency_trials)').some((c) => c.name === 'target_id')) {
    run('ALTER TABLE consistency_trials RENAME TO consistency_trials_old');
    db.exec(consistencySchema);
    run(
      `INSERT INTO consistency_trials (chat, leaf, context_id, target_id, data, updated)
       SELECT chat, leaf, context_id, '', data, updated FROM consistency_trials_old`,
    );
    run('DROP TABLE consistency_trials_old');
  }
  // Backfill room availability & per-room save separation for existing Vault apps
  run(`INSERT OR IGNORE INTO vault_app_availability(app_id,room,enabled,chat_id,created_at,updated_at)
       SELECT id,room,1,chat_id,created_at,updated_at FROM vault_apps WHERE deleted_at IS NULL`);
  for (const row of all('SELECT id,room,state,updated_at FROM vault_apps WHERE state IS NOT NULL')) {
    run(
      `INSERT OR IGNORE INTO vault_app_saves(id,app_id,room,chat_id,label,state,updated_at)
       VALUES(?,?,?,NULL,'Default',?,?)`,
      uid(),
      row.id,
      row.room,
      row.state,
      row.updated_at,
    );
  }

  migrateLinks({db, all});
  migrateTasks({db, all});
  migrate(all, run);
  comparisons({one, all, run}).migrate();
}

function migrateLinks({db, all}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_links(
      id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL, action TEXT NOT NULL,
      target TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      target_version INTEGER NOT NULL, name TEXT NOT NULL, value TEXT, icon TEXT,
      created INTEGER NOT NULL, UNIQUE(source,room,version,action)
    );
    CREATE TABLE IF NOT EXISTS vault_link_revisions(
      app TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      revision TEXT NOT NULL,
      PRIMARY KEY (app, room)
    );
  `);
  const vlCols = all('PRAGMA table_info(vault_links)').map(c => c.name);
  const vrCols = all('PRAGMA table_info(vault_link_revisions)').map(c => c.name);
  if (!vlCols.includes('room') || !vrCols.includes('room')) {
    db.exec(`
      DROP TRIGGER IF EXISTS vault_links_changed;
      DROP TRIGGER IF EXISTS vault_links_removed;
      DROP TRIGGER IF EXISTS vault_links_revision;
    `);
    if (!vlCols.includes('room')) {
      db.exec(`
        DROP TABLE IF EXISTS vault_links_new;
        CREATE TABLE vault_links_new(
          id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
          room TEXT NOT NULL DEFAULT '',
          version INTEGER NOT NULL, action TEXT NOT NULL,
          target TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
          target_version INTEGER NOT NULL, name TEXT NOT NULL, value TEXT, icon TEXT,
          created INTEGER NOT NULL, UNIQUE(source,room,version,action)
        );
        INSERT INTO vault_links_new(id,source,room,version,action,target,target_version,name,value,icon,created)
          SELECT l.id, l.source, COALESCE((SELECT room FROM vault_apps WHERE id = l.target), ''),
                 l.version, l.action, l.target, l.target_version, l.name, l.value, l.icon, l.created
          FROM vault_links l;
        DROP TABLE vault_links;
        ALTER TABLE vault_links_new RENAME TO vault_links;
      `);
    }
    if (!vrCols.includes('room')) {
      db.exec(`
        DROP TABLE IF EXISTS vault_link_revisions_new;
        CREATE TABLE vault_link_revisions_new(
          app TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
          room TEXT NOT NULL DEFAULT '',
          revision TEXT NOT NULL,
          PRIMARY KEY (app, room)
        );
        INSERT OR IGNORE INTO vault_link_revisions_new(app,room,revision)
          SELECT r.app, COALESCE(a.room, ''), r.revision FROM vault_link_revisions r LEFT JOIN vault_apps a ON a.id = r.app;
        DROP TABLE vault_link_revisions;
        ALTER TABLE vault_link_revisions_new RENAME TO vault_link_revisions;
      `);
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS vault_links_active ON vault_links(target) WHERE value IS NOT NULL;
    CREATE INDEX IF NOT EXISTS vault_links_target_room ON vault_links(target,room) WHERE value IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS vault_links_changed AFTER UPDATE OF version,deleted_at ON vault_apps
    BEGIN
      UPDATE vault_links SET value=NULL WHERE (source=NEW.id OR target=NEW.id) AND value IS NOT NULL;
    END;
    CREATE TRIGGER IF NOT EXISTS vault_links_removed BEFORE DELETE ON vault_apps
    BEGIN
      UPDATE vault_links SET value=NULL WHERE source=OLD.id AND value IS NOT NULL;
    END;
    DROP TRIGGER IF EXISTS vault_links_revision;
    CREATE TRIGGER IF NOT EXISTS vault_links_revision AFTER UPDATE OF value ON vault_links
    BEGIN
      INSERT OR REPLACE INTO vault_link_revisions(app,room,revision) VALUES(NEW.target,NEW.room,hex(randomblob(16)));
    END;
  `);
}

function migrateTasks({db, all}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_tasks(
      id TEXT PRIMARY KEY, app TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL,
      connection TEXT NOT NULL, model TEXT NOT NULL, label TEXT NOT NULL, settings TEXT NOT NULL,
      created INTEGER NOT NULL, finished INTEGER, input_tokens INTEGER, output_tokens INTEGER, result TEXT
    );
    CREATE INDEX IF NOT EXISTS vault_tasks_app ON vault_tasks(app,version);
    CREATE TRIGGER IF NOT EXISTS clear_old_task_results AFTER UPDATE OF version ON vault_apps
      BEGIN UPDATE vault_tasks SET result=NULL WHERE app=NEW.id; END;
  `);
  const vtCols = all('PRAGMA table_info(vault_tasks)').map(c => c.name);
  if (!vtCols.includes('room')) {
    db.exec("ALTER TABLE vault_tasks ADD COLUMN room TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE vault_tasks SET room = COALESCE((SELECT room FROM vault_apps WHERE id = vault_tasks.app), '') WHERE room = ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS vault_tasks_app_room ON vault_tasks(app,room,version)');
}

function libraryIndexes({db}) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS chats_recent ON chats(updated);
    CREATE INDEX IF NOT EXISTS chats_room ON chats(room,updated);
    CREATE INDEX IF NOT EXISTS notes_room ON notes(room);
    CREATE INDEX IF NOT EXISTS versions_room ON versions(room,at);
  `);
}

// Append upgrades in order. Each must also work when starting from an empty file.
// Startup recovery of interrupted jobs belongs in the services, on every open.
function canvasBranches({db}) {
  // Keep every old receipt, including pending reviews and dismissed events.
  // A copied checklist can use the same HTML event IDs on a different path.
  db.exec(`
    CREATE TABLE IF NOT EXISTS canvas_selections (
      turn TEXT NOT NULL REFERENCES turns ON DELETE CASCADE,
      revision TEXT NOT NULL, leaf TEXT NOT NULL REFERENCES turns ON DELETE CASCADE,
      value TEXT, PRIMARY KEY(turn, revision, leaf)
    );
    CREATE INDEX IF NOT EXISTS selection_leaf ON canvas_selections(leaf);
    CREATE TABLE IF NOT EXISTS canvas_copies (
      turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE,
      original TEXT NOT NULL
    );
    ALTER TABLE canvas_results RENAME TO previous_canvas_results;
    CREATE TABLE canvas_results (
      id TEXT PRIMARY KEY, chat TEXT REFERENCES chats ON DELETE CASCADE,
      turn TEXT REFERENCES turns ON DELETE CASCADE, revision TEXT NOT NULL,
      event TEXT NOT NULL, leaf TEXT REFERENCES turns ON DELETE CASCADE,
      contextId TEXT, value TEXT NOT NULL, status TEXT NOT NULL, message TEXT
    );
    INSERT INTO canvas_results SELECT * FROM previous_canvas_results ORDER BY rowid;
    DROP TABLE previous_canvas_results;
    CREATE UNIQUE INDEX canvas_event ON canvas_results(turn,revision,leaf,ifnull(contextId,''),event);
    CREATE INDEX canvas_chat ON canvas_results(chat);
    CREATE INDEX canvas_scope ON canvas_results(turn,revision,leaf,contextId);
  `);
}
function vaultSelections({ db }) {
  // Keep published values separate from every kind of private app save.
  // NULL means room-wide for chat, and no story branch for leaf.
  db.exec(`
    CREATE TABLE IF NOT EXISTS vault_app_selections (
      app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
      version INTEGER NOT NULL, world TEXT NOT NULL,
      chat TEXT REFERENCES chats ON DELETE CASCADE,
      leaf TEXT REFERENCES turns ON DELETE CASCADE,
      value TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS vault_selection_scope ON vault_app_selections(
      app_id,room,version,world,ifnull(chat,''),ifnull(leaf,'')
    );
    CREATE INDEX IF NOT EXISTS vault_selection_leaf ON vault_app_selections(leaf) WHERE leaf IS NOT NULL;
  `);
}
function characterPiAccess({ db, all }, originalVersion) {
  const columns = new Set(all('PRAGMA table_info(room_tool_options)').map(c => c.name));
  if (!columns.has('pi_host')) {
    db.exec('ALTER TABLE room_tool_options ADD COLUMN pi_host INTEGER NOT NULL DEFAULT 0');
    // Every numbered build had the combined switch. Unnumbered builds also
    // used this field for the builder alone, so never infer host consent there.
    if (originalVersion > 0)
      db.exec('UPDATE room_tool_options SET pi_host=1 WHERE pi_webapps=1');
  }
  if (!columns.has('pi_model'))
    db.exec('ALTER TABLE room_tool_options ADD COLUMN pi_model TEXT');
}
function webAppBuilds({ db }) {
  db.exec(`
    -- An installed Web App has a snapshot per code version. Its files stay on
    -- disk, outside both the room database and the mutable build output.
    CREATE TABLE IF NOT EXISTS web_app_builds (
      app_id TEXT NOT NULL REFERENCES vault_apps ON DELETE CASCADE,
      version INTEGER NOT NULL,
      folder TEXT NOT NULL,
      release TEXT NOT NULL,
      digest TEXT NOT NULL,
      description TEXT NOT NULL,
      PRIMARY KEY (app_id, version)
    );
  `);
}
// These are private model inputs, separate from readable messages, activity
// summaries, exports and prompt previews. Deleting the owner removes its inputs.
function toolHistory({ db }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS turn_replay (
      turn TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
      destination TEXT NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pi_replay (
      message TEXT PRIMARY KEY REFERENCES pi_messages(id) ON DELETE CASCADE,
      destination TEXT NOT NULL, data TEXT NOT NULL
    );
  `);
}
const upgrades = [adoptLegacy, libraryIndexes, canvasBranches, vaultSelections, characterPiAccess, webAppBuilds, toolHistory];
export const schemaVersion = upgrades.length;

function version(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current < 0 || current > schemaVersion)
    throw Error('Unsupported Bloom database version ' + current + '. This build supports up to ' + schemaVersion + '.');
  return current;
}

function upgrade(store) {
  const {db} = store;
  db.exec('BEGIN IMMEDIATE');
  try {
    const originalVersion = version(db);
    for (let i = originalVersion; i < schemaVersion; i++) {
      upgrades[i](store, originalVersion);
      db.exec('PRAGMA user_version = ' + (i + 1));
    }
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(file) {
  const db = new DatabaseSync(file);
  try {
    const current = version(db);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
    const store = {
      db,
      one: (sql, ...values) => db.prepare(sql).get(...values),
      all: (sql, ...values) => db.prepare(sql).all(...values),
      run: (sql, ...values) => db.prepare(sql).run(...values),
    };
    if (current < schemaVersion) upgrade(store);
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** @param {import('node:sqlite').SQLOutputValue} value */
export function storedJson(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw Error('Expected stored JSON text.');
  return JSON.parse(value);
}
