import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './app-fixture.mjs';

test('preview returns only counts for the saved tree after live branches change and restart', async t => {
  const f = await fixture(t);
  const {act, chat, thread} = f;
  await act('context', {chat, persona:'Player', note:'Private note'});
  f.script(() => ({ content:'```html\n<p>Private game</p>\n```' }));
  await f.send({text:'Private dialogue', image:'data:image/png;base64,iVBORw0KGgo='});
  await f.done();
  const turn = thread().chat.leaf;
  await act('game', {chat, turn, state:{secret:42}});
  await act('branch', {chat, turn});
  const saved = thread();
  const {id} = await act('backupTree', {chat});
  await act('remove', {chat, turn});
  await f.restart();
  const before = thread();
  const usage = f.core().state().modelStats;
  const preview = await act('previewBackup', {chat,id});
  assert.deepEqual(preview, {
    messages:saved.turns.length, selected:saved.turns.length-1, endings:2,
    images:1, saves:2, views:0, contexts:1, revisions:0, generations:1, comparisons:0,
  });
  assert.deepEqual(thread(),before);
  assert.deepEqual(f.core().state().modelStats,usage);
  assert.equal(f.requests.length,1);
  const {chat:copy} = await act('restoreTree',{chat,id});
  assert.equal(thread(copy).turns.length,preview.messages);
  assert.equal(thread(copy).runs.length,preview.generations);
  assert.deepEqual(thread(),before);
});

test('tree backups preserve independent Canvas histories, including cleared and hidden turns', async t => {
  const f = await fixture(t);
  const { act, chat, thread } = f;
  f.script(() => ({ content:'```html\n<p>Game</p>\n```' }));
  await f.send();
  await f.done();
  const original = { chat, turn: thread().chat.leaf };
  const list = scope => act('canvasSaveVersions', scope);
  const save = (scope, level) => act('game', { ...scope, state: { level } });
  const history = async scope => {
    const { currentState, versions } = await list(scope);
    return { currentState, versions: versions.map(({ id, ...version }) => version) };
  };
  await save(original, 1);
  await save(original, 2);
  await act('branch', original);
  const fork = { chat, turn: thread().chat.leaf };
  await save(fork, 3);
  await act('canvasClearSave', fork);
  await act('canvasHide', original);
  const first = await history(original);
  const second = await history(fork);
  assert.deepEqual(second.versions.map(v => v.kind), ['clear', 'save', 'save', 'save']);
  const { id } = await act('backupTree', { chat });
  await save(fork, 4);
  await act('remove', original);
  await f.restart();

  const seen = new Set((await list(fork)).versions.map(v => v.id));
  for (let i = 0; i < 2; i++) {
    const { chat: copy } = await act('restoreTree', { chat, id });
    const cleared = { chat: copy, turn: thread(copy).chat.leaf };
    assert.deepEqual(await history(cleared), second);
    const hidden = f.core().canvasLibrary(f.room, copy).hiddenCanvases;
    assert.equal(hidden.length, 1);
    const sibling = { chat: copy, turn: hidden[0].turnId };
    assert.deepEqual(await history(sibling), first);
    for (const scope of [cleared, sibling]) {
      for (const version of (await list(scope)).versions) {
        assert.ok(!seen.has(version.id));
        seen.add(version.id);
      }
    }
    await act('canvasRestoreSave', cleared);
    assert.deepEqual(JSON.parse((await list(cleared)).currentState), { level: 3 });
    assert.deepEqual(await history(sibling), first);
    assert.deepEqual(JSON.parse((await list(fork)).currentState), { level: 4 });
  }
});

test('preview rejects missing, foreign and removed snapshots', async t => {
  const f = await fixture(t);
  const {act, chat} = f;
  const {id} = await act('backupTree',{chat});
  const other = f.core().state().chats.find(c=>c.room!==f.room);
  await assert.rejects(act('previewBackup',{chat:other.id,id}),/Backup not found/);
  await assert.rejects(act('previewBackup',{chat,id:'missing'}),/Backup not found/);
  await act('removeBackup',{chat,id});
  await assert.rejects(act('previewBackup',{chat,id}),/Backup not found/);
});

test('repeated restore after edits on every ending retains alternatives and prompt overrides', async t => {
  const f = await fixture(t);
  const {chat, act, thread} = f;
  for (let n = 0; n < 3; n++) {
    f.script(() => ({content:'Alternative '+n}));
    await f.send(n ? {mode:'regen',turn:thread().chat.leaf} : {image:'data:image/png;base64,iVBORw0KGgo='});
    await f.done();
    const turn = thread().chat.leaf;
    await act('edit',{chat,turn,text:'Saved revision '+n});
    await act('branchLabel',{chat,turn,name:'Ending '+n,starred:n===1});
    await act('context',{chat,persona:'Player',note:'Note '+n});
    await act('contextEdits',{...f.prompt(),edits:{[turn]:{text:'Prompt only '+n}}});
  }

  // Normalize regenerated IDs by turn order, and inspect each sibling in its own context.
  async function inspectTree(chat) {
    const {turns,labels,runs} = thread(chat);
    const position = id => turns.findIndex(t => t.id===id);
    const siblings = [];
    for (const turn of turns.filter(t => !turns.some(child => child.parent===t.id))) {
      await act('select',{chat,turn:turn.id});
      const {chat:branch} = thread(chat);
      const history = await act('messageHistory',{chat,turn:turn.id});
      siblings.push({
        label:labels[turn.id], note:branch.note, edit:branch.edits[turn.id],
        history:history.map(v => v.content),
      });
    }
    return {
      siblings,
      messages:turns.map(t => ({
        parent:position(t.parent), role:t.role, content:t.content, thought:t.thought,
        image:t.picture ? f.core().picture(t.id) : undefined,
      })),
      runs:runs.map(r => ({target:position(r.target), settings:r.settings, model:r.model})),
    };
  }

  const original = await inspectTree(chat);
  assert.equal(original.siblings.length,3);
  const {id} = await act('backupTree',{chat});
  for (const turn of thread().turns.slice(2)) {
    await act('select',{chat,turn:turn.id});
    await act('edit',{chat,turn:turn.id,text:'Replaced'});
  }
  await f.restart();
  const changed = thread();
  const preview = await act('previewBackup',{chat,id});
  assert.equal(preview.endings,3);
  assert.equal(preview.generations,3);
  assert.ok(preview.revisions >= 3);
  const copies = new Set();
  for (let i = 0; i < 2; i++) {
    const {chat:copy} = await act('restoreTree',{chat,id});
    copies.add(copy);
    assert.deepEqual(await inspectTree(copy),original);
    assert.deepEqual(thread(),changed);
  }
  assert.equal(copies.size,2);
  assert.equal(f.requests.length,3);
});
