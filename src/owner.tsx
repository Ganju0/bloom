import { useEffect, useRef, useState } from 'react';
import { readPref } from './api';
import { useBlossom } from './blossom';

const screen = document.querySelector<HTMLMetaElement>('meta[name="bloom-access"]')?.content;
export const hasOwner = screen === 'owner';
export const needsLogin = !!screen && !hasOwner;

type Session = { id: number; browser: string; ip: string; seen: number };
type Access = {
  username: string; current: number; ip: string; sessions: Session[];
  addresses: string[] | null; revision: number;
  history: { at: number; browser: string; ip: string; result: string }[];
};

async function account(input?: object): Promise<Access> {
  const response = await fetch('/api/owner', input ? {
    method: 'POST', headers: { 'X-Bloom': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  } : {});
  const data = await response.json();
  if (data.ownerRequired && hasOwner) location.reload();
  if (!response.ok) throw Object.assign(new Error(data.error), { status:response.status });
  return data;
}

function message(error: unknown) {
  return error instanceof Error && 'status' in error ? error.message : 'Couldn’t reach Bloom. Check the connection and try again.';
}

export function OwnerLogin() {
  const [setup, setSetup] = useState(screen === 'setup');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState('');
  const blocked = screen === 'blocked';
  const [reduced] = useState(() => readPref('ui', {reduced:false}).reduced === true);
  const scene = '/sakura.html';
  const blossom = useBlossom(scene, reduced);
  return <div className="ownerScreen">
    <iframe className="ownerWallpaper" ref={blossom.frame} src={scene}
      title="CRT Blossom" aria-hidden="true" tabIndex={-1} inert sandbox="allow-scripts" />
    <div className="ownerPanel">
      <div className="ownerBrand">
        <img src="/sakura.jpg" alt="" width="56" height="56" />
        Bloom
      </div>
      {blocked ? <>
        <h1>Address blocked</h1>
        <p>Connect from an allowed network. You can change the IP list in Settings → Security on another device or on the server.</p>
        <button className="ownerSubmit" onClick={() => location.reload()}>Try again</button>
      </> : <>
        <h1>{setup ? 'Create your account' : 'Sign in'}</h1>
        {setup && <p>One account for all your devices. Your username is your default chat name and can appear in model prompts.</p>}
        <form method="post" onChange={() => setProblem('')} onSubmit={async event => {
          event.preventDefault();
          if (busy) return;
          const form = event.currentTarget;
          const fields = new FormData(form);
          setBusy(true);
          setProblem('');
          try {
            await account({ action:setup ? 'create' : 'login', username:fields.get('username'), password:fields.get('password') });
            location.reload();
          } catch (error) {
            if (error instanceof Error && 'status' in error && error.status === 409) {
              setSetup(!setup);
              form.reset();
              setShow(false);
            }
            setProblem(message(error));
            setBusy(false);
          }
        }}>
          <label>Username
            <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={64}/>
          </label>
          <div className="ownerLabel">
            <label htmlFor="ownerPassword">Password</label>
            <div className="ownerPassword">
              <input id="ownerPassword" type={show ? 'text' : 'password'} name="password" required maxLength={512}
                autoComplete={setup ? 'new-password' : 'current-password'}
                aria-describedby={problem ? 'ownerProblem' : setup ? 'ownerHint' : undefined}/>
              <button type="button" aria-label={show ? 'Hide password' : 'Show password'}
                onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
            </div>
            {setup && !problem && <small id="ownerHint">At least 8 characters</small>}
          </div>
          {problem && <div id="ownerProblem" role="alert">{problem}</div>}
          <button type="submit" className="ownerSubmit" disabled={busy}>
            {busy ? (setup ? 'Creating account…' : 'Signing in…') : (setup ? 'Create account' : 'Sign in')}
          </button>
        </form>
      </>}
    </div>
  </div>;
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle:'short', timeStyle:'short' });
export function Security({ visible }: { visible: boolean }) {
  const [info, setInfo] = useState<Access>();
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<'ips' | number>();
  const [limit, setLimit] = useState(false);
  const [list, setList] = useState('');
  const seq = useRef(0);

  async function refresh() {
    const request = ++seq.current;
    setIssue('');
    try {
      const result = await account();
      if (request === seq.current) setInfo(result);
    } catch (err) {
      if (request === seq.current) setIssue(message(err));
    }
  }
  useEffect(() => {
    if (visible) void refresh();
    else { setEditing(undefined); setIssue(''); }
  }, [visible]);
  async function apply(input: object, logout = false) {
    if (busy) return;
    seq.current++;
    setBusy(true);
    setIssue('');
    try {
      const result = await account(input);
      if (logout) return location.reload();
      setInfo(result);
      setEditing(undefined);
    } catch (err) { setIssue(message(err)); }
    finally { setBusy(false); }
  }

  if (!info) return <div className="stack">
    <h3>Security</h3>
    {issue ? <><div role="alert">{issue}</div><button onClick={refresh}>Try again</button></> : <small>Loading sessions…</small>}
  </div>;
  const confirm = <form className="stack compact" method="post" onSubmit={event => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get('password');
    void apply(editing === 'ips'
      ? {action:'ips', password, revision:info.revision, addresses:limit ? list.trim().split(/[\s,]+/) : null}
      : {action:'revoke', id:editing, password});
  }}>
    <label>Current password<input name="password" type="password" required autoComplete="current-password" /></label>
    {issue && <div role="alert">{issue}</div>}
    <div className="securityRow">
      <button type="button" disabled={busy} onClick={() => {setEditing(undefined); setIssue('');}}>Cancel</button>
      <button className="primary" disabled={busy}>{busy ? 'Working…' : editing === 'ips' ? 'Save IP settings' : 'Sign out session'}</button>
    </div>
  </form>;

  return <div className="stack ownerSecurity">
    <div className="securityRow">
      <div><b>{info.username}</b><small>This session · {info.ip}</small></div>
      <button disabled={busy} onClick={() => apply({action:'logout'},true)}>Sign out</button>
    </div>
    {!editing && issue && <div role="alert">{issue}</div>}
    <div className="securityRow">
      <h3>Allowed IPs</h3>
      {editing !== 'ips' && <button disabled={busy} onClick={() => {
        setEditing('ips');
        setIssue('');
        setLimit(info.addresses !== null);
        const ips = info.addresses ?? info.sessions.map(item => item.ip).filter(value => value !== '127.0.0.1');
        setList([...new Set(ips)].join('\n'));
      }}>Edit IPs</button>}
    </div>
    {editing === 'ips' ? <>
      <label className="securityToggle">
        <input type="checkbox" checked={limit} onChange={event => setLimit(event.currentTarget.checked)}/>
        Only allow selected IPs
      </label>
      {limit && <>
        <label>LAN or VPN addresses
          <textarea value={list} rows={4} onChange={event => setList(event.currentTarget.value)} autoCapitalize="off" spellCheck={false}/>
        </label>
        <small>One IPv4 address per line. Removing an address signs out everyone using it. You can still sign in on the server.</small>
      </>}
      {confirm}
    </> : <small>{info.addresses ? info.addresses.join(' · ') : 'Open to sign-in from your LAN or VPN.'}</small>}
    <div className="securityRow">
      <h3>Other sessions</h3>
      <button disabled={busy || !!editing} onClick={refresh}>Refresh</button>
    </div>
    {info.sessions.length === 1 && <small>No other sessions.</small>}
    {info.sessions.filter(item => item.id !== info.current).map(item => <div key={item.id} className="stack compact">
      <div className="securityRow">
        <div>{item.browser}<small>{item.ip} · {when(item.seen)}</small></div>
        {editing !== item.id && <button disabled={busy} onClick={() => {setEditing(item.id); setIssue('');}}>Sign out</button>}
      </div>
      {editing === item.id && confirm}
    </div>)}
    <details>
      <summary>Recent sign-ins</summary>
      {info.history.map((entry,i) => <div className="securityRecord" key={i}>
        {entry.result} · {entry.browser}<small>{entry.ip} · {when(entry.at)}</small>
      </div>)}
    </details>
  </div>;
}
