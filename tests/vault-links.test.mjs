import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture} from './app-fixture.mjs';

const lastRun = f => f.core().state().installedApps.find(app=>app.id==='builtin-canvas').lastRunAt;

async function setup(t) {
  const f=await fixture(t);
  const create=async(title,room=f.room)=>(await f.act('vaultSaveApp',{room,title,html:'<p>'+title+'</p>'})).app;
  const source=await create('Letter'),target=await create('Map'),foreign=await create('Other map',f.other);
  const scope=app=>({room:f.room,appId:app.id,version:app.version});
  const read=(app=target)=>f.act('vaultLinkRead',scope(app));
  const entry={...scope(source),target:target.id,targetVersion:target.version,expected:null,
    name:'location',action:'letter-1',value:{label:'Silver harbor'},icon:'📍'};
  const share=(changes={})=>f.act('vaultLinkShare',{...entry,...changes});
  const launcher=()=>f.profileRoom().vaultApps.find(a=>a.id===target.id);
  return {...f,source,target,foreign,share,scope,read,launcher,create};
}

test('room event changes an icon and a closed app, deduplicates retries and survives restart without changing chat',async t=>{
  const f=await setup(t);
  const before=f.thread();
  await f.act('vaultSaveState',{...f.scope(f.target),state:{treasure:'private'}});
  assert.equal(lastRun(f),null);
  const [first,second]=await Promise.all([f.share(),f.share()]);
  assert.ok(second.duplicate);
  assert.equal(first.id,second.id);
  assert.equal(f.launcher().linkIcon,'📍');
  assert.equal(f.launcher().linkCount,1);
  assert.doesNotMatch(JSON.stringify(f.core().state()),/Silver harbor/);
  assert.deepEqual((await f.read(f.source)).entries,[]);
  await f.restart();
  const result=await f.read();
  assert.equal(result.entries.length,1);
  assert.equal(lastRun(f),result.entries[0].created);
  assert.ok((await f.share()).duplicate);
  assert.equal(lastRun(f),result.entries[0].created);
  assert.equal(result.entries[0].source,'Letter');
  assert.deepEqual(result.entries[0].value,{label:'Silver harbor'});
  assert.equal(f.launcher().linkIcon,'📍');
  assert.equal(f.requests.length,0);
  assert.deepEqual(f.thread().turns,before.turns);
  assert.deepEqual(JSON.parse(f.core().vaultApp(f.target.id, f.room).state),{treasure:'private'});
});

test('malformed, spoofed, paused, cross-room, changed and stale targets fail closed',async t=>{
  const f=await setup(t);
  for(const change of [{target:f.source.id},{target:f.foreign.id},{room:f.other},{version:0},
    {targetVersion:2},{action:''},{action:'a'.repeat(97)},{name:'__proto__'},{name:'constructor'},
    {icon:'<img>'},{value:'x'.repeat(2049)},{target:'ovis'},{value:undefined},{expected:'old'}])
    await assert.rejects(f.share(change));
  assert.equal(f.launcher().linkCount,undefined);
  await f.share({source:'Another app'});
  assert.equal((await f.read()).entries[0].source,'Letter');
  await assert.rejects(f.share({action:'another'}),/changed/);
  await assert.rejects(f.share({value:'different'}),/already used/);
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(f.read(),/paused/);
  await assert.rejects(f.share(),/paused/);
  assert.equal(f.launcher().linkIcon,undefined);
  await f.act('appPause',{id:'builtin-canvas',paused:false});
  assert.equal(f.launcher().linkIcon,'📍');
  await f.act('vaultSaveApp',{...f.scope(f.source),title:'Letter 2',expectedVersion:1,html:'new'});
  assert.equal((await f.read()).entries.length,0);
  assert.equal(f.launcher().linkIcon,undefined);
  await assert.rejects(f.share(),/changed/);
});

test('Undo restores the previous value and icon, Clear removes all overlays and consumed IDs stay consumed',async t=>{
  const f=await setup(t);
  const a=await f.share();
  const b=await f.share({expected:a.id,action:'another',value:42,icon:'🏝️'});
  const c=await f.share({expected:b.id,action:'third',name:'time',value:'night',icon:null});
  assert.equal(f.launcher().linkIcon,'🏝️');
  const remove=(id,expected,type='vaultLinkUndo')=>f.act(type,{...f.scope(f.target),id,expected});
  await assert.rejects(remove(b.id,b.id),/changed/);
  await assert.rejects(remove(a.id,c.id),/latest/);
  const last=await remove(c.id,c.id);
  const prev=await remove(b.id,last.revision);
  assert.equal(f.launcher().linkIcon,'📍');
  assert.equal(prev.entries[0].value.label,'Silver harbor');
  await f.share({action:'fourth',name:'time',value:'day',expected:prev.revision});
  const current=await f.read();
  await remove(current.entries[0].id,current.revision,'vaultLinkClear');
  assert.equal(f.launcher().linkIcon,undefined);
  assert.deepEqual((await f.read()).entries,[]);
  await assert.rejects(f.share(),/already used/);
});

test('a second interaction uses the same channel and deletion or Trash ends the link',async t=>{
  const f=await setup(t);
  const shelf=await f.create('Bookshelf'),lamp=await f.create('Lamp');
  const share=action=>f.share({...f.scope(shelf),target:lamp.id,name:'brightness',
    value:0.5,action,icon:'💡'});
  await share('reading');
  assert.equal((await f.read(lamp)).entries[0].value,0.5);
  await f.act('vaultDeleteApp',{...f.scope(shelf),permanent:true});
  assert.deepEqual((await f.read(lamp)).entries,[]);
  await f.share();
  await f.act('vaultDeleteApp',f.scope(f.target));
  await f.act('vaultRestoreApp',f.scope(f.target));
  assert.deepEqual((await f.read()).entries,[]);
  await assert.rejects(f.share(),/already used/);
});
