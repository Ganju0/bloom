import { useState } from 'react';
import { api } from './api';
import type { PiJob, PiSession, ToolEvent } from './pi-agent';
import { Icon } from './ui';

export type PiContext = {
  revision: number;
  instructions: string;
  skills: { name: string; text: string; enabled: boolean }[];
  summary: string;
  covered: number;
};

export function sessionSnapshot(session: PiSession) {
  return { sessionId: session.id, revision: session.context.revision, lastMessageId: session.messages.at(-1)?.id || '' };
}

export function SessionSearch({ sessions, current, select }: {
  sessions: PiSession[];
  current: string;
  select: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const results = sessions.flatMap(s => {
    const hit = term && s.messages.find(m => m.content.toLowerCase().includes(term));
    if (!hit && !s.title.toLowerCase().includes(term)) return [];
    const content = hit ? hit.content : s.messages.at(-1)?.content || '';
    const start = Math.max(0, content.toLowerCase().indexOf(term) - 30);
    return [{ s, snippet: content.slice(start, start + 120) }];
  });
  return <>
    <input autoFocus type="search" placeholder="Search names and messages" aria-label="Search Pi sessions"
      value={query} onChange={e => setQuery(e.target.value)} />
    {results.map(({ s, snippet }) => (
      <button key={s.id} type="button" className="piSearchResult" aria-current={s.id === current} onClick={() => select(s.id)}>
        <span className="stack compact">
          <strong>{s.title}</strong>
          {s.latestJob?.status === 'running' && <small>Running</small>}
          {s.latestJob?.status === 'queued' && <small>Waiting for model</small>}
          {snippet && snippet !== s.title && <small>{snippet}</small>}
        </span>
        {s.id === current && <Icon name="Check" />}
      </button>
    ))}
    {!results.length && <p>No sessions match your search.</p>}
  </>;
}

export function SessionOptions({ open, directSave, setDirectSave }: {
  open: (panel: 'Context & skills' | 'Run log') => void;
  directSave: boolean;
  setDirectSave: (enabled: boolean) => void;
}) {
  return <div className="stack piOptions">
    <button type="button" onClick={() => open('Context & skills')}>
      <Icon name="SlidersHorizontal" /> Context &amp; skills <i /><Icon name="ChevronRight" />
    </button>
    <button type="button" onClick={() => open('Run log')}>
      <Icon name="Activity" /> Run log <i /><Icon name="ChevronRight" />
    </button>
    <button type="button" role="switch" aria-checked={directSave}
      aria-describedby="piSaveHint" onClick={() => setDirectSave(!directSave)}>
      <Icon name="Save" /> Direct save for HTML apps <i /><b className="switchRail" />
    </button>
    <small id="piSaveHint">{directSave
      ? 'Pi installs changes immediately. You can roll back in Versions.'
      : 'You review changes before installing them.'}</small>
  </div>;
}

export function SessionSettings({ session, running, saved, fork }: {
  session: PiSession;
  running: boolean;
  saved: () => Promise<void>;
  fork: () => void;
}) {
  // Capture the revision with the form. A poll while typing must never turn
  // an old recap into an approval to omit a newer message on another device.
  const [snapshot] = useState(() => sessionSnapshot(session));
  const [title, setTitle] = useState(session.title);
  const [instructions, setInstructions] = useState(session.context.instructions);
  const [skills, setSkills] = useState(session.context.skills);
  const [summary, setSummary] = useState(session.context.summary);
  const [compact, setCompact] = useState(false);
  const [restore, setRestore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const covered = compact ? session.messages.length : restore ? 0 : session.context.covered;
  const dirty = title !== session.title || instructions !== session.context.instructions ||
    summary !== session.context.summary || compact || JSON.stringify(skills) !== JSON.stringify(session.context.skills);
  const chars = session.messages.slice(covered).reduce((n, m) => n + m.content.length, summary.length);
  const updateSkill = (i: number, change: Partial<PiContext['skills'][number]>) =>
    setSkills(prev => prev.map((s, j) => j === i ? { ...s, ...change } : s));

  async function save() {
    setSaving(true);
    setError('');
    try {
      await api('piConfigure', { ...snapshot, title, instructions, skills, summary, compact });
      await saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack piSettings" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="row">
        <label className="stack compact">Session name
          <input required maxLength={80} value={title} onChange={e => setTitle(e.target.value)} />
        </label>
        <button type="button" disabled={running || saving || dirty} onClick={fork}
          title="Copy the saved transcript and project settings into a new session">Fork session</button>
      </div>
      {dirty && <small>Save changes before forking this session.</small>}
      <section className="stack compact">
        <strong>Conversation context</strong>
        <small>{session.messages.length - covered} of {session.messages.length} messages
          {covered > 0 ? ' + recap' : ''} · {chars.toLocaleString()} characters</small>
        {covered > 0 && (
          <label className="stack compact">Recap of the first {covered} messages
            <textarea required rows={4} maxLength={8000} placeholder="What should Pi remember?"
              value={summary} onChange={e => setSummary(e.target.value)} />
            <small>Pi gets this recap in place of those messages. You can still read the full history.</small>
          </label>
        )}
        <div className="row">
          {session.messages.length > covered && (
            <button type="button" onClick={() => setCompact(true)}>Compact context</button>
          )}
          {covered > 0 && (
            <button type="button" onClick={() => { setCompact(false); setRestore(true); setSummary(''); }}>Use full history</button>
          )}
        </div>
      </section>
      <label className="stack compact">Project instructions
        <textarea rows={3} maxLength={8000} value={instructions} placeholder="How should Pi work in this session?"
          onChange={e => setInstructions(e.target.value)} />
      </label>
      <section className="stack">
        <strong>Skills</strong>
        <small>Pi gets the instructions for each enabled skill with every request in this session.</small>
        {skills.map((s, i) => (
          <div key={i} className="stack compact">
            <input aria-label="Skill name" required placeholder="Skill name" value={s.name} maxLength={64}
              onChange={e => updateSkill(i, { name: e.target.value })} />
            <textarea aria-label="Skill instructions" required rows={3} placeholder="Steps for Pi to follow" value={s.text}
              maxLength={4000} onChange={e => updateSkill(i, { text: e.target.value })} />
            <div className="row">
              <button type="button" role="switch" aria-checked={s.enabled} aria-label={'Enable ' + (s.name || 'skill')}
                onClick={() => updateSkill(i, { enabled: !s.enabled })}>{s.enabled ? 'On' : 'Off'}<b className="switchRail" /></button>
              <button type="button" onClick={() => setSkills(skills.filter((_, j) => i !== j))}>Remove skill</button>
            </div>
          </div>
        ))}
        {skills.length < 16 && <button type="button" onClick={() => setSkills([...skills, { name: '', text: '', enabled: true }])}>
          Add skill
        </button>}
      </section>
      {error && <small role="alert">{error}</small>}
      <button className="primary" disabled={saving || running || (covered > 0 && !summary.trim())} type="submit">
        {running ? 'Wait for Pi to finish' : saving ? 'Saving…' : 'Save session'}
      </button>
    </form>
  );
}

const jobLabels = {
  queued: 'Waiting for model', running: 'Working', done: 'Done',
  failed: 'Failed', interrupted: 'Interrupted', cancelled: 'Stopped',
};

function LogEvent({ event, finished }: { event: ToolEvent; finished: boolean }) {
  const name = event.tool === 'steer' ? 'Steering' : event.tool === 'followUp' ? 'Follow-up' : event.tool.replaceAll('_', ' ');
  const status = event.status === 'queued' && finished ? 'not delivered' :
    event.status === 'running' ? 'started' : event.status === 'ok' ? 'done' : event.status;
  return <div className="stack compact piLogEvent">
    <small>{name} · {status}</small>
    {event.summary && <div>{event.summary}</div>}
  </div>;
}

export function RunLog({ jobs }: { jobs: PiJob[] }) {
  if (!jobs.length) return <p>Send a message to see Pi’s progress here.</p>;
  return <>{jobs.map((job, i) => {
    const live = ['queued', 'running'].includes(job.status);
    return (
      <details key={job.id} open={i === 0} className="piRun">
        <summary>{jobLabels[job.status]} · {new Date(job.createdAt).toLocaleString()}</summary>
        <div className="stack compact">
          {!live && <strong>{job.label}</strong>}
          <small>{job.chars.toLocaleString()} characters
            {job.inputTokens != null && ` · ${job.inputTokens.toLocaleString()} tokens in`}
            {job.outputTokens != null && ` · ${job.outputTokens.toLocaleString()} out`}</small>
          {job.events.map((event, j) => <LogEvent key={j} event={event} finished={!live} />)}
          {job.liveText && <div>{job.liveText}</div>}
          {job.status === 'failed' && job.error && <span role="alert">{job.error}</span>}
        </div>
      </details>
    );
  })}</>;
}
