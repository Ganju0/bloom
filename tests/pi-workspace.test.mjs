import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { BUILTIN_APP_IDS } from '../server/app-tools.mjs';
import { call, tools, reply, fixture } from './app-fixture.mjs';

async function workspace(t) {
  const f = await fixture(t);
  const { act, profile } = f;
  const sessionId = (await act('piState', {})).sessions[0].id;
  const state = async (id = sessionId) => {
    const data = await act('piState', { logSessionId: id });
    return { ...data.sessions.find(s => s.id === id), runLog: data.runLog };
  };
  const send = (text, extra) => act('piSend', { ...profile, sessionId, text, ...extra });
  const done = async (id) => {
    for (let i = 0; i < 300; i++) {
      const s = await state(id);
      if (!['queued', 'running'].includes(s.latestJob?.status)) return s;
      await sleep(10);
    }
    assert.fail('Pi did not finish.');
  };
  return { ...f, sessionId, state, send, done };
}

const snapshot = s => ({ sessionId: s.id, revision: s.context.revision, lastMessageId: s.messages.at(-1)?.id || '' });
const html = label => `<!doctype html><html><body><button>${label}</button></body></html>`;

test('standalone Pi recalls tool results after restart and fork, respecting recap, model and tool boundaries', async t => {
  const { core, send, done, act, script, restart, requests } = await workspace(t);
  core().uploadFile('ticket.txt', Buffer.from('ticket-4188'));
  script(b => b.messages.at(-1).role === 'user'
    ? tools(call('files_read', { name:'ticket.txt' }, 'ticket')) : reply);
  await send('Check my ticket');
  const source = await done();
  assert.equal(source.latestJob.status, 'done');
  assert.match(requests.at(-1).messages.at(-1).content, /ticket-4188/);
  const { id } = await act('piFork', snapshot(source));
  await restart();
  script(() => reply);
  const hasTicket = async extra => {
    await send('What was it?', { sessionId:id, ...extra });
    const session = await done(id);
    assert.equal(session.latestJob.status, 'done');
    return requests.at(-1).messages.some(m => m.role === 'tool' && m.content.includes('ticket-4188'));
  };
  assert.equal(await hasTicket({}), true);
  assert.equal(await hasTicket({model:'two'}), false);
  assert.equal(await hasTicket({toolsMode:'none'}), false);
  await act('appPause', { id: BUILTIN_APP_IDS.files, paused: true });
  assert.equal(await hasTicket({}), false);
  await act('appPause', { id: BUILTIN_APP_IDS.files, paused: false });
  assert.equal(await hasTicket({}), true);
  await act('piConfigure', {...snapshot(await done(id)), title:'Ticket', instructions:'', skills:[],
    compact:true, summary:'Journey complete'});
  assert.equal(await hasTicket({}), false);
  assert.match(JSON.stringify(requests.at(-1).messages), /Journey complete/);
});

test('standalone Pi pages Bloom text documents independently of other uploads and identifies the source', async t => {
  const { core, script, send, done, requests } = await workspace(t);
  for (let i = 0; i < 41; i++) core().uploadFile('note-' + i + '.txt', Buffer.from('text ' + i));
  for (let i = 0; i < 41; i++) core().uploadFile('island-' + i + '.html', Buffer.from('PRIVATE'));
  const results = b => b.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
  script(b => {
    const out = results(b);
    if (!out.length) return tools(call('files_list', {}, 'first'));
    if (out.length === 1) return tools(call('files_list', { offset: out[0].nextOffset }, 'last'));
    if (out.length === 2) return tools(call('files_read', { name: out[1].files[0].name }, 'read'));
    return reply;
  });
  await send('Find a text document in Bloom Files.');
  assert.equal((await done()).latestJob.status, 'done');
  const [first, last, read] = results(requests.at(-1));
  assert.equal(first.source, 'Bloom Files');
  assert.equal(first.nextOffset, 40);
  assert.equal(last.nextOffset, undefined);
  assert.equal(last.files.length, 1);
  assert.equal(new Set([...first.files, ...last.files].map(f => f.name)).size, 41);
  assert.equal(read.source, 'Bloom Files');
  assert.equal(read.name, last.files[0].name);
  assert.match(read.content, /^text \d+$/);
  assert.doesNotMatch(JSON.stringify(requests), /island-\d+\.html|PRIVATE/);
});

