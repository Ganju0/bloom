import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, call, tools, results, reply} from './app-fixture.mjs';

const original = '<style>span{color:white}</style><time>11:47</time><span>Ready</span>';
const edits = [{find:'11:47',replace:'11:49'}, {find:'Ready',replace:'$& is literal'}];

async function setup(t) {
  const f = await fixture(t);
  async function invoke(name, args) {
    f.script(body => results(body).length ? reply : tools(call(name,args,'one')));
    await f.send();
    await f.done();
    return results(f.requests.at(-1))[0];
  }
  const set = (html,scope='chat',chat=f.chat) =>
    f.act('desktopDecoration',{room:f.room,chat,scope,html});
  const current = () => f.core().decoration(f.room,'chat',f.chat);
  return {...f,invoke,set,current};
}

test('decoration read and literal edits preserve markup, reload and Undo', async t => {
  const f = await setup(t);
  await f.set(original);
  const read = await f.invoke('desktop_read',{decoration:'chat'});
  assert.equal(read.html,original);
  assert.ok(read.revision);
  const updated = await f.invoke('desktop_update',{decorationRevision:read.revision,decorationEdits:edits});
  assert.ok(updated.ok,updated.error);
  assert.notEqual(updated.decorationRevision,read.revision);
  assert.equal(updated.decorationRevision,f.current().revision);
  assert.ok(updated.historyId);
  await f.restart();
  assert.equal(f.current().html,'<style>span{color:white}</style><time>11:49</time><span>$& is literal</span>');
  await f.act('desktopUndo',{room:f.room,chat:f.chat,entryId:updated.historyId,mode:"undo"});
  assert.equal(f.current().html,original);
});

test('stale, missing and ambiguous matches cannot partially apply a desktop edit', async t => {
  const f=await setup(t);
  await f.set(original);
  const stale=f.current().revision;
  await f.set(original+'<i>Ready</i>');
  const {revision,html}=f.current();
  for(const patch of [
    {decorationEdits:[edits[0]]},
    {decorationRevision:stale,decorationEdits:[edits[0]]},
    {decorationRevision:revision,decorationEdits:edits},
    {decorationRevision:revision,decorationEdits:[edits[0],{find:'missing',replace:'Oops'}]},
    {decorationRevision:revision,decorationEdits:edits,decoration:'<b>Overwrite</b>'},
  ]) {
    const res=await f.invoke('desktop_update',{...patch,style:{accent:'#019283'}});
    assert.ok(res.error);
    assert.equal(f.current().revision,revision);
    assert.equal(f.current().html,html);
    assert.ok(!f.core().state().desktopAppearances.chats[f.chat]);
  }
});

test('decoration source is requested explicitly, paged and scoped to this chat or its room', async t => {
  const f=await setup(t);
  const other=await f.act('new',{room:f.room});
  await f.set('<b>Private sibling</b>','chat',other.chat);
  const long=original+' '.repeat(7000)+'<b>tail</b>';
  await f.set(long,'room');
  const meta=await f.invoke('desktop_read',{});
  assert.doesNotMatch(JSON.stringify(meta),/Private sibling|11:47/);
  const first=await f.invoke('desktop_read',{decoration:'chat'});
  assert.equal(first.source,'room');
  assert.ok(first.nextOffset>0);
  const end=await f.invoke('desktop_read',{decoration:'chat',offset:first.nextOffset});
  assert.equal(first.html+end.html,long);
  const updated=await f.invoke('desktop_update',{decorationEdits:edits,decorationRevision:first.revision});
  assert.ok(updated.ok,updated.error);
  assert.match(f.current().html,/11:49/);
  assert.equal(f.core().decoration(f.room,'room')?.html,long);
  assert.equal(f.core().decoration(f.room,'chat',other.chat).html,'<b>Private sibling</b>');
});

test('a single reply reads a decoration and applies a checked edit, while prose alone leaves it intact', async t=>{
  const f=await setup(t);
  await f.set(original);
  const before=f.current();
  f.script(()=>({content:'The time has changed to 11:49.'}));
  await f.send();
  await f.done();
  assert.equal(f.current().revision,before.revision);
  const initial=f.requests[0].messages.map(m=>m.content).join(' ');
  assert.match(initial,/Active HTML decoration \(chat\)/);
  assert.doesNotMatch(initial,/11:47/);
  f.script(body=>{
    const steps=results(body);
    if(!steps.length) return tools(call('desktop_read',{decoration:'chat'},'read'));
    if(steps.length===1) {
      assert.equal(steps[0].html,original);
      return tools(call('desktop_update',{decorationRevision:steps[0].revision,decorationEdits:edits},'edit'));
    }
    assert.ok(steps[1].ok);
    assert.equal(steps[1].decorationRevision,f.current().revision);
    return reply;
  });
  await f.send({text:'Update the two labels.'});
  await f.done();
  assert.match(f.current().html,/11:49/);
  assert.notEqual(f.current().revision,before.revision);
});

