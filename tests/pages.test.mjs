import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';

test('Compact threads defer settings without losing metrics or restored generations', async t => {
  const f = await fixture(t);
  await f.send();
  await f.done();
  const {id} = await f.act('backupTree',{chat:f.chat});
  const restored = await f.act('restoreTree',{chat:f.chat,id});
  for (const chat of [f.chat, restored.chat]) {
    const original = f.thread(chat);
    const index = f.core().thread(chat,true);
    assert.ok(index.pagedSettings);
    assert.ok(original.runs[0].settings);
    assert.ok(!index.runs[0].settings);
    assert.equal(index.runs[0].output, original.runs[0].output);
    assert.deepEqual(index.turns, original.turns);
    const ids = [index.runs[0].id];
    assert.deepEqual(await f.act('runPage',{chat,ids}), original.runs);
    assert.deepEqual(await f.act('runPage',{chat:chat === f.chat ? restored.chat : f.chat,ids}), []);
  }
});
test('Generation pages enforce a bounded selection within the requested chat', async t => {
  const f = await fixture(t);
  for (const ids of [[], null, [42], Array(21).fill('a')])
    await assert.rejects(f.act('runPage',{chat:f.chat,ids}), /1 to 20/);
  assert.deepEqual(await f.act('runPage',{chat:f.chat, ids:Array(20).fill('absent')}), []);
});

test('Compact threads page full message bodies, support custom pageSize, and hydrate via turnPage', async t => {
  const f = await fixture(t);
  const room = f.core().state().rooms[0].id;
  const messages = Array.from({ length: 80 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `Message ${i}: ` + (i === 2 ? 'UNIQUE_ANCIENT_TOKEN_ALPHA ' : '') + 'x'.repeat(240),
  }));
  const { chat } = await f.act('importChat', { room, title: 'Paged chat', messages });
  const full = f.core().thread(chat);
  const compact25 = f.core().thread(chat, { compact: true, pageSize: 25 });
  assert.equal(compact25.pagedBodies, true);
  assert.equal(compact25.pageSize, 25);
  const source = await f.act('summaryRows', { chat, leaf: full.chat.leaf, contextId: full.chat.contextId });
  assert.ok(source.some((r) => r.text.includes('UNIQUE_ANCIENT_TOKEN_ALPHA')));
  assert.ok(source.length > compact25.pageSize);
  await assert.rejects(f.act('summaryRows', { chat, leaf: 'old' }), /branch changed/);
  assert.equal(compact25.turns.length, full.turns.length);

  const hydrated = compact25.turns.filter(turn => !turn.bodyDeferred);
  const deferred = compact25.turns.filter(turn => turn.bodyDeferred);
  assert.equal(hydrated.length, 25);
  assert.equal(deferred.length, full.turns.length - 25);
  assert.equal(deferred[0].content, '');
  assert.equal(deferred[0].thought, '');
  assert.ok(deferred[0].preview.length > 0 && deferred[0].preview.length <= 160);
  assert.equal(deferred[0].bodyChars, full.turns[0].content.length);

  // Page size clamping
  assert.equal(f.core().thread(chat, { compact: true, pageSize: 3 }).pageSize, 10);
  assert.equal(f.core().thread(chat, { compact: true, pageSize: 500 }).pageSize, 200);

  // turnPage hydrates requested deferred turns and enforces bounds + chat isolation
  const want = deferred.slice(0, 5).map(turn => turn.id);
  const loaded = await f.act('turnPage', { chat, ids: want });
  assert.equal(loaded.length, 5);
  for (let i = 0; i < 5; i++) {
    assert.equal(loaded[i].bodyDeferred, undefined);
    assert.equal(loaded[i].content, full.turns[i].content);
  }
  assert.deepEqual(await f.act('turnPage', { chat: f.chat, ids: want }), []);
  for (const ids of [[], null, [42], Array(201).fill('a')])
    await assert.rejects(f.act('turnPage', { chat, ids }), /1 to 200/);

  // searchTurns searches ALL messages including unpaged older ones
  const found = await f.act('searchTurns', { chat, query: 'UNIQUE_ANCIENT_TOKEN_ALPHA' });
  assert.equal(found.total, 1);
  assert.equal(found.matches.length, 1);
  assert.equal(found.matches[0].id, full.turns[2].id);
  assert.equal(found.matches[0].onActivePath, true);
  assert.match(found.matches[0].snippet, /UNIQUE_ANCIENT_TOKEN_ALPHA/);
  await assert.rejects(f.act('searchTurns', { chat, query: '   ' }), /search term/i);
  await assert.rejects(f.act('searchTurns', { chat, query: 'a'.repeat(201) }), /200/);
});

test('Deferred assistant canvas turns use canvas-stripped bodyChars and searchTurns snippets reflect matched labels', async t => {
  const f = await fixture(t);
  const room = f.core().state().rooms[0].id;
  const htmlBlock = '```html\n' + '<div>' + 'A'.repeat(600) + '</div>\n```';
  const messages = Array.from({ length: 30 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: i === 1 ? 'Intro text\n' + htmlBlock : `Turn ${i} body`,
  }));
  const { chat } = await f.act('importChat', { room, title: 'Canvas & label chat', messages });
  const full = f.core().thread(chat);
  await f.act('branchLabel', { chat, turn: full.turns[0].id, name: 'UNIQUE_LABEL_ZEBRA' });
  const compact10 = f.core().thread(chat, { compact: true, pageSize: 10 });
  const canvasTurn = compact10.turns[1];
  assert.equal(canvasTurn.bodyDeferred, true);
  assert.equal(canvasTurn.hasCanvas, true);
  assert.ok(canvasTurn.bodyChars < full.turns[1].content.length - 400);

  const labelHit = await f.act('searchTurns', { chat, query: 'UNIQUE_LABEL_ZEBRA' });
  assert.equal(labelHit.total, 1);
  assert.match(labelHit.matches[0].snippet, /UNIQUE_LABEL_ZEBRA/);
});

test('search keeps every late result, loads 20 excerpts and stays in the selected chat', async t => {
  const f=await fixture(t);
  const room=f.core().state().rooms[0].id;
  const {chat}=await f.act('importChat',{room,messages:Array.from({length:320},(_,i)=>({
    role:i%2?'assistant':'user', content:'preface '.repeat(30)+'riverbank '+i,
  }))});
  const query='riverbank';
  const search=body=>f.act('searchTurns',{chat,query,...body});
  const legacy=await search({});
  assert.equal(legacy.matches.length,200);
  const first=await search({index:true});
  assert.equal(first.total,320);
  assert.equal(first.matches.length,20);
  assert.equal(first.remaining.length,300);
  const ids=first.remaining.slice(220,240);
  const page=await search({ids});
  assert.equal(page.matches.length,20);
  assert.match(page.matches[0].snippet,/riverbank 240/);
  assert.deepEqual((await search({chat:f.chat,ids})).matches,[]);
  for (const bad of [[],[false],Array(21).fill(ids[0])])
    await assert.rejects(search({ids:bad}),/1 to 20/);
});