test('Pi Canvas uses session-bound versions and reviewed one-shot results across restart', async t => {
  const { core, sessionId, script, act, send, done, state, room, restart, requests } = await workspace(t);
  const other = await act('piCreateSession', { title: 'Other' });
  script(body => body.messages.at(-1).role === 'user'
    ? tools(...['Route', 'Menu'].map(title => call('canvas_create', { title, html: html(title) }, title))) : reply);
  await send('Show two choices');
  const first = await done();
  assert.equal(first.latestJob.status, 'done');
  assert.deepEqual(first.canvases.map(c => c.title), ['Route', 'Menu']);
  assert.deepEqual(requests[0].tools.filter(t => t.function.name.startsWith('canvas_')).map(t => t.function.name).sort(),
    ['canvas_create', 'canvas_edit', 'canvas_list', 'canvas_read']);
  const [route, menu] = first.canvases;
  const preview = c => core().piCanvasPreview(c.canvasId, c.revision);
  assert.equal(preview(route).html, html('Route'));
  const selection = { ...route, event: 'click.1', value: { choice: 'North' } };
  await assert.rejects(act('piCanvasResult', { ...selection, sessionId: other.id }), /changed/);
  await assert.rejects(act('piCanvasResult', { ...selection, value: { long: '🍂'.repeat(1000) } }), /2 KB/);
  await act('piCanvasResult', selection);
  await act('piCanvasResult', selection);
  await assert.rejects(act('piCanvasResult', { ...selection, value: { choice: 'South' } }), /reused/);
  const pending = (await state()).canvases[0];
  assert.equal(requests.length, 2, 'No frame-initiated model request');
  await restart();
  assert.deepEqual((await state()).canvases[0], pending);
  await assert.rejects(send('', { ...menu, resultId: pending.resultId }), /waiting/);
  await assert.rejects(send('', { ...pending, sessionId: other.id }), /changed/);
  script(body => {
    const count = body.messages.filter(m => m.role === 'tool').length;
    if (!count) return tools(call('canvas_read', { canvasId: route.canvasId, revision: 1 }, 'read'));
    if (count === 1) return tools(call('canvas_edit', {
      canvasId: route.canvasId, revision: 1, edits: [{ find: 'Route', replace: 'North' }],
    }, 'edit'));
    return reply;
  });
  await send('Spoofed content', pending);
  const updated = await done();
  assert.match(requests.at(-3).messages.at(-1).content, /"choice":"North"/);
  assert.doesNotMatch(requests.at(-3).messages.at(-1).content, /Spoofed/);
  assert.equal(JSON.parse(requests.at(-2).messages.at(-1).content).html, html('Route'));
  const next = updated.canvases[0];
  assert.equal(next.revision, 2);
  assert.equal(preview(next).html, html('North'));
  assert.equal(preview(menu).html, html('Menu'));
  assert.equal(preview(route), null);
  await assert.rejects(send('', pending), /changed/);
  await assert.rejects(act('piCanvasRestore', { ...route, version: 1 }), /changed/);
  const restored = await act('piCanvasRestore', { ...next, version: 1 });
  assert.equal(restored.revision, 3);
  assert.equal(preview(restored).html, html('Route'));
  const app = await act('piCanvasPromote', { ...restored, sessionId, room });
  assert.equal(core().vaultApp(app.id).html, html('Route'));

  // A model cannot select a different session or overwrite a stale version.
  script(body => body.messages.at(-1).role === 'user'
    ? tools(call('canvas_edit', { canvasId: route.canvasId, revision: 2, html: html('stale') }, 'stale'),
        call('canvas_read', { canvasId: menu.canvasId, revision: 1 }, 'foreign')) : reply);
  await send('Probe foreign canvas', { sessionId: other.id });
  const foreign = await done(other.id);
  assert.equal(foreign.latestJob.events.filter(e => e.status === 'error').length, 2);
  assert.ok(!JSON.stringify(requests.at(-1)).includes(html('Menu')));
  assert.equal(preview(restored).html, html('Route'));
  script(body => body.messages.at(-1).role === 'user'
    ? tools(call('canvas_edit', { canvasId: route.canvasId, revision: 1, html: html('stale') }, 'old')) : reply);
  await send('Try editing an old version');
  assert.equal((await done()).latestJob.events.at(-1).status, 'error');
  assert.equal(preview(restored).html, html('Route'));

  await act('piCanvasResult', { ...menu, value: { error: 'Missing field' }, event: 'script' });
  const report = (await state()).canvases[1];
  await act('piCanvasDismiss', report);
  await assert.rejects(send('', report), /waiting/);
  await act('piCanvasResult', { ...menu, value: { choice: 'Soup' }, event: 'food' });
  const food = (await state()).canvases[1];
  script(() => reply);
  await send('', food);
  await done();
  await restart();
  await assert.rejects(send('', food), /waiting/);
  assert.equal(preview(menu).lastResult.status, 'shared');

  await act('appPause', { id: BUILTIN_APP_IDS.canvas, paused: true });
  assert.equal(preview(menu), null);
  await assert.rejects(act('piCanvasResult', selection), /paused/);
  await assert.rejects(act('piCanvasPromote', { ...menu, room }), /paused/);
  await send('Normal answer');
  await done();
  assert.ok(!requests.at(-1).tools.some(t => t.function.name.startsWith('canvas_')));
});

