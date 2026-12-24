import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';

function makeDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-files-jobs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sseReply(text, toolCalls = null) {
  const delta = toolCalls
    ? { content: null, tool_calls: toolCalls }
    : { content: text };
  const payload =
    'data: ' +
    JSON.stringify({ choices: [{ delta, finish_reason: null }] }) +
    '\n\ndata: ' +
    JSON.stringify({ choices: [{ delta: {}, finish_reason: toolCalls ? 'tool_calls' : 'stop' }] }) +
    '\n\ndata: [DONE]\n\n';
  return new Response(payload, { headers: { 'content-type': 'text/event-stream' } });
}

test('scoped file access supports read-only, reviewed proposals (with stale protection & history), direct edits, and Pause', async (t) => {
  const dir = makeDir(t);
  let turnPhase = 'read';
  let callIndex = 0;
  let lastRev = '';
  const seenTools = [];

  const fetcher = async (url, init) => {
    if (url.endsWith('/models')) {
      return Response.json({
        data: [{ id: 'tool-model', supported_parameters: ['tools'] }],
      });
    }
    const body = JSON.parse(init.body);
    seenTools.push((body.tools || []).map((x) => x.function.name));
    const last = body.messages.at(-1);

    if (last.role === 'tool') {
      const parsed = JSON.parse(last.content);
      if (parsed.files?.length) {
        lastRev = parsed.files[0].revision;
        if (turnPhase === 'read') {
          return sseReply('', [
            {
              index: 0,
              id: 'call-read-' + ++callIndex,
              type: 'function',
              function: {
                name: 'files_read',
                arguments: JSON.stringify({ name: 'notes.md', revision: lastRev, offset: 0 }),
              },
            },
          ]);
        }
        if (turnPhase === 'propose' || turnPhase === 'direct') {
          return sseReply('', [
            {
              index: 0,
              id: 'call-edit-' + ++callIndex,
              type: 'function',
              function: {
                name: 'files_edit',
                arguments: JSON.stringify({
                  name: 'notes.md',
                  revision: lastRev,
                  body: turnPhase === 'propose' ? 'Proposed v2 content' : 'Direct v3 content',
                  summary: turnPhase === 'propose' ? 'Update notes to v2' : 'Direct update to v3',
                }),
              },
            },
          ]);
        }
      }
      return sseReply('Done with file tool.');
    }

    // First round of turn: call files_list
    if (body.tools?.some((x) => x.function.name === 'files_list')) {
      return sseReply('', [
        {
          index: 0,
          id: 'call-list-' + ++callIndex,
          type: 'function',
          function: { name: 'files_list', arguments: '{}' },
        },
      ]);
    }
    return sseReply('No file tools offered.');
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  t.after(() => core.close());
  const conn = await core.action('connect', {
    url: 'https://files.invalid/v1',
    name: 'Tool API',
    provider: 'compatible',
  });
  const room = core.state().rooms[0].id;
  const chat = core.state().chats.find((c) => c.room === room).id;

  // Create two shared files: notes.md (will be permitted) and secret.md (never permitted)
  await core.action('saveFile', { name: 'notes.md', body: 'Initial v1 content' });
  await core.action('saveFile', { name: 'secret.md', body: 'Top secret' });

  const profile = {
    connection: conn.connection,
    model: 'tool-model',
    context: 8192,
    reserve: 256,
    params: {},
  };

  const waitDone = async () => {
    for (let i = 0; i < 200; i++) {
      const running = core.state().jobs.find((j) => j.chat === chat && j.status === 'running');
      if (!running) return core.state().jobs.find((j) => j.chat === chat);
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error('Timed out waiting for job');
  };

  const send = async (text) => {
    const th = core.thread(chat).chat;
    await core.action('generate', {
      chat,
      leaf: th.leaf,
      contextId: th.contextId,
      mode: 'send',
      text,
      profile,
    });
    return waitDone();
  };

  // 1. Read-only mode: files_list + files_read offered, files_edit omitted
  await core.action('fileAccess', {
    room,
    chat,
    expected: [],
    scope: 'chat',
    mode: 'read',
    files: ['notes.md'],
  });
  turnPhase = 'read';
  const r1 = await send('Read notes.md');
  assert.equal(r1.status, 'done');
  assert.ok(seenTools[0].includes('files_list'));
  assert.ok(seenTools[0].includes('files_read'));
  assert.ok(!seenTools[0].includes('files_edit'));

  // 2. Reviewed proposals mode: stages proposal without mutating disk, supports stale check & apply with history
  const revAfterRead = core.state().rooms.find((r) => r.id === room).fileGrants.map((g) => g.revision);
  await core.action('fileAccess', {
    room,
    chat,
    expected: revAfterRead,
    scope: 'chat',
    mode: 'propose',
    files: ['notes.md'],
  });
  turnPhase = 'propose';
  const r2 = await send('Propose an update to notes.md');
  assert.equal(r2.status, 'done');
  // Disk is still v1 until approved
  assert.equal((await core.action('readFile', { name: 'notes.md' })).body, 'Initial v1 content');
  const props1 = (await core.action('fileProposals', { chat })).proposals;
  assert.equal(props1.length, 1);
  assert.equal(props1[0].status, 'pending');
  assert.equal(props1[0].stale, false);
  assert.equal(props1[0].before, 'Initial v1 content');
  assert.equal(props1[0].after, 'Proposed v2 content');

  // Apply proposal -> writes to disk & archives v1 into file_versions
  await core.action('applyFileProposal', { chat, id: props1[0].id });
  assert.equal((await core.action('readFile', { name: 'notes.md' })).body, 'Proposed v2 content');
  const histAfterApply = await core.action('fileHistory', { name: 'notes.md' });
  assert.equal(histAfterApply.items.length, 1);

  // 3. Direct edit mode: writes immediately & archives v2 into file_versions
  const revAfterPropose = core.state().rooms.find((r) => r.id === room).fileGrants.map((g) => g.revision);
  await core.action('fileAccess', {
    room,
    chat,
    expected: revAfterPropose,
    scope: 'chat',
    mode: 'direct',
    files: ['notes.md'],
  });
  turnPhase = 'direct';
  const r3 = await send('Directly update notes.md');
  assert.equal(r3.status, 'done');
  assert.equal((await core.action('readFile', { name: 'notes.md' })).body, 'Direct v3 content');
  const histAfterDirect = await core.action('fileHistory', { name: 'notes.md' });
  assert.equal(histAfterDirect.items.length, 2);

  // 4. Pause enforcement: pausing builtin-files-tools omits all file tools
  await core.action('appPause', { id: 'builtin-files-tools', paused: true });
  seenTools.length = 0;
  const r4 = await send('Try reading files while paused');
  assert.equal(r4.status, 'done');
  assert.ok(!seenTools[0].some((name) => name.startsWith('files_')));
});

test('activeJobs exposes concurrent jobs across chats and per-job stop cancels only the targeted job', async (t) => {
  const dir = makeDir(t);
  let releaseSecond = null;

  const fetcher = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'slow-model' }] });
    const body = JSON.parse(init.body);
    const userText = body.messages.at(-1)?.content || '';
    if (userText.includes('CHAT_A')) {
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });
    }
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
      releaseSecond = () => resolve(sseReply('Chat B completed cleanly.'));
    });
  };

  const core = createCore(join(dir, 'bloom.db'), { fetcher, directory: dir });
  t.after(() => core.close());
  const conn = await core.action('connect', {
    url: 'https://jobs.invalid/v1',
    name: 'Jobs API',
    provider: 'compatible',
  });
  const imported = await core.action('saveCard', {
    fields: { name: 'V3 Room Label', description: 'Test V3', first_mes: 'Hi' },
    version: 3,
  });
  const room = imported.room;
  const chatA = imported.chat;
  const chatB = (await core.action('new', { room })).chat;
  const profile = {
    connection: conn.connection,
    model: 'slow-model',
    context: 4096,
    reserve: 256,
    params: {},
  };

  const jobA = await core.action('generate', {
    chat: chatA,
    leaf: core.thread(chatA).chat.leaf,
    contextId: core.thread(chatA).chat.contextId,
    mode: 'send',
    text: 'Hello CHAT_A',
    profile,
  });
  const jobB = await core.action('generate', {
    chat: chatB,
    leaf: core.thread(chatB).chat.leaf,
    contextId: core.thread(chatB).chat.contextId,
    mode: 'send',
    text: 'Hello CHAT_B',
    profile,
  });

  // Wait briefly until both requests are in flight
  for (let i = 0; i < 100 && !releaseSecond; i++) await new Promise((r) => setTimeout(r, 10));
  const activeBefore = core.state().activeJobs;
  assert.equal(activeBefore.length, 2);
  const entryA = activeBefore.find((j) => j.id === jobA.job && j.kind === 'chat');
  const entryB = activeBefore.find((j) => j.id === jobB.job && j.kind === 'chat');
  assert.ok(entryA && entryB);
  assert.equal(entryA.roomName, 'V3 Room Label');
  assert.equal(entryA.model, 'slow-model');
  await new Promise((r) => setTimeout(r, 15));
  const entryA2 = core.state().activeJobs.find((j) => j.id === jobA.job);
  assert.equal(entryA2.at, entryA.at);

  // Cancel ONLY Chat A
  const stopRes = await core.action('stop', { job: jobA.job, kind: 'chat' });
  assert.equal(stopRes.stopped, 1);
  // Repeating stop on already-stopped job returns stopped: 0
  const stopAgain = await core.action('stop', { job: jobA.job, kind: 'chat' });
  assert.equal(stopAgain.stopped, 0);
  const activeAfterStopA = core.state().activeJobs;
  assert.equal(activeAfterStopA.length, 1);
  assert.equal(activeAfterStopA[0].id, jobB.job);

  // Release Chat B and verify it finishes cleanly
  releaseSecond();
  for (let i = 0; i < 100; i++) {
    if (!core.state().activeJobs.length) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(core.state().jobs.find((j) => j.id === jobA.job)?.status, 'stopped');
  assert.equal(core.state().jobs.find((j) => j.id === jobB.job)?.status, 'done');
});
