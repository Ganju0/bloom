import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { pack, readCharx, writeCharx } from '../server/charx.mjs';
import { parseCard } from '../server/cards.mjs';
import { fixture } from './app-fixture.mjs';

const icon = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const path = 'assets/other/sound.bin';
const audio = Buffer.from([0, 1, 2, 255]);
const card = {
  spec:'chara_card_v3', spec_version:'3.0', extra:42,
  data:{name:'Example', first_mes:'Hello!', extensions:{key:'value'}, assets:[
    {type:'icon',name:'main',uri:'embeded://assets/icon/main.png',ext:'png'},
    {type:'other',name:'music',uri:'embedded://' + path,ext:'bin'},
    {type:'background',name:'web',uri:'https://example.invalid/file.png',ext:'png'},
  ]},
};
const bundle = () => pack(new Map([['card.json',Buffer.from(JSON.stringify(card))],
  ['assets/icon/main.png',icon], [path,audio], ['ignore.txt',Buffer.from('unrelated')]]));

test('CHARX stores only declared assets and exports the current card across restart', async t => {
  const f = await fixture(t);
  const {room} = await f.act('import',bundle());
  assert.deepEqual(Buffer.from(f.core().art(room)), icon);
  await f.act('saveCard',{room, version:3, fields:{description:'Updated'}});
  await f.restart();
  const bytes = f.core().exportCharx(room);
  assert.ok(!bytes.includes('unrelated'));
  const result = parseCard(bytes);
  assert.deepEqual(result.image,icon);
  assert.equal(result.card.extra,42);
  assert.equal(result.card.data.description,'Updated');
  assert.deepEqual(result.card.data.assets,card.data.assets);
  assert.deepEqual(result.attachments.get(path),audio);
  assert.equal(f.requests.length,0);
  assert.ok(!f.core().exportCharx(f.room).includes(path));
  assert.ok(!f.core().state().rooms.find(r=>r.id===room).characterGrant);
});

test('CHARX preserves the default main icon until a portrait replaces it', () => {
  const main = {type:'icon', name:'main', uri:'ccdefault:', ext:'png', extra:'keep'};
  const remote = card.data.assets[2];
  const original = {...card, data:{...card.data, assets:[main, remote]}};
  const exported = readCharx(writeCharx(original, null, new Map()));
  assert.deepEqual(exported.card.data.assets, [main, remote]);
  assert.equal(exported.image, null);
  const replaced = readCharx(writeCharx(exported.card, icon, exported.attachments));
  assert.deepEqual(replaced.card.data.assets, [
    {...main, uri:'embeded://assets/icon/main.png'}, remote,
  ]);
  assert.deepEqual(replaced.image, icon);
});

test('CHARX accepts a deflated card and converts legacy data without modifying the original', () => {
  const original = {name:'Example'};
  const raw = writeCharx(original,null,new Map());
  const length = raw.readUInt32LE(18);
  const start = 30 + raw.readUInt16LE(26);
  const packed = deflateRawSync(raw.subarray(start,start+length));
  const central = raw.subarray(start+length);
  raw.writeUInt16LE(8,8);
  raw.writeUInt32LE(packed.length,18);
  central.writeUInt16LE(8,10);
  central.writeUInt32LE(packed.length,20);
  central.writeUInt32LE(start+packed.length,central.length-6);
  const archive = Buffer.concat([raw.subarray(0,start),packed,central]);
  assert.equal(readCharx(archive).card.data.name,original.name);
  assert.deepEqual(original,{name:'Example'});
  central.writeUInt32LE(1,24);
  assert.throws(()=>readCharx(Buffer.concat([raw.subarray(0,start),packed,central])),/archive/);
});

test('CHARX rejects traversal, missing assets, invalid checksums and oversized declarations atomically', async t => {
  const f = await fixture(t);
  const count = f.core().state().rooms.length;
  const corrupt = bundle();
  corrupt[40] ^= 1;
  const traversal = bundle();
  traversal.write('../',traversal.indexOf('ignore.txt'));
  traversal.write('../',traversal.lastIndexOf('ignore.txt'));
  const large = bundle();
  large.writeUInt32LE(0xffffffff,large.readUInt32LE(large.length-6)+24);
  for (const value of [large, traversal, corrupt, bundle().subarray(0,80),
    pack(new Map([['card.json',Buffer.from(JSON.stringify(card))]]))]) {
    await assert.rejects(f.act('import',value),/CHARX/);
  }
  assert.equal(f.core().state().rooms.length,count);
});

test('Export fills required V3 fields on a legacy copy and preserves local card format', async t => {
  const f = await fixture(t);
  const {room} = await f.act('room', {name:'Legacy'});
  const before = f.core().exportCard(room);
  const {card} = readCharx(f.core().exportCharx(room));
  assert.equal(card.spec, 'chara_card_v3');
  assert.equal(card.data.personality, '');
  assert.deepEqual(card.data.group_only_greetings, []);
  assert.equal(f.core().exportCard(room), before);
});