test('Pi fork copies history and editable recap, excludes approvals, scopes instructions and enabled skills', async t => {
  const { sessionId, act, send, done, state, restart, requests } = await workspace(t);
  await send('Long original task with private detail 123');
  const original = await done();
  const settings = {
    ...snapshot(original), title: 'Itinerary', instructions: 'Take the train', compact: true,
    summary: 'Travel plans', skills: [
      { name: 'Review', text: 'Check tickets', enabled: true },
      { name: 'Draft', text: 'Disabled procedure', enabled: false },
    ],
  };
  await act('piConfigure', settings);
  await assert.rejects(act('piConfigure', settings), /changed/);
  const saved = await state();
  assert.equal(saved.context.covered, 2);
  const fork = await act('piFork', snapshot(saved));
  const copy = await state(fork.id);
  assert.deepEqual(copy.messages.map(m => m.content), saved.messages.map(m => m.content));
  assert.notEqual(copy.messages[0].id, saved.messages[0].id);
  assert.equal(copy.latestJob, null);
  await send('Next step', { sessionId: fork.id });
  const completed = await done(fork.id);
  const prompt = requests.at(-1).messages;
  assert.deepEqual(prompt.map(m => m.role), ['system', 'user', 'user']);
  assert.match(prompt[0].content, /Take the train[\s\S]+Review[\s\S]+Check tickets/);
  assert.doesNotMatch(JSON.stringify(prompt), /Disabled procedure|detail 123/);
  assert.match(prompt[1].content, /Travel plans/);
  assert.deepEqual(await state(sessionId), saved);
  await assert.rejects(act('piFork', snapshot(copy)), /changed/);
  await act('piConfigure', { ...settings, ...snapshot(completed), compact: false, summary: '', skills: [] });
  await restart();
  await send('After restart', { sessionId: fork.id });
  await done(fork.id);
  assert.match(JSON.stringify(requests.at(-1).messages), /detail 123/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).messages), /Check tickets/);
  const blank = await act('piCreateSession', {});
  await send('Different session', { sessionId: blank.id });
  await done(blank.id);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Take the train|Check tickets|detail 123/);
});

