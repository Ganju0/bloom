import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCore } from '../server/core.mjs';
import { awaitBase } from '../server/swap-queue.mjs';

async function router(t, load, onRequest) {
  const calls = [];
  let current = { model: 'hot', state: 'ready' };
  function set(model, state = 'ready') {
    current = { model, state };
  }
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/v1/models') return Response.json({ data:
      ['hot','cold','last'].map(id => ({ id, owned_by: 'llama-swap' })) });
    if (path === '/running') return Response.json({ running: [current] });
    if (path.endsWith('/props')) return Response.json({default_generation_settings:{n_ctx:8192}});
    if (path === '/v1/chat/completions') {
      const {model, temperature} = JSON.parse(init.body);
      calls.push([model, temperature, current.model, current.state]);
      const answer = await onRequest?.(JSON.parse(init.body), init.signal);
      return Response.json({choices:[{message:{content:answer || 'Answer'}}]});
    }
    const target = path.match(/^\/upstream\/([^/]+)\/$/);
    if (!target) throw Error('Unexpected path ' + path);
    calls.push(['load', target[1]]);
    return load(target[1], set, init.signal);
  };
  const core = createCore(':memory:', {fetcher});
  t.after(() => core.close());
  const {connection} = await core.action('connect', {
    name:'Local', url:'http://router.invalid/v1', provider:'llamacpp',
  });
  const chat = core.state().chats[0].id;
  const variant = async (model, temperature, name) => {
    const profile = {connection, model, provider:'llamacpp', context:8192, reserve:128, params:{temperature}};
    if (!name) return profile;
    const {customModel} = await core.action('saveCustomModel', {name,connection,model,tuning:{temperature}});
    return {...profile, preset:customModel.id, updated:customModel.updated};
  };
  let profiles;
  const start = async () => {
    const {leaf,contextId} = core.thread(chat).chat;
    profiles = await Promise.all([
      variant('cold',0.5,'Cold preset'), variant('last',0.4), variant('hot',0.8,'Hot preset'),
      variant('cold',0.3), variant('hot',0.2),
    ]);
    return core.action('compare', {chat,leaf,contextId,profiles,text:'A queue'});
  };
  const done = async (id = chat) => {
    for (let i=0;i<600;i++) {
      const group=core.thread(id).comparison;
      if (group.status !== 'running') return group;
      await sleep(10);
    }
    throw Error('Queue stuck');
  };
  const repeat = (group, repeats) => {
    const {leaf,contextId} = core.thread(chat).chat;
    return core.action('compare', {chat,leaf,contextId,profiles,comparison:group.id,
      count:group.candidates.length,repeats});
  };
  return {core,chat,calls,start,done,repeat,variant};
}

test('local queue runs ready base then its presets, retries only warm-up and waits before sending',async t=>{
  let first = true;
  const {start,done,calls}=await router(t,(model,set)=>{
    if (first) {
      first=false;
      return new Response('upstream command exited prematurely',{status:500});
    }
    set(model,'starting');
    setTimeout(()=>set(model),50);
    return new Response(null,{status:204});
  });
  await start();
  const group = await done();
  assert.equal(group.status,'done');
  assert.deepEqual(calls,[
    ['hot',0.2,'hot','ready'],['hot',0.8,'hot','ready'],
    ['load','cold'],['load','cold'],['cold',0.3,'cold','ready'],['cold',0.5,'cold','ready'],
    ['load','last'],['last',0.4,'last','ready'],
  ]);
});

test('a failed load skips its presets and the next base still runs',async t=>{
  const {start,done,calls}=await router(t,(model,set)=>{
    if (model==='cold') return new Response('upstream command exited prematurely',{status:500});
    set(model);
    return new Response('root unavailable',{status:404});
  });
  await start();
  const group=await done();
  assert.match(group.candidates[3].error,/Could not load cold.*exited prematurely/);
  assert.equal(calls.filter(c=>c[0]==='load' && c[1]==='cold').length,2);
  assert.equal(calls.some(c=>c[0]==='cold'),false);
  assert.equal(calls.at(-1)[0],'last');
});

