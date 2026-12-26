import { execFile as execFileCb, spawn as spawnCb } from 'node:child_process';

function validUsage(value, max) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return false;
  return Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= max;
}

export function parseAgyUsage(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const groupsRaw = data?.command?.data?.groups;
  if (!Array.isArray(groupsRaw)) {
    return {
      available: false,
      fetchedAt: Date.now(),
      error: data?.error || 'Antigravity usage data unavailable.',
      summary: null,
      groups: [],
    };
  }
  const groups = groupsRaw.map((group) => ({
    name: String(group?.name || 'Models'),
    description: group?.description ? String(group.description) : undefined,
    buckets: (Array.isArray(group?.buckets) ? group.buckets : [])
      .filter((bucket) => validUsage(bucket?.remaining_fraction, 1))
      .map((bucket) => ({
        id: String(bucket?.id || ''),
        name: String(bucket?.name || bucket?.window || 'Limit'),
        window: String(bucket?.window || ''),
        percent: Math.round(Number(bucket.remaining_fraction) * 100),
        resetTime: bucket?.reset_time ? String(bucket.reset_time) : null,
        description: bucket?.description ? String(bucket.description) : undefined,
      })),
  }));
  const primary = groups.find((group) => /gemini/i.test(group.name)) || groups[0];
  const weekly = primary?.buckets.find((bucket) => bucket.window === 'weekly')?.percent;
  const fiveHour = primary?.buckets.find((bucket) => bucket.window === '5h')?.percent;
  return {
    available: groups.some((group) => group.buckets.length > 0),
    fetchedAt: Date.now(),
    summary:
      typeof weekly === 'number' || typeof fiveHour === 'number'
        ? {
            weekly: typeof weekly === 'number' ? weekly : null,
            fiveHour: typeof fiveHour === 'number' ? fiveHour : null,
          }
        : null,
    groups,
  };
}

