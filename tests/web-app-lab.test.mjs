import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { call, fixture, reply, tools } from './app-fixture.mjs';
import { validateHtmlCandidate } from '../server/vault-edit.mjs';
import { exampleBundle, installExamples } from '../server/web-app-examples.mjs';

async function eventually(check) {
  for (let i = 0; i < 400; i++) {
    const result = await check();
    if (result) return result;
    await delay(10);
  }
  assert.fail('Expected the job to reach its next step.');
}

test('HTML App lab installs only chosen apps and leaves existing apps alone', async t => {
  const f = await fixture(t);
  const { room } = f;
  assert.throws(() => exampleBundle('../starters'), /Unknown example/);
  await assert.rejects(f.act('vaultBundleImport', { room, example: 'constructor' }), /Unknown example/);
  const {app} = await f.act('vaultBundleImport', {room, example:'wayfarer'});
  assert.equal(f.profileRoom().vaultApps.length, 1);
  const scope = {room, appId: app.id};
  const revised = '<!doctype html><title>Wayfarer</title><p>Private version</p>';
  await f.act('vaultSaveApp', {...scope, expectedVersion:1, title:app.title, html:revised});
  const again = await f.act('vaultBundleImport', {room, example:'wayfarer'});
  assert.equal(again.app.id,app.id);
  const installed = await installExamples(f.core(), room);
  assert.equal(f.profileRoom().vaultApps.length, 4);
  assert.equal(installed.moonrise.title,'Moonrise Café');
  assert.equal(installed.wayfarer.id,app.id);
  assert.equal(f.core().vaultApp(app.id,room).html, revised);
  for (const slug of Object.keys(installed)) {
    const bundle = exampleBundle(slug);
    const files = new Map(bundle.files.map(file=>[file.path,{content:Buffer.from(file.content)}]));
    assert.deepEqual(validateHtmlCandidate(bundle.html,'',files).errors,[]);
    for (const file of bundle.files) {
      assert.equal(f.core().vaultAppFile(installed[slug].id,file.path).content.toString(),file.content);
    }
  }
});

test('Wayfarer shares its source, keeps each room’s inventory and reopens two paths after restart',async t=>{
  const f=await fixture(t);
  const {room,chat,other}=f;
  const {app}=await f.act('vaultBundleImport',{room,example:'wayfarer'});
  const scope={room,appId:app.id,version:1};
  const pack=quantity=>({schema:1,selected:'Moon Pearl',items:[{name:'Moon Pearl',type:'Relics',quantity}]});
  await f.act('vaultSaveState',{...scope,state:pack(2)});
  await f.act('vaultShareApp',{appId:app.id,fromRoom:room,targetRoom:other,copyState:true});
  assert.deepEqual(JSON.parse(f.core().vaultApp(app.id,other).state),pack(2));
  await f.act('vaultSaveState',{...scope,room:other,state:pack(7)});
  await f.send();await f.done();
  await f.act('vaultBindChat',{...scope,chat});
  const leaf=f.thread().chat.leaf;
  await f.act('vaultSetBranchLinked',{...scope,chat,leaf,branchLinked:true});
  const read=path=>JSON.parse(f.core().vaultApp(app.id,room,chat,path).state);
  await f.act('branch',{chat,leaf,turn:leaf,contextId:f.thread().chat.contextId});
  const fork=f.thread().chat.leaf;
  assert.notEqual(fork,leaf);
  assert.deepEqual(read(fork),pack(2));
  await f.act('vaultSaveState',{...scope,chat,leaf:fork,state:pack(5)});
  await f.act('select',{chat,turn:leaf});
  await f.restart();
  assert.deepEqual(read(leaf),pack(2));
  assert.deepEqual(read(fork),pack(5));
  assert.deepEqual(JSON.parse(f.core().vaultApp(app.id,other).state),pack(7));
});

