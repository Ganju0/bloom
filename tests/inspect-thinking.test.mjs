import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

function inspectRun(f, job) {
  return f.act('inspect', { chat: f.chat, leaf: f.thread().chat.leaf, job });
}

async function verify(f, profile, expected) {
  const count = f.requests.length;
  const preview = await f.act('inspect', { ...f.prompt(), profile });
  assert.equal(f.requests.length, count, 'Inspect must not contact a provider');
  const { job } = await f.send({ profile });
  await f.done();
  const sent = f.requests[count];
  const effort = sent.reasoning_effort ?? sent.reasoning?.effort;
  assert.equal(effort, expected);
  assert.equal(preview.reasoningEffort, effort);
  const report = await inspectRun(f, job);
  assert.equal(report.reasoningEffort, effort);
  assert.ok(!('params' in report));
  return { job, sent, preview, report };
}

test('Inspect matches resolved effort and keeps earlier runs independent of later model choices', async t => {
  const f = await fixture(t);
  const earlier = await verify(f, f.profile, undefined);
  const first = await verify(f, { ...f.profile, params: { reasoning_effort: 'high' } }, 'high');
  await verify(f, { ...f.profile, model: 'two', params: { reasoning_effort: 'xhigh' } }, 'xhigh');
  assert.equal((await inspectRun(f, first.job)).reasoningEffort, 'high');
  assert.ok(!('reasoningEffort' in await inspectRun(f, earlier.job)));
  const missing = await f.act('inspect', {
    ...f.prompt(), profile: { ...f.profile, connection: '', params: { reasoning_effort: 'low' } },
  });
  assert.ok(!('reasoningEffort' in missing));
  await f.restart();
  assert.deepEqual(await inspectRun(f, first.job), { unavailable: true });
});

test('Inspect honors native OpenRouter effort and budget precedence with an active extension', async t => {
  const f = await fixture(t);
  const { connection } = await f.act('connect', {
    name: 'Router', url: 'https://router.invalid/v1', provider: 'openrouter',
  });
  const profile = { ...f.profile, connection, provider: 'openrouter' };
  await f.act('chatExtension', {
    chat: f.chat, extensionId: 'random-temperature', scope: 'chat', config: { min: 0.4, max: 0.8 },
  });
  const result = await verify(f, { ...profile, params: { reasoning_effort: 'low' } }, 'low');
  assert.equal(result.preview.extensionEffects[0].value, null);
  assert.equal(result.report.extensionEffects[0].value, result.sent.temperature);
  assert.deepEqual(result.sent.reasoning, { effort: 'low' });
  const budget = await verify(f, {
    ...profile, params: { reasoning_effort: 'high', reasoning_budget: 256 },
  }, undefined);
  assert.deepEqual(budget.sent.reasoning, { max_tokens: 256 });
  const off = await verify(f, {
    ...profile, params: { reasoning_effort: 'high', chat_template_kwargs: { enable_thinking: false } },
  }, undefined);
  assert.deepEqual(off.sent.reasoning, { enabled: false });
});

test('Ollama shows its translated effort only when present on the request', async t => {
  const f = await fixture(t);
  const { connection } = await f.act('connect', {
    name: 'Ollama', url: 'https://ollama.invalid/v1', provider: 'ollama',
  });
  await f.act('chatExtension', {
    chat: f.chat, extensionId: 'random-temperature', scope: 'chat', config: { min: 0.4, max: 0.8 },
  });
  const profile = { ...f.profile, connection, provider: 'ollama' };
  await verify(f, profile, undefined);
  await verify(f, { ...profile, params: { chat_template_kwargs: { enable_thinking: true } } }, 'medium');
  await verify(f, { ...profile, params: { chat_template_kwargs: { enable_thinking: false } } }, 'none');
});

test('saved comparisons show each candidate’s own resolved effort after restart', async t => {
  const f = await fixture(t);
  const { connection } = await f.act('connect', {
    name: 'Router', url: 'https://router.invalid/v1', provider: 'openrouter',
  });
  await f.act('compare', {
    ...f.prompt(), repeats: 1,
    profiles: [
      {
        ...f.profile, connection, provider: 'openrouter', params: { reasoning_effort: 'minimal' },
        extension: { id: 'random-temperature', config: { min: 0.6, max: 0.7 } },
      },
      { ...f.profile, model: 'two', params: { reasoning_effort: 'high', reasoning_budget: 512 } },
    ],
  });
  await f.done();
  await f.restart();
  const candidates = f.thread().comparison.candidates;
  assert.equal(candidates.length, 2);
  for (const candidate of candidates) {
    const sent = f.requests.find(r => r.model === candidate.model);
    const report = await inspectRun(f, candidate.job);
    assert.equal(report.reasoningEffort, sent.reasoning_effort ?? sent.reasoning?.effort);
    assert.equal(report.reasoningEffort, candidate.model === 'one' ? 'minimal' : undefined);
  }
});
