import { build } from 'esbuild';
import { readPlan } from './server/plan.mjs';
import { documentHTML } from './plan-html.mjs';
import { writeFileSync } from 'node:fs';
const plan = readPlan();
writeFileSync('public/project-plan.html', documentHTML(plan));
await build({
  entryPoints: ['src/main.tsx'],
  bundle: true,
  minify: true,
  outfile: 'public/bloom.js',
  external: ['/fonts/*'],
  jsx: 'automatic',
  target: 'es2022',
  define: { BLOOM_PLAN: JSON.stringify(plan), 'process.env.NODE_ENV': '"production"' },
});