async function repairFixture(t) {
  const f=await fixture(t);
  const {room}=f;
  const js='bloom.action("ring","Ring",()=>1); missing();';
  const bundle={...exampleBundle('darkroom'), title:'Tiny bell',html:'<!doctype html><title>Tiny bell</title><script src="app.js"></script>\n',
    files:[{path:'app.js',content:js,encoding:'utf8'}]};
  const {app}=await f.act('vaultBundleImport',{room,bundle});
  const scope={room,appId:app.id,version:1};
  const data={count:8,private:'never-send-me'};
  await f.act('vaultSaveState',{...scope,state:data});
  const start=()=>f.act('vaultEditRun',{...scope,connection:f.profile.connection,model:'one',
    provider:'compatible',url:f.core().state().connections[0].url,mode:'repair', instruction:'Fix the script.'});
  const read=()=>f.core().vaultAppFile(app.id,'app.js').content.toString();
  const finished=()=>eventually(async()=>{
    const row=await f.act('vaultEditStatus',scope);
    return ['done','cancelled','failed'].includes(row.status) && row;
  });
  const patch=(replace,find='missing();')=>tools(call('webapp_patch_file',{
    path:'app.js',edits:[{find,replace}],summary:'Fix the counter.'},'repair'));
  const run=async(replace,find=undefined)=>{
    f.script(body=>body.messages.some(m=>m.role==='tool')?reply:patch(replace,find));
    await start();
    const job=await finished();
    assert.equal(job.status,'done',job.error);
    return {job,target:{...scope,editId:job.editId}};
  };
  return {...f,start,run,patch,read,finished,scope,js,data};
}

test('A multi-file repair is isolated until Apply, has one revision, and undoing code keeps the save',async t=>{
  const f=await repairFixture(t);
  const {appId,room}=f.scope;
  const {job,target}=await f.run('bloom.save({count:1});');
  assert.deepEqual(job.changedFiles,['app.js']);
  assert.deepEqual(job.validation.errors,[]);
  for(const req of f.requests) {
    assert.deepEqual(req.tools.map(t=>t.function.name).sort(),['webapp_map','webapp_patch_file','webapp_read_file']);
    assert.doesNotMatch(JSON.stringify(req),/never-send-me|Hidden orchard|Foreign orchard/);
  }
  assert.equal(f.read(),f.js);
  assert.match(f.core().vaultEditPreview(target).files.get('app.js').content.toString(),/count:1/);
  for(const bad of [{room:f.other},{version:2},{editId:'stale'}]){
    assert.equal(f.core().vaultEditPreview({...target,...bad}),null);
    await assert.rejects(f.act('vaultEditApply',{...target,...bad}),/changed/);
  }
  const latest={...f.data,count:9};
  await f.act('vaultSaveState',{...f.scope,state:latest});
  await f.act('vaultEditApply',target);
  assert.equal(f.core().vaultEditPreview(target),null);
  await assert.rejects(f.act('vaultEditApply',target),/changed/);
  assert.match(f.read(),/count:1/);
  const {versions}=await f.act('vaultAppVersions',f.scope);
  assert.deepEqual(versions.map(v=>v.version),[2,1]);
  await f.act('vaultRollbackApp',{room,appId,versionId:versions[1].id});
  assert.equal(f.read(),f.js);
  assert.deepEqual(JSON.parse(f.core().vaultApp(appId,room).state),latest);
});

test('Broken JS, removed controls and files edited elsewhere block a repair',async t=>{
  const f=await repairFixture(t);
  const invalid=await f.run('if (;');
  assert.equal(invalid.job.validation.valid,false);
  await assert.rejects(f.act('vaultEditApply',invalid.target),/not ready/);
  const stripped=await f.run('void 0;',f.js);
  assert.equal(stripped.job.validation.valid,false);
  assert.ok(stripped.job.validation.droppedHooks.includes('action ring'));
  assert.equal(f.core().vaultEditPreview(stripped.target),null);
  const valid=await f.run('void 0;');
  await f.act('vaultEditClear',invalid.target);
  assert.ok(f.core().vaultEditPreview(valid.target));
  await f.act('vaultFilePut',{...f.scope,path:'app.js',content:'const newer = 7;'});
  assert.equal(f.core().vaultEditPreview(valid.target),null);
  await assert.rejects(f.act('vaultEditApply',valid.target),/files changed/);
  assert.equal(f.read(),'const newer = 7;');
});