test('Stop while a base loads cancels the fetch and all subsequent requests',async t=>{
  const loading=Promise.withResolvers();
  const {core,start,done,calls}=await router(t,(_,set,signal)=>new Promise((_,reject)=>{
    loading.resolve();
    signal.addEventListener('abort',()=>reject(signal.reason), {once:true});
  }));
  const {comparison}=await start();
  await loading.promise;
  await core.action('stop',{job:comparison});
  assert.equal((await done()).status,'stopped');
  assert.deepEqual(calls.at(-1),['load','cold']);
});

test('an already starting model has a finite deadline and does not start twice', async () => {
  const fetcher=async url=>{
    assert.ok(url.endsWith('/running'));
    return Response.json({running:[{model:'cold',state:'starting'}]});
  };
  await assert.rejects(awaitBase(fetcher,{url:'http://router.invalid/v1'},'cold',
    new AbortController().signal,{poll:5,timeout:55}), /Timed out/);
});

test('Regenerate all finishes every run of each base and preset before swapping', async t => {
  const {start,done,repeat,calls,core,chat}=await router(t,(model,set)=>{
    set(model);
    return new Response(null,{status:204});
  });
  await start();
  const group=await done();
  const before=core.thread(chat).chat.leaf;
  calls.length=0;
  await assert.rejects(repeat(group,0),/number of regens/);
  await repeat(group,3);
  // A stale Stop from the preceding batch must not cancel these runs.
  await core.action('stop',{job:group.candidates[0].job});
  const finished=await done();
  assert.equal(finished.candidates.length,20);
  assert.equal(new Set(finished.candidates.map(c=>c.job)).size,20);
  assert.equal(core.thread(chat).chat.leaf,before);
  assert.equal(core.thread(chat).turns.filter(t=>t.role==='user').length,1);
  const runs=(base,temp)=>Array.from({length:3},()=>[base,temp,base,'ready']);
  assert.deepEqual(calls,[
    ...runs('last',0.4),
    ['load','cold'],...runs('cold',0.3),...runs('cold',0.5),
    ['load','hot'],...runs('hot',0.2),...runs('hot',0.8),
  ]);
});

function ready(model, set) {
  set(model);
  return new Response(null,{status:204});
}

function branch(core, chat) {
  const {leaf,contextId} = core.thread(chat).chat;
  return {chat,leaf,contextId};
}

test('two chats share loads with reversed lineups and keep their repeated replies separate', async t => {
  const hold = Promise.withResolvers(), started = Promise.withResolvers();
  const prompts = [];
  let block = false;
  const {core,chat,calls,variant,done} = await router(t,ready,async ({model,messages})=>{
    const text = messages.at(-1).content;
    if (block) {
      prompts.push([text,model]);
      if (prompts.length === 1) { started.resolve(); await hold.promise; }
    }
    return text + ' ' + model;
  });
  const {chat:other} = await core.action('new',{room:core.thread(chat).chat.room});
  const hot = await variant('hot',0.1), cold = await variant('cold',0.2);
  const custom = await variant('cold',0.6,'Creative'), last = await variant('last',0.3);
  const a=[hot,cold,custom,last], b=[last,cold,custom,hot];
  async function submit(id, profiles, text) {
    await core.action('compare',{...branch(core,id),profiles,text});
    return done(id);
  }
  const first = await submit(chat,a,'alpha');
  const second = await submit(other,b,'beta');
  const leaves = [chat,other].map(id=>core.thread(id).chat.leaf);
  function repeat(id,profiles,g,repeats) {
    return core.action('compare',{...branch(core,id),profiles,comparison:g.id,count:g.candidates.length,repeats});
  }
  calls.length=0;
  block=true;
  await repeat(chat,a,first,3);
  await started.promise;
  const waiting=await repeat(other,b,second,2);
  const jobs=core.state().jobs;
  assert.deepEqual(jobs.find(j=>j.id===waiting.job)?.queue,{waiting:true,position:1,total:8});
  assert.equal(jobs.filter(j=>j.chat===other).length,1);
  assert.equal(prompts.length,1);
  hold.resolve();
  const groups=await Promise.all([done(chat),done(other)]);
  assert.deepEqual(groups.map(g=>g.status),['done','done']);
  assert.deepEqual([chat,other].map(id=>core.thread(id).chat.leaf),leaves);
  assert.deepEqual(groups.map(g=>g.candidates.length),[16,12]);
  const warm = calls[0][0];
  const order = [warm,...['hot','cold','last'].filter(m=>m!==warm)];
  assert.deepEqual(calls.filter(c=>c[0]==='load').map(c=>c[1]),order.slice(1));
  const expected=order.flatMap(model=>(model==='cold' ? [0.2,0.6] : [model==='hot'?0.1:0.3])
    .flatMap(temp=>Array.from({length:5},()=>[model,temp,model,'ready'])));
  assert.deepEqual(calls.filter(c=>c[0]!=='load'),expected);
  assert.deepEqual(prompts,expected.map(([model],i)=>[i%5<3?'alpha':'beta',model]));
  for (const [id,prompt] of [[chat,'alpha'],[other,'beta']]) {
    const replies=core.thread(id).turns.filter(t=>t.role==='assistant' && t.parent);
    assert.equal(replies.length,id===chat?16:12);
    assert.ok(replies.every(t=>t.content.startsWith(prompt+' ')));
  }
});

