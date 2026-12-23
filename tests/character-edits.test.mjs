import test from 'node:test';
import assert from 'node:assert/strict';
import {call,tools,reply,results,fixture} from './app-fixture.mjs';
import {promptTools} from '../server/prompt.mjs';
import {cardFields} from '../server/app-tools.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const upload=(f,room=f.room)=>f.core().uploadMedia(room,'face.png',png,'image/png').id;
const allow=(f,mode='images')=>f.act('characterAccess',{room:f.room,expected:f.profileRoom().characterGrant?.revision??null,mode});
async function propose(f,args) {
  f.script(body=>results(body).length?reply:tools(call('character_propose',args,'a')));
  await f.send();
  await f.done();
  return f.thread().characterEdits.at(-1);
}
const decide=(f,d,verb)=>f.act(verb+'CharacterEdit',{chat:f.chat,id:d.id});

test('Full card and artwork are opt-in, reviewable, atomic and reversible across restarts',async t=>{
  const f=await fixture(t);
  const {room,chat,core,act,requests,profileRoom}=f;
  const original=core().exportCard(room);
  const oldPortrait=core().art(room);
  const portrait=upload(f);
  const mobile=upload(f);
  const foreign=upload(f,f.other);
  assert.ok(!(await act('inspect',f.prompt())).characterEnabled);
  await allow(f);
  const report=await act('inspect',f.prompt());
  assert.ok(report.characterEnabled);
  assert.ok(!(await act('inspect',{...f.prompt(),profile:{...f.profile,model:'basic'}})).characterEnabled);
  const fields={
    name:'River',nickname:'R',description:'New description',personality:'Curious',scenario:'In town',
    tags:['music'],first_mes:'Hi',alternate_greetings:['Hello'],group_only_greetings:['Hi all'],
    mes_example:'Example',system_prompt:'Write concisely',post_history_instructions:'Be kind',
    character_book:{entries:[{keys:['sea'],content:'Ships'}]},creator:'Owner',character_version:'4',
    creator_notes:'Notes',creator_notes_multilingual:{fr:'Oui'},source:['book'],creation_date:1,modification_date:2,
    assets:[{type:'icon',uri:'embeded://icon',name:'face',ext:'png'}],extensions:{myTool:true},
  };
  assert.deepEqual(Object.keys(fields).sort(),Object.keys(cardFields).sort());
  f.script(body=>{
    const r=results(body);
    if(!r.length) return tools(call('character_read',{field:'name'},'read'),call('character_images',{},'list'));
    if(r.length===2) {
      assert.equal(JSON.parse(r[0].text),profileRoom().card.name);
      assert.ok(!JSON.stringify(r).includes(foreign));
      assert.ok(!JSON.stringify(r).includes('.png'));
      const draft=call('character_propose',{version:3,fields,images:{portrait,mobile,desktop:portrait}},'draft');
      return tools(draft,draft);
    }
    return reply;
  });
  await f.send();await f.done();
  assert.equal(requests.length,3);
  assert.equal(report.toolTokens,Math.ceil(JSON.stringify(requests[0].tools).length/3));
  assert.deepEqual(results(requests.at(-1)).slice(-2),Array(2).fill({staged:true,requiresApproval:true}));
  assert.equal(core().exportCard(room),original);
  assert.equal(core().background(room,'mobile'),undefined);
  await f.restart();
  const [draft]=f.thread().characterEdits;
  assert.equal(f.thread().recentActions[0].status,'pending');
  const detail=await decide(f,draft,'review');
  assert.equal(detail.changes.find(x=>x.field==='name').after,'River');
  assert.equal(detail.images.mobile,mobile);
  await assert.rejects(act('approveCharacterEdit',{chat:(await act('new',{room})).chat,id:draft.id}),/unavailable/);
  await decide(f,draft,'approve');
  assert.equal(f.thread().recentActions[0].status,'applied');
  await assert.rejects(decide(f,draft,'approve'),/reviewed/);
  assert.equal(profileRoom().card.name,'River');
  assert.deepEqual(Buffer.from(core().art(room)),png);
  for(const view of ['desktop','mobile']) assert.deepEqual(Buffer.from(core().background(room,view).bytes),png);
  assert.equal(core().versions(room).length,1);
  await f.restart();
  await decide(f,draft,'undo');
  assert.equal(f.thread().recentActions[0].status,'undone');
  assert.deepEqual(JSON.parse(core().exportCard(room)),JSON.parse(original));
  assert.deepEqual(core().art(room),oldPortrait);
  assert.equal(core().background(room,'desktop'),undefined);
  assert.equal(core().background(room,'mobile'),undefined);
  assert.equal(f.thread(chat).characterEdits[0].status,'undone');
  await act('restoreCard',{room,version:core().versions(room)[0].id});
  assert.equal(profileRoom().card.name,'River');
  assert.ok(core().background(room,'desktop'));
});

