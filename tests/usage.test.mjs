import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createOvisBridge } from '../server/ovis.mjs';
import { fetchCodexUsage, parseAgyUsage, parseCodexRateLimits } from '../server/usage.mjs';

test('parseAgyUsage extracts Gemini summary and Claude group percentages', () => {
  const parsed = parseAgyUsage({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              {
                id: 'gemini-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 0.424,
                reset_time: '2026-12-20T23:08:42Z',
              },
              {
                id: 'gemini-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 0.804,
                reset_time: '2026-12-15T19:00:34Z',
              },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              {
                id: '3p-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 0.5,
                reset_time: '2026-12-17T19:34:21Z',
              },
              {
                id: '3p-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 1,
              },
            ],
          },
        ],
      },
    },
  });
  assert.equal(parsed.available, true);
  assert.deepEqual(parsed.summary, { weekly: 42, fiveHour: 80 });
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.groups[1].buckets[0].percent, 50);
  assert.equal(parsed.groups[1].buckets[1].percent, 100);
});

test('parseCodexRateLimits converts usedPercent to remainingPercent and preserves windows', () => {
  const parsed = parseCodexRateLimits({
    ordinaryUsageAllowed: true,
    rateLimits: {
      limitId: 'codex',
      planType: 'plus',
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1797364198 },
      secondary: { usedPercent: 95, windowDurationMins: 10080, resetsAt: 1797652925 },
      credits: { hasCredits: false, unlimited: false, balance: '0' },
    },
  });
  assert.equal(parsed.available, true);
  assert.equal(parsed.planType, 'plus');
  assert.equal(parsed.limits.length, 1);
  assert.deepEqual(
    parsed.limits[0].windows.map((w) => [w.label, w.remainingPercent, w.usedPercent]),
    [
      ['5h', 100, 0],
      ['Weekly', 5, 95],
    ],
  );
});

test('fetchCodexUsage handles initialize -> account/rateLimits/read over stdio', async () => {
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    let buf = '';
    child.stdin.on('data', (chunk) => {
      buf += chunk.toString();
      for (const line of buf.split('\n')) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id === 1) {
          child.stdout.write(JSON.stringify({ id: 1, result: { userAgent: 'codex-test' } }) + '\n');
        } else if (msg.id === 2) {
          child.stdout.write(
            JSON.stringify({
              id: 2,
              result: {
                rateLimits: {
                  limitId: 'codex',
                  planType: 'pro',
                  primary: { usedPercent: 15, windowDurationMins: 300, resetsAt: 1797364198 },
                  secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1797652925 },
                },
              },
            }) + '\n',
          );
        }
      }
      buf = '';
    });
    return child;
  };
  const result = await fetchCodexUsage(fakeSpawn);
  assert.equal(result.available, true);
  assert.equal(result.planType, 'pro');
  assert.equal(result.limits[0].windows[0].remainingPercent, 85);
  assert.equal(result.limits[0].windows[1].remainingPercent, 60);
});

test('createOvisBridge caches agy-usage and codex-usage and refreshes on refresh=1', async () => {
  let agyCalls = 0;
  let codexCalls = 0;
  const bridge = createOvisBridge({
    agyUsage: async () => {
      agyCalls += 1;
      return { available: true, summary: { weekly: 42 - agyCalls, fiveHour: 80 }, groups: [] };
    },
    codexUsage: async () => {
      codexCalls += 1;
      return { available: true, planType: 'plus', limits: [{ id: 'codex', name: 'Codex', windows: [{ label: '5h', usedPercent: codexCalls, remainingPercent: 100 - codexCalls, resetsAt: null }] }] };
    },
  });
  const call = async (path) => {
    let status = 0;
    let body = '';
    const res = {
      writeHead(code) {
        status = code;
      },
      end(data) {
        body = String(data || '');
      },
    };
    const handled = await bridge.handle({ method: 'GET' }, res, new URL('http://local' + path), null);
    assert.equal(handled, true);
    return { status, json: JSON.parse(body) };
  };
  const a1 = await call('/api/ovis/agy-usage');
  const a2 = await call('/api/ovis/agy-usage');
  const a3 = await call('/api/ovis/agy-usage?refresh=1');
  assert.equal(agyCalls, 2);
  assert.equal(a1.json.summary.weekly, a2.json.summary.weekly);
  assert.notEqual(a1.json.summary.weekly, a3.json.summary.weekly);

  assert.equal(codexCalls, 0);
  const c1 = await call('/api/ovis/codex-usage');
  const c2 = await call('/api/ovis/codex-usage');
  const c3 = await call('/api/ovis/codex-usage?refresh=1');
  assert.equal(codexCalls, 2);
  assert.equal(c1.json.limits[0].windows[0].usedPercent, c2.json.limits[0].windows[0].usedPercent);
  assert.equal(c3.json.limits[0].windows[0].usedPercent, 2);
});
