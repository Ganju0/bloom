import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { sharedControls, installedControls } from '../server/app-authoring.mjs';
import { canvasBridge } from '../server/canvas.mjs';

test('the shared app guide distinguishes player moves from separate app chat', () => {
  assert.match(sharedControls, /bloom\.interact.*current chat/);
  assert.match(installedControls, /bloom\.propose\(text\).*app chat/);
  assert.match(canvasBridge(null,null,null), /window\.bloom\.interact=/);
  assert.doesNotMatch(canvasBridge(null,null), /window\.bloom\.interact=/);
});

test('a mounted frame accepts its own first opaque port and only short text', () => {
  const {code} = transformSync(readFileSync(new URL('../src/gesture.ts',import.meta.url),'utf8'),
    {loader:'ts', format:'iife', globalName:'gesture'});
  const host = new EventTarget();
  const {bindGesture} = new Function('window',code+';return gesture')(host);
  const frame = {isConnected:true, contentWindow:{}};
  const received = [];
  const stop = bindGesture(frame, text => received.push(text));
  const connect = (source, origin) => {
    const port = {closed:false,close(){this.closed=true}};
    host.dispatchEvent(Object.assign(new Event('message'),
      {source,origin,ports:[port],data:{type:'bloom:gesture'}}));
    return port;
  };
  assert.equal(connect({}, 'null').onmessage, undefined);
  assert.equal(connect(frame.contentWindow, 'https://other.test').onmessage, undefined);
  const active = connect(frame.contentWindow, 'null');
  assert.equal(connect(frame.contentWindow, 'null').onmessage, undefined);
  for (const data of [null, {}, ' ', 'x'.repeat(241), '  e4  ']) active.onmessage({data});
  frame.isConnected=false;
  active.onmessage({data:'detached'});
  frame.isConnected=true;
  stop();
  assert.equal(active.closed,true);
  active.onmessage({data:'unmounted'});
  assert.deepEqual(received,['e4']);
});
