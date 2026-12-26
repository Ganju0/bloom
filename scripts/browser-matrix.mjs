// Each scenario owns a browser, a disposable database and a screenshot folder.
// npm run test:matrix -- COMPOSER SETTINGS PI, or no arguments for the full public suite.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const source = readFileSync(new URL('../tests/browser.mjs', import.meta.url), 'utf8');
const known = new Set(['DEFAULT', ...Array.from(source.matchAll(/process\.env\.CHECK_([A-Z_]+)/g), m => m[1])]);
const args = process.argv.slice(2).map(flag => flag.replace(/^CHECK_/, ''));
const cases = args.length ? [...new Set(args)] : [...known].filter(name => name !== 'OPENBLOOM');
for (const name of cases) if (!known.has(name)) throw Error('Unknown scenario ' + name);
const engines = (process.env.BLOOM_TEST_BROWSER || 'firefox').split(',').map(s => s.trim());
for (const engine of engines) {
  if (!['firefox','chromium','webkit'].includes(engine)) throw Error('Unknown browser ' + engine);
}
const jobs = Number(process.env.BLOOM_TEST_WORKERS || 1);
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 6) throw Error('Choose 1 to 6 browser workers');
const parent = resolve(process.env.SHOTS || tmpdir());
mkdirSync(parent, {recursive: true});
const root = mkdtempSync(join(parent, 'bloom-matrix-'));
console.log('Browser results', root);
const results = [];
const env = { ...process.env };
for (const key in env) if (key.startsWith('CHECK_')) delete env[key];
async function run(browser, name) {
  const dir = join(root, browser, name);
  mkdirSync(dir, {recursive: true});
  const log = openSync(join(dir, 'log'), 'w');
  const child = spawn(process.execPath, ['tests/browser.mjs'], {
    env: { ...env, SHOTS: dir, VIDEO_DIR: join(dir,'video'), BLOOM_TEST_BROWSER: browser,
      ...(name === 'DEFAULT' ? {} : { ['CHECK_' + name]: '1' }) },
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  const code = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => done(code ?? signal));
  });
  results.push({browser, name, code});
  writeFileSync(join(root,'results.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(browser, name, code === 0 ? 'passed' : 'failed · ' + join(dir,'log'));
  if (code !== 0) process.exitCode = 1;
  return code === 0;
}
const measurements = new Set(['STREAM_PERF','OVIS_TYPING','AGENTS_TYPING']);
for (const engine of engines) {
  const pending = cases.filter(name => !measurements.has(name));
  const first = pending.shift();
  if (first && !(await run(engine, first))) {
    const log = readFileSync(join(root, engine, first, 'log'), 'utf8');
    if (/browserType\.launch|Host system is missing dependencies/.test(log)) {
      console.error('Browser unavailable, skipping remaining checks for', engine);
      continue;
    }
  }
  await Promise.all(Array.from({length: jobs}, async () => {
    while (pending.length) await run(engine, pending.shift());
  }));
  // Keep measurements independent of other scenarios.
  for (const name of cases) if (measurements.has(name)) await run(engine, name);
}
console.log(results.filter(r => r.code === 0).length, 'passed of', results.length, 'attempted');