test('Character scope, unsafe artwork, access changes, stale approval and stale undo',async t=>{
  const f=await fixture(t);
  const {room,act,core,profileRoom}=f;
  const foreign=upload(f,f.other);
  await allow(f,'card');
  assert.equal(await propose(f,{images:{mobile:foreign}}),undefined);
  assert.ok(!f.requests[0].tools.some(t=>t.function.name==='character_images'));
  await allow(f);
  for(const args of [{fields:{access:'all'}},{room:f.other,fields:{name:'test'}},{images:{portrait:foreign}},
    {images:{desktop:'https://test.invalid'}},{fields:{character_book:{entries:[{}]}}}]) {
    assert.equal(await propose(f,args),undefined);
  }
  await act('mediaShare',{id:foreign,shared:true});
  const d=await propose(f,{images:{portrait:foreign}});
  await act('mediaShare',{id:foreign,shared:false});
  await assert.rejects(decide(f,d,'approve'),/Gallery/);
  await decide(f,d,'reject');
  assert.equal(f.thread().recentActions[0].status,'rejected');
  const patch={fields:{name:'New'}};
  const next=await propose(f,patch);
  await allow(f,'off');
  await assert.rejects(decide(f,next,'approve'),/unavailable/);
  assert.equal(f.thread().recentActions[0].status,'discarded');
  await allow(f);
  const stale=await propose(f,patch);
  const expectedRevision=profileRoom().editRevision;
  await act('wallpaper',{room,view:'mobile',image:'data:image/png;base64,'+png.toString('base64')});
  await assert.rejects(decide(f,stale,'approve'),/changed/);
  assert.equal(f.thread().recentActions[0].status,'stale');
  await assert.rejects(act('saveCard',{room,fields:{name:'Overwrite'},version:3,expectedRevision}),/changed/);
  const ok=await propose(f,patch);
  await decide(f,ok,'approve');
  await act('saveCard',{room,fields:{name:'Manual'},version:3,images:{mobile:'reset'}});
  await assert.rejects(decide(f,ok,'undo'),/changed/);
  assert.equal(profileRoom().card.name,'Manual');
  assert.equal(core().background(room,'mobile'),undefined);
  assert.equal(core().versions(room).length,2);
});

test('Studio generation remains available without bypassing character review',()=>{
  const {tools}=promptTools(null,{enabled:true},null,null,{enabled:true,images:true});
  assert.ok(!tools.some(t=>t.function.name==='comfy_set_wallpaper'));
  assert.ok(!('setWallpaper' in tools.find(t=>t.function.name==='comfy_generate').function.parameters.properties));
});

test('New character artwork saves together and bad images roll back creation',async t=>{
  const f=await fixture(t);
  const image='data:image/png;base64,'+png.toString('base64');
  const card={fields:{name:'Eve'},version:2,images:{mobile:image,portrait:image}};
  const {room}=await f.act('saveCard',card);
  assert.ok(f.core().art(room));
  assert.ok(f.core().background(room,'mobile'));
  assert.equal(f.core().versions(room).length,0);
  await assert.rejects(f.act('saveCard',{...card,images:{portrait:'data:image/png;base64,AAAA'}}));
  assert.equal(f.core().state().rooms.filter(r=>r.card.name==='Eve').length,1);
});

