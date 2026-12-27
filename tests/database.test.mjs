import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { openDatabase, schemaVersion } from '../server/database.mjs';
import { canvasSchema } from '../server/canvas.mjs';

test('v4 combined character grants split once and remain independent after restart', t => {
  const path = fixture(t);
  const old = openDatabase(path);
  old.db.exec(`
    ALTER TABLE room_tool_options DROP COLUMN pi_host;
    ALTER TABLE room_tool_options DROP COLUMN pi_model;
    INSERT INTO rooms VALUES ('enabled','{}',null),('disabled','{}',null),('unset','{}',null);
    INSERT INTO room_tool_options(room,unlimited,pi_webapps) VALUES('enabled',1,1),('disabled',1,0);
    PRAGMA user_version=4;
  `);
  old.db.close();
  const upgraded = openDatabase(path);
  const query = 'SELECT room,pi_webapps,pi_host,unlimited,pi_model FROM room_tool_options ORDER BY room';
  try {
    assert.deepEqual(upgraded.all(query).map(row => Object.values(row)), [
      ['disabled',0,0,1,null], ['enabled',1,1,1,null],
    ]);
    upgraded.run("UPDATE room_tool_options SET pi_host=0 WHERE room='enabled'");
    upgraded.run("INSERT INTO room_tool_options (room) VALUES('unset')");
  } finally { upgraded.db.close(); }
  const current = openDatabase(path);
  try {
    assert.deepEqual(current.all(query).map(row => Object.values(row)), [
      ['disabled',0,0,1,null], ['enabled',1,0,1,null], ['unset',0,0,0,null],
    ]);
    assert.deepEqual(current.all('PRAGMA foreign_key_check'), []);
  } finally { current.db.close(); }
});

test('unversioned builder grants do not imply access to the host', t => {
  const path = fixture(t);
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE rooms(id TEXT PRIMARY KEY,card TEXT NOT NULL,image BLOB);
    INSERT INTO rooms VALUES ('r','{}',null);
    CREATE TABLE room_tool_options(room TEXT PRIMARY KEY,horde_base TEXT,unlimited INTEGER,pi_webapps INTEGER);
    INSERT INTO room_tool_options VALUES('r',null,0,1);
  `);
  old.close();
  const { db, one } = openDatabase(path);
  try {
    assert.deepEqual({...one('SELECT pi_webapps,pi_host FROM room_tool_options')}, {pi_webapps:1, pi_host:0});
  } finally { db.close(); }
});

test('v3 upgrades add an empty vault disclosure table without moving private app data', t=>{
  const path=fixture(t);
  const previous=openDatabase(path);
  previous.db.exec(`
    DROP TABLE vault_app_selections;
    INSERT INTO rooms VALUES ('r','{}',NULL);
    INSERT INTO vault_apps(id,room,title,html,state,created_at,updated_at)
      VALUES('a','r','Counter','<html></html>','{"private":1}',1,1);
    PRAGMA user_version=3;
  `);
  previous.db.close();
  const current=openDatabase(path);
  try {
    assert.equal(current.one("SELECT state FROM vault_apps WHERE id='a'").state,'{"private":1}');
    assert.deepEqual(current.all('SELECT * FROM vault_app_selections'),[]);
    assert.deepEqual(current.all('PRAGMA foreign_key_check'),[]);
  } finally {current.db.close();}
});

test('v2 Canvas reviews survive the upgrade and repeated IDs work only on distinct tips',t=>{
  const path=fixture(t);
  const previous=openDatabase(path);
  previous.db.exec(`
    DROP TABLE canvas_results;
    DROP TABLE canvas_selections;
    DROP TABLE canvas_copies;
    ${canvasSchema}
    INSERT INTO rooms VALUES('r','{}',NULL);
    INSERT INTO chats(id,room) VALUES('c','r');
    INSERT INTO turns(id,chat) VALUES('a','c'),('b','c');
    INSERT INTO canvas_results VALUES
      ('1','c','a','','dice','a',NULL,'{"roll":2}','dismissed',NULL),
      ('2','c','a','','send','a','ctx','{"roll":8}','shared','b'),
      ('3','c','a','','done','a',NULL,'{"roll":5}','pending',NULL);
    PRAGMA user_version=2;
  `);
  const query='SELECT * FROM canvas_results ORDER BY rowid';
  const rows=previous.all(query);
  previous.db.close();
  const current=openDatabase(path);
  try {
    assert.deepEqual(current.all(query),rows);
    const insert="INSERT INTO canvas_results VALUES(?,'c','a','','done',?,NULL,'{}','pending',NULL)";
    assert.throws(()=>current.run(insert,'4','a'),/UNIQUE/);
    current.run(insert,'4','b');
    assert.deepEqual(current.all('PRAGMA foreign_key_check'),[]);
  } finally { current.db.close(); }
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'db');
}

test('fresh install and repeated opens keep all upgrades, with foreign keys enabled', t => {
  const path = fixture(t);
  for (let pass = 0; pass < 3; pass++) {
    const {db, one, all, run} = openDatabase(path);
    try {
      assert.equal(one('PRAGMA user_version').user_version, schemaVersion);
      assert.equal(one('PRAGMA foreign_keys').foreign_keys, 1);
      assert.equal(one('PRAGMA integrity_check').integrity_check, 'ok');
      assert.deepEqual(all('PRAGMA foreign_key_check'), []);
      if (!pass) {
        run("INSERT INTO rooms VALUES('r','{}',null)");
        run(`INSERT INTO vault_apps(id,room,title,html,state,created_at,updated_at)
             VALUES('a','r','Counter','<html></html>','{}',1,1)`);
      }
      // A user can intentionally have no saves. Never replay the legacy import.
      assert.equal(one('SELECT count(*) AS n FROM vault_app_saves').n, 0);
    } finally { db.close(); }
  }
});

test('an unversioned installation gains fields and keeps data, then resumes from its last version', t => {
  const path = fixture(t);
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE rooms(id TEXT PRIMARY KEY,card TEXT NOT NULL,image BLOB);
    INSERT INTO rooms VALUES ('r','{}',null);
    CREATE TABLE room_tool_options(room TEXT PRIMARY KEY,horde_base TEXT,unlimited INTEGER NOT NULL DEFAULT 0);
    INSERT INTO room_tool_options VALUES('r',null,1);
  `);
  old.close();
  const first = openDatabase(path);
  assert.deepEqual({...first.one('SELECT * FROM room_tool_options')},
    {room:'r', horde_base:null, unlimited:1, pi_webapps:0, pi_host:0, pi_model:null});
  first.db.exec("DROP INDEX chats_recent; PRAGMA user_version=1;");
  first.db.close();
  const {db, one} = openDatabase(path);
  try {
    assert.ok(one("SELECT 1 FROM sqlite_schema WHERE name='chats_recent'"));
    assert.equal(one('PRAGMA user_version').user_version, schemaVersion);
    assert.equal(one('SELECT unlimited FROM room_tool_options').unlimited, 1);
  } finally { db.close(); }
});

