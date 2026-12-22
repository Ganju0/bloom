import { deflateSync, inflateSync } from 'node:zlib';
import { randomInt, randomUUID as uid } from 'node:crypto';
import { maxSeed } from './providers.mjs';

// Assign rounds before the queue groups work by model. An added model
// starts with the first shared seed. A single retry catches up independently,
// while a multi-model rerun begins after the furthest selected model.
const keyOf = (connection, model, preset, variant) =>
  JSON.stringify([connection || null, model || null, preset || null, variant || null]);
export function comparisonRounds(candidates, plans, repeats) {
  const seeds = new Map();
  const highest = new Map();
  let legacy = 0;
  for (const c of candidates) {
    const key = keyOf(c.connection, c.model, c.preset, c.variant);
    const round = c.round ?? (highest.get(key) || 0) + 1;
    highest.set(key, round);
    if (c.round != null && c.seed != null) seeds.set(round, c.seed);
    else legacy = Math.max(legacy, round);
  }
  let first = legacy + 1;
  const manual = new Set();
  for (const { resolved: { conn, profile } } of plans) {
    const previous = highest.get(keyOf(conn.id, profile.model, profile.preset, profile.variant));
    if (previous) first = Math.max(first,previous+1);
    const seed = profile.params.seed;
    if (Number.isSafeInteger(seed) && seed >= 0 && seed <= maxSeed) manual.add(seed);
  }
  const used = new Set(seeds.values());
  return Array.from({length:repeats},(_,i)=>{
    const round = first + i;
    let seed = seeds.get(round);
    if (seed == null) {
      if (round === 1 && manual.size === 1) seed = [...manual][0];
      else {
        do { seed = randomInt(maxSeed + 1); } while (used.has(seed));
      }
      used.add(seed);
    }
    return {round,seed};
  });
}

// One immutable prompt per user turn. The regular thread response contains
// only the lineup and job IDs, never the potentially very long prompt.
export const comparisonSchema = `
CREATE TABLE IF NOT EXISTS comparison_sets(
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  parent TEXT UNIQUE NOT NULL REFERENCES turns ON DELETE CASCADE,
  candidates TEXT NOT NULL, status TEXT NOT NULL, kept TEXT REFERENCES turns ON DELETE SET NULL,
  frozen BLOB
);
CREATE INDEX IF NOT EXISTS comparison_chat ON comparison_sets(chat);
CREATE TABLE IF NOT EXISTS comparison_inputs(
  job TEXT PRIMARY KEY, test TEXT NOT NULL REFERENCES comparison_sets ON DELETE CASCADE,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS comparison_inputs_test ON comparison_inputs(test);
`;

const pack = (data) => deflateSync(JSON.stringify(data), { level: 1 });
const unpack = (data) => JSON.parse(inflateSync(data).toString());
const decode = ({ candidates, ...row }) => ({ ...row, candidates: JSON.parse(candidates) });
const fields = 'id,parent,candidates,status,kept,frozen IS NOT NULL AS saved';

export function comparisons({ one, all, run }) {
  function migrate() {
    // The previous version retained one queue per chat. Recover earlier
    // groups from attributed jobs too, without inventing unavailable inputs.
    if (!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comparisons'")) return;
    const rows = all(`SELECT j.chat,t.parent,j.id AS job,j.model,m.connection,m.preset,
      json_extract(g.data,'$.comparison') AS test,json_extract(g.data,'$.candidate') AS name,
      json_extract(g.data,'$.cost') AS cost, c.name AS server
      FROM jobs j JOIN turns t ON t.id=j.target JOIN generation_settings g ON g.job=j.id
      LEFT JOIN job_models m ON m.job=j.id LEFT JOIN connections c ON c.id=m.connection
      WHERE j.mode='compare' AND t.parent IS NOT NULL ORDER BY j.rowid`);
    const groups = new Map();
    for (const { chat, parent, test, ...item } of rows) {
      if (!test) continue;
      if (!groups.has(test)) groups.set(test, { chat, parent, items: [] });
      groups.get(test).items.push(item);
    }
    const recent = all('SELECT * FROM comparisons WHERE parent IS NOT NULL').map(decode);
    const insert = (id, chat, parent, items, status, kept) =>
      run('INSERT OR IGNORE INTO comparison_sets VALUES(?,?,?,?,?,?,NULL)',
        id, chat, parent, JSON.stringify(items), status, kept);
    for (const group of recent) {
      const old = new Map(groups.get(group.id)?.items.map((item) => [item.job, item]));
      group.candidates = group.candidates.map((item) => ({ ...old.get(item.job), ...item }));
      groups.delete(group.id);
    }
    for (const [id, { chat, parent, items }] of groups) insert(id, chat, parent, items, 'done', null);
    for (const g of recent) insert(g.id, g.chat, g.parent, g.candidates, g.status, g.kept);
    run('DROP TABLE comparisons');
  }

  function list(chat) {
    return all('SELECT ' + fields + ' FROM comparison_sets WHERE chat=? ORDER BY rowid', chat)
      .map(decode);
  }
  function get(chat, id) {
    const row = one('SELECT ' + fields + ',frozen FROM comparison_sets WHERE chat=? AND id=?', chat, id);
    if (!row) throw Error('This comparison is no longer available.');
    return decode({ ...row, frozen: row.frozen && unpack(row.frozen) });
  }
  function start(id, chat, parent, candidates, frozen) {
    run(`INSERT INTO comparison_sets VALUES(?,?,?,?,'running',NULL,?)
      ON CONFLICT(id) DO UPDATE SET candidates=excluded.candidates,status='running',
      frozen=coalesce(comparison_sets.frozen,excluded.frozen)`,
      id, chat, parent, JSON.stringify(candidates), frozen ? pack(frozen) : null);
  }
  function backup(chat) {
    return list(chat).map((group) => {
      const frozen = one('SELECT frozen FROM comparison_sets WHERE id=?', group.id).frozen;
      return { ...group, frozen: frozen && unpack(frozen),
        inputs: all('SELECT job,data FROM comparison_inputs WHERE test=?', group.id) };
    });
  }
  function restore(chat, sets, mapped, jobs) {
    const tests = new Map();
    for (const group of sets || []) {
      const id = uid();
      tests.set(group.id, id);
      const frozen = group.frozen;
      for (const message of frozen?.report.messages || []) {
        if (message.turn) message.turn = mapped(message.turn);
        if (message.image) message.image = mapped(message.image);
      }
      const candidates = group.candidates.map((item) => ({ ...item, job: jobs.get(item.job), ...(item.turn ? { turn: mapped(item.turn) } : {}) }));
      start(id, chat, mapped(group.parent), candidates, frozen);
      run('UPDATE comparison_sets SET status=?,kept=? WHERE id=?',
        group.status === 'running' ? 'interrupted' : group.status, mapped(group.kept), id);
      for (const { job, data } of group.inputs)
        if (jobs.has(job)) run('INSERT INTO comparison_inputs VALUES(?,?,?)', jobs.get(job), id, data);
    }
    return tests;
  }
  return { migrate, list, get, start, backup, restore };
}