test('a panel-only update distinguishes a desktop lookup from editing the overlay',async t=>{
  const f=await setup(t);
  await f.set(original);
  const active=f.current();
  f.script(body=>results(body).length ? reply : tools(call('view_create',{
    title:'Panel',blocks:[{id:'line',type:'text',text:'Opening'}]
  },'start')));
  await f.send();
  await f.done();
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('desktop_read',{},'settings'));
    if(r.length===1) return tools(call('view_patch',{revision:1,changes:[{id:'line',text:'New text'}]},'panel'));
    return {content:'I changed the decoration.'};
  });
  await f.send();
  const job=await f.done();
  const [lookup,patch]=results(f.requests.at(-1));
  assert.equal(lookup.activeDecoration.source,'chat');
  assert.deepEqual(lookup.activeDecoration.read,{name:'desktop_read',arguments:{decoration:'chat'}});
  assert.doesNotMatch(JSON.stringify(lookup),/11:47/);
  assert.equal(patch.target,'Live view panel');
  assert.match(patch.decoration,/unchanged/);
  assert.equal(f.current().revision,active.revision);
  assert.equal(f.thread().liveView.scene.blocks[0].text,'New text');
  assert.deepEqual(f.thread().recentActions.filter(a=>a.job===job.id).map(a=>a.summary),
    ['Update live view','Read desktop settings']);
  await f.restart();
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('desktop_read',{decoration:'chat'},'html'));
    if(r.length===1) return tools(call('desktop_update',{
      decorationRevision:r[0].revision,decorationEdits:edits,summary:'Do not trust this summary'
    },'edit'));
    return reply;
  });
  await f.send();
  const edit=await f.done();
  const last=f.requests.at(-1);
  assert.match(JSON.stringify(last.messages),/previous reply made no desktop_update call/i);
  assert.equal(results(last)[1].decorationChanged,true);
  assert.match(f.current().html,/11:49/);
  assert.deepEqual(f.thread().recentActions.filter(a=>a.job===edit.id).map(a=>a.summary),
    ['Edit chat decoration','Read decoration HTML']);
  f.script(()=>reply);
  await f.send();
  await f.done();
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).messages),/previous reply made no desktop_update call/i);
});

test('a model can correct a wallpaper binding in the same reply without a partial style save',async t=>{
  const f=await setup(t);
  const gauge="<span data-bloom='reading'>Low</span>";
  const original=f.core().state().desktopAppearances.chats[f.chat];
  f.script(body=>{
    const steps=results(body);
    if (!steps.length) return tools(call('desktop_update',{
      style:{accent:'#5fd3e8'},wallpaper:{action:'html',html:gauge},
    },'misplaced'));
    if (steps.length===1) {
      assert.match(steps[0].error,/Nothing changed.*top-level decoration/);
      const st=f.core().state();
      assert.deepEqual(st.desktopAppearances.chats[f.chat],original);
      assert.equal(st.scopedWallpapers.some(w=>w.scopeId===f.chat),false);
      return tools(call('desktop_update',{
        wallpaper:{action:'html',html:'<style>body{background:navy}</style>'},decoration:gauge,
      },'corrected'));
    }
    assert.ok(steps[1].ok);
    if (steps.length===2) return tools(call('values_set',{revision:0,set:{reading:'High'}},'bind'));
    assert.deepEqual(steps[2].unbound,[]);
    assert.deepEqual(steps[2].decoration,['reading']);
    assert.equal(steps[2].notice,undefined);
    return reply;
  });
  await f.send({text:'Put a changing label over the background.'});
  await f.done();
  assert.equal(f.current().html,gauge);
  assert.equal(f.core().state().scopedWallpapers.filter(w=>w.scopeId===f.chat).length,2);
  assert.equal(results(f.requests.at(-1)).length,3);
});

test('creation recovery never mistakes a missing decoration for a stale revision',async t=>{
  const f=await setup(t);
  const madeUp={decorationRevision:'initial'};
  for (const request of [{decoration:original},{decorationEdits:edits}]) {
    const result=await f.invoke('desktop_update',{...madeUp,...request});
    assert.match(result.error,/No decoration.*Create one.*omit/);
  }
  assert.ok((await f.invoke('desktop_update',{decoration:original})).ok);
  const stale=await f.invoke('desktop_update',{...madeUp,decoration:'<p>Stale</p>'});
  assert.match(stale.error,/Decoration changed/);
  assert.equal(f.current().html,original);
});
