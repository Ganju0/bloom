import assert from 'node:assert/strict';
import test from 'node:test';
import { commandRegistry } from '../server/command-registry.mjs';

test('only explicit commands are routable and two services cannot silently take the same command', () => {
  const read = () => 'read';
  const commands = commandRegistry(Object.assign(Object.create({inherited:read}), {read}), {write:()=>{}});
  assert.equal(commands.get('read'),read);
  assert.equal(commands.get('constructor'),undefined);
  assert.equal(commands.get('__proto__'),undefined);
  assert.equal(commands.get('inherited'),undefined);
  assert.throws(() => commandRegistry({read}, {read}), /Duplicate command read/);
  assert.throws(() => commandRegistry({read:7}), /Invalid command read/);
});