test('An image attached to this request can be proposed without opening other chat pictures',async t=>{
  const f=await fixture(t);
  await allow(f);
  const args={images:{portrait:'attachment',mobile:'attachment'}};
  f.script(body=>results(body).length?reply:tools(call('character_propose',args)));
  await f.send({image:'data:image/png;base64,'+png.toString('base64')});
  await f.done();
  const [draft]=f.thread().characterEdits;
  const detail=await decide(f,draft,'review');
  assert.deepEqual(Buffer.from(f.core().picture(detail.attachment).bytes),png);
  await decide(f,draft,'approve');
  assert.deepEqual(Buffer.from(f.core().art(f.room)),png);
  await f.send();
  await f.done();
  assert.match(results(f.requests.at(-1))[0].error,/No image attached/);
  assert.equal(f.thread().characterEdits.length,1);
});

test('Stop removes an unfinished proposal and regranting cannot authorize a pending call',async t=>{
  const f=await fixture(t);
  await allow(f);
  const started=Promise.withResolvers();
  const draft=tools(call('character_propose',{fields:{name:'Never applied'}}));
  f.script((body,signal)=>{
    if(!results(body).length) return draft;
    return new Promise((resolve,reject)=>{
      started.resolve();
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
  });
  const {job}=await f.send();
  await started.promise;
  assert.deepEqual(f.thread().characterEdits,[]);
  await f.act('stop',{job});
  assert.deepEqual(f.thread().characterEdits,[]);
  f.script(async body=>{
    if(results(body).length) return reply;
    await allow(f,'off');
    await allow(f);
    return draft;
  });
  await f.send();await f.done();
  assert.match(results(f.requests.at(-1))[0].error,/unavailable/);
  assert.deepEqual(f.thread().characterEdits,[]);
});

test('Character grants stay out of bulk model comparisons',async t=>{
  const f=await fixture(t);
  await allow(f);
  await f.act('compare',{...f.prompt(),profiles:[f.profile,{...f.profile,model:'two'}]});
  for(let i=0;i<200 && f.thread().comparison.status==='running';i++) await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(f.requests.length,2);
  assert.ok(f.requests.every(r=>!r.tools));
});

test('Only a visible proposal under 24 hours old can be applied',async t=>{
  const f=await fixture(t);
  await allow(f);
  const draft=await propose(f,{fields:{nickname:'New nickname'}});
  f.script(()=>reply);
  await f.send({mode:'regen',turn:draft.turn});await f.done();
  await assert.rejects(decide(f,draft,'approve'),/branch/);
  await f.act('select',{chat:f.chat,turn:draft.turn});
  assert.ok((await decide(f,draft,'review')).changes.length);
  const tomorrow=Date.now()+86401000;
  t.mock.method(Date,'now',()=>tomorrow);
  await assert.rejects(decide(f,draft,'approve'),/changed/);
  assert.ok(f.thread().characterEdits[0].stale);
  await decide(f,draft,'reject');
});

test('History compares a single room version without sending, writing or leaking artwork', async t => {
  const f = await fixture(t);
  const {room, act, other} = f;
  const before = f.profileRoom().card;
  await act('saveCard', {room, version:3, fields:{
    description:'New description', extensions:{value:'<b>only text</b>'},
  }, images:{mobile:upload(f)}});
  const [{id:version}] = f.core().versions(room);
  const current = f.profileRoom();
  const review = await act('compareCard', {room, version});
  assert.equal(review.revision, current.editRevision);
  assert.deepEqual(review.fields.find(c=>c.key==='description' && !c.envelope),
    {key:'description', envelope:false, before:'New description', after:before.description});
  assert.deepEqual(review.fields.find(c=>c.key==='extensions').before, {value:'<b>only text</b>'});
  assert.deepEqual(review.artwork.map(row=>({...row})), [{slot:'mobile', preview:'none', effect:'Reset'}]);
  assert.equal(f.core().versions(room).length, 1);
  assert.deepEqual(f.profileRoom(), current);
  assert.equal(f.requests.length, 0);
  await assert.rejects(act('compareCard', {room:other, version}), /unavailable/);
  await assert.rejects(act('compareCard', {room, version:0}), /unavailable/);
  await f.restart();
  assert.deepEqual(await act('compareCard', {room, version}), review);
  await act('saveCard', {room, fields:{nickname:'Changed'}, version:3});
  await assert.rejects(act('restoreCard', {room, version, expectedRevision:review.revision}), /changed/);
  const latest = await act('compareCard', {room, version});
  await act('restoreCard', {room, version, expectedRevision:latest.revision});
  assert.deepEqual(f.profileRoom().card, before);
  const same = await act('compareCard', {room, version});
  assert.deepEqual(same.fields, []);
  assert.deepEqual(same.artwork.map(row=>({...row})), [{slot:'mobile', preview:'none', effect:'Unchanged'}]);
  const last = f.core().versions(room)[0].id;
  const reverse = await act('compareCard', {room, version:last});
  assert.deepEqual(reverse.artwork.map(row=>({...row})), [{slot:'mobile', preview:'image', effect:'Restore saved image'}]);
});

test('/api/version-art serves historical room artwork with safe headers and enforces room isolation', async t => {
  const { app } = await import('../server/index.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const TINY_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
    'base64',
  );
  const dir = mkdtempSync(join(tmpdir(), 'bloom-version-art-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const service = app({ directory: dir, fetcher: async () => new Response('ok') });
  t.after(() => service.close());

  const { core } = service;
  const rooms = core.state().rooms;
  const room = rooms[0].id;
  const other = rooms[1].id;

  const asset = core.uploadMedia(room, 'old-portrait.png', TINY_PNG, 'image/png');
  await core.action('saveCard', { room, version: 3, fields: { nickname: 'v1' }, images: { portrait: asset.id, mobile: asset.id } });
  await core.action('saveCard', { room, version: 3, fields: { nickname: 'v2' }, images: { portrait: 'reset', mobile: 'reset' } });

  // Most recent version in history holds the snapshot taken before v2 (which had the uploaded portrait + mobile wallpaper).
  const [savedVer] = core.versions(room);
  const diff = await core.action('compareCard', { room, version: savedVer.id });
  assert.deepEqual(
    diff.artwork.map(r => ({ slot: r.slot, preview: r.preview, effect: r.effect })).sort((a, b) => a.slot.localeCompare(b.slot)),
    [
      { slot: 'mobile', preview: 'image', effect: 'Restore saved image' },
      { slot: 'portrait', preview: 'image', effect: 'Restore saved image' },
    ],
  );

  async function callGet(url) {
    const res = {
      status: 200,
      headers: {},
      body: null,
      setHeader(k, v) { this.headers[k] = v; },
      writeHead(st, h) { this.status = st; Object.assign(this.headers, h); },
      end(b) { this.body = b; },
    };
    await service.handle({ method: 'GET', url, headers: { host: '127.0.0.1:3003' } }, res);
    return res;
  }

  // Portrait (NULL mime in version_art -> magic-byte sniffed to image/png)
  const pRes = await callGet(`/api/version-art?room=${encodeURIComponent(room)}&version=${savedVer.id}&slot=portrait`);
  assert.equal(pRes.status, 200);
  assert.equal(pRes.headers['Content-Type'], 'image/png');
  assert.equal(pRes.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(pRes.headers['Content-Security-Policy'], "default-src 'none'; sandbox");
  assert.deepEqual(Buffer.from(pRes.body), TINY_PNG);

  // Mobile wallpaper
  const mRes = await callGet(`/api/version-art?room=${encodeURIComponent(room)}&version=${savedVer.id}&slot=mobile`);
  assert.equal(mRes.status, 200);
  assert.equal(mRes.headers['Content-Type'], 'image/png');

  // Cross-room isolation: other room cannot read room's version artwork
  const cross = await callGet(`/api/version-art?room=${encodeURIComponent(other)}&version=${savedVer.id}&slot=portrait`);
  assert.equal(cross.status, 404);

  // Invalid slot or missing version -> 404
  const badSlot = await callGet(`/api/version-art?room=${encodeURIComponent(room)}&version=${savedVer.id}&slot=evil`);
  assert.equal(badSlot.status, 404);
  const badVer = await callGet(`/api/version-art?room=${encodeURIComponent(room)}&version=999999&slot=portrait`);
  assert.equal(badVer.status, 404);
});
