import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fontLibrary } from '../server/fonts.mjs';

test('fontLibrary validates, stores, lists, reads and removes custom fonts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bloom-fonts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const events = [];
  const lib = fontLibrary(dir, (chat, event) => events.push([chat, event]));
  assert.deepEqual(lib.list(), []);

  const sample = readFileSync(new URL('../public/fonts/inter.woff2', import.meta.url));
  const saved = lib.save('My-Custom_Font.woff2', sample);
  assert.equal(saved.id, 'My-Custom_Font.woff2');
  assert.equal(saved.name, 'My Custom Font');
  assert.equal(saved.format, 'woff2');
  assert.deepEqual(events.at(-1), ['', 'fonts']);

  const listed = lib.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, 'My-Custom_Font.woff2');
  const file = lib.read('My-Custom_Font.woff2');
  assert.equal(file.mime, 'font/woff2');
  assert.equal(file.bytes.length, sample.length);

  assert.throws(() => lib.save('My-Custom_Font.woff2', sample), /already installed/);
  assert.throws(() => lib.save('../evil.woff2', sample), /Choose an \.otf/);
  assert.throws(() => lib.save('notes.txt', sample), /Choose an \.otf/);
  assert.throws(() => lib.save('fake.otf', Buffer.from('not a real font file')), /valid font/);

  // Reopening reads persisted fonts from disk.
  const reopened = fontLibrary(dir, () => {});
  assert.equal(reopened.list().length, 1);
  assert.equal(reopened.list()[0].name, 'My Custom Font');

  lib.remove('My-Custom_Font.woff2');
  assert.deepEqual(lib.list(), []);
  assert.equal(lib.read('My-Custom_Font.woff2'), null);
});
