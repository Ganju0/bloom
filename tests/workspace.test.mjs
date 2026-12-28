import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, tools, results, reply, call } from './app-fixture.mjs';
import { providerMessages } from '../server/prompt.mjs';

function snapshot(f,extra={}) {
  return {client:randomUUID(),request:randomUUID(),device:'phone',chat:f.chat,room:f.room,
    leaf:f.thread().chat.leaf,windows:[],...extra};
}
const system = b=>b.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');
const names = b=>(b.tools||[]).map(t=>t.function.name);

test('a device reports permitted saved titles. No drafts, off-limits tools, or invented events',async t=>{
  const f=await fixture(t);
  await f.grant('chat');
  const windows=['notes','files','pi','ovis','diagnostics','agents','__proto__','unknown'];
  const raw=snapshot(f,{windows,note:f.selected.id,file:'never.txt',value:'Draft',
    recent:[{kind:'opened',target:'notes'},{kind:'ill-formed',target:'notes'},{kind:'used',target:'agents'}]});
  const inspect=workspace=>f.act('inspect',{...f.prompt(),workspace});
  const original=await inspect(raw);
  const actual=system({messages:providerMessages(original)});
  assert.match(actual,/"device":"phone"/);
  assert.match(actual,/"savedNote":"Map"/);
  assert.match(actual,/"open":\["Notes","Files"\]/);
  assert.match(actual,/opened · Notes/);
  assert.doesNotMatch(actual,/Moon gate|Never share|Hidden orchard|never\.txt|ill-formed|__proto__|Draft|used ·/);
  const hidden=await inspect({...raw,note:f.secret.id});
  assert.doesNotMatch(JSON.stringify(hidden),/savedNote|Never share/);
  for (const changed of [{leaf:'old'},{room:f.other},{chat:'other'},{device:'unsupported'},{client:'bad'}]){
    assert.doesNotMatch(JSON.stringify(await inspect({...raw,...changed})),/Current workspace/);
  }
  await f.send({workspace:raw});await f.done();
  assert.deepEqual(f.requests[0].messages,providerMessages(original));
  assert.ok(!JSON.stringify(original).includes(raw.client));
  assert.ok(!JSON.stringify(f.requests).includes(raw.request));
  assert.ok(!names(f.requests[0]).includes('app_read'));
});

test('Themes and Settings report window names only while desktop styling is enabled',async t=>{
  const f=await fixture(t);
  const workspace=snapshot(f,{windows:['themes','settings'],recent:[{kind:'opened',target:'themes'}]});
  const inspect=async()=>system({messages:providerMessages(await f.act('inspect',{...f.prompt(),workspace}))});
  const enabled=await inspect();
  assert.match(enabled,/"open":\["Themes","Settings"\]/);
  assert.match(enabled,/opened · Themes/);
  await f.act('appPause',{id:'builtin-desktop-styling',paused:true});
  assert.doesNotMatch(await inspect(),/Current workspace|opened · Themes/);
});

test('installed apps expose only published data on demand, with no access to private saves or host commands',async t=>{
  const f=await fixture(t);
  const {app}=await f.act('vaultSaveApp',{room:f.room,title:'Watch {{user}}',html:'<html>PRIVATE_HTML</html>'});
  const scope={room:f.room,chat:f.chat,version:app.version,appId:app.id};
  await f.act('vaultSaveState',{...scope,state:{secret:'HIDDEN_SAVE'}});
  await f.act('vaultExpose',{...scope,value:{beacon:'on',code:'SIGNAL_2114'}});
  const item={kind:'app',id:app.id,instance:randomUUID(),version:app.version,issue:'reference',
    title:'Spoofed',actions:[{name:'setLight',description:'switch'}]};
  const workspace=snapshot(f,{frames:[item]});
  const inspect=await f.act('inspect',{...f.prompt(),workspace});
  const projected=await f.act('inspect',{...f.prompt(),workspace,workspaceOnly:true});
  assert.equal(projected.workspace.data.interactive[0].name,'Watch {{user}}');
  assert.deepEqual(projected.workspace.frames,[{actions:[]}]);
  for (const hidden of [workspace.client,workspace.request,item.instance,item.id,'SIGNAL_2114','HIDDEN_SAVE','PRIVATE_HTML','switch']) {
    assert.equal(JSON.stringify(projected).includes(hidden),false);
  }
  assert.match(JSON.stringify(inspect),/Current workspace/);
  assert.doesNotMatch(JSON.stringify(inspect),/PRIVATE_HTML|SIGNAL_2114|HIDDEN_SAVE|Spoofed/);
  f.script(b=>results(b).length?reply:tools(call('app_read',{app:'#1'},'r')));
  await f.send({workspace});
  const job=await f.done();
  assert.deepEqual(providerMessages(inspect),f.requests[0].messages);
  assert.ok(names(f.requests[0]).includes('app_read'));
  assert.ok(!names(f.requests[0]).some(n=>n.startsWith('pi_') || n==='app_action'));
  assert.doesNotMatch(JSON.stringify(f.requests[0]),/SIGNAL_2114/);
  assert.doesNotMatch(JSON.stringify(f.requests),/HIDDEN_SAVE|PRIVATE_HTML|Spoofed/);
  assert.equal(results(f.requests[1])[0].reportedIssue,'reference');
  assert.equal(results(f.requests[1])[0].app,'Watch {{user}}');
  assert.equal(results(f.requests[1])[0].kind,'HTML App');
  assert.equal(results(f.requests[1])[0].sourceEditable,false);
  assert.equal(results(f.requests[1])[0].appId,undefined);
  assert.equal(results(f.requests[1])[0].selection.code,'SIGNAL_2114');
  const prompt=await f.act('inspect',{...f.prompt(),job:job.id});
  assert.equal(prompt.appCalls.find(c=>c.tool==='app_read')?.status,'ok');
  assert.equal(f.thread().recentActions.find(c=>c.tool==='app_read')?.status,'ok');
  assert.ok(!JSON.stringify(prompt).includes(item.instance));
  f.script(()=>reply);
  for (const frames of [[{...item,version:99}],[{...item,id:randomUUID()}],[],[{...item,kind:'canvas'}]]){
    await f.send({workspace:snapshot(f,{frames})});await f.done();
    assert.ok(!names(f.requests.at(-1)).includes('app_read'));
  }
  await f.act('appPause',{id:'builtin-canvas',paused:true});
  await f.send({workspace:snapshot(f,{frames:[item]})});await f.done();
  assert.doesNotMatch(system(f.requests.at(-1)),/Watch|Current workspace/);
  assert.ok(!names(f.requests.at(-1)).includes('app_read'));
});