test('stopping a waiting chat cancels only its test and never posts its prompt', async t=>{
  const hold=Promise.withResolvers(), started=Promise.withResolvers();
  const {core,chat,start,done,calls,variant}=await router(t,ready,async()=>{
    started.resolve();
    await hold.promise;
  });
  const {chat:other}=await core.action('new',{room:core.thread(chat).chat.room});
  await start();
  await started.promise;
  const profiles=[await variant('cold',0.3),await variant('last',0.4)];
  const {job}=await core.action('compare',{...branch(core,other),profiles,text:'waiting'});
  await core.action('stop',{job});
  assert.equal((await done(other)).status,'stopped');
  assert.equal(core.thread(other).runs.length,0);
  assert.equal(core.state().jobs.find(j=>j.chat===chat).status,'running');
  hold.resolve();
  assert.equal((await done()).status,'done');
  assert.equal(calls.filter(c=>c[0]!=='load').length,5);
});

test('a single reply can wait for the active chat and run on the loaded base before the swap',async t=>{
  const hold=Promise.withResolvers(), started=Promise.withResolvers();
  const {core,chat,start,done,calls,variant}=await router(t,ready,async()=>{
    started.resolve();
    await hold.promise;
  });
  const {chat:other}=await core.action('new',{room:core.thread(chat).chat.room});
  await start();
  await started.promise;
  const {job}=await core.action('generate',{...branch(core,other),profile:await variant('hot',0.9),text:'hello'});
  assert.equal(core.state().jobs.find(j=>j.id===job).queue.waiting,true);
  hold.resolve();
  assert.equal((await done()).status,'done');
  assert.deepEqual(calls.slice(0,3).map(c=>c[1]),[0.2,0.9,0.8]);
  assert.equal(core.state().jobs.find(j=>j.id===job).status,'done');
});

test('stopping the active chat hands the server to the next test and Hard Stop clears both',async t=>{
  let started=Promise.withResolvers(), block=true;
  const {core,chat,start,done,variant,calls}=await router(t,ready,async(_,signal)=>{
    if (block) {
      started.resolve();
      await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    }
  });
  const {chat:other}=await core.action('new',{room:core.thread(chat).chat.room});
  const profiles=[await variant('hot',0.1), await variant('cold',0.6)];
  const queue=()=>core.action('compare',{...branch(core,other),profiles,text:'Second test'});
  const {job}=await start();
  await started.promise;
  await queue();
  block=false;
  await core.action('stop',{job});
  assert.equal((await done()).status,'stopped');
  assert.equal((await done(other)).status,'done');
  assert.deepEqual(calls.filter(c=>c[0]!=='load').map(c=>c[1]),[0.2,0.1,0.6]);

  block=true;
  started=Promise.withResolvers();
  await start();
  await started.promise;
  await queue();
  await core.action('stop');
  assert.equal((await done()).status,'stopped');
  assert.equal((await done(other)).status,'stopped');
  assert.equal(core.state().jobs.some(j=>j.status==='running'),false);
  assert.equal(calls.filter(c=>c[0]!=='load').length,4);
});

