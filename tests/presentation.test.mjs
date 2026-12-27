import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { fixture,call,reply,results,tools } from './app-fixture.mjs';
import { canvasIntent, extractCanvasHtml } from '../server/canvas-html.mjs';
import { eventStream } from '../server/events.mjs';
import { providerMessages } from '../server/prompt.mjs';

const code='<html><title>Sketch</title><input value="1"></html>';
const install='<!-- bloom:app -->'+code;

test('only a leading marker on an eligible completed reply can install an app',async t=>{
  const f=await fixture(t);
  assert.equal(canvasIntent(extractCanvasHtml('Hello\n<!-- bloom:popup -->'+code)),'popup');
  assert.equal(canvasIntent('<script>let comment="<!-- bloom:app -->"</script>'),undefined);
  for (const message of [
    {content:'<html><title>Example</title><!-- bloom:app --></html>'},
    {content:install,finish_reason:'length'},
    {content:'Here is a draft.\n```html\n'+install},
  ]) {
    f.script(()=>message);
    await f.send();
    await f.done();
    assert.deepEqual(f.profileRoom().vaultApps,[]);
  }
  await f.act('importChat',{room:f.room,messages:[{role:'assistant',content:install}]});
  assert.deepEqual(f.profileRoom().vaultApps,[]);
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  const preview=await f.act('inspect',f.prompt());
  f.script(()=>({content:install}));
  await f.send();
  await f.done();
  assert.deepEqual(f.profileRoom().vaultApps,[]);
  assert.deepEqual(f.requests.at(-1).messages,providerMessages(preview));
  assert.ok(!f.requests.at(-1).messages.some(m=>m.role==='system' && m.content.includes('<!-- bloom:app -->')));
  await f.act('appPause',{id:'builtin-canvas',paused:false});
  await f.restart();
  assert.deepEqual(f.profileRoom().vaultApps,[]);
});

test('the assistant can promote a prior Canvas, preserve its save and reuse its version after restart',async t=>{
  const f=await fixture(t);
  f.script(()=>({content:code}));
  await f.send();
  await f.done();
  const turn=f.thread().chat.leaf;
  await f.act('game',{chat:f.chat,turn,state:{progress:7}});
  for (const expected of ['installed','already_installed']) {
    f.script(body=>results(body).length ? reply : tools(call('canvas_install',{turnId:turn},'promote')));
    await f.send();
    await f.done();
    const result=results(f.requests.at(-1))[0];
    assert.equal(result.status,expected);
    const apps=f.profileRoom().vaultApps;
    assert.equal(apps.length,1);
    assert.equal(apps[0].version,1);
    assert.equal(apps[0].sourceTurn,turn);
    assert.equal(result.appId,apps[0].id);
    const saved=f.core().vaultApp(result.appId,f.room);
    assert.equal(saved.html,code);
    assert.equal(JSON.parse(saved.state).progress,7);
    await f.restart();
  }
});

test('desktop_open resolves local launchers, rejects host controls, foreign apps and arbitrary strings',async t=>{
  const f=await fixture(t);
  const local=(await f.act('vaultSaveApp',{room:f.room,title:'Sketch',html:code})).app;
  const foreign=(await f.act('vaultSaveApp',{room:f.other,title:'Foreign',html:code})).app;
  for (const app of ['Notes','Sketch',local.id,'agents','ovis','pi','https://example.invalid',foreign.id,'Foreign','constructor']) {
    f.script(body=>results(body).length ? reply : tools(call('desktop_open',{app},'open')));
    await f.send();
    await f.done();
    const result=results(f.requests.at(-1))[0];
    if (['Notes','Sketch',local.id].includes(app)) {
      assert.equal(result.status,'requested',JSON.stringify(result));
      assert.equal(result.app,app==='Notes'?'Notes':'Sketch');
    } else assert.ok(result.error);
    assert.doesNotMatch(JSON.stringify(result),/Hidden orchard|Foreign orchard/);
  }
  assert.equal(f.profileRoom().vaultApps.length,1);
});

test('desktop_open resolves Themes by name or ID even with HTML apps paused',async t=>{
  const opened=[];
  const f=await fixture(t,{changed:(_chat,_status,patch)=>{
    if (patch?.presentation) opened.push(patch.presentation.app);
  }});
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  for (const app of ['Themes','themes']) {
    f.script(body=>results(body).length ? reply : tools(call('desktop_open',{app},'open')));
    await f.send();
    await f.done();
    const [result]=results(f.requests.at(-1));
    assert.equal(result.status,'requested');
    assert.equal(result.app,'Themes');
  }
  assert.deepEqual(opened,['themes','themes']);
});

test('an opening request reaches current clients once and never replays on reconnect',t=>{
  const events=eventStream();
  t.after(()=>events.close());
  function connect(cursor) {
    const records=[];
    const res=Object.assign(new EventEmitter(),{writeHead(){}, end(){}, write(text){
      const data=text.match(/^data: (.+)$/m)?.[1];
      if (data) records.push({...JSON.parse(data),id:text.match(/^id: (.+)$/m)?.[1]});
    }});
    events.subscribe(cursor,res);
    return records;
  }
  const first=connect('');
  const cursor=first.at(-1).id;
  events.changed('chat','done',{presentation:{turn:'reply',app:'notes'}});
  assert.equal(first.at(-1).patch.presentation.app,'notes');
  const replay=connect(cursor);
  assert.equal(replay.at(-1).event,'done');
  assert.equal(replay.at(-1).patch,undefined);
});

test('a Canvas read sees only a fixed failure category for the matching document revision',async t=>{
  const f=await fixture(t);
  f.script(()=>({content:code}));
  await f.send();
  await f.done();
  const turn=f.thread().chat.leaf;
  const report=overrides=>f.act('canvasIssue',{chat:f.chat,turn,kind:'recursion',...overrides});
  await assert.rejects(report({kind:'private exception text'}),/Unknown Canvas issue/);
  await assert.rejects(report({revision:'old'}),/changed/);
  await report({message:'private exception text',stack:'private stack'});
  assert.equal(f.requests.length,1);
  const read=async()=>{
    f.script(body=>results(body).length ? reply : tools(call('canvas_read',{turnId:turn},'read')));
    await f.send();
    await f.done();
    const result=results(f.requests.at(-1))[0];
    assert.doesNotMatch(JSON.stringify(result),/private exception text|private stack/);
    return result;
  };
  assert.equal((await read()).reportedIssue,'recursion');
  const scope=f.thread().chat;
  await f.act('edit',{chat:f.chat,turn,leaf:scope.leaf,contextId:scope.contextId,text:code.replace('Sketch','New')});
  await assert.rejects(report({}),/changed/);
  assert.equal((await read()).reportedIssue,undefined);
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await assert.rejects(report({}),/paused/);
});
