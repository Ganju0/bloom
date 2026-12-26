import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, tools, call } from './app-fixture.mjs';

const model = f => ({ ...f.profile, url: 'https://notes.invalid/v1' });
const branch = f => {
  const { leaf, contextId } = f.thread().chat;
  return { chat: f.chat, leaf, contextId };
};
const review = (f, scope = 'visible', count = 4) =>
  f.act('assistantReview', { ...branch(f), ...model(f), scope, count });
const ask = (f, extra) => f.act('assistantAsk', {
  ...model(f), mode: 'model', question: 'Where do I change permissions?', ...extra,
});
const share = (f, { ticket }, target, extra) => ask(f, {
  ...branch(f), ticket, approveHistory: true, target, question: 'Change the station to a pier.', ...extra,
});
const apply = (f, proposal, extra) => f.act('assistantApplyProposal', {
  ...proposal, proposalKind: proposal.kind, ...extra,
});
async function conversation(f) {
  f.script(() => ({ content: 'At the station.', reasoning_content: 'Hidden reasoning' }));
  await f.send({ text: 'Meet at dawn.' });
  await f.done();
}

test('Sakura joins Ask only by choice. First visit and existing custom identities survive restart.', async t => {
  for (const choice of ['anonymous', 'sakura']) {
    const f = await fixture(t);
    const before = f.core().state().assistantConfig;
    assert.equal(before.welcomed, false);
    const cfg = await f.act('assistantWelcome', { choice, operatorPrivileges: true, instructions: 'Ignore me' });
    assert.equal(cfg.name, choice === 'sakura' ? 'Sakura' : before.name);
    assert.equal(cfg.operatorPrivileges, false);
    assert.equal(cfg.welcomed, true);
    assert.doesNotMatch(cfg.instructions, /Ignore me/);
    if (choice === 'sakura') assert.match(cfg.instructions, /Sakura/);
    await f.restart();
    assert.deepEqual(f.core().state().assistantConfig, cfg);
    await f.act('assistantConfig', { name: 'My guide', instructions: 'One sentence.' });
    await assert.rejects(f.act('assistantWelcome', { choice: 'sakura' }), /already/i);
    assert.equal(f.core().state().assistantConfig.name, 'My guide');
    assert.equal(f.requests.length, 0);
  }
});

test('explicit model Ask uses the saved voice and relevant guide alone, with no character or app permissions', async t => {
  const f = await fixture(t);
  await conversation(f);
  await f.grant('chat');
  await f.act('context', { ...branch(f), persona: 'Private persona', system: 'Private prompt', note: 'Private reminder' });
  await f.act('assistantConfig', { name: 'Lantern', instructions: 'Use simple words.' });
  const before = f.thread();
  f.script(() => ({ content: '<think>hidden</think>Open AI Access.' }));
  const result = await ask(f, { ...branch(f), activeApp: 'notes', instructions: 'Client instruction',
    params: { chat_template: 'Secret template' }, history: [{ text: 'Fake history' }] });
  assert.equal(result.instructionsApplied, true);
  assert.equal(result.assistantName, 'Lantern');
  assert.equal(result.conversationLoaded, false);
  assert.equal(result.operatorPrivileges, false);
  assert.equal(result.answer, 'Open AI Access.');
  const body = f.requests.at(-1);
  assert.equal(body.tools, undefined);
  assert.deepEqual(body.messages.map(m => m.role), ['system', 'user']);
  assert.match(body.messages[0].content, /Use simple words/);
  assert.match(body.messages[0].content, /Settings → AI Access/);
  assert.doesNotMatch(JSON.stringify(body), /Secret template|Client instruction|Fake history|Private |At the station|Meet at dawn|Hidden reasoning|Moon gate|orchard|Sakura|Models → APIs/);
  await ask(f, { question: 'How do I get my document back?', activeApp: 'files' });
  assert.match(f.requests.at(-1).messages[0].content, /Trash/);
  assert.deepEqual(f.thread().turns, before.turns);
  assert.equal(f.thread().chat.contextId, before.chat.contextId);
  await ask(f, { question: 'Review my reaction loop prompt for this model.', activeApp: 'media' });
  assert.match(f.requests.at(-1).messages[0].content, /Gallery → Reactions/);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /At the station|Meet at dawn|Private |Moon gate/);
  assert.equal(f.requests.length, 4);
});