test('a busy endpoint leaves a second server free even for the same model names',async t=>{
  const hold=Promise.withResolvers(), started=Promise.withResolvers();
  const {core,chat,start,done,variant}=await router(t,ready,async({messages})=>{
    if (messages.at(-1).content==='A queue') {
      started.resolve();
      await hold.promise;
    }
  });
  const {connection}=await core.action('connect',{
    name:'Another server',url:'http://second.invalid/v1',provider:'llamacpp',
  });
  const {chat:other}=await core.action('new',{room:core.thread(chat).chat.room});
  const profiles=[await variant('hot',0.1),await variant('cold',0.6)].map(p=>({...p,connection}));
  await start();
  await started.promise;
  try {
    await core.action('compare',{...branch(core,other),profiles,text:'Other test'});
    assert.equal((await done(other)).status,'done');
    assert.equal(core.thread(chat).comparison.status,'running');
  } finally {
    hold.resolve();
  }
  assert.equal((await done()).status,'done');
});

test('three models receive matching seeds by run across swaps, single reruns and uneven histories',async t=>{
  const sent=[];
  const {core,chat,done,variant}=await router(t,ready,async body=>{sent.push(body);});
  const profiles=await Promise.all(['last','cold','hot'].map(m=>variant(m,0.4)));
  profiles[0].params.seed=0;
  const first=await core.action('compare',{...branch(core,chat),profiles,text:'Three models'});
  await done();
  assert.deepEqual(sent.map(r=>r.seed),[0,0,0]);
  const repeat=async (which,repeats)=>{
    const group=core.thread(chat).comparison;
    await core.action('compare',{...branch(core,chat),profiles:which,comparison:first.comparison,
      count:group.candidates.length,repeats});
    return done();
  };
  await repeat(profiles,3);
  const seeds=sent.slice(3,6).map(r=>r.seed);
  assert.equal(new Set([0,...seeds]).size,4);
  assert.deepEqual(sent.slice(6,9).map(r=>r.seed),seeds);
  assert.deepEqual(sent.slice(9,12).map(r=>r.seed),seeds);
  await repeat([profiles[0]],2);
  await repeat([profiles[1]],1);
  assert.equal(sent[12].seed,sent[14].seed);
  const group=await repeat(profiles,1);
  assert.deepEqual(group.candidates.slice(-3).map(c=>c.round),[7,7,7]);
  assert.equal(new Set(sent.slice(-3).map(r=>r.seed)).size,1);
  const runs=core.thread(chat).runs;
  for (const c of group.candidates) {
    const {settings}=runs.find(r=>r.id===c.job);
    assert.equal(settings.params.seed,c.seed);
    assert.equal(settings.round,c.round);
  }
  assert.equal(profiles[0].params.seed,0);
  assert.equal(profiles[1].params.seed,undefined);
  await core.action('generate',{...branch(core,chat),profile:profiles[1],text:'Plain chat'});
  for(let n=0;n<100&&core.state().jobs.some(j=>j.status==='running');n++) await sleep(5);
  assert.equal(sent.at(-1).seed,undefined);
});

