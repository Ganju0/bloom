import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createOvisBridge } from '../server/ovis.mjs';
import { fetchCodexUsage, parseAgyUsage, parseCodexRateLimits } from '../server/usage.mjs';

test('missing usage is unavailable, actual zero and complete usage are distinct', () => {
  for (const unknown of [undefined, null, '', 'oops', true, -1, 110]) {
    const codex = parseCodexRateLimits({ rateLimits: { primary: { usedPercent: unknown } } });
    assert.equal(codex.available, false);
    assert.deepEqual(codex.limits, []);
    const agy = parseAgyUsage({ command: { data: { groups: [
      { buckets: [{ window: '5h', remaining_fraction: unknown }] },
    ] } } });
    assert.equal(agy.available, false);
    assert.equal(agy.summary, null);
  }
  const usage = parseCodexRateLimits({
    rateLimitsByLimitId: {
      specialty: { primary: { usedPercent: 42, windowDurationMins: 15 } },
      codex: {
        primary: { usedPercent: 0, windowDurationMins: 300 },
        secondary: { usedPercent: 100, windowDurationMins: 10080 },
      },
    },
    rateLimits: { limitId: 'codex', primary: { usedPercent: 10, windowDurationMins: 15 } },
  });
  assert.deepEqual(usage.limits.map((limit) => limit.id), ['specialty', 'codex']);
  assert.deepEqual(usage.limits[1].windows.map((w) => [w.label, w.remainingPercent]),
    [['5h', 100], ['Weekly', 0]]);
});

test('Codex usage uses default stdio and acknowledges initialization before requesting limits', async () => {
  const sent = [];
  let command;
  const usage = await fetchCodexUsage((bin, args) => {
    command = [bin, ...args];
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), kill() {},
    });
    child.stdin.on('data', (chunk) => {
      const msg = JSON.parse(String(chunk));
      sent.push([msg.method, msg.id]);
      if (msg.method === 'initialized') return;
      const result = msg.id === 1 ? {} : {
        rateLimits: { primary: { usedPercent: 65, windowDurationMins: 120 } },
      };
      child.stdout.write(JSON.stringify({ id: msg.id, result }) + '\n');
    });
    return child;
  });
  assert.deepEqual(command, ['codex', 'app-server']);
  assert.deepEqual(sent, [
    ['initialize', 1], ['initialized', undefined], ['account/rateLimits/read', 2],
  ]);
  assert.equal(usage.limits[0].windows[0].remainingPercent, 35);
});

test('active Codex usage expires, coalesces concurrent checks and drops stale limits on failure', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  let count = 0;
  const bridge = createOvisBridge({
    codexUsage: async () => ({ available: ++count !== 3, count, limits: [] }),
  });
  async function read(query = '') {
    let response;
    await bridge.handle({ method: 'GET' }, {
      writeHead() {},
      end(body) { response = JSON.parse(body); },
    }, new URL('http://local/api/ovis/codex-usage' + query), null);
    return response;
  }
  assert.equal((await read()).count, 1);
  t.mock.timers.tick(119999);
  assert.equal((await read()).count, 1);
  t.mock.timers.tick(1);
  assert.deepEqual((await Promise.all([read(), read()])).map((r) => r.count), [2, 2]);
  assert.equal((await read('?refresh=1')).available, false);
  assert.equal((await read()).count, 4);
});
