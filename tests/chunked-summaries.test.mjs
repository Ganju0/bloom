import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';
import { MAX_SUMMARY_CHUNKS, planSummaryChunks, summaryPrompt } from '../server/prompt.mjs';

function makeDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-chunks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sseReply(text, usage = { prompt_tokens: 40, completion_tokens: 15, total_tokens: 55 }) {
  const payload =
    'data: ' +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) +
    '\n\ndata: ' +
    JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage }) +
    '\n\ndata: [DONE]\n\n';
  return new Response(payload, { headers: { 'content-type': 'text/event-stream' } });
}

test('planSummaryChunks plans single-shot, rolling chunks, oversized single-message splits, and 16-chunk cap', () => {
  const profile = { model: 'test-model', context: 600, reserve: 100 };
  const smallRows = [
    { role: 'user', text: 'Hello there' },
    { role: 'assistant', text: 'General Kenobi' },
  ];
  const small = planSummaryChunks(smallRows, profile);
  assert.equal(small.ok, true);
  assert.equal(small.chunked, false);
  assert.equal(small.chunks.length, 1);

  // Multiple long messages -> rolling chunks
  const longRows = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `Turn ${i}: ` + 'alpha beta gamma delta epsilon '.repeat(14),
  }));
  const multi = planSummaryChunks(longRows, profile);
  assert.equal(multi.ok, true);
  assert.equal(multi.chunked, true);
  assert.ok(multi.chunks.length >= 2 && multi.chunks.length <= MAX_SUMMARY_CHUNKS);

  // Single giant message exceeding context splits cleanly
  const giantRow = [{ role: 'user', text: 'Paragraph one. '.repeat(200) }];
  const split = planSummaryChunks(giantRow, profile);
  assert.equal(split.ok, true);
  assert.equal(split.chunked, true);
  assert.ok(split.chunks.length >= 2);

  // Exceeding MAX_SUMMARY_CHUNKS (16) fails with too_many_chunks
  const hugeRows = Array.from({ length: 80 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `Message ${i}: ` + 'chronicle detail event '.repeat(30),
  }));
  const capped = planSummaryChunks(hugeRows, { model: 'test-model', context: 450, reserve: 100 });
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, 'too_many_chunks');
  assert.equal(capped.maxChunks, 16);

  // Impossible budget fails with budget
  const tiny = planSummaryChunks(smallRows, { model: 'test-model', context: 1025, reserve: 1024 });
  assert.equal(tiny.ok, false);
  assert.equal(tiny.reason, 'budget');

  // Rolling summaryPrompt includes previous summary when provided
  const rolling = summaryPrompt(smallRows, profile, 'Prior recap text.');
  assert.match(JSON.stringify(rolling.messages), /Previous summary:/);
  assert.match(JSON.stringify(rolling.messages), /Prior recap text\./);
});

test('rolling chunked summary executes sequentially, carries running summary, supports Stop, and applies cleanly', async (t) => {
  const dir = makeDir(t);
  const requests = [];
  let summaryCall = 0;
  let blockSecondChunk = false;

  const fetcher = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'small-ctx' }] });
    const body = JSON.parse(init.body);
    requests.push(body);
    const sys = body.messages?.[0]?.content || '';
    if (sys.includes('Summarize the supplied') || sys.includes('Update and extend the previous running summary')) {
      summaryCall++;
      if (blockSecondChunk && summaryCall === 2) {
        return new Promise((_, reject) =>
          init.signal.addEventListener('abort', () => reject(init.signal.reason)),
        );
      }
      return sseReply(`Running recap step ${summaryCall}.`);
    }
    return sseReply('Assistant reply ' + 'narrative detail '.repeat(25));
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  t.after(() => core.close());
  const conn = await core.action('connect', {
    url: 'https://chunk.invalid/v1',
    name: 'Chunk API',
    provider: 'compatible',
  });
  const room = core.state().rooms[0].id;
  const chat = core.state().chats.find((c) => c.room === room).id;

  const waitDone = async () => {
    for (let i = 0; i < 200; i++) {
      const running = core.state().jobs.find((j) => j.chat === chat && j.status === 'running');
      if (!running) return core.state().jobs.find((j) => j.chat === chat);
      await new Promise((r) => setTimeout(r, 15));
    }
    throw Error('Timed out waiting for job');
  };

  // Build 8 dialogue turns so the oldest half (4 messages) exceeds a 520-token context window
  const sendProfile = {
    connection: conn.connection,
    model: 'small-ctx',
    context: 4096,
    reserve: 256,
    params: {},
  };
  for (let i = 0; i < 4; i++) {
    const th = core.thread(chat).chat;
    await core.action('generate', {
      chat,
      leaf: th.leaf,
      contextId: th.contextId,
      mode: 'send',
      text: `User turn ${i}: ` + 'story lore character action '.repeat(24),
      profile: sendProfile,
    });
    await waitDone();
  }

  const chunkProfile = {
    connection: conn.connection,
    model: 'small-ctx',
    context: 520,
    reserve: 100,
    params: {},
  };
  const target = () => {
    const c = core.thread(chat).chat;
    return { chat, leaf: c.leaf, contextId: c.contextId };
  };

  // 1. Stop during chunk 2 cancels remaining chunks and leaves no preview
  blockSecondChunk = true;
  summaryCall = 0;
  const reqBeforeStop = requests.length;
  const stopJob = await core.action('generate', {
    ...target(),
    mode: 'summary',
    profile: chunkProfile,
  });
  // Wait until chunk 2 starts
  for (let i = 0; i < 100 && summaryCall < 2; i++) await new Promise((r) => setTimeout(r, 10));
  const liveJob = core.state().jobs.find((j) => j.id === stopJob.job);
  assert.ok(liveJob?.progress?.total >= 2, 'Running chunked summary exposes progress');
  await core.action('stop', { job: stopJob.job });
  const stopped = await waitDone();
  assert.equal(stopped.status, 'stopped');
  assert.equal(core.thread(chat).summaryPreview, undefined);
  assert.equal(requests.length - reqBeforeStop, 2);

  // 2. Successful rolling summary carries chunk 1 -> chunk 2+ and produces one editable preview
  blockSecondChunk = false;
  summaryCall = 0;
  const reqBeforeRun = requests.length;
  const okJob = await core.action('generate', {
    ...target(),
    mode: 'summary',
    profile: chunkProfile,
  });
  const finished = await waitDone();
  assert.equal(finished.status, 'done');
  assert.ok(summaryCall >= 2, 'Oversized summary executed multiple sequential chunks');
  const summaryReqs = requests.slice(reqBeforeRun);
  assert.equal(summaryReqs.length, summaryCall);
  // Chunk 2 must carry chunk 1's output as Previous summary
  assert.match(JSON.stringify(summaryReqs[1].messages), /Running recap step 1\./);
  const preview = core.thread(chat).summaryPreview;
  assert.equal(preview.text, `Running recap step ${summaryCall}.`);

  // Apply and undo still work identically
  await core.action('applySummary', { ...target(), job: okJob.job, text: preview.text });
  assert.equal(core.thread(chat).chat.summaries.length, 1);
  await core.action('undoSummary', target());
  assert.equal(core.thread(chat).chat.summaries.length, 0);
});
