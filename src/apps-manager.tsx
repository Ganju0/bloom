import { useLayoutEffect, useRef, useState } from 'react';
import { BUILTIN_APP_IDS } from '../server/app-tools.mjs';
import { api, type ActiveJob, type EventRule, type EventRuleRun, type InstalledApp } from './api';
import { LinkRow } from './menus';
import { Btn } from './ui';

const KIND_LABELS: Record<InstalledApp['kind'], string> = {
  window: 'Window',
  background: 'Background',
  hybrid: 'Window + Background',
};

const KIND_ICONS: Record<InstalledApp['kind'], 'Layers' | 'Cpu' | 'Sparkles'> = {
  window: 'Layers',
  background: 'Cpu',
  hybrid: 'Sparkles',
};

// Keep the names used by AI Access and the launcher. Custom tools keep their own metadata.
const builtins: Record<string, { name: string; icon: string; hint?: string }> = {
  [BUILTIN_APP_IDS.notes]: { name: 'Room notes', icon: 'FileText' },
  [BUILTIN_APP_IDS.files]: { name: 'Shared Files', icon: 'Folder' },
  [BUILTIN_APP_IDS.memory]: { name: 'Character memory', icon: 'Brain' },
  [BUILTIN_APP_IDS.character]: { name: 'Character card editing', icon: 'CircleUserRound' },
  [BUILTIN_APP_IDS.comfy]: { name: 'Media Studio', icon: 'Images' },
  [BUILTIN_APP_IDS.extensions]: { name: 'Chat extensions', icon: 'Layers' },
  [BUILTIN_APP_IDS.view]: { name: 'Live views', icon: 'PanelsTopLeft', hint: 'Pausing cancels updates in progress.' },
  [BUILTIN_APP_IDS.desktop]: { name: 'Desktop styling', icon: 'Palette' },
  [BUILTIN_APP_IDS.canvas]: { name: 'Canvas & HTML Apps', icon: 'AppWindow', hint: 'Pausing stops app tasks and sharing.' },
};

function toolName(app: InstalledApp) {
  return app.builtin ? builtins[app.id]?.name ?? app.name : app.name;
}

const JOB_KIND_LABELS: Record<ActiveJob['kind'], string> = {
  chat: 'Chat',
  summary: 'Summary',
  title: 'Title',
  compare: 'Compare',
  helper: 'Helper',
  comfy: 'Studio',
  vault: 'App task',
};

