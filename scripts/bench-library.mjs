// Synthetic only. Use the same Node version and machine when comparing runs.
import assert from 'node:assert/strict';
import { createCore } from '../server/core.mjs';

const rooms = 120, messages = 2000, branches = 150;
const size = Number(process.env.BENCH_WORDS) || 70;
const core = createCore(':memory:', {
  starters: Array.from({length: rooms}, (_, i) => ({
    source: 'bench-' + i, card: {name: 'Person ' + i, first_mes: 'Ready'},
  })),
});
const ms = (start) => Math.round((performance.now() - start) * 100) / 100;
function measure(name, read) {
  read();
  const samples = Array.from({length: 11}, () => {
    const start = performance.now();
    read();
    return ms(start);
  }).sort((a,b) => a-b);
  console.log(name, 'median', samples[5], 'ms');
}

try {
  const state = core.state();
  assert.equal(state.rooms.length, rooms);
  console.log(process.version, {rooms, messages, branches});
  let start = performance.now();
  const { chat } = await core.action('importChat', {
    room: state.rooms[0].id, title: 'Library benchmark',
    messages: Array.from({length: messages}, (_, i) => ({
      role: i%2 ? 'assistant' : 'user', content: 'line ' + i + ' ' + 'text '.repeat(size),
    })),
  });
  console.log('Import', ms(start), 'ms');
  const compact = () => core.thread(chat, {compact:true, pageSize:50});
  const turn = compact().chat.leaf;
  start = performance.now();
  for (let i=0; i<branches; i++) await core.action('branch', {chat, turn});
  console.log('Branch', ms(start), 'ms');
  const thread = compact();
  assert.equal(thread.turns.length, messages + branches);
  const page = thread.turns.filter(t => !t.bodyDeferred);
  assert.equal(page.length, 50);
  const previous = () => core.turnBodies(chat, {before:page[0].id, limit:50});
  assert.equal(previous().turns.length, 50);
  measure('Library', () => core.state());
  measure('Compact thread', compact);
  measure('Previous page', previous);
  const first = thread.turns[0].id;
  const leaf = thread.chat.leaf;
  start = performance.now();
  const resumed = await core.action('select', {chat, turn:first, follow:true, local:true});
  console.log('Resume from first message', ms(start), 'ms');
  assert.equal(resumed.leaf, leaf);
  if (process.env.BENCH_PROFILE) for(let i=0; i<50; i++) compact();
  else await transfers(core.state(),thread);
} finally {
  await core.close();
}

// Compare actual server encoders for the same data. Exclude HTTPS framing,
// response headers, and local browser caches from all of these counts.
async function transfers(state, thread) {
  const { publicBundles, sendSnapshot } = await import('../server/delivery.mjs');
  const { eventStream } = await import('../server/events.mjs');
  const { EventEmitter } = await import('node:events');
  const { gunzipSync } = await import('node:zlib');
  const bundle = publicBundles();
  const measure = async (label, send) => {
    const get = encoding => send({headers:{'accept-encoding':encoding}},{
      writeHead(status) { assert.equal(status,200); },
      end(bytes) { return Buffer.from(bytes); },
    });
    const plain = await get('identity');
    const compressed = await get('gzip');
    assert.deepEqual(gunzipSync(compressed),plain);
    console.log(label, plain.length, 'bytes / gzip', compressed.length, 'bytes');
  };
  for (const file of ['bloom.js','bloom.css']) {
    await measure(file, (req,res) => bundle(file, req, res, {}));
  }
  await measure('Workspace',(req,res)=>sendSnapshot(req,res,state));
  await measure('Compact thread',(req,res)=>sendSnapshot(req,res,thread));
  const stream = eventStream();
  const count = append => {
    const tally={bytes:0};
    const res=Object.assign(new EventEmitter(),{
      writeHead(){}, end(){}, write(text){tally.bytes+=Buffer.byteLength(text);},
    });
    stream.subscribe('',res,append);
    return tally;
  };
  try {
    const full=count(false), compact=count(true);
    for(let n=1;n<=200;n++) {
      stream.changed('chat','delta',{id:'reply',job:'active',content:'reply fragment. '.repeat(n),thought:'reason '.repeat(n)});
    }
    console.log('200 SSE checkpoints',full.bytes,'bytes / append',compact.bytes,'bytes');
  } finally {stream.close();}
}