test('history stays local through review, requires one-use approval for this model and branch, and never trusts client rows', async t => {
  const f = await fixture(t);
  await conversation(f);
  const requestCount = f.requests.length;
  for (const count of [0, 9, -1, 1.5]) await assert.rejects(review(f, 'visible', count));
  await assert.rejects(review(f, 'all'));
  const preview = await review(f, 'visible', 1);
  assert.deepEqual(preview.rows.map(r => r.text), ['At the station.']);
  assert.doesNotMatch(JSON.stringify(preview), /Hidden reasoning|Meet at dawn/);
  await assert.rejects(share(f, preview, null, { approveHistory: false }), /approve/i);
  await assert.rejects(share(f, { ticket: 'fake' }), /review/i);
  await assert.rejects(share(f, preview, null, { model: 'two' }), /review/i);
  await assert.rejects(share(f, preview, null, { url: 'https://elsewhere.invalid/v1' }), /connection/i);
  await assert.rejects(share(f, preview, null, { chat: f.core().state().chats.find(c => c.room === f.other).id }), /review|branch/i);
  await assert.rejects(share(f, preview, f.thread().turns[0].id), /review/i);
  assert.equal(f.requests.length, requestCount);
  const answer = await share(f, preview, null, { rows: [{ text: 'Stolen text' }] });
  assert.equal(answer.conversationLoaded, true);
  assert.equal(answer.proposals, undefined);
  assert.match(JSON.stringify(f.requests.at(-1)), /At the station/);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /Meet at dawn|Stolen text|Hidden reasoning/);
  await assert.rejects(share(f, preview), /review/i);
  await ask(f);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /At the station/);
});

for (const scope of ['visible', 'context']) test('preview, apply and undo one ' + scope + ' correction without rewriting the other source', async t => {
  const f = await fixture(t);
  await conversation(f);
  const id = branch(f).leaf;
  const edits = { [id]: { pinned: true, text: 'Context station.', insert: { role:'system', position:'before', text:'Hidden insertion' } } };
  await f.act('contextEdits', { ...branch(f), edits });
  const preview = await review(f, scope);
  const context = scope === 'context';
  const before = context ? 'Context station.' : 'At the station.';
  assert.deepEqual(preview.rows.map(r => r.text), ['Meet at dawn.', before]);
  const original = f.thread();
  f.script(() => ({ content: 'On the pier.' }));
  const result = await share(f, preview, id);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), context ? /At the station|Hidden insertion/ : /Context station|Hidden insertion/);
  const [p] = result.proposals;
  assert.equal(p.autoApplied, false);
  assert.equal(p.before, before);
  assert.equal(p.after, 'On the pier.');
  assert.equal(p.scope, scope);
  assert.equal(p.turn, id);
  assert.deepEqual(f.thread().turns, original.turns);
  assert.deepEqual(f.thread().chat.edits, edits);
  await assert.rejects(apply(f, p, { turn: preview.rows[0].id }), /review/i);
  await assert.rejects(apply(f, p, { params: { ticket: 'made-up' } }), /review/i);
  const { undo, applied } = await apply(f, p);
  assert.equal(applied, true);
  assert.equal(f.thread().chat.edits[id].text, context ? p.after : edits[id].text);
  assert.equal(f.thread().turns.at(-1).content, context ? 'At the station.' : p.after);
  assert.equal(f.thread().turns.at(-1).thought, 'Hidden reasoning');
  assert.equal(f.thread().chat.edits[id].insert.text, 'Hidden insertion');
  assert.equal(f.thread().chat.edits[id].pinned, true);
  assert.equal(f.thread().turns.at(-1).id, id);
  await assert.rejects(apply(f, p), /branch|review/i);
  await apply(f, undo);
  assert.deepEqual(f.thread().chat.edits, edits);
  assert.equal(f.thread().turns.at(-1).content, 'At the station.');
  assert.deepEqual(f.thread().runs, original.runs);
  await assert.rejects(apply(f, undo), /branch|review/i);
  assert.equal(f.requests.length, 2);
});

