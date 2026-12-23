import { fixture, call, tools, reply, results } from './app-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';

function sse(chunks) {
  const body = chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

async function waitForJob(core, chatId) {
  for (let i = 0; i < 200; i++) {
    const running = core.state().jobs.some((j) => j.chat === chatId && j.status === 'running');
    if (!running) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('Job timed out.');
}

test('generation loop executes more than 4 rounds and 8 tool calls in one turn without capping', async (t) => {
  const requests = [];
  let turnRound = 0;
  const core = createCore(':memory:', {
    fetcher: async (url, opts) => {
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'tool-model' }] });
      if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
      const body = JSON.parse(opts.body);
      requests.push(body);
      turnRound++;
      if (turnRound <= 6) {
        const a = `call_${turnRound}_a`;
        const b = `call_${turnRound}_b`;
        return sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: a,
                      type: 'function',
                      function: {
                        name: 'memory_save',
                        arguments: JSON.stringify({ content: `Fact ${turnRound}A` }),
                      },
                    },
                    {
                      index: 1,
                      id: b,
                      type: 'function',
                      function: {
                        name: 'memory_save',
                        arguments: JSON.stringify({ content: `Fact ${turnRound}B` }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        ]);
      }
      return sse([
        { choices: [{ delta: { content: 'All 12 facts saved across 6 rounds.' }, finish_reason: 'stop' }] },
      ]);
    },
  });
  t.after(() => core.close());

  const room = core.state().rooms[0];
  await core.action('roomToolOptions', { room:room.id, unlimited:true });
  await core.action('memoryProfile', { room: room.id, role: 'assistant' });
  const chat = core.state().chats.find((c) => c.room === room.id);
  const conn = await core.action('connect', {
    name: 'Local',
    provider: 'compatible',
    url: 'https://tool-loop.invalid/v1',
    key: '',
  });
  const profile = {
    connection: conn.connection,
    provider: 'compatible',
    model: 'tool-model',
    context: 16384,
    reserve: 512,
    params: { temperature: 0.7 },
  };

  await core.action('generate', { chat: chat.id, leaf: chat.leaf, text: 'Save all 12 facts.', profile });
  await waitForJob(core, chat.id);

  assert.equal(requests.length, 7);
  for (const req of requests) {
    assert.ok(Array.isArray(req.tools) && req.tools.length > 0, 'tools should remain offered on every round');
  }
  const thread = core.thread(chat.id);
  const reply = thread.turns.find((x) => x.id === thread.chat.leaf);
  assert.equal(reply.content, 'All 12 facts saved across 6 rounds.');
  const saved = core.state().rooms.find((r) => r.id === room.id).memory.count;
  assert.equal(saved, 12);
});

test('Stop cancels an unbounded tool loop cleanly mid-flight', async (t) => {
  let rounds = 0;
  let core;
  let chatId;
  core = createCore(':memory:', {
    fetcher: async (url, opts) => {
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'tool-model' }] });
      if (url.endsWith('/props') || url.endsWith('/api/ps')) return new Response(null, { status: 404 });
      rounds++;
      if (rounds === 6) {
        const job = core.state().jobs.find((j) => j.chat === chatId && j.status === 'running');
        assert.ok(job);
        await core.action('stop', { job: job.id });
        opts.signal.throwIfAborted();
      }
      return sse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: `loop_${rounds}`,
                    type: 'function',
                    function: {
                      name: 'memory_search',
                      arguments: JSON.stringify({ query: `probe ${rounds}` }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        },
      ]);
    },
  });
  t.after(() => core.close());

  const room = core.state().rooms[0];
  await core.action('roomToolOptions', { room:room.id, unlimited:true });
  await core.action('memoryProfile', { room: room.id, role: 'assistant' });
  const chat = core.state().chats.find((c) => c.room === room.id);
  chatId = chat.id;
  const conn = await core.action('connect', {
    name: 'Local',
    provider: 'compatible',
    url: 'https://tool-loop.invalid/v1',
    key: '',
  });
  const profile = {
    connection: conn.connection,
    provider: 'compatible',
    model: 'tool-model',
    context: 16384,
    reserve: 512,
    params: { temperature: 0.7 },
  };

  await core.action('generate', { chat: chat.id, leaf: chat.leaf, text: 'Keep searching.', profile });
  await waitForJob(core, chat.id);

  assert.equal(rounds, 6);
  const job = core.state().jobs.find((j) => j.chat === chat.id);
  assert.equal(job.status, 'stopped');
});

test('tool budgets are per room, persist, and apply to an entire batch of calls', async t=>{
  const f=await fixture(t);
  assert.equal(f.profileRoom().unlimitedTools,false);
  await f.act('roomToolOptions',{room:f.other,unlimited:true});
  await f.restart();
  assert.equal(f.profileRoom().unlimitedTools,false);
  assert.equal(f.core().state().rooms.find(r=>r.id===f.other).unlimitedTools,true);
  await f.act('memoryProfile',{room:f.room,role:'assistant'});
  f.script(body=>results(body).length ? reply : tools(...Array.from({length:10},(_,i)=>
    call('memory_search',{query:'map'},'read'+i))));
  await f.send();
  await f.done();
  const last=f.requests.at(-1);
  assert.equal(last.tools,undefined);
  assert.equal(results(last).filter(x=>x.error?.includes('limit reached')).length,2);
});

test('the default four rounds leave one final answer without tools',async t=>{
  const f=await fixture(t);
  await f.act('memoryProfile',{room:f.room,role:'assistant'});
  f.script(body=>body.tools && f.requests.length<7 ? tools(call('memory_search',{query:'map'},'search'+f.requests.length)) : reply);
  await f.send();
  await f.done();
  assert.equal(f.requests.length,5);
  assert.equal(f.requests.at(-1).tools,undefined);
});
