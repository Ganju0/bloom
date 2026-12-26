// A provider account is shared by the host's windows and devices. Never
// persist its live allowance in the session or forward raw CLI diagnostics.
function agyReset(value) {
  if (!value) return null;
  const n=Number(value);
  const ms=Number.isFinite(n)?n*(n<1e12?1000:1):Date.parse(value);
  return Number.isFinite(ms) && ms>0?ms:null;
}

function report(provider,info) {
  const checkedAt=Date.now();
  let groups=[];
  if (info?.available && provider==='codex') {
    groups=info.limits.map(limit=>({
      id:limit.id,name:limit.name,model:limit.model,
      windows:limit.windows.map(({label,remainingPercent,resetsAt})=>({label,remainingPercent,resetsAt})),
    }));
  } else if (info?.available && provider==='agy') {
    groups=info.groups.map(group=>({
      id:group.name,name:group.name,
      windows:group.buckets.map(bucket=>({
        label:bucket.window==='weekly'?'Weekly':bucket.window==='5h'?'5h':bucket.name,
        remainingPercent:bucket.percent,resetsAt:agyReset(bucket.resetTime),
      })),
    }));
  }
  groups=groups.filter(g=>g.windows.length);
  return {checkedAt,groups,blocked:info?.ordinaryUsageAllowed===false};
}

export function agentUsage(read,changed) {
  const cache=new Map(),pending=new Map();
  const revision={codex:0,agy:0};
  function store(provider,info) {
    const value=report(provider,info);
    const expires=value.checkedAt+(value.groups.length?120000:30000);
    // The previous window's percentage must not be treated as the new one.
    const resets=value.groups.flatMap(g=>g.windows.map(w=>w.resetsAt)).filter(t=>t>value.checkedAt);
    cache.set(provider,{value,until:Math.min(expires,...resets)});
    revision[provider]++;
    changed();
    return value;
  }
  async function get(provider,force=false) {
    const cached=cache.get(provider);
    if (!force && cached && cached.until>Date.now()) return cached.value;
    if (pending.has(provider)) return pending.get(provider);
    const previous=revision[provider];
    const job=Promise.resolve().then(()=>read(provider)).catch(()=>null).then(info=>{
      // An unsolicited update can arrive while a slower read is in flight.
      if (revision[provider]!==previous) return cache.get(provider).value;
      return store(provider,info);
    }).finally(()=>pending.delete(provider));
    pending.set(provider,job);
    return job;
  }
  return {get,revision,update:store};
}
