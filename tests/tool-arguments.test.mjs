import test from 'node:test';
import assert from 'node:assert/strict';
import { call, fixture, reply, results, tools } from './app-fixture.mjs';
import { decodeArguments, argumentHint } from '../server/tool-arguments.mjs';
import { extractCanvasHtml } from '../server/canvas.mjs';

test('tool argument hints disclose only offered schema fields and stay bounded', () => {
  for (const raw of ['not JSON','null','1','true','[]','"private value"']) {
    const { args, parseError } = decodeArguments(raw);
    assert.deepEqual(args, {});
    assert.match(parseError, /JSON object/);
    assert.doesNotMatch(parseError, /private value/);
    assert.equal(argumentHint(undefined, args, parseError), undefined);
  }
  const properties = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['item'+i, { type: 'string' }]));
  const definition = { function: { parameters: { properties, required: ['item39'], additionalProperties: false } } };
  const hint = argumentHint(definition, { secret: 'private' }, '');
  assert.match(hint, /item39 \(string\) required/);
  assert.doesNotMatch(hint, /secret|private/);
  assert.ok(hint.length <= 420);
  assert.equal(argumentHint(definition, { item39: 'valid' }, ''), undefined);
});

test('an invalid call can be corrected in the same reply using native object arguments', async t => {
  const f = await fixture(t);
  f.script(body => {
    const out = results(body);
    if (!out.length) return tools(call('view_create', null, 'bad'));
    assert.equal(out[0].code, 'invalid_arguments');
    assert.match(out[0].argumentHint, /blocks \(array\) required/);
    if (out.length === 1) {
      const next = call('view_create', {}, 'good');
      next.function.arguments = { title: 'Notice', blocks: [{ id: 'label', type: 'text', text: 'Ready' }] };
      return tools(next);
    }
    assert.equal(out[1].staged, true);
    const retry = body.messages.find(m => m.tool_calls?.[0]?.id === 'good');
    assert.equal(typeof retry.tool_calls[0].function.arguments, 'string');
    return reply;
  });
  await f.send();
  await f.done();
  assert.equal(f.requests.length, 3);
  assert.equal(f.thread().liveView.scene.title, 'Notice');
});

for (const install of [false, true]) {
  test('chat preview reports linked installation accurately and edits only the reply, installed=' + install, async t => {
    const f = await fixture(t);
    const document = '<!-- bloom:app -->\n<html><title>Label</title><body>Original</body></html>';
    f.script(() => ({ content: document }));
    await f.send();
    await f.done();
    const turn = f.thread().chat.leaf;
    const saved = install ? (await f.act('vaultSaveApp', {
      room: f.room, chat: f.chat, turn, title: 'Label', install: true, reviewedHtml: document,
    })).app : null;
    f.script(body => {
      const out = results(body);
      if (!out.length) return tools(call('canvas_read', {}, 'read'));
      assert.deepEqual(out[0].installedWebApp, saved ? { appId: saved.id, title: 'Label', version: 1 } : null);
      if (out.length === 1) return tools(call('canvas_edit', { oldText: 'Original', newText: 'Updated' }, 'edit'));
      assert.equal(out[1].installedAppChanged, false);
      assert.deepEqual(out[1].installedWebApp, out[0].installedWebApp);
      return reply;
    });
    await f.send();
    await f.done();
    assert.equal(f.requests.length, 4);
    assert.match(extractCanvasHtml(f.thread().turns.at(-1).content), /Updated/);
    assert.deepEqual(f.profileRoom().vaultApps.map(a => [a.id, a.version]), install ? [[saved.id, 1]] : []);
  });
}

test('a truncated tool round cannot apply even a valid first change', async t=>{
  const f=await fixture(t);
  f.script(()=>({
    ...tools(call('desktop_update',{decoration:'<b>Partial</b>'},'early')),
    finish_reason:'length',
  }));
  await f.send();
  await assert.rejects(f.done(),/output limit during a tool request/);
  assert.equal(f.requests.length,1);
  assert.equal(f.core().state().desktopDecorations.length,0);
});

test('failed replies distinguish a hard limit, empty tools and reasoning without leaking output',async t=>{
  const f=await fixture(t);
  for (const [finish_reason,reason] of [
    ['length',/reached its output limit/],
    ['tool_calls',/without a usable call/],
    ['stop',/only reasoning/],
  ]) {
    f.script(()=>({content:'',reasoning_content:'private text',finish_reason}));
    await f.send();
    await assert.rejects(f.done(),reason);
    assert.doesNotMatch(f.core().state().jobs.find(j=>j.chat===f.chat).error,/private text/);
  }
  f.script(()=>({content:'Intentionally short.',finish_reason:'length'}));
  await f.send();
  await f.done();
  assert.equal(f.thread().turns.at(-1).content,'Intentionally short.');
});
