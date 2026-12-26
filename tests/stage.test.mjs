import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './app-fixture.mjs';
import { stageClip } from "../server/stage-selection.mjs";

test('stage reactions are scoped, versioned and reversible without updating the Gallery original',async t=>{
  const f=await fixture(t);
  const asset=f.core().uploadMedia(f.room,'clip.mp4',Buffer.from('0000ftypisom0000'),'video/mp4').id;
  const input={room:f.room,asset,trigger:'reply',phrase:'Train',prompt:'Wave',enabled:true,expected:null};
  const version=await f.act('stageSave',input);
  await assert.rejects(f.act('stageSave',{...input,phrase:'TRAIN'}),/changed/);
  await assert.rejects(f.act('stageSave',{...input,room:f.other}),/available/);
  await assert.rejects(f.act('stageSave',{...input,phrase:' '}),/80 characters/);
  const hidden=await f.act('stageSave',{...input,expected:version.id,prompt:'Hold still',enabled:false});
  await f.restart();
  const [current]=f.core().state().reactions;
  assert.equal(current.enabled,false);
  assert.equal(current.id,hidden.id);
  assert.equal(current.prompt,undefined);
  const versions=await f.act('stageHistory',input);
  assert.deepEqual(versions.map(v=>v.prompt),['Hold still','Wave']);
  await f.act('stageSave',{...versions[1],expected:hidden.id});
  assert.equal(f.core().state().reactions[0].enabled,true);
  assert.equal(f.core().state().media[0].prompt,'');
  await f.act('mediaShare',{id:asset,shared:true});
  await f.act('stageSave',{...input,room:f.other});
  assert.equal(f.core().state().reactions.length,2);
  await f.act('mediaShare',{id:asset,shared:false});
  assert.equal(f.core().state().reactions.length,1);
  assert.deepEqual(await f.act('stageHistory',{...input,room:f.other}),[]);
  await f.act('mediaDelete',{id:asset});
  assert.deepEqual(f.core().state().reactions,[]);
});


test('stage prefers the most specific visible reply on the active branch and idle outside matches',()=>{
  const idle={trigger:'idle',enabled:true};
  const writing={trigger:'writing',enabled:true};
  const phrase=phrase=>({trigger:'reply',phrase,enabled:true});
  const welcome=phrase('welcome home');
  const shorter=phrase('home');
  const clips=[phrase('hidden detail'),shorter,writing,idle,welcome];
  const thread={chat:{leaf:'here'},turns:[
    {id:'other',role:'assistant',content:'Welcome home'},
    {id:'here',role:'assistant',content:'<think>hidden detail</think>WELCOME HOME'},
  ]};
  assert.equal(stageClip(clips,thread,false),welcome);
  assert.equal(stageClip(clips,thread,true),writing);
  welcome.enabled=false;
  assert.equal(stageClip(clips,thread,false),shorter);
  thread.turns[1].content='<think>hidden detail</think>\nHello.';
  assert.equal(stageClip(clips,thread,false),idle);
  thread.turns[1]={id:'here',role:'user',content:'home'};
  assert.equal(stageClip(clips,thread,false),idle);
  assert.equal(stageClip([shorter],thread,true),undefined);
});

test('paging reaction versions preserves older prompts and never crosses rooms', async t=>{
  const f=await fixture(t);
  const asset=f.core().uploadMedia(f.room,'clip.mp4',Buffer.from('0000ftypisom0000'),'video/mp4').id;
  const input={room:f.room,asset,trigger:'idle',enabled:true,expected:null};
  for(let i=0;i<26;i++) input.expected=(await f.act('stageSave',{...input,prompt:String(i)})).id;
  const page=await f.act('stageHistory',input);
  assert.equal(page.length,21);
  const before=page[19].id;
  const older=await f.act('stageHistory',{...input,before});
  assert.deepEqual(older.map(r=>r.prompt),['5','4','3','2','1','0']);
  await assert.rejects(f.act('stageHistory',{...input,room:f.other,before}),/Reopen/);
});