test('comparisons pass shared seeds across models regardless of sparse supported_parameters',async t=>{
  const sent=[];
  const core=createCore(':memory:',{fetcher:async(url,init)=>{
    if (url.endsWith('/models')) return Response.json({data:[
      {id:'NoSeed',supported_parameters:['temperature']},{id:'WithSeed',supported_parameters:['seed']},
    ]});
    sent.push(JSON.parse(init.body));
    return Response.json({choices:[{message:{content:'OK'}}]});
  }});
  t.after(()=>core.close());
  const {connection}=await core.action('connect',{name:'Test',url:'https://example.invalid/v1',provider:'compatible'});
  const chat=core.state().chats[0].id;
  const profiles=['NoSeed','WithSeed'].map(model=>({connection,model,context:8192,reserve:128,params:{seed:42}}));
  await core.action('compare',{...branch(core,chat),profiles,text:'A test'});
  for(let i=0;i<100 && core.thread(chat).comparison.status==='running';i++) await sleep(5);
  assert.equal(sent[0].seed,42);
  assert.equal(sent[1].seed,42);
  const run=core.thread(chat).runs.find(r=>r.model==='NoSeed');
  assert.equal(run.settings.params.seed,42);
  assert.equal(run.settings.round,1);
});

test('Canvas Pause removes a queued app message before model dispatch even after Resume',async t=>{
  const hold=Promise.withResolvers(), started=Promise.withResolvers();
  const {core,chat,start,done,calls,variant}=await router(t,ready,async()=>{
    started.resolve();
    await hold.promise;
  });
  const room=core.thread(chat).chat.room;
  const {chat:other}=await core.action('new',{room});
  const {app}=await core.action('vaultSaveApp',{room,title:'Scene',html:'<p>Scene</p>'});
  await start();
  await started.promise;
  try {
    const {job}=await core.action('vaultSend',{...branch(core,other),room,appId:app.id,version:app.version,
      profile:await variant('hot',0.9),text:'Open the door'});
    assert.equal(core.state().jobs.find(j=>j.id===job).queue.waiting,true);
    await core.action('appPause',{id:'builtin-canvas',paused:true});
    await core.action('appPause',{id:'builtin-canvas',paused:false});
    assert.equal(core.state().jobs.find(j=>j.id===job).status,'stopped');
  } finally { hold.resolve(); }
  assert.equal((await done()).status,'done');
  assert.ok(!calls.some(call=>call[1]===0.9));
});

test('a separate app task can release the local model for waiting chat without cancelling chat',async t=>{
  const started=Promise.withResolvers();
  const {core,chat,calls,variant}=await router(t,ready,async(body,signal)=>{
    if(body.messages.at(-1).content!=='Name an island') return 'Chat answer';
    started.resolve();
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  });
  const {room}=core.thread(chat).chat;
  const {app}=await core.action('vaultSaveApp',{room,title:'Map',html:'<p>Map</p>'});
  const profile=await variant('hot',0.3);
  const request={room,appId:app.id,version:app.version,id:crypto.randomUUID(),url:'http://router.invalid/v1',
    ...profile,text:'Name an island',limit:64};
  await core.action('vaultTaskRun',request);
  await started.promise;
  const {job}=await core.action('generate',{...branch(core,chat),profile:await variant('cold',0.6),text:'Talk'});
  assert.equal(core.state().jobs.find(j=>j.id===job).queue.waiting,true);
  assert.equal(calls.length,1);
  await core.action('vaultTaskStop',request);
  for(let i=0;i<150 && core.state().jobs.some(j=>j.status==='running');i++) await sleep(10);
  assert.equal(core.state().jobs.find(j=>j.id===job).status,'done');
  assert.deepEqual(calls.map(c=>c[0]),['hot','load','cold']);
  assert.equal(core.thread(chat).runs.length,1);
});