function untilStopped(signal) {
  return new Promise((resolve,reject)=>{
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
}

test('Stop discards a patch after the model has written it to the preview',async t=>{
  const f=await repairFixture(t);
  f.script((body,signal)=>body.messages.at(-1).role==='tool'?untilStopped(signal):f.patch('void 0;'));
  const {editId}=await f.start();
  await eventually(()=>f.requests.length===2);
  await f.act('vaultEditStop',{...f.scope,editId});
  assert.equal((await f.finished()).status,'cancelled');
  assert.equal(f.read(),f.js);
  assert.equal(f.core().vaultEditPreview({...f.scope,editId}),null);
});

test('Stop during a character delegation leaves no partial installation',async t=>{
  const f=await fixture(t);
  await f.act('roomToolOptions',{room:f.room,piWebApps:true});
  let staged;
  f.script((body,signal)=>{
    if (!body.tools.some(t=>t.function.name==='webapp_map')) {
      return tools(call('pi_build_webapp',{action:'create',title:'Unfinished',goal:'Make a bell.'},'build'));
    }
    if (body.messages.at(-1).role==='tool') {
      staged=JSON.parse(body.messages.at(-1).content);
      return untilStopped(signal);
    }
    return tools(call('webapp_write_file',{path:'index.html',content:'<!doctype html><title>Unfinished</title><p>Wait</p>'},'first'));
  });
  const {job}=await f.send({text:'Build a bell'});
  await eventually(()=>staged);
  assert.equal(staged?.result?.status,'staged',JSON.stringify(staged));
  assert.equal(f.profileRoom().vaultApps.length,0);
  await f.act('stop',{chat:f.chat,job});
  assert.equal(f.profileRoom().vaultApps.length,0);
  assert.equal(f.thread().piProposals?.length||0,0);
});

test('A concurrent file write wins over a delegated edit of the same version',async t=>{
  const f=await repairFixture(t);
  await f.act('roomToolOptions',{room:f.room,piWebApps:true});
  let observed;
  f.script(async body=>{
    const tool=body.messages.at(-1).role==='tool';
    if (body.tools?.some(t=>t.function.name==='webapp_map')) {
      if (!tool) return f.patch('void 0;');
      await f.act('vaultFilePut',{...f.scope,path:'app.js',content:'const otherDevice = true;'});
      return reply;
    }
    if (!tool) return tools(call('pi_build_webapp',{action:'edit',appId:f.scope.appId,goal:'Repair the bell.'},'build'));
    observed=body.messages.at(-1).content;
    return reply;
  });
  await f.send({text:'Fix my counter.'});
  await f.done();
  assert.match(observed,/App files changed/);
  assert.equal(f.read(),'const otherDevice = true;');
  assert.equal(f.core().vaultApp(f.scope.appId,f.room).version,1);
});

test('An unfinished tool loop cannot apply the last partial patch',async t=>{
  const f=await repairFixture(t);
  f.script(body=>body.messages.at(-1).role==='tool'
    ? tools(call('webapp_map',{},'repeat'+body.messages.length))
    : f.patch('void 0;'));
  const {editId}=await f.start();
  const row=await f.finished();
  assert.equal(row.status,'failed');
  assert.match(row.error,/did not finish/);
  assert.equal(f.read(),f.js);
  assert.equal(f.core().vaultEditPreview({...f.scope,editId}),null);
});

test('A saved HTML App patch keeps the receipt and retires only superseded source pages',async t=>{
  const f=await fixture(t);
  const {room}=f;
  await f.act('roomToolOptions',{room,piWebApps:true});
  const oldText='<!--'+ 'A'.repeat(6500)+'-->';
  const newText='<!--'+ 'B'.repeat(6500)+'-->';
  const html='<!doctype html><title>Lookup</title>\n'+oldText+'\n<p>Codes</p>';
  const {app}=await f.act('vaultSaveApp',{room,title:'Lookup',html});
  const {app:second}=await f.act('vaultSaveApp',{room,title:'Guide',html:'<p>Keep this source</p>'});
  const appId=app.id;
  f.script(body=>{
    if(f.requests.length===1)return tools(call('pi_read_webapp',{appId},'a'),call('pi_read_webapp',{appId:second.id},'b'));
    if(f.requests.length===2)return tools(call('pi_edit_webapp',{appId,oldText,newText},'c'));
    return reply;
  });
  await f.send({text:'Change the comment in Lookup',profile:{...f.profile,context:12288}});
  await f.done();
  const before=f.requests[1].messages.filter(m=>m.role==='tool');
  assert.ok(JSON.parse(before[0].content).content.includes(oldText));
  const after=f.requests[2].messages.filter(m=>m.role==='tool');
  assert.deepEqual(after.map(m=>m.tool_call_id),['a','b','c']);
  assert.equal(JSON.parse(after[0].content).supersededBy,2);
  assert.ok(!after[0].content.includes(oldText));
  assert.equal(after[1].content,before[1].content);
  assert.equal(JSON.parse(after[2].content).status,'installed');
  assert.equal(f.core().vaultApp(appId,room).html,html.replace(oldText,newText));
});

test('Files copies HTML and complete apps without private state, chat bindings or title collisions', async t=>{
  const f=await fixture(t);
  const {room,chat}=f;
  const core=f.core();
  const upload=(name,text)=>core.uploadFile(name,Buffer.from(text));
  const install=file=>f.act('vaultBundleImport',{room,file});
  const html='<!doctype html><html><head><title>Codebook</title></head><body>Guide</body></html>';
  const file=upload('table.HTML',html);
  const {app}=await install(file);
  assert.equal(app.title,'Codebook');
  assert.deepEqual(core.vaultDownload(app.id),{filename:'Codebook.html',html});
  await assert.rejects(install({...file,at:file.at-1000}),/changed/i);
  assert.equal((await install(file)).app.title,'Codebook (2)');
  const first=(await f.act('vaultBundleImport',{room,example:'wayfarer'})).app;
  const scope={room,appId:first.id};
  await f.act('vaultSaveState',{...scope,version:1,state:{secret:'private diary'}});
  await f.act('vaultBindChat',{...scope,chat});
  const downloaded=core.vaultDownload(first.id);
  assert.equal(downloaded.filename,'Wayfarer.bloom.json');
  const bundle=JSON.parse(downloaded.html);
  assert.ok(!downloaded.html.includes('private diary') && !downloaded.html.includes(chat));
  const saved=upload(downloaded.filename,downloaded.html);
  const {app:copy}=await install(saved);
  assert.equal(copy.title,'Wayfarer (2)');
  const exported=await f.act('vaultBundleExport',{room,appId:copy.id});
  assert.deepEqual(exported.bundle,{...bundle,title:copy.title});
  const fresh=core.vaultApp(copy.id,room);
  assert.ok(!fresh.state && !fresh.chat_id);
  assert.equal(JSON.parse(core.vaultApp(first.id,room).state).secret,'private diary');
  assert.equal((await install(upload(downloaded.filename,downloaded.html))).app.title,'Wayfarer (3)');
});

test('Files rejects corrupt transfers without installing a partial app',async t=>{
  const f=await fixture(t);
  const {room}=f;
  const install=(text,name='Trial.bloom.json')=>f.act('vaultBundleImport',{room,file:f.core().uploadFile(name,Buffer.from(text))});
  await assert.rejects(install('bad','wrong.txt'),/choose/i);
  await assert.rejects(install('<html>\x00','wrong.htm'),/utf-8/i);
  await assert.rejects(install('{'),/incomplete/i);
  const bundle={format:'bloom-vault-bundle',version:1,entry:'index.html',title:'Test',html:'<p>Test</p>'};
  const asset={path:'ok.js',encoding:'base64',content:'YWJj'};
  for (const invalid of [asset,{...asset,path:'../file'},{...asset,path:'bad.exe'},{...asset,path:'b.js',content:'?'}]){
    await assert.rejects(install(JSON.stringify({...bundle,files:[asset,invalid]})),/path|damaged|unsupported/i);
    assert.equal(f.profileRoom().vaultApps.length,0);
  }
});
