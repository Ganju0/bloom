import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resetOwnerPassword } from './owner-access.mjs';

try {
  const directory = process.env.BLOOM_B_DATA || join(homedir(), '.bloom-b');
  await resetOwnerPassword(join(directory,'bloom.db'),readFileSync(0,'utf8'));
  console.log('Password updated. Sign in again on your devices.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