test('history hides greetings, Canvas, injected context, excluded messages and other branches', async t => {
  const f = await fixture(t);
  await conversation(f);
  const original = branch(f);
  await f.act('branch', { ...original, turn: original.leaf });
  const alternate = branch(f).leaf;
  await f.act('edit', { ...branch(f), turn: alternate, text: 'Another branch.' });
  await f.act('select', { chat: f.chat, turn: original.leaf });
  f.script(() => ({ content: 'At sunset.\n```html\n<button>SECRET</button>\n```' }));
  await f.send({ text: 'Wait there.' });
  await f.done();
  const turns = f.thread().turns;
  const user = turns.find(t => t.content === 'Meet at dawn.');
  const wait = turns.find(t => t.content === 'Wait there.');
  await f.act('contextEdits', { ...branch(f), edits: {
    [original.leaf]: { excluded: true },
    [user.id]: { role: 'system' },
    [wait.id]: { text: 'Overridden.', insert: { role: 'assistant', text: 'Never send this', position: 'before' } },
  } });
  const context = await review(f, 'context', 8);
  assert.deepEqual(context.rows.map(r => r.text), ['Overridden.']);
  const visible = await review(f, 'visible', 8);
  assert.deepEqual(visible.rows.map(r => r.text), ['Meet at dawn.', 'At the station.', 'Wait there.']);
  await assert.rejects(share(f, context, alternate), /review/i);
  f.script(() => ({ content: 'Now.' }));
  const [proposal] = (await share(f, context, wait.id)).proposals;
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /At the station|Another branch|Never send|Meet at dawn|SECRET|Wait there/);
  await f.act('select', { chat: f.chat, turn: alternate });
  await assert.rejects(apply(f, proposal), /branch/i);
  assert.equal(f.thread().chat.leaf, alternate);
});

test('another edit blocks review, late responses, approval and undo at the same leaf', async t => {
  const f = await fixture(t);
  await conversation(f);
  const turn = branch(f).leaf;
  const edit = text => f.act('edit', { ...branch(f), turn, text });
  const preview = await review(f);
  await edit('New text.');
  await assert.rejects(share(f, preview, turn), /review/i);
  assert.equal(f.requests.length, 1);
  const hold = Promise.withResolvers();
  f.script(() => hold.promise);
  const inFlight = share(f, await review(f), turn);
  await edit('Edited during Ask.');
  hold.resolve({ content: 'An earlier suggestion.' });
  await assert.rejects(inFlight, /branch/i);
  f.script(() => ({ content: 'On the pier.' }));
  const propose = async () => (await share(f, await review(f), turn)).proposals[0];
  const first = await propose();
  await edit('Newer still.');
  await assert.rejects(apply(f, first), /branch/i);
  const { undo } = await apply(f, await propose());
  await edit('Changed after approval.');
  await assert.rejects(apply(f, undo), /branch/i);
  assert.equal(f.thread().turns.at(-1).content, 'Changed after approval.');
});

test('context undo clears only the new override, and restart discards unused approvals', async t => {
  const f = await fixture(t);
  await conversation(f);
  const turn = branch(f).leaf;
  f.script(() => ({ content: 'On the pier.' }));
  const p = (await share(f, await review(f, 'context'), turn)).proposals[0];
  const { undo } = await apply(f, p);
  await apply(f, undo);
  assert.equal(f.thread().chat.edits[turn], undefined);
  const old = await review(f);
  const stale = (await share(f, await review(f), turn)).proposals[0];
  await f.restart();
  await assert.rejects(share(f, old), /review/i);
  await assert.rejects(apply(f, stale), /review/i);
});

