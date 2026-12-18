import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';
import { parameters, parseJsonSchema, parseLogitBias } from '../server/providers.mjs';

test('json_schema translates to response_format for chat, omits invalid schemas and raw continuations', () => {
  const schemaText = JSON.stringify({
    type: 'object',
    properties: { reply: { type: 'string' } },
    required: ['reply'],
    additionalProperties: false,
  });

  for (const engine of ['compatible', 'llamacpp', 'tabbyapi', 'vllm', 'sglang', 'openrouter', 'openai']) {
    const chatParams = parameters(engine, { json_schema: schemaText }, false);
    assert.deepEqual(chatParams.response_format, {
      type: 'json_schema',
      json_schema: {
        name: 'bloom_response',
        strict: true,
        schema: JSON.parse(schemaText),
      },
    });
    const contParams = parameters(engine, { json_schema: schemaText }, true);
    assert.equal(contParams.response_format, undefined, `${engine} continuation must omit response_format`);
  }

  assert.equal(parseJsonSchema('not json'), null);
  assert.equal(parseJsonSchema('[1,2,3]'), null);
  assert.equal(parseJsonSchema('""'), null);
  assert.deepEqual(parameters('openai', { json_schema: '{bad json' }, false), {});
});

test('logit_bias validates integer token IDs, enforces [-100, 100] bounds, and omits when empty', () => {
  const clean = parseLogitBias({
    '1234': -100,
    '56789': 12.5,
    bad_key: 5,
    '-1': 5,
    '999': 101,
    '888': -101,
    '777': Number.NaN,
  });
  assert.deepEqual(clean, { '1234': -100, '56789': 12.5 });

  const out = parameters('llamacpp', { logit_bias: { '42': -50, bad: 10 } }, false);
  assert.deepEqual(out.logit_bias, { '42': -50 });
  assert.deepEqual(parameters('llamacpp', { logit_bias: {} }, false), {});
});

test('banned_strings is scoped to supporting engines and bounded', () => {
  assert.deepEqual(
    parameters('tabbyapi', { banned_strings: ['spoiler', 'spoiler', 'secret'] }, false).banned_strings,
    ['spoiler', 'secret'],
  );
  assert.deepEqual(
    parameters('koboldcpp', { banned_strings: ['forbidden'] }, false).banned_strings,
    ['forbidden'],
  );
  assert.equal(
    parameters('openai', { banned_strings: ['forbidden'] }, false).banned_strings,
    undefined,
  );
  assert.equal(
    parameters('compatible', { banned_strings: ['forbidden'] }, false).banned_strings,
    undefined,
  );
  const tooMany = Array.from({ length: 33 }, (_, i) => `word-${i}`);
  assert.equal(parameters('tabbyapi', { banned_strings: tooMany }, false).banned_strings, undefined);
});

test('auxiliary title and summary jobs strip json_schema, logit_bias, and banned_strings', async (t) => {
  const bodies = [];
  const core = createCore(':memory:', {
    fetcher: async (url, init) => {
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'model-1' }] });
      bodies.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: { content: 'Short reply' } }] });
    },
  });
  t.after(() => core.close());

  const { connection, model } = await core.action('connect', {
    name: 'Tabby',
    url: 'http://example.invalid/v1',
    provider: 'tabbyapi',
  });
  const chat = core.state().chats[0].id;
  const profile = {
    connection,
    model,
    provider: 'tabbyapi',
    context: 8192,
    reserve: 512,
    params: {
      temperature: 0.7,
      json_schema: '{"type":"object","properties":{"x":{"type":"string"}}}',
      logit_bias: { '123': -100 },
      banned_strings: ['secret'],
    },
  };

  async function waitDone() {
    for (let i = 0; i < 100; i++) {
      if (core.state().jobs.every((j) => j.status !== 'running')) break;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  // Two normal chat turns send all three constraints
  for (const text of ['Hello there', 'Tell me more']) {
    await core.action('generate', {
      chat,
      leaf: core.thread(chat).chat.leaf,
      mode: 'send',
      profile,
      text,
    });
    await waitDone();
  }
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].response_format);
  assert.deepEqual(bodies[0].logit_bias, { '123': -100 });
  assert.deepEqual(bodies[0].banned_strings, ['secret']);

  // Both title and summary helper jobs strip all three constraints
  for (const mode of ['title', 'summary']) {
    const { leaf, contextId } = core.thread(chat).chat;
    await core.action('generate', {
      chat,
      leaf,
      contextId,
      mode,
      profile,
    });
    await waitDone();
    const last = bodies.at(-1);
    assert.equal(last.response_format, undefined, `${mode} must omit response_format`);
    assert.equal(last.logit_bias, undefined, `${mode} must omit logit_bias`);
    assert.equal(last.banned_strings, undefined, `${mode} must omit banned_strings`);
  }
});
