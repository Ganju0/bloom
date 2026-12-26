// The review command is read-only. It never starts Bloom or touches running jobs.
import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { readPlan } from './plan.mjs';

const file = join(process.env.BLOOM_A_DATA || join(homedir(), '.bloom-a'), 'bloom.db');
if (!existsSync(file)) console.log('The local database has not been created.');
else {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const titles = new Map(readPlan().map((t) => [t.id, t.title]));
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='plan_comments'")
      .get();
    const rows = exists
      ? db.prepare('SELECT * FROM plan_comments WHERE resolved=0 ORDER BY created').all()
      : [];
    for (const row of rows)
      console.log(
        JSON.stringify({
          topic: row.topic,
          title: titles.get(row.topic) || row.title,
          date: new Date(Number(row.created)).toISOString(),
          comment: row.body,
        }),
      );
    console.log(rows.length + ' open plan comments.');
  } finally {
    db.close();
  }
}
