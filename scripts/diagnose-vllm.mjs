#!/usr/bin/env node
import http from 'node:http';
import { complete } from '../server/inference.mjs';

const usage = `Usage:
  node scripts/diagnose-vllm.mjs endpoint
    Env: VLLM_URL (base URL ending in /v1), MODEL, optional VLLM_KEY, VLLM_TIMEOUT_MS (default 30000)

  node scripts/diagnose-vllm.mjs bloom
    Runs deterministic mock streams through Bloom's stream parser; no network or API key needed.

  node scripts/diagnose-vllm.mjs --help`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

const mode = process.argv[2];
if (!mode || mode === '-h' || mode === '--help') {
  console.log(usage);
  process.exit(mode ? 0 : 1);
}
if (!['endpoint', 'bloom'].includes(mode)) fail(usage);

if (mode === 'endpoint') await endpoint();
else await bloom();

async function endpoint() {
  const url = (process.env.VLLM_URL || '').replace(/\/+$/, '');
  const key = process.env.VLLM_KEY || '';
  const model = process.env.MODEL || '';
  const prompt = process.env.VLLM_PROMPT || 'hi';
  const timeout = Number(process.env.VLLM_TIMEOUT_MS || 30000);
  if (!url || !model) fail('Set VLLM_URL and MODEL (and VLLM_KEY if required).');
  if (!Number.isFinite(timeout) || timeout < 1000) fail('VLLM_TIMEOUT_MS must be at least 1000.');

  const base = {
    model,
    messages: [{ role: 'user', content: prompt }],
    stream: true,
    temperature: 0.8,
    top_p: 0.95,
  };
  const cases = [
    ['bloom-default', { ...base, stream_options: { include_usage: true } }],
    ['no-stream-options', { ...base }],
    ['thinking-off', { ...base, stream_options: { include_usage: true }, chat_template_kwargs: { enable_thinking: false } }],
    ['thinking-key-false', { ...base, stream_options: { include_usage: true }, chat_template_kwargs: { thinking: false } }],
    ['effort-low', { ...base, stream_options: { include_usage: true }, reasoning_effort: 'low' }],
    ['max-tokens-512', { ...base, stream_options: { include_usage: true }, max_tokens: 512 }],
    ['non-streaming', { ...base, stream: false, stream_options: { include_usage: true } }],
  ];
  for (const [name, body] of cases) await runEndpoint(name, body, url, key, timeout);
}

async function runEndpoint(name, body, url, key, timeout) {
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort(new Error('timeout'));
  }, timeout);
  const t0 = Date.now();
  let events = 0,
    contentLen = 0,
    reasoningContentLen = 0,
    reasoningLen = 0,
    finish = null,
    done = false;
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = 'Bearer ' + key;
  try {
    const res = await fetch(url + '/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    console.log(`\n[${name}] HTTP ${res.status} content-type=${res.headers.get('content-type') || ''}`);
    if (!res.ok) {
      console.log(`[${name}] ERROR_BODY ${(await res.text()).slice(0, 600)}`);
      return;
    }
    if (res.headers.get('content-type')?.includes('application/json')) {
      const data = await res.json();
      const choice = data.choices?.[0];
      const message = choice?.message || {};
      console.log(
        `[${name}] NON_STREAM finish=${choice?.finish_reason ?? ''} contentLen=${(message.content || '').length} ` +
          `reasoningContentLen=${(message.reasoning_content || '').length} reasoningLen=${(message.reasoning || '').length} ` +
          `usage=${data.usage ? 'yes' : 'no'} ms=${Date.now() - t0}`
      );
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let tail = '';
    while (true) {
      const { done: end, value } = await reader.read();
      if (end) {
        console.log(`[${name}] EOF ms=${Date.now() - t0}`);
        break;
      }
      const lines = (tail + decoder.decode(value, { stream: true })).split(/\r?\n/);
      tail = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        if (raw === '[DONE]') {
          done = true;
          console.log(`[${name}] [DONE] ms=${Date.now() - t0}`);
          continue;
        }
        let data;
        try {
          data = JSON.parse(raw);
        } catch {
          console.log(`[${name}] BAD_JSON ${raw.slice(0, 80)}`);
          continue;
        }
        const choice = data.choices?.[0];
        const delta = choice?.delta || choice?.message || {};
        const content = typeof delta.content === 'string' ? delta.content : '';
        const reasoningContent = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : undefined;
        const reasoning = typeof delta.reasoning === 'string' ? delta.reasoning : undefined;
        contentLen += content.length;
        reasoningContentLen += reasoningContent?.length || 0;
        reasoningLen += reasoning?.length || 0;
        if (choice?.finish_reason) finish = choice.finish_reason;
        events++;
        console.log(
          `[${name}] ${Date.now() - t0}ms #${events} keys=${Object.keys(delta).join(',') || '-'} ` +
            `content=${content.length} rc=${reasoningContent === undefined ? 'absent' : reasoningContent.length} ` +
            `r=${reasoning === undefined ? 'absent' : reasoning.length} finish=${choice?.finish_reason || ''} ` +
            `usage=${data.usage ? 'yes' : 'no'}`
        );
      }
    }
    console.log(
      `[${name}] SUMMARY events=${events} contentLen=${contentLen} reasoningContentLen=${reasoningContentLen} ` +
        `reasoningLen=${reasoningLen} finish=${finish} done=${done} timedOut=${timedOut}`
    );
  } catch (e) {
    console.log(
      `[${name}] ERROR ms=${Date.now() - t0} name=${e.name} message=${e.message} events=${events} ` +
        `contentLen=${contentLen} reasoningContentLen=${reasoningContentLen} reasoningLen=${reasoningLen} ` +
        `finish=${finish} done=${done} timedOut=${timedOut}`
    );
  } finally {
    clearTimeout(timer);
  }
}

