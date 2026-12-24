import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,tools,call,reply,results} from './app-fixture.mjs';

const start={title:'Lantern crossing',theme:'sea',layout:'columns',blocks:[
  {id:'light',type:'meter',label:'Light',value:10,max:10},
  {id:'bag',type:'list',label:'Bag',items:['Key','Apple']},
  {id:'note',type:'field',label:'Destination'},
  {id:'move',type:'choices',items:['Cross the bridge','Wait']},
]};
async function setup(t) {
  const f=await fixture(t);
  const allow=(enabled=true,chat=f.chat)=>f.act('viewAccess',{chat,enabled,expected:f.thread(chat).liveView?.revision??null});
  const scene=()=>f.thread().liveView?.scene;
  async function ask(calls,options={}) {
    f.script(body=>results(body).length ? reply : tools(...calls));
    await f.send(options);
    await f.done();
    return results(f.requests.at(-1));
  }
  return {...f,allow,scene,ask};
}

test('Live views are on by default with exact tool pricing. Ten small changes survive restart and backup',async t=>{
  const f=await setup(t);
  const {chat,thread,act,scene,ask}=f;
  assert.equal(thread().liveView?.enabled,true);
  assert.equal(thread().liveView?.scene,null);
  const preview=await act('inspect',f.prompt());
  const [created]=await ask([call('view_create',start)]);
  assert.equal(created.revision,1);
  assert.ok(preview.viewEnabled);
  assert.equal(preview.toolTokens,Math.ceil(JSON.stringify(f.requests[0].tools).length/3));
  const id=scene().id;
  for(let revision=1;revision<=10;revision++) {
    const result=await ask([call('view_patch',{revision,changes:[{id:'light',value:10-revision}]})]);
    assert.equal(result[0].revision,revision+1);
    assert.equal(scene().id,id);
    assert.equal(scene().blocks[0].value,10-revision);
    assert.deepEqual(scene().blocks[1],start.blocks[1]);
  }
  const saved=scene();
  await f.restart();
  assert.deepEqual(scene(),saved);
  const {id:backup}=await act('backupTree',{chat});
  const {chat:copy}=await act('restoreTree',{chat,id:backup});
  assert.deepEqual(thread(copy).liveView.scene,saved);
  assert.equal(thread(copy).liveView.scene.id,id);
});

test('View patches are atomic, idempotent, constrained and visible to the model only in their own chat',async t=>{
  const f=await setup(t);
  await f.allow();
  await f.ask([call('view_create',start)]);
  const bad=[
    {revision:2,changes:[{id:'light',value:4}]},
    {revision:1,changes:[{id:'light',value:3},{id:'bag',items:[]}]},
    {revision:1,changes:[{id:'link',type:'image',source:'https://example.invalid'}]},
    {revision:1,changes:[{id:'move',action:'generate'}]},
    {revision:1,changes:[{id:'abc',type:'script'}]},
    {revision:1,changes:[{id:'light',value:500}]},
    {revision:1,remove:['bag','missing']},
    {revision:1,changes:[{id:'route',type:'map',value:3,points:[{name:'A',x:12,y:20},{name:'B',x:90,y:50}]}]},
    {revision:1,changes:[{id:'route',type:'map',value:2,points:[{name:'A',x:12,y:20},{name:'B',x:12,y:20}]}]},
  ];
  for(const args of bad) {
    const [r]=await f.ask([call('view_patch',args)]);
    assert.ok(r.error);
    assert.deepEqual(f.scene().blocks,start.blocks);
    assert.equal(f.scene().revision,1);
  }
  const patch=call('view_patch',{revision:1,theme:'forest',remove:['bag'],
    changes:[{id:'light',value:1},{id:'new',type:'text',text:'Arrived'}]},'change');
  const [a,b,c]=await f.ask([patch,patch,call('view_read',{id:'light'},'read')]);
  assert.deepEqual(a,b);
  assert.equal(c.block.value,1);
  assert.equal(f.scene().theme,'forest');
  assert.equal(f.scene().blocks.at(-1).id,'new');
  const {chat:other}=await f.act('new',{room:f.room});
  assert.equal(f.thread(other).liveView.scene,null);
  f.script(()=>reply);
  await f.send({profile:{...f.profile,model:'basic'}});await f.done();
  assert.ok(!f.requests.at(-1).tools);
});

