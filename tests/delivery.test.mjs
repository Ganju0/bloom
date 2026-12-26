import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { app } from '../server/index.mjs';
import { publicBundles } from '../server/delivery.mjs';

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'bloom-transfer-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}

function response() {
  return {
    headers:{},
    setHeader(key,value){this.headers[key]=value;},
    writeHead(status,headers){this.status=status;Object.assign(this.headers,headers);},
    end(body){this.body=body;return this;},
  };
}

test('bundle revalidation supports both encodings and notices a same-size rebuild', async t=>{
  const root=fixture(t);
  writeFileSync(join(root,'bloom.js'),'old');
  const bundle=publicBundles(pathToFileURL(root+sep));
  const read=(accept,tag='')=>bundle('bloom.js',{headers:{
    'accept-encoding':accept,'if-none-match':tag,
  }},response(),{'Content-Type':'text/javascript'});
  const [first,raw]=await Promise.all([read('br, GZip'),read('gzip;q=0, *')]);
  assert.equal(gunzipSync(first.body).toString(),'old');
  assert.equal(raw.body.toString(),'old');
  assert.equal(first.headers.ETag,raw.headers.ETag);
  assert.equal(first.headers.Vary,'Accept-Encoding');
  assert.equal(raw.headers['Cache-Control'],'no-cache');
  const cached=await read('gzip','"other", '+first.headers.ETag);
  assert.equal(cached.status,304);
  assert.equal(cached.body,undefined);
  writeFileSync(join(root,'next'),'new');
  renameSync(join(root,'next'),join(root,'bloom.js'));
  const updated=await read('gzip',first.headers.ETag);
  assert.equal(updated.status,200);
  assert.notEqual(updated.headers.ETag,first.headers.ETag);
  assert.equal(gunzipSync(updated.body).toString(),'new');
  await assert.rejects(bundle('index.html',{},response(),{}),/Unknown bundle/);
});

test('library and chat pages transfer losslessly without caching user data', async t=>{
  const root=fixture(t);
  const service=app({directory:root});
  try {
    const room=service.core.state().rooms[0].id;
    const {chat}=await service.core.action('importChat',{room,messages:Array.from({length:160},(_,i)=>({
      role:i%2?'assistant':'user',content:'🌸 data '+i+' free text'.repeat(40),
    }))});
    const request=async (url,encoding)=>{
      const output=response();
      await service.handle({method:'GET',url,headers:{'accept-encoding':encoding}},output);
      assert.equal(output.status,200);
      assert.equal(output.headers['Cache-Control'],'no-store');
      assert.equal(output.headers.ETag,undefined);
      return output;
    };
    const before=service.core.thread(chat).turns.at(-1).id;
    for(const url of ['/api/state','/api/thread?id='+chat+'&compact=1','/api/turn-bodies?chat='+chat+'&before='+before]) {
      const plain=await request(url,'identity');
      const compressed=await request(url,'gzip, br');
      assert.equal(compressed.headers['Content-Encoding'],'gzip');
      assert.ok(compressed.body.length<Buffer.byteLength(plain.body));
      assert.deepEqual(JSON.parse(gunzipSync(compressed.body)),JSON.parse(plain.body));
    }
    const small=await request('/api/turn-bodies?chat='+chat+'&before='+before+'&limit=1','gzip');
    assert.equal(small.headers['Content-Encoding'],undefined);
  } finally {await service.close();}
});
