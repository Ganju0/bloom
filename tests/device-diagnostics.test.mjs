import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable, Writable } from 'node:stream';
import { once } from 'node:events';
import { app } from '../server/index.mjs';
import { deviceReport } from '../server/device-diagnostics.mjs';

const report = {
  version:1, issue:'history', width:390, height:844, engine:'Safari', pixelRatio:3,
  keyboard:'ok', checks:{barHeight:34, bottomGap:0, typingP95:21},
  events:[[0,'visible','diagnostics',0],[200,'input','ovis',32],[300,'switch','themes',0]],
};

function fixture(t, on = true) {
  const directory = mkdtempSync(join(tmpdir(),'bloom-device-check-'));
  const service = app({directory,diagnostics:on && directory,starters:[]});
  t.after(async () => { await service.close(); rmSync(directory,{force:true,recursive:true}); });
  async function request(url, data, header = true) {
    const req = Readable.from(data === undefined ? [] : [Buffer.from(data)]);
    Object.assign(req,{method:data === undefined ? 'GET':'POST',url,headers:header?{'x-bloom':'1'}:{}});
    let status;
    const writes = [];
    const res = new Writable({write(chunk, enc, done){writes.push(chunk.toString());done();}});
    res.setHeader = ()=>{};
    res.writeHead = code=>{status = code;};
    const finish = once(res,'finish');
    await service.handle(req,res);
    await finish;
    return {status, writes, body:writes.join('')};
  }
  return {request,directory};
}
const path = '/api/device-checks';
test('normal LAN startup supplies no diagnostics endpoint or client flag', async t=>{
  const {request}=fixture(t,false);
  assert.doesNotMatch((await request('/')).body,/bloom-diagnostics/);
  for (const body of [undefined,JSON.stringify(report)]) assert.equal((await request(path,body)).status,404);
  assert.equal((await request(path+'?pulse')).status,404);
});
test('opt-in device endpoint bounds the report and strips unknown fields and tool output',async t=>{
  const {request,directory}=fixture(t);
  assert.match((await request('/')).body,/bloom-diagnostics/);
  assert.deepEqual(JSON.parse((await request(path+'?ping')).body),{ok:true});
  assert.equal((await request(path,'{}',false)).status,403);
  assert.equal((await request(path,'x'.repeat(65537))).status,413);
  assert.equal((await request(path,'not JSON')).status,400);
  const payload=JSON.stringify({...report, text:'PRIVATE',checks:{...report.checks,notes:'PRIVATE'}});
  const {id}=JSON.parse((await request(path,payload)).body);
  assert.match(id,/^[a-f0-9-]{36}$/);
  const file=join(directory,'devices',id+'.json');
  const {savedAt,...stored}=JSON.parse(readFileSync(file,'utf8'));
  assert.deepEqual(stored,report);
  assert.ok(Date.parse(savedAt));
  assert.equal(statSync(file).mode & 0o077,0);
  assert.equal((await request(path,payload)).status,400);
  writeFileSync(join(directory,'latest.json'), JSON.stringify({finishedAt:savedAt,
    results:[{check:'live',durationMs:42,details:['PRIVATE'],status:'passed'}],system:'PRIVATE'}));
  const host=JSON.parse((await request(path)).body).host;
  assert.deepEqual(host,{finishedAt:savedAt,results:[{check:'live',durationMs:42,status:'passed'}]});
  assert.equal((await request(path+'/'+id)).status,404);
});
test('rejects arbitrary app names, input, and unbounded time series',()=>{
  for (const override of [{version:2},{issue:'PRIVATE'},{engine:'PRIVATE'},{width:Infinity},
    {checks:{typingP95:'PRIVATE'}},{events:[[0,'input','PRIVATE',0]]},{events:[[0,'PRIVATE','chat',0]]},
    {events:[[0,'input','chat','PRIVATE']]},{events:[[60001,'input','chat',1]]},
    {events:Array(1025).fill(report.events[0])}]) {
    assert.throws(()=>deviceReport({...report,...override}),/Invalid diagnostic report/);
  }
});
test('delivery probe writes three individual messages',async t=>{
  const {request}=fixture(t);
  const {writes}=await request(path+'?pulse');
  assert.deepEqual(writes,['data: 1\n\n','data: 2\n\n','data: 3\n\n']);
});

test('automatic reports isolate devices and keep the newest revision after retries', async t=>{
  const {request,directory}=fixture(t);
  const key='ab'.repeat(16);
  const submit=(key,revision,issue='typing')=>request(path,JSON.stringify({...report,issue,autosave:{key,revision}}));
  for (const invalid of [['../private',1],[key,-1],[key,2.5],[key,Infinity]]) {
    assert.equal((await submit(...invalid)).status,400);
  }
  const id = async (...args)=>JSON.parse((await submit(...args)).body).id;
  const first = await id(key,1);
  assert.match(first,/^[a-f0-9]{64}$/);
  const second = await id('cd'.repeat(16),1);
  assert.match(second,/^[a-f0-9]{64}$/);
  assert.notEqual(second,first);
  assert.equal(await id(key,2,'layout'),first);
  assert.equal(await id(key,2),first);
  assert.equal(await id(key,1),first);
  const file=join(directory,'devices',first+'.json');
  const stored=readFileSync(file,'utf8');
  assert.ok(!stored.includes(key));
  assert.equal(JSON.parse(stored).issue,'layout');
  assert.equal(statSync(file).mode & 0o077,0);
});
