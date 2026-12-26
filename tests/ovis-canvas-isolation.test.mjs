import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { createCore } from '../server/core.mjs';
import { createOvisBridge } from '../server/ovis.mjs';

function mockReqRes(method, url, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
  let status = 0;
  let payload = '';
  const res = {
    writeHead(s) {
      status = s;
    },
    end(text) {
      payload = String(text || '');
    },
  };
  return { req, res, result: () => ({ status, json: payload ? JSON.parse(payload) : null }) };
}

async function waitForIdle(core, chatId) {
  for (let i = 0; i < 80; i++) {
    if (!core.state().jobs.some((j) => j.chat === chatId && j.status === 'running')) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for chat job');
}

test('Ovis bridge redacts herdr socket paths and internal URLs from client error responses', async () => {
  const secretSocket = posix.join('/', 'home', 'synthetic-private', '.herdr', 'agent.sock');
  const secretUrl = 'http://127.0.0.1:59999';
  const prevSock = process.env.HERDR_SOCKET;
  process.env.HERDR_SOCKET = secretSocket;
  try {
    const bridge = createOvisBridge({
      settings: () => ({ url: secretUrl, token: 'ovis-secret-token-xyz' }),
      fetch: async () => {
        const err = new Error('fetch failed');
        err.cause = { code: 'ECONNREFUSED' };
        throw err;
      },
    });

    const health = mockReqRes('GET', '/api/ovis/health');
    await bridge.handle(health.req, health.res, new URL('http://localhost/api/ovis/health'));
    const healthOut = health.result();
    assert.equal(healthOut.status, 502);
    assert.doesNotMatch(JSON.stringify(healthOut.json), /127\.0\.0\.1:59999|ovis-secret-token/);

    const send = mockReqRes('POST', '/api/ovis/send', { pane_id: 'p1', text: 'hi' });
    await bridge.handle(send.req, send.res, new URL('http://localhost/api/ovis/send'), Buffer.from(JSON.stringify({ pane_id: 'p1', text: 'hi' })));
    const sendOut = send.result();
    assert.equal(sendOut.status, 502);
    assert.doesNotMatch(JSON.stringify(sendOut.json), /synthetic-private|\.herdr|agent\.sock|ovis-secret-token/);
  } finally {
    if (prevSock === undefined) delete process.env.HERDR_SOCKET;
    else process.env.HERDR_SOCKET = prevSock;
  }
});

test('Canvas save mutations reject off-path sibling turns when leaf is omitted and canvasSaveVersions isolates rooms', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-canvas-iso-'));
  try {
    let replyIdx = 0;
    const html = '```html\n<!doctype html><html><body><p>Game</p></body></html>\n```';
    const fetcher = async (url) => {
      if (String(url).endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'm1' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      replyIdx++;
      const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: `${html}\n<!-- v${replyIdx} -->` } }] })}\n\ndata: [DONE]\n\n`;
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    const core = createCore(join(dir, 'bloom.db'), { fetcher });
    try {
      const conn = await core.action('connect', {
        name: 'Local',
        url: 'http://127.0.0.1:8080/v1',
        models: ['m1'],
      });
      const profile = { connection: conn.connection, model: 'm1', context: 16384, reserve: 128 };
      const roomA = core.state().rooms[0].id;
      const chatA = core.state().chats.find((c) => c.room === roomA).id;
      const thA = core.thread(chatA);

      await core.action('generate', {
        chat: chatA,
        leaf: thA.chat.leaf,
        contextId: thA.chat.contextId,
        text: 'play',
        profile,
      });
      await waitForIdle(core, chatA);
      const turnA1 = core.thread(chatA).chat.leaf;
      await core.action('game', { chat: chatA, turn: turnA1, state: { score: 1 } });

      // Fork to sibling branch turnA2
      await core.action('branch', { chat: chatA, turn: turnA1 });
      const turnA2 = core.thread(chatA).chat.leaf;
      assert.notEqual(turnA2, turnA1);

      // Off-path sibling mutation without leaf must be rejected
      await assert.rejects(
        () => core.action('game', { chat: chatA, turn: turnA1, state: { score: 99 } }),
        /changed|Select a game canvas/i,
      );
      await assert.rejects(
        () => core.action('canvasClearSave', { chat: chatA, turn: turnA1 }),
        /changed|Select a game canvas/i,
      );
      await assert.rejects(
        () => core.action('canvasRestoreSave', { chat: chatA, turn: turnA1 }),
        /changed|Select a game canvas/i,
      );
      assert.deepEqual(JSON.parse(core.canvas(turnA1).state), { score: 1 });

      // Create second room/chat with its own canvas save
      const created = await core.action('saveCard', { version: 3, fields: { name: 'Room B', first_mes: 'Hi' } });
      const roomB = created.room;
      const chatB = core.state().chats.find((c) => c.room === roomB).id;
      const thB = core.thread(chatB);
      await core.action('generate', {
        chat: chatB,
        leaf: thB.chat.leaf,
        contextId: thB.chat.contextId,
        text: 'play b',
        profile,
      });
      await waitForIdle(core, chatB);
      const turnB = core.thread(chatB).chat.leaf;
      await core.action('game', { chat: chatB, turn: turnB, state: { secret: 'ROOM_B_SECRET' } });

      // Cross-chat canvasSaveVersions must reject and never leak ROOM_B_SECRET
      await assert.rejects(
        () => core.action('canvasSaveVersions', { chat: chatA, turn: turnB }),
        /not found/i,
      );
    } finally {
      await core.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Codex pane continuity tracks instance and session changes without passing raw handles to Bloom', async () => {
  const pane={pane_id:'p1',agent:'codex',terminal_id:'terminal-id',
    agent_session:{agent:'codex',kind:'path',value:'/private/thread.jsonl'}};
  const snapshot={panes:[pane],herdr_lifetime:'private-lifetime'};
  const bridge=createOvisBridge({
    settings:()=>({url:'https://ovis.invalid',token:'example'}),
    fetch:async()=>Response.json({snapshot}),
  });
  async function marker() {
    const read=mockReqRes('GET','/api/ovis/session');
    await bridge.handle(read.req,read.res,new URL('https://example.invalid/api/ovis/session'));
    const {json}=read.result();
    assert.doesNotMatch(JSON.stringify(json),/private|terminal-id/);
    return json.panes[0].codexScope;
  }
  const first=await marker();
  assert.ok(first);
  pane.revision=100;
  assert.equal(await marker(),first);
  pane.agent_session.value='/private/other.jsonl';
  assert.notEqual(await marker(),first);
  pane.agent_session.value='/private/thread.jsonl';
  snapshot.herdr_lifetime='other-lifetime';
  assert.notEqual(await marker(),first);
  snapshot.herdr_lifetime='private-lifetime';
  pane.terminal_id='replacement';
  assert.notEqual(await marker(),first);
  pane.agent='omp';
  assert.equal(await marker(),null);
  pane.agent='codex';
  delete snapshot.herdr_lifetime;
  assert.equal(await marker(),null);
});