export function InstalledAppsManager({
  apps,
  activeJobs = [],
  eventRules = [],
  eventRuleRuns = [],
  roomId,
  refresh,
}: {
  apps: InstalledApp[];
  activeJobs?: ActiveJob[];
  eventRules?: EventRule[];
  eventRuleRuns?: EventRuleRun[];
  roomId?: string;
  refresh: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'background' | 'paused'>('all');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, showError] = useState({ message: '', tool: '' });
  const setError = (message: string, tool = '') => showError({ message, tool });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<InstalledApp['kind']>('background');
  const [author, setAuthor] = useState('Owner');
  const [version, setVersion] = useState('1.0.0');
  const [trigger, setTrigger] = useState('');
  const [effect, setEffect] = useState('');
  const [accessText, setAccessText] = useState('');

  // Automated local event rules state
  const [addingRule, setAddingRule] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleTrigger, setRuleTrigger] = useState<'phrase_match' | 'timer'>('phrase_match');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleIntervalSec, setRuleIntervalSec] = useState('60');
  const [ruleEffect, setRuleEffect] = useState<'add_note' | 'queue_notice'>('add_note');
  const [noteTitle, setNoteTitle] = useState('Rule note');
  const [noteBody, setNoteBody] = useState('');
  const [noticeText, setNoticeText] = useState('');
  const [callBudget, setCallBudget] = useState('10');

  const selected = selectedId ? apps.find((a) => a.id === selectedId) : undefined;
  const panel = useRef<HTMLDivElement>(null);
  const previousTool = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    // Details replace a potentially long, scrolled list on the same Settings page.
    const root = panel.current;
    const page = root?.closest('.page');
    if (!root || !page || page.hasAttribute('inert')) return;
    if (selected) {
      previousTool.current = selected.id;
      page.scrollTop = 0;
      root.querySelector('button')?.focus({ preventScroll: true });
    } else if (previousTool.current) {
      const row = root.querySelector<HTMLButtonElement>(`[data-tool="${CSS.escape(previousTool.current)}"] button`);
      const target = row ?? root.querySelector<HTMLButtonElement>('.toolFilters [aria-pressed=true]');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      previousTool.current = undefined;
    }
  }, [selected?.id]);
  const pausedCount = apps.filter((a) => a.paused).length;
  const bgCount = apps.filter((a) => a.kind === 'background' || a.kind === 'hybrid').length;
  const visible = apps.filter((a) => {
    if (filter === 'paused') return a.paused;
    if (filter === 'background') return a.kind === 'background' || a.kind === 'hybrid';
    return true;
  });
  const roomRules = eventRules.filter((r) => !roomId || r.room === null || r.room === roomId);
  const roomRuns = eventRuleRuns.filter((r) => !roomId || r.room === null || r.room === roomId).slice(0, 8);

  async function cancelJob(job: ActiveJob) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const res = await api<{ stopped?: number }>('stop', { job: job.id, kind: job.kind });
      await refresh();
      setStatus(res?.stopped === 0 ? 'Job already finished.' : `Cancelled ${JOB_KIND_LABELS[job.kind]}: ${job.label}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel job.');
    } finally {
      setBusy(false);
    }
  }

  async function cancelAllJobs() {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('stop', {});
      await refresh();
      setStatus('Stopped all active jobs.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not stop jobs.');
    } finally {
      setBusy(false);
    }
  }

  async function togglePause(app: InstalledApp) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('appPause', { id: app.id, paused: !app.paused });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update tool state.', app.id);
    } finally {
      setBusy(false);
    }
  }

  async function removeApp(app: InstalledApp) {
    if (busy || app.builtin) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('appRemove', { id: app.id });
      setSelectedId(null);
      await refresh();
      setStatus(`Removed ${app.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove tool.');
    } finally {
      setBusy(false);
    }
  }

  async function submitInstall(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const rules = trigger.trim() || effect.trim() ? [{ trigger: trigger.trim(), condition: '', effect: effect.trim() }] : [];
      const access = accessText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api<InstalledApp>('appInstall', {
        name: name.trim(),
        kind,
        version: version.trim() || '1.0.0',
        author: author.trim() || 'Owner',
        rules,
        access,
      });
      setName('');
      setTrigger('');
      setEffect('');
      setAccessText('');
      setAdding(false);
      await refresh();
      setSelectedId(created.id);
      setStatus(`Installed ${created.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not register tool.');
    } finally {
      setBusy(false);
    }
  }

  async function submitRule(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ruleName.trim() || !rulePattern.trim()) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const intervalMs = Math.max(1000, Math.round((Number(ruleIntervalSec) || 60) * 1000));
      await api('eventRuleCreate', {
        room: roomId || null,
        name: ruleName.trim(),
        author: 'owner',
        trigger: ruleTrigger,
        pattern: rulePattern.trim(),
        condition: ruleTrigger === 'timer' ? { intervalMs } : { caseSensitive: false },
        effect: ruleEffect,
        effectConfig:
          ruleEffect === 'add_note'
            ? { title: noteTitle.trim() || 'Rule note', body: noteBody.trim() || rulePattern.trim() }
            : { notice: noticeText.trim() || ruleName.trim() },
        callBudget: Math.max(1, Math.min(1000, Math.round(Number(callBudget) || 10))),
      });
      setRuleName('');
      setRulePattern('');
      setNoteBody('');
      setNoticeText('');
      setAddingRule(false);
      await refresh();
      setStatus('Saved automated rule');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save rule.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleRulePause(rule: EventRule) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('eventRulePause', { id: rule.id, paused: !rule.paused });
      await refresh();
      setStatus(rule.paused ? `Resumed rule ${rule.name}` : `Paused rule ${rule.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update rule.');
    } finally {
      setBusy(false);
    }
  }

  async function resetRuleBudget(rule: EventRule) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('eventRuleResetBudget', { id: rule.id });
      await refresh();
      setStatus(`Reset budget for ${rule.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reset budget.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteRule(rule: EventRule) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api('eventRuleDelete', { id: rule.id });
      await refresh();
      setStatus(`Deleted rule ${rule.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete rule.');
    } finally {
      setBusy(false);
    }
  }

  if (selected) {
    return (
      <div className="stack installedAppDetail" ref={panel}>
        <div className="row">
          <Btn icon="ArrowLeft" label="Back to installed tools" run={() => { setSelectedId(null); setError(''); }} />
          <strong>{toolName(selected)}</strong>
          <i />
          <small>{selected.paused ? 'Paused' : 'Active'}</small>
        </div>
        {selected.description && <small>{selected.description}</small>}
        <div className="group">
          {!selected.builtin && (
            <>
              <div className="row">
                <span>Kind</span>
                <i />
                <small>{KIND_LABELS[selected.kind]}</small>
              </div>
              <div className="row">
                <span>Version</span>
                <i />
                <small>{selected.version}</small>
              </div>
              <div className="row">
                <span>Author</span>
                <i />
                <small>{selected.author}</small>
              </div>
            </>
          )}
          <div className="row">
            <span>Last run</span>
            <i />
            <small>{selected.lastRunAt ? new Date(selected.lastRunAt).toLocaleString() : 'Never run'}</small>
          </div>
        </div>
        <div className="stack compact">
          <strong>Access</strong>
          {selected.access.length ? (
            <div className="group">
              {selected.access.map((scope, i) => (
                <div className="row" key={i}>
                  <small>{scope}</small>
                </div>
              ))}
            </div>
          ) : (
            <small>No special access declared.</small>
          )}
        </div>
        <div className="stack compact">
          <strong>How it works</strong>
          {!selected.builtin && <small>This description doesn’t run any actions. Set those up in Automated rules.</small>}
          {selected.rules.length ? (
            <div className="group">
              {selected.rules.map((r, i) => (
                <div className="stack compact" key={i}>
                  <small>
                    <strong>When:</strong> {r.trigger || 'Manual'}
                  </small>
                  {r.condition && (
                    <small>
                      <strong>If:</strong> {r.condition}
                    </small>
                  )}
                  <small>
                    <strong>Then:</strong> {r.effect || 'No effect recorded'}
                  </small>
                </div>
              ))}
            </div>
          ) : (
            <small>No behavior notes recorded.</small>
          )}
        </div>
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={() => togglePause(selected)}>
            {selected.paused ? 'Resume' : 'Pause'}
          </button>
          {!selected.builtin ? (
            <button type="button" className="quiet" disabled={busy} onClick={() => removeApp(selected)}>
              Remove
            </button>
          ) : (
            <small>Built-in tool</small>
          )}
        </div>
        {status && <small role="status">{status}</small>}
        {error.message && <small role="alert">{error.message}</small>}
      </div>
    );
  }

  return (
    <div className="stack installedAppsSection" ref={panel}>
      <div className="row activeJobsHead">
        <h3>Active jobs{activeJobs.length ? ` (${activeJobs.length})` : ''}</h3>
        <i />
        {!activeJobs.length && <small>None in any room</small>}
        {activeJobs.length > 1 && (
          <button type="button" className="quiet" disabled={busy} onClick={cancelAllJobs}>
            Stop all
          </button>
        )}
      </div>
      {activeJobs.length > 0 && (
        <div className="group activeJobsList">
          {activeJobs.map((j) => (
            <div className="row" key={j.kind + ':' + j.id} style={{ justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', padding: '8px 10px' }}>
              <div className="stack compact" style={{ minWidth: 0, flex: 1 }}>
                <strong style={{ overflowWrap: 'anywhere' }}>{JOB_KIND_LABELS[j.kind]} · {j.label}</strong>
                <small>{j.roomName}{j.model ? ` · ${j.model}` : ''} · {j.status}</small>
              </div>
              <button type="button" className="quiet" disabled={busy} onClick={() => cancelJob(j)}>
                Cancel
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="stack compact">
        <div className="row">
          <h3>Tools for all rooms</h3>
          <i />
          <button type="button" className="quiet" onClick={() => setAdding((v) => !v)}>
            {adding ? 'Cancel' : '+ Register'}
          </button>
        </div>
        <small>These switches leave each character’s permissions in AI Access unchanged.</small>
      </div>
      <div className="row toolFilters" role="group" aria-label="Filter installed tools">
        <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          All ({apps.length})
        </button>
        <button
          type="button"
          aria-pressed={filter === 'background'}
          onClick={() => setFilter('background')}
        >
          Background ({bgCount})
        </button>
        <button type="button" aria-pressed={filter === 'paused'} onClick={() => setFilter('paused')}>
          Paused ({pausedCount})
        </button>
      </div>
      {adding && (
        <form className="stack compact" onSubmit={submitInstall}>
          <label>
            Tool name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Promise tracker" required />
          </label>
          <div className="row">
            <label style={{ flex: 1 }}>
              Kind
              <select value={kind} onChange={(e) => setKind(e.target.value as InstalledApp['kind'])}>
                <option value="background">Background</option>
                <option value="window">Window</option>
                <option value="hybrid">Window + Background</option>
              </select>
            </label>
            <label style={{ flex: 1 }}>
              Version
              <input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" />
            </label>
          </div>
          <label>
            Author
            <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Owner or character" />
          </label>
          <label>
            Rule trigger
            <input value={trigger} onChange={(e) => setTrigger(e.target.value)} placeholder="On new message" />
          </label>
          <label>
            Rule effect
            <input value={effect} onChange={(e) => setEffect(e.target.value)} placeholder="Add due reminder note" />
          </label>
          <label>
            Access scopes (comma-separated)
            <input
              value={accessText}
              onChange={(e) => setAccessText(e.target.value)}
              placeholder="Room notes, Chat reminders"
            />
          </label>
          <button type="submit" className="primary" disabled={busy || !name.trim()}>
            Install tool
          </button>
        </form>
      )}
      <div className="group toolList">
        {visible.length ? (
          visible.map((app) => {
            const builtin = app.builtin ? builtins[app.id] : undefined;
            const label = toolName(app);
            return (
              <div className="toolRow" key={app.id} data-tool={app.id}>
                <LinkRow
                  icon={builtin?.icon ?? KIND_ICONS[app.kind]}
                  label={label}
                  detail={app.builtin ? (app.paused ? 'Paused' : builtin?.hint) :
                    `${app.author} · v${app.version}${app.paused ? ' · Paused' : ''}`}
                  run={() => {
                    setSelectedId(app.id);
                    setStatus('');
                    setError('');
                  }}
                />
                {app.builtin && (
                  <button type="button" className="toolToggle" role="switch" aria-label={label + ' in all rooms'}
                    aria-description={app.paused ? 'Resume' : builtin?.hint ?? 'Pause'}
                    aria-checked={!app.paused} disabled={busy} onClick={() => void togglePause(app)}>
                    <b className="switchRail" />
                  </button>
                )}
                {error.tool === app.id && <small role="alert">{error.message}</small>}
              </div>
            );
          })
        ) : (
          <small role="status">{filter === 'paused' ? 'No tools are paused.' : 'No tools match this filter.'}</small>
        )}
      </div>

      <div className="row">
        <h3>Automated rules</h3>
        <i />
        <button type="button" className="quiet" onClick={() => setAddingRule((v) => !v)}>
          {addingRule ? 'Cancel' : '+ Add rule'}
        </button>
      </div>
      <small>Bloom runs these rules on a timer or when you send a matching phrase, without calling a model.</small>
      {addingRule && (
        <form className="stack compact" onSubmit={submitRule}>
          <label>
            Rule name
            <input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Promise watcher" required />
          </label>
          <div className="row">
            <label style={{ flex: 1 }}>
              Trigger
              <select value={ruleTrigger} onChange={(e) => setRuleTrigger(e.target.value as 'phrase_match' | 'timer')}>
                <option value="phrase_match">Sent phrase</option>
                <option value="timer">Timer interval</option>
              </select>
            </label>
            <label style={{ flex: 1 }}>
              Effect
              <select value={ruleEffect} onChange={(e) => setRuleEffect(e.target.value as 'add_note' | 'queue_notice')}>
                <option value="add_note">Add room note</option>
                <option value="queue_notice">Queue notice</option>
              </select>
            </label>
          </div>
          <label>
            {ruleTrigger === 'phrase_match' ? 'Phrase to match' : 'Timer label'}
            <input
              value={rulePattern}
              onChange={(e) => setRulePattern(e.target.value)}
              placeholder={ruleTrigger === 'phrase_match' ? 'I promise' : 'harbor-bell'}
              required
            />
          </label>
          {ruleTrigger === 'timer' && (
            <label>
              Interval (seconds)
              <input
                type="number"
                min={1}
                value={ruleIntervalSec}
                onChange={(e) => setRuleIntervalSec(e.target.value)}
              />
            </label>
          )}
          {ruleEffect === 'add_note' ? (
            <>
              <label>
                Note title
                <input value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} placeholder="Promises" required />
              </label>
              <label>
                Note body
                <input value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Check the harbor" required />
              </label>
            </>
          ) : (
            <label>
              Notice text
              <input value={noticeText} onChange={(e) => setNoticeText(e.target.value)} placeholder="Reminder due" required />
            </label>
          )}
          <label>
            Call budget
            <input type="number" min={1} max={1000} value={callBudget} onChange={(e) => setCallBudget(e.target.value)} />
          </label>
          <button type="submit" className="primary" disabled={busy || !ruleName.trim() || !rulePattern.trim()}>
            Save rule
          </button>
        </form>
      )}
      <div className="group">
        {roomRules.length ? (
          roomRules.map((rule) => (
            <div className="stack compact" key={rule.id}>
              <div className="row">
                <strong>{rule.name}</strong>
                <i />
                <small>
                  {rule.paused ? 'Paused' : 'Active'} · {rule.callsUsed}/{rule.callBudget}
                </small>
              </div>
              <small>{rule.disclosure.startsBy}</small>
              <small>{rule.disclosure.canChange}</small>
              <div className="row">
                <button type="button" className="quiet" disabled={busy} onClick={() => toggleRulePause(rule)}>
                  {rule.paused ? 'Resume rule' : 'Pause rule'}
                </button>
                <button type="button" className="quiet" disabled={busy} onClick={() => resetRuleBudget(rule)}>
                  Reset budget
                </button>
                <button type="button" className="quiet" disabled={busy} onClick={() => deleteRule(rule)}>
                  Delete rule
                </button>
              </div>
            </div>
          ))
        ) : (
          <small>No automated rules configured for this room.</small>
        )}
      </div>
      {roomRuns.length > 0 && (
        <div className="stack compact">
          <strong>Recent rule runs</strong>
          <div className="group">
            {roomRuns.map((r) => (
              <div className="stack compact" key={r.id}>
                <small>
                  <strong>{r.status}</strong> · {r.reason} · {r.modelCalls} model calls
                </small>
                {r.output?.title && <small>Note: {r.output.title}</small>}
                {r.output?.notice && <small>Notice: {r.output.notice}</small>}
              </div>
            ))}
          </div>
        </div>
      )}

      {status && <small role="status">{status}</small>}
      {error.message && !error.tool && <small role="alert">{error.message}</small>}
    </div>
  );
}
