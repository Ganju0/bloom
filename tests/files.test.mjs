import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, linkSync,
  readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../server/core.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(),'bloom-files-'));
  const root = join(directory,'files');
  const events = [];
  const start = () => createCore(join(directory,'test.db'),{directory,changed:(...e)=>events.push(e)});
  let core = start();
  t.after(async()=>{ await core.close(); rmSync(directory,{recursive:true,force:true}); });
  return {root,directory,events,act:(...args)=>core.action(...args),state:()=>core.state(),
    restart:async()=>{await core.close(); core=start();}};
}

test('file read-back, stale changes, version history and recovery across restart',async t=>{
  const {root,act,state,events,restart}=fixture(t);
  const name='島の地図.md',body='First 🗺️\r\n';
  const revision=state().filesRevision;
  const first=await act('saveFile',{name,body});
  assert.notEqual(state().filesRevision,revision);
  assert.deepEqual(events.at(-1),['','sync']);
  assert.equal(first.bytes,Buffer.byteLength(body));
  assert.equal(readFileSync(join(root,name),'utf8'),body);
  assert.deepEqual(await act('readFile',{name}),first);
  assert.ok(!JSON.stringify(state()).includes(body));
  await assert.rejects(act('saveFile',{name,body}),/in use/);
  const second=await act('saveFile',{...first,body:'Second'});
  await assert.rejects(act('saveFile',{...first,body:'Third'}),/changed/);
  await assert.rejects(act('trashFile',first),/changed/);
  assert.deepEqual(readdirSync(root),[name]);
  const history=await act('fileHistory',{name});
  assert.equal(history.total,1);
  assert.equal((await act('fileVersion',history.items[0])).body,body);
  await act('trashFile',second);
  assert.equal(existsSync(join(root,name)),false);
  await restart();
  const trash=await act('fileHistory',{});
  assert.equal(trash.total,1);
  const id=trash.items[0].id;
  await act('saveFile',{name,body:'New'});
  await assert.rejects(act('restoreFile',{id,name}),/in use/);
  const copy=await act('restoreFile',{id,name:'Recovered.md'});
  assert.equal(copy.body,'Second');
  assert.equal((await act('readFile',{name})).body,'New');
  assert.equal((await act('fileHistory',{})).total,0);
  await assert.rejects(act('restoreFile',{id,name:'Again.md'}),/already/);
});

test('reject traversal, malformed or oversized text, links and root redirection',async t=>{
  const {root,directory,act}=fixture(t);
  for (const name of ['../escape.md','sub/x.txt','.hidden.md','/root.txt','x.html','folder\\file.md','x\0.md','x.md\n',{},'x'.repeat(201)+'.md'])
    await assert.rejects(act('saveFile',{name,body:'unsafe'}),/filename/);
  for(const body of ['\0','\ud800','🫐'.repeat(262145),123])
    await assert.rejects(act('saveFile',{name:'bad.txt',body}),/UTF-8/);
  const outside=join(directory,'secret.md');
  writeFileSync(outside,'private');
  symlinkSync(outside,join(root,'alias.md'));
  linkSync(outside,join(root,'hard.md'));
  for (const name of ['alias.md','hard.md']) {
    await assert.rejects(act('readFile',{name}));
    await assert.rejects(act('saveFile',{name,body:'overwrite'}));
    await assert.rejects(act('saveFile',{name,revision:'x',body:'overwrite'}));
    await assert.rejects(act('trashFile',{name,revision:'x'}));
  }
  assert.equal((await act('listFiles',{})).total,0);
  rmSync(root,{recursive:true});
  symlinkSync(directory,root);
  await assert.rejects(act('readFile',{name:'secret.md'}),/directory/);
  await assert.rejects(act('saveFile',{name:'escape.txt',body:'unsafe'}),/directory/);
  assert.equal(readFileSync(outside,'utf8'),'private');
});

test('external edits are protected and file search is paged with no bodies in results',async t=>{
  const {root,act}=fixture(t);
  mkdirSync(root);
  for(let i=0;i<89;i++) writeFileSync(join(root,i+'.txt'),'Report '+i);
  const name='3.txt';
  const before=await act('readFile',{name});
  writeFileSync(join(root,name),'Updated on disk');
  await assert.rejects(act('saveFile',{...before,body:'old'}),/changed/);
  assert.equal((await act('listFiles',{query:'ON DISK'})).items[0].name,name);
  const page=await act('listFiles',{query:'Report',offset:80});
  assert.equal(page.total,88);
  assert.equal(page.items.length,8);
  assert.ok(page.items.every(item=>!('body' in item)));
  assert.equal((await act('listFiles',{query:'.TXT'})).total,89);
});

test('room notes require the original value and cannot write through another room',async t=>{
  const {act,state}=fixture(t);
  const room=state().rooms[0].id;
  const note=await act('note',{room,title:'Places',body:'Harbor'});
  const next=await act('note',{...note,base:note,body:'Tower'});
  assert.equal(next.body,'Tower');
  await assert.rejects(act('note',{...note,base:note}),/changed/);
  await assert.rejects(act('note',{...next,room:'wrong',base:next}),/changed/);
  assert.equal(state().notes.find(n=>n.id===note.id).body,'Tower');
  assert.equal((await act('listFiles',{})).total,0);
});

test('direct file uploads store arbitrary files in files/, deduplicate names, and support raw read & delete', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-upload-'));
  const root = join(directory, 'files');
  const core = createCore(join(directory, 'test.db'), { directory });
  t.after(async () => {
    await core.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const first = core.uploadFile('../sub/screenshot.png', pngBytes);
  assert.equal(first.name, 'screenshot.png');
  assert.equal(first.editable, false);
  assert.equal(first.mime, 'image/png');
  assert.deepEqual(readFileSync(join(root, 'screenshot.png')), pngBytes);

  const second = core.uploadFile('screenshot.png', Buffer.from([9, 8, 7]));
  assert.equal(second.name, 'screenshot (2).png');
  assert.equal(second.bytes, 3);

  const listing = await core.action('listFiles', {});
  assert.equal(listing.total, 2);
  assert.equal(listing.folder, root);
  assert.ok(listing.items.some((i) => i.name === 'screenshot.png' && i.editable === false));

  const raw = core.readRawFile('screenshot.png');
  assert.deepEqual(raw.bytes, pngBytes);
  assert.equal(raw.mime, 'image/png');

  await core.action('deleteFile', { name: 'screenshot.png' });
  assert.equal(existsSync(join(root, 'screenshot.png')), false);
  assert.equal((await core.action('listFiles', {})).total, 1);
});

test('deleteFile archives editable .md/.txt documents to Trash instead of permanently unlinking them', async t => {
  const { act } = fixture(t);
  await act('saveFile', { name: 'journal.md', body: 'Important entry' });
  const result = await act('deleteFile', { name: 'journal.md' });
  assert.equal(result.deleted, 'journal.md');
  assert.equal(result.trashed, true);
  assert.ok(result.id);
  assert.equal((await act('listFiles', {})).total, 0);
  const trash = await act('fileHistory', {});
  assert.equal(trash.total, 1);
  assert.equal(trash.items[0].name, 'journal.md');
  const restored = await act('restoreFile', { id: result.id, name: 'journal.md' });
  assert.equal(restored.body, 'Important entry');
});
