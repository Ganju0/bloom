import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { app } from '../server/index.mjs';
import { execFileSync } from 'node:child_process';
import { starterProfiles } from '../server/starters.mjs';
import { ownerAccess } from '../server/owner-access.mjs';

const local = '127.0.0.1';
const phone = '100.75.23.92';
const laptop = '192.168.50.8';
const origin = 'https://bloom.home:3004';
const login = { username:'owner', password:'lavender in the garden' };

function fixture(t, starters) {
  const directory = mkdtempSync(join(tmpdir(),'bloom-owner-'));
  const fetcher = async () => Response.json({data:[{id:'model-1'}]});
  let service = app({directory, requireOwner:true, fetcher, starters});
  t.after(async () => {
    await service.close();
    rmSync(directory,{recursive:true,force:true});
  });
  return {
    directory,
    get core() { return service.core; },
    async restart() {
      await service.close();
      service = app({directory,requireOwner:false,fetcher});
    },
    async send({path='/api/owner', ip=phone, cookie='', data, headers={}} = {}) {
      const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
      req.method = data ? 'POST' : 'GET';
      req.url = path;
      req.socket = { remoteAddress:ip, encrypted:true, localPort:3004 };
      req.headers = {host:'bloom.home:3004', cookie, origin, 'x-bloom':'1', ...headers};
      const out = new Headers();
      let status, body;
      const res = Object.assign(new EventEmitter(), {
        setHeader:(key,value) => out.set(key,value),
        writeHead(code,fields) {
          status = code;
          for (const [k,v] of Object.entries(fields || {})) out.set(k,v);
        },
        end(value) { body=out.get('content-type')?.startsWith('image/') ? value : String(value ?? ''); this.emit('close'); },
        destroy() { this.destroyed = true; this.emit('close'); },
      });
      await service.handle(req,res);
      return {status, body, cookie:out.get('set-cookie')?.split(';')[0], headers:out, json:() => JSON.parse(body)};
    },
  };
}

