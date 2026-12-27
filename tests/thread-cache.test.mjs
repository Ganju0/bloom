import test from 'node:test';
import assert from 'node:assert/strict';
import { hydratePage, mergeHydrated, rememberThread } from '../src/thread-cache.ts';

const snapshot = id => ({
  chat:{id,leaf:'leaf'},pagedBodies:true,
  turns:[{id:'turn',bodyDeferred:true,revision:'r1'},{id:'leaf',content:'Recent'}],
});

test('inactive transcripts are bounded while both panes and open Canvas sources stay available',()=>{
  let cache={};
  const keep = new Set(['main','second','map','inventory']);
  for (const key of keep) cache=rememberThread(cache,snapshot(key),keep);
  const saved=cache;
  for (let n=0;n<300;n++) cache=rememberThread(cache,snapshot('chat-'+n),keep);
  assert.deepEqual(Object.keys(saved),[...keep]);
  assert.deepEqual(Object.keys(cache),[...keep,'chat-296','chat-297','chat-298','chat-299']);
  for (const key of keep) assert.equal(cache[key],saved[key]);
  cache=rememberThread(cache,snapshot('chat-296'),keep);
  cache=rememberThread(cache,snapshot('new'),keep);
  assert.ok(cache['chat-296']);
  assert.equal(cache['chat-297'],undefined);
  keep.delete('map');
  cache=rememberThread(cache,snapshot('another'),keep);
  assert.equal(cache.map,undefined);
  assert.equal(cache.inventory,saved.inventory);
});

test('late pages respect revisions, current leaf and evicted or deleted conversations',()=>{
  const current=snapshot('main');
  const turn={id:'turn',revision:'r1',content:'Original'};
  const page=new Map([['turn',turn]]);
  assert.equal(hydratePage(undefined,'main','leaf',page),undefined);
  assert.equal(hydratePage(current,'other','leaf',page),current);
  assert.equal(hydratePage(current,'main','other',page),current);
  const full=hydratePage(current,'main','leaf',page);
  assert.equal(full.turns[0],turn);
  assert.equal(full.turns[1],current.turns[1]);
  assert.equal(hydratePage(full,'main','leaf',page),full);
  assert.equal(mergeHydrated(full,current).turns[0],turn);
  assert.equal(mergeHydrated(full,current,false),current);
  const edited=snapshot('main');
  edited.turns[0].revision='r2';
  assert.equal(mergeHydrated(full,edited),edited);
  assert.equal(hydratePage(edited,'main','leaf',page),edited);
});

test('a completed off-path regeneration must replace its partial stream even without an edit revision',()=>{
  const pending=snapshot('main');
  pending.turns[0]={id:'turn',revision:'r1',content:'Partial'};
  pending.runs=[{target:'turn',status:'running'}];
  const finished=snapshot('main');
  finished.turns[0].preview='Complete';
  finished.runs=[{target:'turn',status:'done'}];
  assert.equal(mergeHydrated(pending,finished).turns[0],finished.turns[0]);
});