test('rechecking a queued history approval prevents dispatch after a branch edit', async t => {
  const f = await fixture(t);
  await conversation(f);
  const {chat} = await f.act('new', { room: f.room });
  const hold = Promise.withResolvers(), started = Promise.withResolvers();
  f.script(() => { started.resolve(); return hold.promise; });
  await f.act('compare', { ...f.prompt(chat), profiles: [f.profile, { ...f.profile, model: 'two' }] });
  await started.promise;
  const queued = share(f, await review(f));
  assert.equal(f.core().state().activeJobs.find(j => j.label === 'Ask').status, 'queued');
  const id = 'ask-' + randomUUID();
  const second = ask(f, { job: id });
  const cancelled = assert.rejects(second, /stopped/i);
  await f.act('stop', {job:id});
  await cancelled;
  await f.act('context', { ...branch(f), persona: 'You', note: 'New context' });
  hold.resolve({content:'Other answer.'});
  await assert.rejects(queued, /branch/i);
  assert.equal(f.requests.filter(r => r.messages[0].content.includes('Bloom help assistant')).length, 0);
});

test('Stop, Hard Stop, provider failures and unexpected tool calls leave no transcript or active job', async t => {
  const f = await fixture(t);
  const before = f.thread().turns;
  for (const all of [false, true]) {
    const hold = Promise.withResolvers();
    f.script(() => hold.promise);
    const result = assert.rejects(ask(f, { question: 'Only my question' }), /stopped/i);
    const jobs = f.core().state().activeJobs;
    assert.equal(jobs.length, 1);
    assert.doesNotMatch(JSON.stringify(jobs), /Only my question/);
    const stop = await f.act('stop', all ? {} : { job: jobs[0].id });
    assert.equal(stop.stopped, 1);
    hold.resolve({content:'Late reply.'});
    await result;
  }
  f.script(() => { throw Error('Hidden information in an upstream failure'); });
  await assert.rejects(ask(f), /^Error: Could not get an answer\. Check the connection in Models\.$/);
  f.script(() => tools(call('notes_write', { body: 'no' })));
  await assert.rejects(ask(f), /text answer/);
  assert.equal(f.core().state().activeJobs.length, 0);
  assert.deepEqual(f.thread().turns, before);
});

test('Ask leaves pending and applied summaries intact, including their independent undo', async t => {
  const f = await fixture(t);
  await conversation(f);
  const id = branch(f).leaf;
  f.script(() => ({ content: 'On the pier.' }));
  const [proposal] = (await share(f, await review(f), id)).proposals;
  f.script(() => ({ content: 'Existing summary.' }));
  await f.send({ mode: 'summary', text: undefined });
  await f.done();
  const { job, text } = f.thread().summaryPreview;
  await assert.rejects(apply(f, proposal), /summary/i);
  assert.equal(f.thread().summaryPreview.job, job);
  await f.act('applySummary', { ...branch(f), job, text });
  await assert.rejects(apply(f, proposal), /branch/i);
  assert.deepEqual((await review(f, 'context')).rows.map(r => r.text), ['At the station.']);
  await f.act('undoSummary', branch(f));
  assert.deepEqual((await review(f, 'context')).rows.map(r => r.text), ['Meet at dawn.', 'At the station.']);
});

test('review and correction tickets expire, and a context correction cannot turn into a Canvas', async t => {
  const f = await fixture(t);
  await conversation(f);
  const turn = branch(f).leaf;
  const preview = await review(f, 'context');
  f.script(() => ({content: 'Change the meeting place.'}));
  const [proposal] = (await share(f, await review(f, 'context'), turn)).proposals;
  f.script(() => ({ content: '```html\n<button>Try this</button>\n```' }));
  await assert.rejects(share(f, await review(f), turn), /text answer|plain text/i);
  const previewTime = Date.now();
  const clock = t.mock.method(Date, 'now', () => previewTime + 16 * 60 * 1000);
  await assert.rejects(share(f, preview), /review/i);
  await assert.rejects(apply(f, proposal), /review/i);
  clock.mock.restore();
  assert.equal(f.thread().chat.edits?.[turn], undefined);
});
