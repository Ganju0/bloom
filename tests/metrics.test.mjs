import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeUsage } from '../server/metrics.mjs';

test('Usage counters, nested token details and reported timings accumulate across tool rounds', () => {
  const first = {
    prompt_tokens: 100,
    completion_tokens: 5,
    total_tokens: 105,
    cost: 0.002,
    prompt_time_ms: 120,
    completion_time_ms: 80,
    tokens_per_second: 12.5,
    prompt_tokens_details: { cached_tokens: 20, reasoning_tokens: 0 },
    is_byok: false,
  };
  const second = {
    prompt_tokens: 110,
    completion_tokens: 7,
    total_tokens: 117,
    cost: 0.003,
    prompt_time_ms: 140,
    completion_time_ms: 90,
    tokens_per_second: 15.1,
    prompt_tokens_details: { cached_tokens: 5, reasoning_tokens: 3 },
    is_byok: true,
  };
  assert.deepEqual(mergeUsage(first, second), {
    prompt_tokens: 210,
    completion_tokens: 12,
    total_tokens: 222,
    cost: 0.005,
    prompt_time_ms: 260,
    completion_time_ms: 170,
    tokens_per_second: 15.1,
    prompt_tokens_details: { cached_tokens: 25, reasoning_tokens: 3 },
    is_byok: true,
  });
  assert.deepEqual(mergeUsage(undefined, first), first);
  assert.equal(mergeUsage(first, undefined), first);
});