test('Pi steers the precise SDK job, delivers a queued follow-up after its answer and keeps a run log', async t => {
  const { sessionId, act, state, script, send, done, requests, restart } = await workspace(t);
  const gate = Promise.withResolvers();
  script(async body => {
    const last = body.messages.at(-1);
    if (last.content === 'Plan') return gate.promise;
    if (last.content === 'Use red') return { content: 'Red chosen' };
    return reply;
  });
  const { jobId } = await send('Plan');
  for (let i = 0; i < 300 && !requests.length; i++) await sleep(5);
  assert.equal(requests.length, 1);
  const steering = { sessionId, jobId, mode: 'steer', text: 'Use red' };
  await assert.rejects(act('piSteer', { ...steering, jobId: 'stale' }), /no longer/);
  await assert.rejects(act('piFork', snapshot(await state())), /finish/);
  await act('piSteer', { ...steering, mode: 'followUp', text: 'Then export' });
  await act('piSteer', steering);
  assert.equal((await state()).latestJob.events.filter(e => e.status === 'queued').length, 2);
  gate.resolve(tools(call('canvas_list', {}, 'list')));
  const finished = await done();
  assert.equal(finished.latestJob.status, 'done');
  assert.deepEqual(requests.map(r => r.messages.at(-1).content), ['Plan', 'Use red', 'Then export']);
  assert.deepEqual(finished.messages.map(m => m.content), ['Plan', 'Use red', 'Red chosen', 'Then export', 'Finished']);
  assert.equal(finished.latestJob.events.filter(e => e.status === 'delivered').length, 2);
  assert.ok(finished.latestJob.events.some(e => e.tool === 'canvas_list' && e.status === 'ok'));
  await assert.rejects(act('piSteer', steering), /no longer/);

  script((_body, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  const second = await send('Pause here');
  for (let i = 0; i < 300 && requests.length < 4; i++) await sleep(5);
  assert.equal(requests.length, 4);
  await assert.rejects(act('piStop', { sessionId, jobId }), /ended/);
  await act('piSteer', { ...steering, jobId: second.jobId, text: 'Never delivered' });
  await act('piStop', { sessionId });
  assert.equal((await done()).latestJob.status, 'cancelled');
  await restart();
  const after = await state();
  assert.equal(after.runLog[1].id, jobId);
  assert.deepEqual(after.runLog[1].events, finished.latestJob.events);
  assert.ok(!after.messages.some(m => m.content === 'Never delivered'));
});

test('Pi keeps results with the finished answer before a queued follow-up across restart', async t => {
  const { core, sessionId, act, send, done, script, requests, restart } = await workspace(t);
  core().uploadFile('tag.txt', Buffer.from('tag-170'));
  const gate = Promise.withResolvers();
  script(b => {
    if (b.messages.at(-1).content === 'Check tag') return gate.promise;
    return { content:b.messages.at(-1).role === 'tool' ? 'Checked.' : 'Finished.' };
  });
  const { jobId } = await send('Check tag');
  for (let i=0; i<200 && !requests.length; i++) await sleep(5);
  await act('piSteer',{sessionId,jobId,mode:'followUp',text:'Next task'});
  gate.resolve(tools(call('files_read',{name:'tag.txt'},'tag')));
  assert.equal((await done()).latestJob.status,'done');
  await restart();
  await send('What did you find?');
  assert.equal((await done()).latestJob.status,'done');
  const messages = requests.at(-1).messages;
  assert.deepEqual(messages.slice(-5).map(m => m.role),['tool','assistant','user','assistant','user']);
  assert.match(messages.at(-5).content,/tag-170/);
  assert.equal(messages.at(-4).content,'Checked.');
  assert.equal(messages.filter(m => m.role === 'tool').length,1);
});
