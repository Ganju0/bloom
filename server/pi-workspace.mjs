import { randomUUID } from 'node:crypto';

export const piWorkspaceSchema = `
CREATE TABLE IF NOT EXISTS pi_context (
  session_id TEXT PRIMARY KEY REFERENCES pi_sessions ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  instructions TEXT NOT NULL,
  skills TEXT NOT NULL,
  summary TEXT NOT NULL,
  covered INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pi_run_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES pi_jobs ON DELETE CASCADE,
  tool TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pi_run_events_job ON pi_run_events(job_id,at);
`;

function check(ok, message) {
  if (!ok) throw Error(message);
}

function clean(value, max, label) {
  check(typeof value === 'string' && value.length <= max, `Use up to ${max} characters for ${label}.`);
  return value.trim();
}

export function createPiWorkspace({ one, all, run, changed, transaction, activeRuns, ensureSession }) {
  function context(sessionId) {
    const row = one('SELECT revision,instructions,skills,summary,covered FROM pi_context WHERE session_id=?', sessionId);
    return row ? { ...row, skills: JSON.parse(row.skills) } :
      { revision: 0, instructions: '', skills: [], summary: '', covered: 0 };
  }

  function checkSnapshot(p) {
    const session = ensureSession(p.sessionId);
    check(!activeRuns.has(session.id), 'Wait for Pi to finish or stop the run first.');
    const last = one('SELECT id FROM pi_messages WHERE session_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1', session.id);
    check((last?.id || '') === p.lastMessageId && context(session.id).revision === p.revision,
      'This session changed. Reopen it before saving.');
    return session;
  }

  function configure(p) {
    const session = checkSnapshot(p);
    const title = clean(p.title, 80, 'the session name');
    check(title, 'Name this session.');
    const instructions = clean(p.instructions, 8000, 'project instructions');
    check(Array.isArray(p.skills) && p.skills.length <= 16, 'Add up to 16 skills.');
    const skills = p.skills.map((skill) => {
      const name = clean(skill?.name, 64, 'the skill name');
      const text = clean(skill.text, 4000, 'each skill');
      check(name && text, 'Enter a name and instructions for each skill.');
      return { name, text, enabled: skill.enabled === true };
    });
    const summary = clean(p.summary, 8000, 'the recap');
    const count = one('SELECT COUNT(*) AS n FROM pi_messages WHERE session_id=?', session.id).n;
    const previous = context(session.id);
    const covered = !summary ? 0 : p.compact ? count : previous.covered;
    check(!summary || covered > 0, 'Choose Compact context to use a recap.');
    transaction(() => {
      run('INSERT OR REPLACE INTO pi_context VALUES(?,?,?,?,?,?)', session.id, previous.revision + 1,
        instructions, JSON.stringify(skills), summary, covered);
      run('UPDATE pi_sessions SET title=?,updated_at=? WHERE id=?', title, Date.now(), session.id);
    });
    changed();
    return context(session.id);
  }

  // Copy readable history and project settings. Running jobs, grants, drafts,
  // pending approvals, result receipts and writable resources stay at source.
  function fork(p) {
    const source = checkSnapshot(p);
    const id = randomUUID();
    const now = Date.now();
    transaction(() => {
      run('INSERT INTO pi_sessions VALUES(?,?,?,?)', id, ('Fork · ' + source.title).slice(0, 80), now, now);
      run(`INSERT INTO pi_context SELECT ?,1,instructions,skills,summary,covered
           FROM pi_context WHERE session_id=?`, id, source.id);
      for (const message of all('SELECT * FROM pi_messages WHERE session_id=? ORDER BY created_at,rowid', source.id)) {
        const copy = randomUUID();
        run('INSERT INTO pi_messages VALUES(?,?,?,?,?,?)', copy, id, message.role,
          message.content, message.tool_events, message.created_at);
        run('INSERT INTO pi_replay SELECT ?,destination,data FROM pi_replay WHERE message=?', copy, message.id);
      }
    });
    changed();
    return { id };
  }

  function prompt(sessionId, base, destination) {
    const { instructions, skills, summary, covered } = context(sessionId);
    const systemPrompt = [
      base, instructions && 'Project instructions:\n' + instructions,
      ...skills.filter(s => s.enabled).map(s => 'Skill — ' + s.name + '\n' + s.text),
    ].filter(Boolean).join('\n\n');
    const history = all(
      'SELECT id,role,content,created_at AS createdAt FROM pi_messages WHERE session_id=? ORDER BY created_at,rowid LIMIT -1 OFFSET ?',
      sessionId, covered,
    );
    if (summary) history.unshift({ role: 'user', content: 'Earlier conversation recap:\n' + summary });
    function lookup(index) {
      const id = history[index]?.id;
      if (!id || !destination) return;
      const row = one('SELECT data FROM pi_replay WHERE message=? AND destination=?', id, destination);
      return row && JSON.parse(row.data);
    }
    return { systemPrompt, history, lookup };
  }

  function log(jobId, { tool, status, summary = '', at = Date.now() }) {
    const id = randomUUID();
    run('INSERT INTO pi_run_events VALUES(?,?,?,?,?,?)', id, jobId, tool, status, summary, at);
    return id;
  }

  function steer(p) {
    const entry = activeRuns.get(p.sessionId);
    check(entry?.enqueue && entry.jobId === p.jobId && !entry.controller.signal.aborted,
      'This run is no longer accepting messages.');
    const text = clean(p.text, 12000, 'a message');
    check(text && ['steer', 'followUp'].includes(p.mode), 'Choose Steer or Queue and enter a message.');
    const id = log(p.jobId, { tool: p.mode, status: 'queued', summary: text });
    entry.enqueue(p.mode, { role: 'user', content: text, timestamp: Date.now(), queueId: id });
    changed();
    return { id };
  }

  function assistant(sessionId, text, now, destination, replay, events = null) {
    const id = randomUUID();
    run('INSERT INTO pi_messages VALUES(?,?,?,?,?,?)', id, sessionId, 'assistant', text,
      events?.length ? JSON.stringify(events) : null, now);
    if (destination && replay)
      run('INSERT INTO pi_replay VALUES(?,?,?)', id, destination, JSON.stringify(replay));
  }

  function delivered(sessionId, message, previousAnswer, destination, replay) {
    const now = Date.now();
    transaction(() => {
      if (previousAnswer) assistant(sessionId, previousAnswer, now, destination, replay);
      run('INSERT INTO pi_messages VALUES(?,?,?,?,NULL,?)', message.queueId, sessionId, 'user', message.content, now);
      run("UPDATE pi_run_events SET status='delivered' WHERE id=?", message.queueId);
      run('UPDATE pi_sessions SET updated_at=? WHERE id=?', now, sessionId);
    });
    changed();
  }

  function progress(job) {
    const entry = activeRuns.get(job.sessionId);
    const current = entry?.jobId === job.id ? entry : null;
    const events = all('SELECT tool,status,summary,at FROM pi_run_events WHERE job_id=? ORDER BY at,rowid', job.id);
    return { ...job, events, canSteer: Boolean(current?.enqueue), liveText: current?.liveText || '' };
  }

  return { context, configure, fork, prompt, log, steer, assistant, delivered, progress };
}