test('app commands are confined to the chosen frame and checked again after dispatch',async t=>{
  const calls=[];
  const f=await fixture(t,{sendAppCommand:async (client,command)=>{
    calls.push({client,command});
    return {ok:true,value:'lit',selection:{light:true}};
  }});
  const {app}=await f.act('vaultSaveApp',{room:f.room,title:'Lamp',html:'<html>test</html>'});
  const frame={kind:'app',id:app.id,instance:randomUUID(),version:app.version,
    actions:[{name:'light',description:'Turn on'},{name:'unsafe name',description:'Invalid'}]};
  const workspace=snapshot(f,{frames:[frame]});
  f.script(b=>!results(b).length?tools(
    call('app_action',{action:'invented'},'x'),
    call('app_action',{action:'unsafe name'},'invalid'),
    call('app_action',{action:'light',app:'other'},'y'),
    call('app_action',{action:'light',args:{data:'界'.repeat(900)}},'z'),
    call('app_action',{action:'light',args:{on:true}},'l'),
    call('app_read',{app:'Lamp'},'r')):reply);
  await f.send({workspace});await f.done();
  const out=results(f.requests.at(-1));
  assert.ok(out.slice(0,4).every(r=>r.error));
  assert.equal(out[4].status,'completed');
  assert.deepEqual(out[5].selection,{light:true});
  assert.deepEqual(calls,[{client:workspace.client,command:{
    request:workspace.request,chat:f.chat,instance:frame.instance,action:'light',args:{on:true},
  }}]);
  const history=f.thread().recentActions;
  assert.deepEqual(history.filter(a=>a.tool==='app_action').map(a=>[a.status,a.summary]),[
    ['ok','Action · light'],
    ['error','Run an app action'],
    ['error','Run an app action'],
    ['error','Run an app action'],
    ['error','Run an app action'],
  ]);
  assert.doesNotMatch(JSON.stringify(history),/invented|unsafe name|Lamp|Turn on|界|"on"|\blit\b/);
  // A confident textual claim without a call cannot add a receipt.
  f.script(()=>({content:'I switched the lamp on again.'}));
  await f.send({workspace:snapshot(f,{frames:[frame]})});await f.done();
  assert.deepEqual(f.thread().recentActions,history);
  await f.restart();
  assert.deepEqual(f.thread().recentActions,history);
  f.script(async b=>{
    if (results(b).length) return reply;
    await f.act('appPause',{id:'builtin-canvas',paused:true});
    return tools(call('app_action',{action:'light'},'a'));
  });
  await f.send({workspace:snapshot(f,{frames:[frame]})});await f.done();
  assert.equal(calls.length,1);
  assert.match(results(f.requests.at(-1))[0].error,/paused/);
});

