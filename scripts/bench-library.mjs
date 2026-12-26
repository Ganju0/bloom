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
} finally {
  await core.close();
}
