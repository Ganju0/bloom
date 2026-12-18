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

test('Live views are opt-in with exact tool pricing. Ten small changes survive restart and backup without inheriting grants',async t=>{
  const f=await setup(t);
  const {chat,thread,act,allow,scene,ask}=f;
  assert.equal(thread().liveView,null);
  assert.ok(!(await act('inspect',f.prompt())).viewEnabled);
  await allow();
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
  assert.equal(thread(copy).liveView,null);
  await allow(true,copy);
  assert.deepEqual(thread(copy).liveView.scene,saved);
  await allow(false);
  assert.equal(thread().liveView,null);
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
  assert.equal(f.thread(other).liveView,null);
  await f.allow(true,other);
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
    await f.allow(false);await f.allow();
    return reply;
  });
  await f.send();await f.done();
  assert.equal(f.scene(),null);
});

test('A failed final response leaves the previous scene intact. Older settings cannot undo revocation',async t=>{
  const f=await setup(t);
  await f.allow();
  await f.ask([call('view_create',start)]);
  const saved=f.scene();
  const expected=f.thread().liveView.revision;
  f.script(body=>results(body).length ? {content:''} :
    tools(call('view_patch',{revision:1,changes:[{id:'light',value:1}]})));
  await f.send();
  await assert.rejects(f.done(),/No visible answer/);
  assert.equal(f.thread().recentActions[0].status,'discarded');
  assert.deepEqual(f.scene(),saved);
  await f.allow(false);
  await assert.rejects(f.act('viewAccess',{chat:f.chat,enabled:true,expected}),/access changed/);
  assert.equal(f.thread().liveView,null);
});
