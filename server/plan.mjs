import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export function parsePlan(markdown) {
  const sections = [];
  let group = '';
  for (const chunk of markdown
    .replaceAll('\r\n', '\n')
    .trim()
    .split(/\n(?=##+ )/)) {
    if (chunk.startsWith('# ')) continue;
    if (chunk.startsWith('## ')) {
      group = chunk.slice(3).trim();
      continue;
    }
    const [heading, meta, ...lines] = chunk.split('\n');
    const match = meta?.match(
      /^<!-- ([a-z][a-z0-9-]*) \| (In progress|Planned|Decision|Review|Verified) \| (.+) -->$/,
    );
    const [goal, today, next, ...extra] = lines
      .join('\n')
      .trim()
      .split(/\n\s*\n/);
    if (
      !group ||
      !match ||
      !heading.startsWith('### ') ||
      !goal ||
      !today?.startsWith('Today • ') ||
      !next?.startsWith('Next • ') ||
      extra.length ||
      sections.some((s) => s.id === match[1])
    )
      throw Error('Check plan topic ' + heading);
    const [, id, status, source] = match;
    sections.push({
      id,
      group,
      title: heading.slice(4),
      status,
      source,
      goal,
      today: today.slice(8),
      next: next.slice(7),
    });
  }
  if (!sections.length) throw Error('Empty project plan');
  return sections;
}
export const readPlan = () =>
  parsePlan(readFileSync(new URL('../docs/PROJECT-PLAN.md', import.meta.url), 'utf8'));

export function planStorage(db, changed) {
  db.exec(`CREATE TABLE IF NOT EXISTS plan_comments(
 id TEXT PRIMARY KEY, topic TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
 created INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, resolved INTEGER NOT NULL DEFAULT 0)`);
  const list = () => db.prepare('SELECT * FROM plan_comments ORDER BY created DESC,rowid DESC').all();
  function write(p) {
    const id = p.id || randomUUID();
    const body = typeof p.body === 'string' ? p.body.trim() : '';
    if (['add', 'edit'].includes(p.operation) && (!body || body.length > 5000))
      throw Error('Write a comment of 1 to 5,000 characters.');
    if (p.operation === 'add') {
      const topic = readPlan().find((t) => t.id === p.topic);
      if (!topic || p.id) throw Error('Unknown plan topic. Refresh the plan.');
      db.prepare('INSERT INTO plan_comments(id,topic,title,body,created) VALUES(?,?,?,?,?)').run(
        id,
        topic.id,
        topic.title,
        body,
        Date.now(),
      );
    } else {
      const args = [id, p.revision];
      let result;
      if (p.operation === 'edit')
        result = db
          .prepare('UPDATE plan_comments SET body=?,revision=revision+1 WHERE id=? AND revision=?')
          .run(body, ...args);
      else if (p.operation === 'resolve' && typeof p.resolved === 'boolean')
        result = db
          .prepare('UPDATE plan_comments SET resolved=?,revision=revision+1 WHERE id=? AND revision=?')
          .run(Number(p.resolved), ...args);
      else if (p.operation === 'delete')
        result = db.prepare('DELETE FROM plan_comments WHERE id=? AND revision=?').run(...args);
      else throw Error('Unknown comment action.');
      if (!result.changes)
        throw Error('This comment changed on another device. Review the latest version before saving.');
    }
    changed('', 'plan');
    return { id };
  }
  return { list, write };
}