test('a missing receipt blocks automatic retries and stale reads until the next message',async t=>{
  let count=0;
  const f=await fixture(t,{sendAppCommand:async()=>{count++;throw Error('App browser disconnected.')}});
  const {app}=await f.act('vaultSaveApp',{room:f.room,title:'Counter',html:'<html>counter</html>'});
  const frame={kind:'app',id:app.id,instance:randomUUID(),version:app.version,
    actions:[{name:'increment',description:'Add one'}]};
  f.script(b=>results(b).length?reply:tools(
    call('app_action',{action:'increment'},'first'),
    call('app_action',{action:'increment'},'retry'),
    call('app_read',{},'verify')));
  for (const expected of [1,2]) {
    await f.send({workspace:snapshot(f,{frames:[frame]})});await f.done();
    const out=results(f.requests.at(-1));
    assert.equal(count,expected);
    assert.match(out[0].error,/disconnected/);
    assert.match(out[1].error,/not confirmed/);
    assert.match(out[2].error,/not confirmed/);
    const {chat,recentActions}=f.thread();
    const history=recentActions.filter(a=>a.turn===chat.leaf);
    assert.deepEqual(history.filter(a=>a.tool==='app_action').map(a=>[a.status,a.summary]),[
      ['error','Run an app action'],
      ['unconfirmed','Action · increment'],
    ]);
    assert.doesNotMatch(JSON.stringify(history),/disconnected|Counter|Add one/);
  }
});

test('all text access still excludes other Files entries and models without tools',async t=>{
  const f=await fixture(t);
  await f.act('fileAccess',{room:f.room,chat:f.chat,scope:'chat',allFiles:true,mode:'read',expected:[]});
  const inspect=async(file,model='one')=>JSON.stringify(await f.act('inspect',{...f.prompt(),
    profile:{...f.profile,model}, workspace:snapshot(f,{windows:['files'],file})}));
  assert.match(await inspect('log.md'),/sharedFile/);
  for (const file of ['photo.png','../log.md','app.html','.private.txt'])
    assert.doesNotMatch(await inspect(file),/sharedFile/);
  assert.doesNotMatch(await inspect('log.md','basic'),/Current workspace/);
});

test('app_read identifies editable apps without exposing source, shared code or extra tools',async t=>{
  const f=await fixture(t);
  const read=async (app,kind='app')=>{
    const item={kind,id:app.id,instance:randomUUID(),version:app.version};
    f.script(b=>results(b).length?reply:tools(call('app_read',{app:'#1'},'read')));
    await f.send({workspace:snapshot(f,{frames:[item]})});await f.done();
    const b=f.requests.at(-1);
    assert.ok(names(b).includes('pi_read_webapp'));
    assert.ok(!names(b).includes('pi_bash'));
    assert.doesNotMatch(JSON.stringify(b),/HIDDEN_SOURCE/);
    return results(b)[0];
  };
  const appIn=async room=>(await f.act('vaultSaveApp',{room,title:'Watch',html:'<html>HIDDEN_SOURCE</html>'})).app;
  await f.act('roomToolOptions',{room:f.room,piWebApps:true});
  const home=await appIn(f.room);
  const allowed=await read(home);
  assert.equal(allowed.kind,'HTML App');
  assert.equal(allowed.sourceEditable,true);
  assert.equal(allowed.appId,home.id);
  assert.equal(allowed.version,home.version);
  const shared=await appIn(f.other);
  await f.act('vaultShareApp',{appId:shared.id,fromRoom:f.other,targetRoom:f.room});
  const linked=await read(shared);
  assert.equal(linked.kind,'HTML App');
  assert.equal(linked.sourceEditable,false);
  assert.equal(linked.appId,undefined);
  assert.equal(linked.version,undefined);
  f.script(()=>({content:'<html><title>Sketch</title>Sketch</html>'}));
  await f.send();await f.done();
  const turn=f.thread().turns.at(-1);
  const canvas=await read({id:turn.id,version:turn.revision||''},'canvas');
  assert.equal(canvas.kind,'Canvas');
  assert.equal(canvas.sourceEditable,undefined);
  assert.equal(canvas.appId,undefined);
});

test('app_read keeps folder Web Apps playable without offering an HTML editor ID',async t=>{
  const f=await fixture(t,{sendAppCommand:async()=>({ok:true,selection:{lit:true}})});
  const id='night-watch';
  const folder=join(f.directory,'apps',id);
  mkdirSync(folder,{recursive:true});
  writeFileSync(join(folder,'manifest.json'),JSON.stringify({id,name:'Watch',version:'1'}));
  writeFileSync(join(folder,'index.html'),'<html>PRIVATE_SOURCE</html>');
  const {app}=await f.act('webAppInstall',{room:f.room,id});
  await f.act('roomToolOptions',{room:f.room,piWebApps:true});
  const item={kind:'app',id:app.id,instance:randomUUID(),version:app.version,
    actions:[{name:'light',description:'Turn on'}],sourceEditable:true};
  f.script(b=>results(b).length?reply:tools(call('app_read',{},'read'),call('app_action',{action:'light'},'act')));
  await f.send({workspace:snapshot(f,{frames:[item]})});await f.done();
  const b=f.requests.at(-1);
  assert.ok(names(b).includes('pi_read_webapp'));
  assert.doesNotMatch(JSON.stringify(b),/PRIVATE_SOURCE|night-watch/);
  const [read,action]=results(b);
  assert.equal(read.kind,'Web App');
  assert.match(read.note,/Update from folder/);
  assert.equal(read.sourceEditable,false);
  assert.equal(read.appId,undefined);
  assert.equal(read.version,undefined);
  assert.deepEqual(read.actions,item.actions);
  assert.deepEqual(action.selection,{lit:true});
});
