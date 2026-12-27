import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { build } from 'esbuild';
import { readPlan } from '../server/plan.mjs';

// CHECK_STREAM_PERF=1 npm run test:browser. Instrument only the disposable page.
// Build React's production profiling variant in memory, leaving the release files alone.
async function profilingBundle() {
  const main = readFileSync('src/main.tsx', 'utf8')
    .replace('function Bloom() {', 'function Bloom() { if (window.samples) window.samples.shell++;')
    .replace('<Bloom />', '<Profiler id="root" onRender={window.profileRender}><Bloom /></Profiler>')
    .replace('<Window\n', '<Profiler key={w.id} id="windows" onRender={window.profileRender}><Window\n')
    .replace('</Window>', '</Window></Profiler>');
  const bundle = await build({
    stdin: { contents: "import { Profiler } from 'react';\n" + main, loader: 'tsx', resolveDir: join(process.cwd(), 'src') },
    alias: { 'react-dom/client': 'react-dom/profiling' },
    bundle: true, minify: true, write: false, outfile: 'bloom.js', external: ['/fonts/*'],
    jsx: 'automatic', target: 'es2022',
    define: { BLOOM_PLAN: JSON.stringify(readPlan()), 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'count-history-parses',
      setup(b) {
        b.onLoad({ filter: /\/prose\.tsx$/ }, ({ path }) => ({
          loader: 'tsx',
          contents: readFileSync(path, 'utf8').replace(/(export function prose\(.*\) \{)/,
            '$1\nif (text.startsWith("History item ")) window.historyParses++;'),
        }));
      },
    }],
  });
  return bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
}

