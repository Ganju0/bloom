import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {app} from '../server/index.mjs';

test('simultaneous device polls share a hardware probe and a later poll retries after failure', async t => {
  const directory = mkdtempSync(join(tmpdir(),'bloom-system-'));
  let probes = 0;
  const service = app({directory, readSystem:async () => {
    probes++;
    if (probes === 2) throw Error('Probe unavailable');
    return {sample:probes};
  }});
  t.after(async () => {
    await service.close();
    rmSync(directory,{recursive:true,force:true});
  });
  async function read() {
    let response;
    await service.handle({url:'/api/system',method:'GET',headers:{}},{
      setHeader(){}, writeHead(){}, end(text){response=JSON.parse(text);},
    });
    return response;
  }
  assert.deepEqual(await Promise.all([read(), read()]), [{sample:1},{sample:1}]);
  assert.equal(probes, 1);
  const errors = await Promise.all([read(), read()]);
  assert.equal(probes, 2);
  assert.ok(errors.every(result => result.error));
  assert.deepEqual(await read(), {sample:3});
});
