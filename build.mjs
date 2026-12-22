import { build } from 'esbuild';
import { readPlan } from './server/plan.mjs';
import { documentHTML } from './plan-html.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const plan = readPlan();
writeFileSync('public/project-plan.html', documentHTML(plan));
const result = await build({
  metafile: true,
  entryPoints: ['src/main.tsx'],
  bundle: true,
  minify: true,
  outfile: 'public/bloom.js',
  external: ['/fonts/*'],
  jsx: 'automatic',
  target: 'es2022',
  define: { BLOOM_PLAN: JSON.stringify(plan), 'process.env.NODE_ENV': '"production"' },
});

// Check a Git snapshot without executing its code or installing dependencies.
// Include shared server modules used in the client, leaving backend-only edits independent.
const files = new Set([
  'build.mjs', 'tsconfig.json', 'package.json', 'plan-html.mjs', 'server/plan.mjs',
  'docs/PROJECT-PLAN.md', 'public/project-plan.html',
  ...Object.keys(result.metafile.inputs).filter(path => !path.startsWith('node_modules/') && !path.includes('/node_modules/') && !path.startsWith('..') && !path.startsWith('<')),
  ...Object.keys(result.metafile.outputs),
]);
const hashes = [...files].sort().map(path => [
  path, createHash('sha256').update(readFileSync(path)).digest('hex'),
]);
writeFileSync('build-manifest.json', JSON.stringify(Object.fromEntries(hashes), null, 2) + '\n');
