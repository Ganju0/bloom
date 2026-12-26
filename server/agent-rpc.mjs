// The browser can select a provider. Only this host chooses programs and arguments.
import { spawn } from 'node:child_process';
import { accessSync, statSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, delimiter, isAbsolute } from 'node:path';

export function agentExecutable(provider, env = process.env) {
  const codex = provider === 'codex';
  const name = codex ? 'codex' : 'agy';
  const explicit = env[codex ? 'BLOOM_CODEX_BIN' : 'BLOOM_AGY_BIN'];
  const home = env.HOME || homedir();
  const candidates = explicit ? [explicit] : [
    ...(env.PATH || '').split(delimiter).filter(isAbsolute).map(dir=>join(dir,name)),
    join(home,'.local','bin',name),
    ...(codex ? [join(env.CODEX_HOME || join(home,'.codex'),'packages','app-server-daemon','current','bin','codex')] : []),
  ];
  for (const file of candidates) {
    if (!isAbsolute(file)) continue;
    try { accessSync(file,constants.X_OK); if (statSync(file).isFile()) return file; } catch {}
  }
  return null;
}

export function connectAgent(provider, cwd, receive, disconnected, options={}) {
  const program = (options.executable || agentExecutable)(provider);
  if (!program) throw Error((provider==='codex'?'Codex':'Antigravity')+' is missing on the host.');
  const child = (options.spawn || spawn)(program,[provider==='codex'?'app-server':'acp'],{
    cwd, stdio:['pipe','pipe','pipe'], windowsHide:true, shell:false,
    ...(options.env ? {env:options.env} : {}),
  });
  const pending = new Map();
  let closed=false, next=1, buffer='';
  function close(reason) {
    if (closed) return;
    closed = true;
    for (const job of pending.values()) {
      clearTimeout(job.timer);
      job.reject(Error(reason || 'Agent disconnected.'));
    }
    pending.clear();
    child.stdin.end();
    if (child.exitCode == null && !child.signalCode) {
      child.kill('SIGTERM');
      const kill = setTimeout(()=>{ if (child.exitCode==null && !child.signalCode) child.kill('SIGKILL'); },2500);
      kill.unref();
      child.once('exit',()=>clearTimeout(kill));
    }
    if (reason) disconnected(reason);
  }
  function write(message) {
    if (!closed) child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
  }
  function request(method,params,timeout=30000) {
    return new Promise((resolve,reject)=>{
      if (closed) return reject(Error('Agent disconnected.'));
      const id=next++;
      const timer=timeout ? setTimeout(()=>{
        pending.delete(id);
        reject(Error('The agent did not answer '+method+' in time.'));
      },timeout) : undefined;
      pending.set(id,{resolve,reject,timer});
      write({id,method,params});
    });
  }
  function dispatch(msg) {
    if (!msg || typeof msg!=='object') return;
    if (!msg.method) {
      const job=pending.get(msg.id);
      if (!job) return;
      pending.delete(msg.id);
      clearTimeout(job.timer);
      if (msg.error) job.reject(Error(String(msg.error.message || 'The agent rejected this request.').slice(0,600)));
      else job.resolve(msg.result);
      return;
    }
    const reply = msg.id==null ? undefined : (result,error)=>write(error ? {id:msg.id,error} : {id:msg.id,result});
    receive(msg.method,msg.params || {},reply,msg.id);
  }
  child.stderr.resume(); // CLI diagnostics can contain credentials. Never relay them.
  child.stdin.on('error',()=>close('Agent input closed.'));
  child.on('error',()=>close('Could not start the agent on this host.'));
  child.on('exit',()=>close('The agent process ended.'));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
    buffer+=chunk;
    let end;
    while (!closed && (end=buffer.indexOf('\n'))>=0) {
      const line=buffer.slice(0,end).trim();
      buffer=buffer.slice(end+1);
      if (!line) continue;
      try { dispatch(JSON.parse(line)); }
      catch { close('The agent sent an unreadable response.'); }
    }
    if (buffer.length>32*1024*1024) close('A response exceeded 32 MB.');
  });
  return {request,notify:(method,params)=>write({method,params}),close};
}