test('Regeneration patches from the parent. Siblings and manual forks retain their exact scene',async t=>{
  const f=await setup(t);
  await f.allow();
  await f.ask([call('view_create',start)]);
  const update=value=>call('view_patch',{revision:1,changes:[{id:'light',value}]});
  await f.ask([update(8)]);
  const first=f.thread().chat.leaf;
  await f.ask([update(3)],{mode:'regen',turn:first});
  assert.equal(f.scene().blocks[0].value,3);
  await f.act('select',{chat:f.chat,turn:first});
  assert.equal(f.scene().blocks[0].value,8);
  await f.act('branch',{chat:f.chat,turn:first});
  assert.equal(f.scene().blocks[0].value,8);
});

test('Stopping or revoking an in-flight grant prevents publication',async t=>{
  const f=await setup(t);
  await f.allow();
  const started=Promise.withResolvers();
  f.script((body,signal)=>{
    if(!results(body).length) return tools(call('view_create',start));
    return new Promise((resolve,reject)=>{
      started.resolve();
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
  });
  const {job}=await f.send();
  await started.promise;
  assert.equal(f.scene(),null);
  assert.equal(f.thread().recentActions[0].status,'staged');
  await f.act('stop',{job});
  assert.equal(f.thread().recentActions[0].status,'discarded');
  assert.equal(f.thread().recentActions[0].reply,'stopped');
  assert.equal(f.scene(),null);
  f.script(async body=>{
    if(!results(body).length) return tools(call('view_create',start));
    await f.act('appPause',{id:'builtin-live-views',paused:true});
    return reply;
  });
  await f.send();await f.done();
  assert.equal(f.scene(),null);
  await f.act('appPause',{id:'builtin-live-views',paused:false});
});

test('A failed final response leaves the previous scene intact',async t=>{
  const f=await setup(t);
  await f.ask([call('view_create',start)]);
  const saved=f.scene();
  f.script(body=>results(body).length ? {content:''} :
    tools(call('view_patch',{revision:1,changes:[{id:'light',value:1}]})));
  await f.send();
  await assert.rejects(f.done(),/No visible answer/);
  assert.equal(f.thread().recentActions[0].status,'discarded');
  assert.deepEqual(f.scene(),saved);
});

async function withHelper(t) {
  const f=await setup(t);
  await f.allow();
  await f.ask([call('view_create',start)]);
  const input=()=>({
    chat:f.chat,leaf:f.thread().chat.leaf,contextId:f.thread().chat.contextId,
    expected:f.thread().liveView.revision,scene:f.scene().id,revision:f.scene().revision,
    block:'light',instruction:'Use three units',connection:f.profile.connection,model:'two',
  });
  const update=(p={})=>f.act('updateView',{...input(),...p});
  const job=()=>f.core().state().jobs.find(j=>j.chat===f.chat);
  f.script(()=>tools(call('update_block',{value:7})));
  return {...f,input,update,job};
}

test('One explicit helper call receives only one block, keeps dialogue and persists across restart and restore',async t=>{
  const f=await withHelper(t);
  await f.grant('chat');
  const before=f.thread(), original=f.input();
  await f.update({params:{chat_template:'private'},draft:'private',profile:f.profile});
  await f.done();
  const request=f.requests.at(-1);
  assert.equal(request.model,'two');
  assert.equal(request.messages.length,2);
  assert.deepEqual(JSON.parse(request.messages[1].content),{request:original.instruction,block:start.blocks[0]});
  assert.deepEqual(request.tools.map(t=>t.function.name),['update_block']);
  assert.deepEqual(Object.keys(request.tools[0].function.parameters.properties),['value']);
  assert.doesNotMatch(JSON.stringify(request),/private|Destination|Look up my map|Moon gate|Hidden orchard|Lantern crossing|Sakura|Apple/);
  assert.deepEqual(f.thread().turns,before.turns);
  assert.equal(f.thread().chat.leaf,before.chat.leaf);
  assert.equal(f.scene().revision,2);
  assert.equal(f.scene().blocks[0].value,7);
  await assert.rejects(f.update(original),/changed/);
  assert.equal(f.requests.length,3);
  const saved=f.scene();
  await f.restart();
  assert.deepEqual(f.scene(),saved);
  const {id}=await f.act('backupTree',{chat:f.chat});
  const {chat}=await f.act('restoreTree',{chat:f.chat,id});
  assert.deepEqual(f.thread(chat).liveView.scene,saved);
});

test('Helpers reject stale targets, fields and unsupported models. A fork keeps its own updates',async t=>{
  const f=await withHelper(t);
  const original=f.input();
  for(const p of [{leaf:'old'},{contextId:'old'},{scene:'other'},{revision:0},
    {block:'note'},{model:'basic'},{instruction:' '}]) await assert.rejects(f.update(p));
  assert.equal(f.requests.length,2);
  await f.update(); await f.done();
  const saved=f.scene();
  await f.ask([call('view_patch',{revision:2,changes:[{id:'light',value:5}]})]);
  const descendant=f.input().leaf;
  const choose=turn=>f.act('select',{chat:f.chat,turn});
  await choose(original.leaf);
  await assert.rejects(f.update(),/fork/);
  await f.act('branch',{chat:f.chat,turn:original.leaf});
  assert.deepEqual(f.scene(),saved);
  f.script(()=>tools(call('update_block',{items:['Torch']})));
  await f.update({block:'bag'}); await f.done();
  assert.deepEqual(f.scene().blocks[1].items,['Torch']);
  await choose(original.leaf);
  assert.deepEqual(f.scene(),saved);
  await choose(descendant);
  assert.equal(f.scene().blocks[0].value,5);
  assert.deepEqual(f.scene().blocks[1],start.blocks[1]);
});

test('Malformed, duplicate, out-of-scope and failed helper responses cannot publish',async t=>{
  const f=await withHelper(t);
  const saved=f.scene(), valid=call('update_block',{value:7},'same');
  for(const result of [reply,tools(valid,valid),tools(call('view_create',start)),
    tools(call('update_block',{value:7,id:'other'})),tools(call('update_block',{value:15})),null]) {
    f.script(()=>{if(!result) throw Error('private error');return result;});
    await f.update();
    for(let i=0;i<100 && f.job().status==='running';i++) await new Promise(r=>setTimeout(r,5));
    assert.equal(f.job().status,'failed');
    assert.doesNotMatch(f.job().error,/private/);
    assert.deepEqual(f.scene(),saved);
  }
});

test('Stop, Hard Stop, revocation and shutdown discard even late helper results',async t=>{
  const f=await withHelper(t);
  const saved=f.scene();
  for(const mode of ['stop','all','revoke','restart']) {
    const late=Promise.withResolvers();
    f.script(()=>late.promise);
    const {job}=await f.update();
    await assert.rejects(f.update(),/Stop/);
    if(mode==='revoke') { await f.allow(false); await f.allow(); }
    else if(mode==='restart') await f.restart();
    else await f.act('stop',mode==='all'?{}:{job});
    late.resolve(tools(call('update_block',{value:7})));
    await new Promise(r=>setImmediate(r));
    assert.equal(f.job().status,mode==='restart'?'interrupted':'stopped');
    assert.deepEqual(f.scene(),saved);
  }
});

test('A queued update can be revoked without sending data or disturbing another chat’s comparison',async t=>{
  const f=await withHelper(t);
  const {chat}=await f.act('new',{room:f.room});
  const hold=Promise.withResolvers(), started=Promise.withResolvers();
  f.script(body=>{
    assert.ok(!body.tools);
    started.resolve();
    return hold.promise;
  });
  await f.act('compare',{...f.prompt(chat),profiles:[f.profile,{...f.profile,model:'two'}]});
  await started.promise;
  await f.update();
  assert.ok(f.job().queue.waiting);
  await f.allow(false);
  assert.equal(f.job().status,'stopped');
  hold.resolve(reply);
  for(let i=0;i<100 && f.thread(chat).comparison.status==='running';i++)
    await new Promise(r=>setTimeout(r,5));
  assert.equal(f.thread(chat).comparison.status,'done');
  assert.equal(f.requests.length,4);
  await f.allow();
  assert.equal(f.scene().revision,1);
});

test('Helpers can move a marker and replace text or choices without changing layout or executing a choice',async t=>{
  const f=await withHelper(t);
  const points=[{name:'Inn',x:15,y:20},{name:'Port',x:75,y:80}];
  await f.ask([call('view_create',{title:'Journey',blocks:[
    {id:'route',type:'map',points,value:1},
    {id:'story',type:'text',text:'A long road'},
    {id:'action',type:'choices',items:['Wait']},
  ]})]);
  const original=f.thread().turns;
  for(const [block,delta] of [['route',{value:2}],['story',{text:'At the port'}],['action',{items:['Sail','Rest']}]]) {
    f.script(()=>tools(call('update_block',delta)));
    await f.update({block}); await f.done();
  }
  assert.deepEqual(f.scene().blocks,[
    {id:'route',type:'map',points,value:2},
    {id:'story',type:'text',text:'At the port'},
    {id:'action',type:'choices',items:['Sail','Rest']},
  ]);
  assert.deepEqual(f.thread().turns,original);
});

test('Live view creation and patching normalize benign local-model formatting quirks while rejecting unsafe fields',async t=>{
  const f=await setup(t);
  const [created]=await f.ask([call('view_create',{
    title:'Cozy Room HUD',
    theme:'sakura-night',
    layout:null,
    blocks:[
      {id:'1 mood',type:'meter',value:'75',text:'',items:[],source:''},
      {id:'clock',type:'stat',label:'Clock',value:'10:30 PM',items:[]},
    ],
  })]);
  assert.equal(created.revision,1);
  assert.equal(f.scene().theme,'room');
  assert.equal(f.scene().layout,'stack');
  assert.deepEqual(f.scene().blocks,[
    {id:'b_1_mood',type:'meter',label:'B 1 mood',value:75,max:100},
    {id:'clock',type:'stat',label:'Clock',text:'10:30 PM'},
  ]);
  const [patched]=await f.ask([call('view_patch',{
    revision:'1',
    theme:null,
    changes:[
      {id:'b_1_mood',value:'90',text:''},
      {id:'clock',value:'10:45 PM'},
    ],
  })]);
  assert.equal(patched.revision,2);
  assert.equal(f.scene().blocks[0].value,90);
  assert.equal(f.scene().blocks[1].text,'10:45 PM');
});

test('one reply can combine desktop decoration, a branch panel and an interactive Canvas without a genre rule',async t=>{
  const f=await setup(t);
  const html='<button>Inspect</button>';
  const decoration='<div style="opacity:.5">✦</div>';
  f.script(body=>results(body).length
    ? {content:'Here it is.\n```html\n'+html+'\n```'}
    : tools(call('desktop_update',{decoration},'background'),call('view_create',start,'panel')));
  await f.send({text:'Combine a background effect, a persistent readout and an interactive detail.'});
  await f.done();
  const messages=f.requests[0].messages.map(m=>m.content).join('\n');
  assert.doesNotMatch(messages,/VN, tool, tracker|whenever asked for a live view|clock\/time display/);
  assert.match(messages,/combine/i);
  assert.equal(f.scene()?.blocks[0].value,10);
  assert.equal(f.core().decoration(f.room,'chat',f.chat)?.html,decoration);
  const leaf=f.thread().chat.leaf;
  assert.ok(f.core().canvasDownload(leaf).html.includes(html));
  await f.restart();
  assert.equal(f.thread().chat.leaf,leaf);
  assert.equal(f.scene()?.blocks[0].value,10);
  assert.equal(f.core().decoration(f.room,'chat',f.chat)?.html,decoration);
  assert.ok(f.core().canvasDownload(leaf).html.includes(html));
});