test('a late failure rolls back data, table changes and version together, then allows retry', t => {
  const path = fixture(t);
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE chats_recent(note TEXT);
    INSERT INTO chats_recent VALUES('keep');
    CREATE TABLE room_tool_options(room TEXT PRIMARY KEY,horde_base TEXT,unlimited INTEGER);
  `);
  old.close();
  assert.throws(() => openDatabase(path), /chats_recent/);
  const check = new DatabaseSync(path);
  assert.equal(check.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(check.prepare('SELECT note FROM chats_recent').get().note, 'keep');
  assert.equal(check.prepare("SELECT name FROM sqlite_schema WHERE name='rooms'").get(), undefined);
  assert.equal(check.prepare('PRAGMA table_info(room_tool_options)').all().length, 3);
  check.exec('ALTER TABLE chats_recent RENAME TO old_notes');
  check.close();
  const upgraded = openDatabase(path);
  assert.equal(upgraded.one('SELECT note FROM old_notes').note, 'keep');
  assert.equal(upgraded.one('PRAGMA user_version').user_version, schemaVersion);
  upgraded.db.close();
});

test('opening a newer database fails before schema or journal changes', t => {
  const path = fixture(t);
  const newer = new DatabaseSync(path);
  newer.exec('PRAGMA user_version=' + (schemaVersion + 1));
  newer.close();
  assert.throws(() => openDatabase(path), /Unsupported Bloom database version/);
  const check = new DatabaseSync(path);
  assert.equal(check.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  assert.equal(check.prepare('SELECT count(*) AS n FROM sqlite_schema').get().n, 0);
  check.close();
});

test('an interrupted writer leaves a readable database with no half-applied upgrade', async t => {
  const {spawnSync} = await import('node:child_process');
  const path = fixture(t);
  const first = openDatabase(path);
  first.run("INSERT INTO rooms VALUES('r','{}',null)");
  first.db.close();
  // Exit without closing the connection or committing. Exercise real WAL recovery.
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {DatabaseSync} from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE; UPDATE rooms SET card='partial'; CREATE TABLE partial(x); PRAGMA user_version=999;");
    process.exit(17);
  `, path]);
  assert.equal(child.status, 17, child.stderr.toString());
  const {db, one} = openDatabase(path);
  try {
    assert.equal(one("SELECT card FROM rooms WHERE id='r'").card, '{}');
    assert.equal(one("SELECT name FROM sqlite_schema WHERE name='partial'"), undefined);
    assert.equal(one('PRAGMA user_version').user_version, schemaVersion);
    assert.equal(one('PRAGMA quick_check').quick_check, 'ok');
  } finally { db.close(); }
});

test('v5 installations gain folder snapshots without converting HTML apps or changing saved progress', t => {
  const path = fixture(t);
  const old = openDatabase(path);
  old.db.exec(`
    DROP TABLE web_app_builds;
    PRAGMA user_version=5;
    INSERT INTO rooms VALUES('original','{}',null);
    INSERT INTO vault_apps(id,room,title,html,state,created_at,updated_at)
      VALUES('tank','original','Aquarium','<p>Tank</p>','{"meals":11}',1,2);
  `);
  old.db.close();
  for (let i=0; i<2; i++) {
    const upgraded = openDatabase(path);
    try {
      assert.equal(upgraded.one('PRAGMA user_version').user_version,schemaVersion);
      assert.deepEqual(upgraded.all('SELECT * FROM web_app_builds'),[]);
      const app = upgraded.one(`SELECT a.title,a.state,b.folder FROM vault_apps a
        LEFT JOIN web_app_builds b ON b.app_id=a.id AND b.version=a.version WHERE a.id='tank'`);
      assert.deepEqual({...app},{title:'Aquarium',state:'{"meals":11}',folder:null});
      assert.deepEqual(upgraded.all('PRAGMA foreign_key_check'),[]);
    } finally { upgraded.db.close(); }
  }
});
