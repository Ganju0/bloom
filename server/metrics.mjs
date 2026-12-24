// Jobs outlive API configurations and can outlive their original turn.
export const metricsSchema = `
CREATE TABLE IF NOT EXISTS metrics(job TEXT PRIMARY KEY REFERENCES jobs, provider TEXT, reported TEXT, input INTEGER, output INTEGER, estimatedInput INTEGER, estimatedOutput INTEGER, elapsed INTEGER, firstMs INTEGER);
CREATE INDEX IF NOT EXISTS job_target ON jobs(target);
CREATE VIEW IF NOT EXISTS runs AS SELECT j.*,m.provider,m.reported,m.input,m.output,m.estimatedInput,m.estimatedOutput,m.elapsed,m.firstMs FROM jobs j LEFT JOIN metrics m ON j.id=m.job;
`;
export const modelStats = `SELECT coalesce(reported,model) model, provider, count(*) attempts,
sum(status='done') completed, sum(status='failed') failed,
sum(input) input,sum(output) output,max(estimatedInput) estimatedInput,max(estimatedOutput) estimatedOutput,
avg(firstMs) firstMs, max(at) latest,
1000.0*sum(output) FILTER (WHERE elapsed>0 AND status='done') /
nullif(sum(elapsed) FILTER (WHERE elapsed>0 AND status='done' AND output IS NOT NULL),0) AS speed
FROM runs WHERE status!='running' GROUP BY coalesce(reported,model),provider ORDER BY latest DESC`;
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);

// Provider usage spans every round of a tool loop. Add counters, nested token
// details and timing totals; keep averages, rates and flags as reported last.
export function mergeUsage(base, next) {
  const merge = (a, b, key = '') => {
    if (b === undefined) return a;
    if (a === undefined) return b;
    if (typeof a === 'number' && typeof b === 'number') {
      if (/(^|_)(avg|average|rate|ratio|speed|ttft|first|per_)/i.test(key) || /_(avg|average|rate|ratio|speed|ttft|per)$/i.test(key))
        return b;
      return a + b;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const out = { ...a };
      for (const name of Object.keys(b)) out[name] = merge(a[name], b[name], name);
      return out;
    }
    return b;
  };
  if (!next) return base;
  if (!base) return merge({}, next);
  return merge(base, next);
}
export function saveMetrics(
  run,
  job,
  provider,
  reported,
  usage,
  elapsed,
  firstMs,
  inputEstimate,
  outputEstimate,
) {
  const input = count(usage?.prompt_tokens ?? usage?.input_tokens);
  const output = count(usage?.completion_tokens ?? usage?.output_tokens);
  run(
    'INSERT OR REPLACE INTO metrics VALUES(?,?,?,?,?,?,?,?,?)',
    job,
    provider,
    reported,
    input ?? inputEstimate,
    output ?? outputEstimate,
    Number(input === null && inputEstimate !== null),
    Number(output === null && outputEstimate !== null),
    count(elapsed),
    firstMs,
  );
}
export function migrate(all, run) {
  // Earlier versions replaced the turn's stats on Continue. Only attribute unambiguous totals.
  for (const row of all(`SELECT j.id,t.stats FROM jobs j LEFT JOIN turns t ON t.id=j.target AND
    (SELECT count(*) FROM jobs WHERE target=j.target)=1 WHERE NOT EXISTS(SELECT 1 FROM metrics m WHERE m.job=j.id)`)) {
    const saved = JSON.parse(row.stats || '{}') || {};
    saveMetrics(run, row.id, null, null, saved.usage, saved.ms, null, null, null);
  }
}