test('a queued app whose version changes cannot dispatch or disturb a running chat',async t=>{
  const started=Promise.withResolvers(),hold=Promise.withResolvers();
  const {core,chat,calls,variant}=await router(t,ready,async()=>{
    started.resolve();
    await hold.promise;
    return 'Chat answer';
  });
  const {room}=core.thread(chat).chat;
  const {app}=await core.action('vaultSaveApp',{room,title:'Map',html:'<p>Map</p>'});
  await core.action('generate',{...branch(core,chat),profile:await variant('hot',0.2),text:'Talk'});
  await started.promise;
  const request={room,appId:app.id,version:app.version,id:crypto.randomUUID(),url:'http://router.invalid/v1',
    ...await variant('cold',0.6),text:'Name an island',limit:64};
  try {
    await core.action('vaultTaskRun',request);
    assert.equal(core.state().rooms.find(r=>r.id===room).vaultApps[0].task.status,'queued');
    await core.action('vaultSaveApp',{room,appId:app.id,title:'Map 2',expectedVersion:app.version,html:'<p>New map</p>'});
  } finally {hold.resolve();}
  for(let i=0;i<150 && core.state().jobs.some(j=>j.status==='running');i++) await sleep(10);
  assert.equal(calls.length,1);
  assert.equal(core.state().jobs.find(j=>j.chat===chat).status,'done');
});

test('a consistency trial waits for the local model and a queued Stop never loads it', {timeout: 8000}, async t => {
  const started = Promise.withResolvers(), hold = Promise.withResolvers();
  const {core, chat, calls, variant} = await router(t, ready, async ({model}, signal) => {
    if (model === 'hot') {
      started.resolve();
      signal.addEventListener('abort', () => hold.resolve(), {once: true});
      await hold.promise;
      return 'Normal answer';
    }
    return JSON.stringify({ control:'note', depth:2, text:'Stay brief.', explanation:'Prefer shorter replies.' });
  });
  const {chat: other} = await core.action('new', {room:core.thread(chat).chat.room});
  const profile = await variant('cold', 0.3);
  const suggest = () => core.action('consistencySuggest', {
    ...branch(core,other), profile, request:'Give briefer answers.',
  });
  await core.action('generate', {...branch(core,chat), profile:await variant('hot',0.2), text:'A regular chat'});
  await started.promise;
  const first = assert.rejects(suggest(), /stopped/);
  const queued = core.state().activeJobs.find(job => job.chat === other);
  assert.equal(queued.status, 'queued');
  assert.equal(queued.kind, 'helper');
  assert.equal((await core.action('stop', {job:queued.id})).stopped, 1);
  await first;
  assert.equal(core.thread(other).consistencyTrial, undefined);
  assert.equal(calls.length, 1);
  const pending = suggest();
  assert.equal(core.state().activeJobs.find(job => job.chat === other).status, 'queued');
  hold.resolve();
  assert.equal((await pending).trial.control, 'note');
  assert.deepEqual(calls.map(c => c.slice(0, c[0] === 'load' ? 2 : 1)), [['hot'], ['load','cold'], ['cold']]);
  assert.equal(core.state().activeJobs.length, 0);
});

test('Hard Stop interrupts a running consistency reply and preserves the previous suggestion', {timeout:8000}, async t => {
  const started = Promise.withResolvers();
  let blocking = false;
  const {core, chat, variant} = await router(t, ready, async (_, signal) => {
    if (!blocking) return JSON.stringify({ control:'note', depth:2, text:'Stay brief.', explanation:'Prefer shorter replies.' });
    started.resolve();
    await new Promise(resolve => signal.addEventListener('abort', resolve, {once:true}));
    return 'Must never be saved';
  });
  const options = {...branch(core, chat), profile:await variant('hot',0.2)};
  const {trial} = await core.action('consistencySuggest', {...options, request:'Prefer short answers.'});
  const before = core.thread(chat).turns;
  blocking = true;
  const attempt = assert.rejects(core.action('consistencyTry', options), /stopped/);
  await started.promise;
  assert.equal(core.state().activeJobs[0].status, 'running');
  await assert.rejects(core.action('consistencyDecide', {...options,decision:'discard'}), /Stop/);
  await assert.rejects(core.action('consistencySuggest', {...options, request:'Be terse.'}), /Stop/);
  assert.equal((await core.action('stop')).stopped, 1);
  await attempt;
  assert.deepEqual(core.thread(chat).consistencyTrial,trial);
  assert.deepEqual(core.thread(chat).turns,before);
  assert.equal(core.state().activeJobs.length, 0);
});
