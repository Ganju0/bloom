// Prepare an external Web App from an existing Freedoom Web distribution.
import { cp, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';

const [output, source] = process.argv.slice(2);
if (!output || basename(resolve(output)) !== 'freedoom') {
  throw Error('Usage: node scripts/prepare-freedoom.mjs <external-apps>/freedoom [freedoom-web-folder]');
}
const root = resolve(import.meta.dirname, '..');
const port = await realpath(source || resolve(root, '../OpenRoom/apps/webuiapps/public/vendor/freedoom'));
// This port creates /persist before mounting IndexedDB, so leaving the directory
// in MEMFS keeps the default config and temporary in-game saves working. WebKit
// also reports a policy violation even on a fullscreen support check.
let loader = await readFile(resolve(port, 'doom.js'), 'utf8');
for (const [original, replacement] of [
  ['FS.mount(IDBFS,{},"/persist");', ''],
  ['return document.fullscreenEnabled??document.webkitFullscreenEnabled', 'return false'],
]) {
  if (!loader.includes(original)) throw Error('Expected the OpenRoom Freedoom Web build. Check the source folder.');
  loader = loader.replace(original, replacement);
}
function checkDestination(dest) {
  for (const path of [root, port]) {
    if (dest === path || dest.startsWith(path + sep)) throw Error('Choose a folder outside Bloom and the original port.');
  }
}
checkDestination(resolve(output));
await mkdir(output, { recursive: true });
const dest = await realpath(output);
checkDestination(dest);
if ((await readdir(dest)).length) throw Error('Choose an empty output folder.');

// Keep the engine, assets, attribution and corresponding source intact.
for (const file of ['README.md', 'licenses', 'source', 'doom.data', 'doom.wasm']) {
  await cp(resolve(port, file), resolve(dest, file), { recursive: true });
}
await writeFile(resolve(dest, 'doom.js'), '// Bloom windowed build with in-memory saves.\n' + loader);
for (const file of ['index.html', 'app.js', 'style.css']) {
  await cp(resolve(root, 'docs/examples/freedoom', file), resolve(dest, file));
}
// Publish the manifest last so discovery never sees an incomplete app.
await writeFile(resolve(dest, 'manifest.json'), JSON.stringify({
  id: 'freedoom',
  name: 'Freedoom',
  version: '1.0.0',
  description: 'Play Freedoom Phase 2 with touch or keyboard controls. Choose the starting level and difficulty with Bloom.',
}, null, 2) + '\n');
console.log(`Prepared Freedoom in ${dest}`);