function formatCodexWindowLabel(windowMins, fallback) {
  const mins = Number(windowMins);
  if (!Number.isFinite(mins) || mins <= 0) return fallback;
  if (mins >= 10080 && mins % 10080 === 0) {
    const weeks = mins / 10080;
    return weeks === 1 ? 'Weekly' : `${weeks}w`;
  }
  if (mins >= 1440 && mins % 1440 === 0) return `${mins / 1440}d`;
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60}h`;
  return `${mins}m`;
}

function parseCodexBucket(bucket, fallbackLabel) {
  if (!validUsage(bucket?.usedPercent, 100)) return null;
  const used = Math.round(Number(bucket.usedPercent));
  const remaining = 100 - used;
  const resetsAt = Number(bucket.resetsAt);
  return {
    label: formatCodexWindowLabel(bucket.windowDurationMins, fallbackLabel),
    windowMins: Number.isFinite(Number(bucket.windowDurationMins))
      ? Number(bucket.windowDurationMins)
      : null,
    usedPercent: used,
    remainingPercent: remaining,
    resetsAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt * 1000 : null,
  };
}

export function parseCodexRateLimits(result) {
  if (!result || typeof result !== 'object') {
    return { available: false, fetchedAt: Date.now(), error: 'Codex usage unavailable.', limits: [] };
  }
  const entries =
    result.rateLimitsByLimitId && typeof result.rateLimitsByLimitId === 'object'
      ? Object.entries(result.rateLimitsByLimitId).map(([id, value]) => ({
          ...value, limitId: value?.limitId || id,
        }))
      : [];
  const primary = result.rateLimits;
  if (primary && !entries.some((entry) => entry.limitId === (primary.limitId || 'codex')))
    entries.push(primary);
  const limits = entries
    .map((entry) => {
      const windows = [
        parseCodexBucket(entry?.primary, 'Primary'),
        parseCodexBucket(entry?.secondary, 'Secondary'),
      ].filter(Boolean);
      return {
        id: String(entry?.limitId || 'codex'),
        name: String(entry?.limitName || entry?.limitId || 'Codex'),
        model: entry?.normalModelSlug ? String(entry.normalModelSlug) : null,
        planType: entry?.planType ? String(entry.planType) : null,
        rateLimitReached: entry?.rateLimitReachedType ? String(entry.rateLimitReachedType) : null,
        windows,
      };
    })
    .filter((item) => item.windows.length > 0);
  const top = result.rateLimits || entries[0] || {};
  return {
    available: limits.length > 0,
    fetchedAt: Date.now(),
    planType: top?.planType ? String(top.planType) : null,
    ordinaryUsageAllowed: result.ordinaryUsageAllowed !== false,
    credits: top?.credits
      ? {
          hasCredits: Boolean(top.credits.hasCredits),
          unlimited: Boolean(top.credits.unlimited),
          balance: top.credits.balance != null ? String(top.credits.balance) : '0',
        }
      : null,
    limits,
  };
}

/** @param {(name: string, args: string[], options: {timeout:number, maxBuffer:number}, callback: (error: import("node:child_process").ExecFileException|null, stdout: string, stderr: string) => void) => unknown} [execFile] */
export function fetchAgyUsage(execFile = execFileCb) {
  return new Promise((resolve) => {
    execFile('agy', ['usage', '--json'], { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      const text = String(stdout || '').trim();
      if (text) {
        try {
          const jsonLine = text.split('\n').find((line) => line.trim().startsWith('{')) || text;
          resolve(parseAgyUsage(jsonLine));
          return;
        } catch {}
      }
      resolve({
        available: false,
        fetchedAt: Date.now(),
        error: err?.code === 'ENOENT' ? 'Antigravity CLI (agy) not found.' : String(stderr || err?.message || 'Unable to read Antigravity usage.').trim(),
        summary: null,
        groups: [],
      });
    });
  });
}

export function fetchCodexUsage(spawn = spawnCb) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('codex', ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({
        available: false,
        fetchedAt: Date.now(),
        error: String(error?.message || 'Unable to launch Codex CLI.'),
        limits: [],
      });
      return;
    }
    let settled = false;
    let buf = '';
    let stderr = '';
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {}
      resolve(payload);
    };
    const timer = setTimeout(() => {
      finish({
        available: false,
        fetchedAt: Date.now(),
        error: 'Codex usage check timed out.',
        limits: [],
      });
    }, 10000);
    child.on('error', (error) => {
      finish({
        available: false,
        fetchedAt: Date.now(),
        error: error && 'code' in error && error.code === 'ENOENT' ? 'Codex CLI (codex) not found.' : String(error?.message || 'Codex error.'),
        limits: [],
      });
    });
    child.stdin?.on('error', () => {
      finish({ available: false, fetchedAt: Date.now(), error: 'Codex connection closed.', limits: [] });
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 2000) stderr += chunk.toString();
    });
    child.stdout?.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) {
            finish({
              available: false,
              fetchedAt: Date.now(),
              error: String(msg.error.message || 'Codex initialization failed.'),
              limits: [],
            });
            return;
          }
          try {
            child.stdin?.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
            child.stdin?.write(
              JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read' }) + '\n',
            );
          } catch (error) {
            finish({
              available: false,
              fetchedAt: Date.now(),
              error: String(error?.message || 'Failed to query Codex rate limits.'),
              limits: [],
            });
            return;
          }
        } else if (msg.id === 2) {
          if (msg.error) {
            finish({
              available: false,
              fetchedAt: Date.now(),
              error: String(msg.error.message || 'Codex rate limit lookup failed.'),
              limits: [],
            });
            return;
          }
          finish(parseCodexRateLimits(msg.result));
          return;
        }
      }
    });
    child.on('exit', (code) => {
      finish({
        available: false,
        fetchedAt: Date.now(),
        error: stderr.trim() || `Codex exited (${code ?? 'unknown'}).`,
        limits: [],
      });
    });
    try {
      child.stdin?.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'bloom', version: '1.0' } },
        }) + '\n',
      );
    } catch (error) {
      finish({
        available: false,
        fetchedAt: Date.now(),
        error: String(error?.message || 'Unable to write to Codex CLI.'),
        limits: [],
      });
    }
  });
}