async function bloom() {
  async function mock(scenario) {
    const server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404);
        res.end();
        return;
      }
      req.resume();
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'close',
      });
      const send = (payload) => res.write('data: ' + JSON.stringify(payload) + '\n\n');
      const finish = () => {
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        res.write('data: [DONE]\n\n');
        res.end();
      };
      if (scenario === 'normal') {
        send({ choices: [{ delta: { content: 'Hello' } }] });
        finish();
      } else if (scenario === 'reasoning-then-content') {
        send({ choices: [{ delta: { reasoning: 'Think.' } }] });
        send({ choices: [{ delta: { content: 'Hello' } }] });
        finish();
      } else if (scenario === 'both-fields') {
        send({ choices: [{ delta: { reasoning_content: '', reasoning: 'Think.' } }] });
        send({ choices: [{ delta: { content: 'Hello' } }] });
        finish();
      } else if (scenario === 'reasoning-only') {
        send({ choices: [{ delta: { reasoning: 'Only reasoning' } }] });
        finish();
      } else if (scenario === 'stall-after-content') {
        send({ choices: [{ delta: { content: 'Hello' } }] });
      } else if (scenario === 'stall-in-reasoning') {
        send({ choices: [{ delta: { reasoning: 'Thinking...' } }] });
      } else if (scenario === 'no-finish-close') {
        send({ choices: [{ delta: { content: 'Hello' } }] });
        res.end();
      } else {
        res.end();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
      base: `http://127.0.0.1:${server.address().port}/v1`,
      close: async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      },
    };
  }
  const scenarios = [
    'normal',
    'reasoning-then-content',
    'both-fields',
    'reasoning-only',
    'stall-after-content',
    'stall-in-reasoning',
    'no-finish-close',
  ];
  console.log('Bloom parser/stream diagnostic (mock vLLM; no external requests)');
  for (const scenario of scenarios) {
    const server = await mock(scenario);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error('timeout')), 1500);
    const t0 = Date.now();
    let text = '';
    let thought = '';
    let result;
    try {
      result = await complete(
        fetch,
        { url: server.base, key: '' },
        { model: scenario, params: {} },
        [{ role: 'user', content: 'hi' }],
        false,
        ac.signal,
        (fragment, thinking) => {
          text += fragment;
          thought += thinking;
        },
        {}
      );
      console.log(
        `[bloom:${scenario}] resolved finish=${result.finishReason} text=${JSON.stringify(text)} ` +
          `thought=${JSON.stringify(thought)} ms=${Date.now() - t0}`
      );
    } catch (e) {
      console.log(
        `[bloom:${scenario}] rejected name=${e.name} message=${JSON.stringify(e.message)} ` +
          `text=${JSON.stringify(text)} thought=${JSON.stringify(thought)} ms=${Date.now() - t0}`
      );
    } finally {
      clearTimeout(timer);
      await server.close();
    }
  }
  console.log(
    '\nExpected observations:\n' +
      '  normal: text Hello\n' +
      '  reasoning-then-content: text Hello, thought Think.\n' +
      '  both-fields: thought should be Think.; empty thought means Bloom drops reasoning when reasoning_content is empty.\n' +
      '  reasoning-only: text empty, thought Only reasoning; Bloom core rejects this as No visible answer returned.\n' +
      '  stall-after-content / stall-in-reasoning: rejected only after abort; Bloom has no idle timeout.\n' +
      '  no-finish-close: rejected StreamInterrupted even though text arrived.'
  );
}