export async function checkStreamPerf(p, core, story, shots) {
  const body = await profilingBundle();
  await p.route('**/bloom.js', route => route.fulfill({ contentType: 'text/javascript', body }));
  const room = core.state().rooms[0].id;
  const choice = await core.action('connect', { url: 'https://stream.invalid/v1', name: 'Fixture' });
  const history = (name) => core.action('importChat', { room, title: name,
    messages: Array.from({ length: 48 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      content: 'History item ' + name + ' ' + i + '\n' +
        'A **long** line of *prose* with ~' + i + ' entries, a [link](https://example.invalid) and an example.\n' +
        '> Quoted text\n- First point\n- Second point\n\x60\x60\x60js\nconst example = ' + i + ';\n\x60\x60\x60',
    })),
  });
  const { chat: other } = await history('reference');
  const { chat } = await history('primary');
  await p.addInitScript(({ room, chat }) => {
    if (location.protocol === 'about:') return;
    localStorage.clear();
    localStorage.setItem('bloom-a.active', JSON.stringify({ [room]: chat }));
    window.historyParses = 0;
    window.profileRender = (id, phase, duration) => {
      if (id === 'windows') window.measuredWindow = true;
      if (window.samples) window.samples[id].push(duration);
    };
  }, { room, chat });
  const click = name => p.getByRole('button', { name, exact: true }).first().click();
  const input = p.locator('[data-pane=first] .composer textarea');
  const reference = p.locator('[data-pane=second] .stream');
  const note = p.getByLabel('Note text', { exact: true });
  const results = [];
  for (const mode of ['phone', 'split', 'background']) {
    const active = mode === 'background' ? other : chat;
    // End the previous case before resizing. A phone-to-desktop transition
    // would start a new system read immediately before we unload that page.
    await p.goto('about:blank');
    await p.setViewportSize(mode === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await p.goto('/');
    await input.fill('Retain this draft');
    if (mode === 'split') {
      await click('Side by side');
      await reference.getByText(/History item reference 47/).waitFor();
    }
    if (mode !== 'phone') {
      await click('Notes');
      await note.fill('Independent note');
    }
    if (mode !== 'background') {
      await input.fill('');
      await input.focus();
      await sleep(350);
      const keys='Retain this draft';
      await p.evaluate(() => {
        if (!window.historyParses) throw Error('History parser probe did not see the fixture');
        window.samples = {root:[],windows:[],shell:0};
        window.historyParses = 0;
      });
      await p.keyboard.type(keys,{delay:22});
      const typing=await p.evaluate(async()=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const {shell,root,windows}=window.samples;
        window.samples=null;
        return {shell,commits:root.length,windows:windows.length,parses:window.historyParses,
          renderMs:Math.round(root.reduce((a,b)=>a+b,0)*10)/10};
      });
      assert.equal(await input.inputValue(),keys);
      console.log('Draft profile', mode, JSON.stringify(typing));
      assert.ok(typing.commits > 0);
      assert.equal(typing.shell,0,'Typing refreshed the entire desktop');
      assert.equal(typing.windows,0,'Typing rendered an unrelated app');
      assert.equal(typing.parses,0,'Typing reparsed previous messages');
    }
    const start = core.thread(active).chat;
    await core.action('generate', { chat: active, leaf: start.leaf, contextId: start.contextId, mode: 'send',
      text: 'Continue ' + mode, profile: { ...choice, context: 16384, reserve: 1024, params: {} } });
    const prefix = 'Start ' + mode;
    let reasoning = 'Thinking about ' + mode;
    story.write(prefix, reasoning);
    if (mode !== 'background') await p.getByText(prefix, { exact: true }).waitFor();
    await sleep(300);
    await p.evaluate(({ active, mode }) => {
      if (mode !== 'phone' && !window.measuredWindow) throw Error('Missing Notes profiler');
      window.historyParses = 0;
      const receive = window.bloomEvent;
      window.samples = { shell: 0, root: [], windows: [], times: [], lastText: '' };
      window.bloomEvent = raw => {
        const event = JSON.parse(raw);
        if (window.samples && event.event === 'delta' && event.chat === active) {
          window.samples.times.push(performance.now());
          window.samples.lastText = event.patch.content;
        }
        receive(raw);
      };
    }, { active, mode });
    let text = prefix;
    for (let i = 0; i < 100; i++) {
      const part = ' token' + i;
      const thought = ' step' + i;
      story.write(part, thought);
      text += part;
      reasoning += thought;
      await sleep(16);
    }
    await p.waitForFunction(expected => window.samples.lastText === expected, text);
    const sample = await p.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { shell, root, windows, times } = window.samples;
      window.samples = null;
      const total = a => Math.round(a.reduce((n, ms) => n + ms, 0) * 10) / 10;
      return {
        checkpoints: times.length, hz: Math.round(10000 * (times.length - 1) / (times.at(-1) - times[0])) / 10,
        shellRenders: shell, commits: root.length, renderMs: total(root), windowCommits: windows.length, windowsMs: total(windows),
        historyParses: window.historyParses,
      };
    });
    assert.ok(sample.checkpoints > 1);
    if (mode !== 'background') assert.ok(sample.commits > 0);
    results.push({ mode, ...sample });
    console.log('Stream profile', JSON.stringify(results.at(-1)));
    if (mode !== 'background') await p.getByText(text, { exact: true }).waitFor();
    story.end();
    for (let n = 0; n < 100 && core.state().jobs.some(j => j.status === 'running'); n++) await sleep(20);
    assert.ok(!core.state().jobs.some(j => j.status === 'running'));
    const final = core.thread(active).turns.at(-1);
    assert.equal(final.content, text);
    assert.equal(final.thought, reasoning);
    if (mode !== 'background') {
      await p.getByText(text, { exact: true }).waitFor();
      assert.equal(await p.locator('[data-pane=first] .thinkingBlock .prose').last().textContent(), reasoning);
    } else assert.equal(await p.getByText(text, { exact: true }).count(), 0);
    if (mode === 'split') assert.equal(await reference.getByText(text, { exact: true }).count(), 0);
    if (mode !== 'phone') assert.equal(await note.inputValue(), 'Independent note');
    assert.equal(await input.inputValue(), 'Retain this draft');
  }
  writeFileSync(join(shots, 'stream-perf.json'), JSON.stringify(results, null, 2) + '\n');
  assert.ok(results.every(r => r.shellRenders === 0), 'Streaming rendered the desktop shell');
  assert.ok(results.every(r => r.windowCommits === 0), 'Streaming rendered an unrelated window');
  assert.ok(results.every(r => r.historyParses === 0), 'Streaming reparsed unchanged Markdown');
}