test('owner setup is atomic, keyless and persistent even when a later start requests development mode',async t=>{
  const {send,restart}=fixture(t);
  assert.match((await send({path:'/'})).body,/name="bloom-access" content="setup"/);
  const data = {action:'create',...login};
  assert.equal((await send({data:{...data,password:'1234567'}})).status,400);
  assert.equal((await send({data,headers:{origin:'https://outside.invalid'}})).status,403);
  const results = await Promise.all([send({data}),send({data:{...data,username:'other'},ip:laptop})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const chosen=results.find(r=>r.status===200);
  const username=chosen===results[0] ? login.username : 'other';
  assert.ok(chosen.cookie.startsWith('__Host-bloom-'));
  assert.match(chosen.headers.get('set-cookie'),/Secure; HttpOnly; SameSite=Strict/);
  assert.equal(results.find(r=>r!==chosen).cookie,undefined);
  assert.ok(!chosen.body.includes(login.password));
  await restart();
  assert.match((await send({path:'/'})).body,/name="bloom-access" content="login"/);
  assert.equal((await send({data})).status,409);
  const identity=await send({cookie:chosen.cookie});
  assert.equal(identity.json().username,username);
  assert.doesNotMatch(identity.body,/token|password|verifier|salt/i);
  const auth={action:'login',username,password:login.password};
  assert.equal((await send({data:{...auth,password:'wrong'}})).status,401);
  const next=await send({data:auth,ip:laptop});
  assert.equal(next.status,200);
  assert.notEqual(next.cookie,chosen.cookie);
  const history=(await send({cookie:next.cookie,ip:laptop})).json().history;
  assert.deepEqual(history.map(row=>row.result),['Signed in','Failed','Created account']);
});

test('private content, local browser, live events and host actions require a session before and after setup',async t=>{
  const {send}=fixture(t);
  const privatePaths=['/api/state','/api/events','/api/plan-comments','/api/file-raw?name=private',
    '/api/owner','/api/agents/sync','/api/media/room/sakura/image','/canvas?id=x','/vault-app?id=x',
    '/vault-app-asset/demo/file.js','/pi-canvas?id=x','/web-app/app/1/script.js','/api/llamaswap/events'];
  for (const stage of [0,1]) {
    if (stage) await send({data:{action:'create',...login}});
    for (const path of privatePaths) assert.equal((await send({ip:local,path})).status,401,path);
    assert.equal((await send({path:'/api/agents/start',data:{}})).status,401);
  }
});

test('IP settings accept a Tailscale-only list, revoke excluded sessions and retain authenticated local backup',async t=>{
  const {send,restart}=fixture(t);
  const {cookie}=await send({data:{action:'create',...login}});
  const other=await send({ip:laptop,data:{action:'login',...login}});
  const policy={action:'ips',password:login.password,revision:0};
  for (const addresses of [[],[laptop],[phone,'203.0.113.9'],[phone,'192.168.2.256']]) {
    assert.equal((await send({cookie,data:{...policy,addresses}})).status,400);
  }
  const saved=await send({cookie,data:{...policy,addresses:[phone]}});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.json().addresses,[phone]);
  assert.equal(saved.json().sessions.length,1);
  assert.equal((await send({cookie,data:{...policy,addresses:null}})).status,409);
  await restart();
  assert.equal((await send({cookie:other.cookie,ip:phone})).status,401);
  assert.equal((await send({ip:laptop,data:{action:'login',...login},headers:{'x-forwarded-for':phone}})).status,403);
  assert.match((await send({ip:laptop,path:'/'})).body,/content="blocked"/);
  assert.equal((await send({cookie})).status,200);
  assert.equal((await send({ip:local})).status,401);
  const backup=await send({ip:local,data:{action:'login',...login}});
  assert.equal(backup.status,200);
  assert.equal((await send({ip:local,cookie:backup.cookie,data:{...policy,revision:1,addresses:[phone,laptop]}})).status,200);
  assert.equal((await send({ip:laptop,data:{action:'login',...login}})).status,200);
});

test('sessions and their scoped frame paths expire together',async t=>{
  let time=100;
  const access=ownerAccess(':memory:',true,()=>time);
  t.after(()=>access.close());
  let cookie;
  async function run(path,data) {
    const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
    Object.assign(req,{socket:{localPort:3004,remoteAddress:phone},method:data ? 'POST':'GET',
      headers:{cookie,host:'bloom.home:3004',origin,'x-bloom':'1'}});
    const res = Object.assign(new EventEmitter(), {
      setHeader(_,value){ cookie=value.split(';')[0]; },
      destroy(){ this.emit('close'); },
    });
    let status=200;
    const gate = await access.check(req,res,{pathname:path},(_,code)=>{status=code??200;});
    return {status,gate};
  }
  await run('/api/owner',{...login,action:'create'});
  const {gate}=await run('/canvas');
  const asset=gate.assetPrefix('/web-app/garden/1/');
  assert.equal((await run(asset+'app.js')).gate.path,'/web-app/garden/1/app.js');
  assert.equal((await run(asset+'index.html')).status,401);
  assert.throws(()=>gate.assetPrefix('/api/agents/'));
  time+=31*86400000;
  assert.equal((await run('/api/state')).status,401);
  assert.equal((await run(asset+'app.js')).status,401);
});

test('username supplies the built-in persona, preserves saved defaults and reaches the real prompt builder',async t=>{
  const f=fixture(t);
  const starters=f.core.state().chats;
  const room=starters[0].room;
  const old=await f.core.action('importChat',{room,persona:'You',messages:[{role:'user',content:'Past conversation'}]});
  const saved=await f.core.action('persona',{name:'Robin',description:'Pilot'});
  await f.core.action('defaultPersona',{id:saved.id});
  const custom=await f.core.action('new',{room});
  const created=await f.send({data:{action:'create',...login}});
  assert.equal(created.status,200);
  for (const {id} of starters) assert.equal(f.core.thread(id).chat.persona,login.username);
  assert.equal(f.core.thread(old.chat).chat.persona,'You');
  assert.equal(f.core.thread(custom.chat).chat.persona,'Robin');
  assert.equal(f.core.state().basePersona,login.username);
  await f.restart();
  const {chat}=await f.core.action('new',{room});
  const {leaf,contextId,persona}=f.core.thread(chat).chat;
  assert.equal(persona,'Robin');
  await f.core.action('usePersona',{chat,leaf,contextId,id:null});
  assert.equal(f.core.thread(chat).chat.persona,login.username);
  await f.core.action('defaultPersona',{id:null});
  const fresh=await f.core.action('new',{room});
  assert.equal(f.core.thread(fresh.chat).chat.persona,login.username);
  const group=await f.core.action('groupCreate',{name:'Crew',members:starters.map(c=>c.room)});
  assert.equal(f.core.thread(group.chat).chat.persona,login.username);
  const {connection,model}=await f.core.action('connect',{name:'Local',url:'http://example.invalid'});
  const profile={connection,model,context:32000,reserve:1024,params:{},post:'Hello {{user}}.'};
  const report=await f.core.action('inspect',{chat:fresh.chat,leaf:f.core.thread(fresh.chat).chat.leaf,profile,text:'Hi'});
  assert.match(JSON.stringify(report.messages),/Hello owner\./);
  assert.doesNotMatch(JSON.stringify(report),/lavender in the garden/);
});

test('terminal password recovery ends every old session and keeps the same owner and persona',async t=>{
  const {directory,send} = fixture(t);
  const first = await send({data:{action:'create',...login}});
  const second = await send({data:{action:'login',...login},ip:laptop});
  const password = 'river-58';
  assert.throws(()=>execFileSync('./start.sh',['--reset-password'],{
    env:{...process.env,BLOOM_B_DATA:directory},input:'river-5\nriver-5\n',stdio:'pipe'
  }), /at least 8 characters/);
  assert.equal((await send({cookie:first.cookie})).status,200);
  const output=execFileSync('./start.sh',['--reset-password'],{
    env:{...process.env,BLOOM_B_DATA:directory}, input:[password,password,''].join('\n'),encoding:'utf8'
  });
  assert.match(output,/Password updated/);
  assert.ok(!output.includes(password));
  for (const {cookie} of [first,second]) assert.equal((await send({cookie})).status,401);
  assert.equal((await send({data:{action:'create',...login}})).status,409);
  assert.equal((await send({data:{action:'login',...login}})).status,401);
  const signed = await send({data:{action:'login',username:login.username,password}});
  assert.equal(signed.status,200);
  assert.equal((await send({cookie:signed.cookie,path:'/api/state'})).json().basePersona,login.username);
});

test('login only serves the shipped blossom icon and scene even with a customized starter', async t=>{
  const stock=starterProfiles().find(profile=>profile.source==='sakura');
  const {send,core}=fixture(t,[{...stock,live:'<title>Personal scene</title>',portrait:Buffer.from('private').toString('base64')}]);
  const room=core.state().rooms[0].id;
  assert.equal(core.wallpaper(room),'<title>Personal scene</title>');
  const scene=await send({path:'/sakura.html'});
  assert.equal(scene.status,200);
  assert.equal(scene.body,stock.live);
  assert.match(scene.headers.get('content-security-policy'),/sandbox allow-scripts; default-src 'none'/);
  const icon=await send({path:'/sakura.jpg'});
  assert.equal(icon.status,200);
  assert.equal(icon.headers.get('content-type'),'image/jpeg');
  assert.deepEqual(icon.body,Buffer.from(stock.portrait,'base64'));
  for (const path of ['/api/art?id='+room, '/api/wallpaper?id='+room,'/starters.json','/server/starters.json'])
    assert.equal((await send({path})).status,401);
});
