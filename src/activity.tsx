import { useState } from 'react';
import { piToolGrant } from '../server/app-tools.mjs';
import { branch, type InstalledApp, type Room, type Thread } from './api';
import { Btn } from './ui';
import './activity.css';

type Props = {
  room: Room;
  thread: Thread;
  installedApps?: InstalledApp[];
  model?: string;
  supported?: string[];
  comparing?: boolean;
  back: () => void;
  fromChat?: boolean;
  onManage?: () => void;
  stop?: { label: string; run: () => void };
};

const names: Record<string, string> = {
  notes: 'Room notes',
  files: 'Shared Files',
  character: 'Character card',
  view: 'Live view',
  values: 'Display values',
  memory: 'Memory',
  comfy: 'Media Studio',
  horde: 'AI Horde',
  canvas: 'Canvas',
  app: 'Live apps',
  desktop: 'Desktop styling',
  piWebApps: 'HTML Apps',
  piHost: 'Pi Agent & shell',
  job: 'Job diagnostics',
  unknown: 'Other',
};

function toolGroup(tool: string) {
  if (tool==='check_back') return 'app';
  return piToolGrant(tool) || tool.split('_')[0];
}

const statuses: Record<string, string> = {
  ok: 'Completed',
  done: 'Completed',
  error: 'Failed',
  unconfirmed: 'Unconfirmed',
  blocked: 'Blocked',
  stale: 'Outdated',
  invalid: 'Rejected',
  pending: 'Needs review',
  awaiting_approval: 'Needs approval',
  interrupted: 'Interrupted · check queue',
  staged: 'Staged',
  discarded: 'Discarded',
  proposed: 'Needs review',
  saved: 'Saved',
  applied: 'Applied',
  rejected: 'Discarded',
  expired: 'Expired',
};

export function AppActivity(props: Props) {
  const [app, select] = useState('');
  const [current, filter] = useState(false);
  const path = new Map(branch(props.thread).map((turn, index) => [turn.id, index + 1]));
  const turns = new Set(props.thread.turns.map((t) => t.id));
  const history = props.thread.recentActions || [];
  const entries = history.filter((e) => (!current || path.has(e.turn)) && (!app || toolGroup(e.tool) === app));
  const groups = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = entry.job || 'event-' + entry.receipt;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }

  return (
    <section className="appActivity stack" aria-label="Chat activity">
      <div className="row activityHeader">
        <Btn label={props.fromChat ? 'Back to chat menu' : 'Back to AI Access'} icon="ArrowLeft" run={props.back} />
        <strong>
          {props.room.card.name} · {props.thread.chat.title}
        </strong>
        {props.onManage && (
          <button type="button" onClick={props.onManage}>
            AI Access
          </button>
        )}
        {props.stop && <button type="button" onClick={props.stop.run}>{props.stop.label}</button>}
      </div>
      <div className="activityFilters">
        <select aria-label="Filter by app" value={app} onChange={(e) => select(e.target.value)}>
          <option value="">All tools</option>
          {Object.entries(names).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Filter by branch" value={current ? 'current' : ''} onChange={(e) => filter(!!e.target.value)}>
          <option value="">All branches</option>
          <option value="current">This branch</option>
        </select>
      </div>
      <small>Latest 30 tool actions in this chat. Private inputs and results are omitted.</small>
      {!entries.length && <p>{history.length ? 'No recent matches.' : 'No tool activity in this chat yet.'}</p>}
      {Array.from(groups, ([key, group]) => {
        const first = group[0];
        const index = path.get(first.turn);
        const where = index ? 'Message #' + index : turns.has(first.turn) ? 'Other branch' : 'Message unavailable';
        return (
          <section className="actionGroup" key={key}>
            <div>
              <strong>{where}</strong>
              <small>{new Date(first.at).toLocaleString()}</small>
            </div>
            {first.reply && first.reply !== 'done' && <small>Reply {first.reply}</small>}
            <ol className="activityList">
              {group.map((entry) => (
                <li key={entry.receipt}>
                  <div>
                    <small>{names[toolGroup(entry.tool)] || names.unknown}</small>
                    <strong>{entry.tool === 'app_action' && entry.status === 'ok' ? 'App confirmed' : statuses[entry.status] || entry.status}</strong>
                  </div>
                  <span>{entry.summary}</span>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </section>
  );
}
