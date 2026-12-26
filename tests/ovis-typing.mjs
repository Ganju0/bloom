import assert from 'node:assert/strict';

// CHECK_OVIS_TYPING=1 npm run test:browser. Only the harness's disposable Ovis panes are used.
// Report timings rather than gating on the machine's refresh rate or CI load.
function transcript(count) {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    ts: null,
    parts: [{ kind: 'text', text: i % 2 ? [
      '## Example ' + i,
      'Here is **Markdown** with *emphasis*, `inline code` and a [link](https://example.invalid/).',
      '- One **item**',
      '- Another `item`',
      '> A short quotation',
      '```ts',
      'const values = Array.from({ length: 8 }, (_, i) => i);',
      'console.log(values.map(x => x * 2));',
      '```',
      '| Column | Value |',
      '| --- | --- |',
      '| Row | ' + i + ' |',
    ].join('\n') : 'Explain **example ' + i + '** with `code`.' }],
  }));
}

// Count render work on the fixture data in the shipped bundle. The native chat view
// maps turns for the list and parts once per rendered turn. No app test hooks.
function installProbe() {
  // Each page starts on the same default desktop in this isolated browser context.
  if (location.protocol === 'about:') return;
  localStorage.clear();
  // React may flush a pending poll during an input event. The first visit to
  // a new response is polling work. Revisiting its arrays is extra render work,
  // even if React schedules it after the input event finishes.
  const mapped = new WeakSet();
  let lists = 0, turns = 0, repeatLists = 0, repeatTurns = 0, oldTurns = 0;
  const json = Response.prototype.json;
  Response.prototype.json = async function () {
    const data = await json.call(this);
    if (this.url.includes('/api/ovis/conversation?')) {
      data.turns.map = function (fn) {
        lists++;
        if (mapped.has(this)) repeatLists++;
        mapped.add(this);
        return Array.prototype.map.call(this, fn);
      };
      for (const turn of data.turns) {
        turn.parts.map = function (fn) {
          turns++;
          if (mapped.has(this)) repeatTurns++;
          mapped.add(this);
          if (turn !== data.turns.at(-1)) oldTurns++;
          return Array.prototype.map.call(this, fn);
        };
      }
    }
    return data;
  };
  window.beginTyping = (field, expected) => {
    const latency = [], dispatch = [];
    let began = 0, rewrites = 0;
    // Rewriting the textarea's default content for each key invalidates its text nodes.
    const mutations = new MutationObserver(rows=>{ rewrites += rows.length; });
    mutations.observe(field,{subtree:true,childList:true,characterData:true});
    let typed = '', wrong = 0, stalls = 0;
    // Firefox has no longtask entries. Keep 50 ms frame gaps separate.
    const longTasks = PerformanceObserver.supportedEntryTypes.includes('longtask') ? [] : null;
    const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries()));
    if (longTasks) observer.observe({ type: 'longtask' });
    let last = performance.now(), frame;
    function tick() {
      const now = performance.now();
      if (now - last >= 50) stalls++;
      last = now;
      frame = requestAnimationFrame(tick);
    }
    tick();
    const listeners = new AbortController();
    const { signal } = listeners;
    field.addEventListener('input', event => {
      const start = began = performance.now();
      typed += event.data;
      if (field.value !== expected.slice(0, typed.length)) wrong++;
      requestAnimationFrame(() => latency.push(performance.now() - start));
    }, { capture: true, signal });
    window.addEventListener('input',e=>{
      if (e.target===field) dispatch.push(performance.now()-began);
    },{signal});
    if (!lists || !turns) throw Error('No initial transcript render counted');
    lists = turns = repeatLists = repeatTurns = oldTurns = 0;
    window.endTyping = () => {
      listeners.abort();
      mutations.disconnect();
      dispatch.sort((a,b)=>a-b);
      cancelAnimationFrame(frame);
      if (longTasks) longTasks.push(...observer.takeRecords());
      observer.disconnect();
      latency.sort((a, b) => a - b);
      const percentile = p => latency[Math.ceil(latency.length * p) - 1];
      return {
        rewrites, dispatchP95:dispatch[Math.ceil(dispatch.length*.95)-1],
        samples: latency.length, medianMs: percentile(0.5), p95Ms: percentile(0.95),
        lists, turns, repeatLists, repeatTurns, oldTurns, longTasks: longTasks?.length ?? null,
        frameGaps50ms: stalls, wrong, exact: typed === expected && field.value === expected,
      };
    };
  };
}

export async function checkOvisTyping(p) {
  await p.addInitScript(installProbe);
  const keys = 'abcdefghij0123456789'.repeat(5);
  const click = name => p.getByRole('button', { name, exact: true }).first().click();
  const results = [];
  let turns, streaming, revision;
  await p.route('**/api/ovis/conversation?*', route => {
    revision++;
    if (streaming) turns.at(-1).parts[0].text += '\nUpdate ' + revision;
    return route.fulfill({ json: { source: 'omp-transcript', turns } });
  });
  for (const width of [390, 1280]) {
    await p.goto('about:blank');
    await p.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    for (const count of [4, 320]) {
      for (const stream of [false, true]) {
        for (const expanded of [false, true]) {
          turns = transcript(count);
          streaming = stream;
          revision = 0;
          await p.goto('/');
          await p.locator('.composer textarea').last().waitFor();
          if (width === 390) await click('Home');
          await click('Ovis');
          await p.locator('.ovisChat .proseCode').last().waitFor();
          // Keyboard activation leaves the horizontal snap track in place.
          if (expanded) await p.locator('.ovisDraftExpand').press('Enter');
          const editor = p.locator(expanded ? '.ovisExpandedComposer textarea' : '.ovisComposer textarea');
          await editor.pressSequentially('warmup1234');
          await editor.fill('');
          await editor.evaluate((el, expected) => window.beginTyping(el, expected), keys);
          const startRevision = revision;
          await p.keyboard.type(keys, { delay: 22 });
          await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const row = {
            width, count, stream, expanded, polls: revision - startRevision,
            ...await p.evaluate(() => window.endTyping()),
          };
          console.log('OVIS', JSON.stringify(row));
          results.push(row);
          assert.ok(row.polls > 0);
          assert.equal(row.samples, keys.length);
          assert.equal(row.wrong, 0);
          assert.equal(row.rewrites, 0, "Typing rewrote the editor default content");
          assert.ok(row.exact);
          if (stream) await p.locator('.ovisTurn').last().getByText('Update 2', { exact: false }).waitFor();
        }
      }
    }
  }
  assert.ok(results.every(r => !r.repeatLists && !r.repeatTurns && !r.oldTurns),
    'Typing or polling revisited a transcript or rendered a historical turn');
  assert.ok(results.every(r => r.lists <= r.polls), 'More transcript renders than new responses');
  assert.ok(results.every(r => r.turns <= (r.stream ? r.polls : 0)), 'Polling rerendered unchanged turns');
  await checkEditor(p);
}

// Keep the final streaming fixture open to test a poll with the selection in
// the middle of a draft and the reader scrolled away from the newest reply.
async function checkEditor(p) {
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const editor = p.locator('.ovisExpandedComposer textarea');
  const inline = p.locator('.ovisComposer textarea');
  const chat = p.locator('.ovisChat');
  const draft = await editor.inputValue();
  await chat.evaluate(el => { el.scrollTop = 250; });
  await editor.evaluate(el => el.setSelectionRange(3, 8));
  const last = p.locator('.ovisTurn').last();
  const previous = await last.textContent();
  await p.waitForFunction(text => document.querySelector('.ovisTurn:last-child').textContent !== text, previous);
  assert.equal(await chat.evaluate(el => el.scrollTop), 250);
  assert.deepEqual(await editor.evaluate(el => [el.selectionStart, el.selectionEnd]), [3, 8]);
  await p.keyboard.insertText('東京');
  const edited = draft.slice(0, 3) + '東京' + draft.slice(8);
  assert.equal(await inline.inputValue(), edited);
  const sends = [];
  await p.route('**/api/ovis/send', route => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await editor.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
  await editor.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true });
  await editor.press('Control+Enter');
  await editor.waitFor({ state: 'hidden' });
  assert.equal(await inline.inputValue(), '');
  const grip = p.getByRole('separator', { name: 'Resize prompt' });
  const initial = await inline.boundingBox();
  await grip.press('ArrowUp');
  await p.waitForFunction(() => document.querySelector('.ovisDraftWrap textarea').clientHeight > 60);
  const taller = await inline.boundingBox();
  assert.equal(taller.height, initial.height + 16);
  assert.ok(Math.abs(taller.y + taller.height - initial.y - initial.height) < 1);
  await grip.press('ArrowDown');

  await inline.fill('Keep this draft');
  const tabs = p.locator('.ovisPages .pageNames');
  const select = async (name, index) => {
    const tab = tabs.getByRole('button', { name, exact: true });
    await tab.click();
    await p.waitForFunction(i => {
      const el = document.querySelector('.ovisPages .pageTrack');
      return Math.abs(el.scrollLeft - i * el.clientWidth) < 2;
    }, index);
    assert.equal(await tab.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await tabs.locator('button').evaluateAll(buttons =>
      buttons.filter(b => {
        const box = b.getBoundingClientRect();
        return b.scrollWidth > b.clientWidth + 1 || box.left < 0 || box.right > innerWidth;
      }).map(b => b.textContent || b.title)), []);
  };
  for (const width of [390, 320]) {
    await p.setViewportSize({ width, height: width === 390 ? 844 : 568 });
    await p.locator('main.phone[data-sheet="peek"]').waitFor();
    await select('Chats', 2);
    await select('Ovis', 1);
    await select('Workspaces', 0);
    assert.equal(Math.round((await tabs.boundingBox()).height), 40);
  }
  await p.locator('.ovisWorkspaceList .ovisPaneItem', { hasText: 'shell' }).click();
  await p.locator('.ovisTerminal').waitFor();
  assert.equal(await inline.inputValue(), 'Keep this draft');
  await select('Chats', 2);
  await p.locator('.ovisChatRow').first().click();
  await chat.waitFor();
  assert.equal(await inline.inputValue(), 'Keep this draft');
  assert.deepEqual(sends, [{ pane_id: 'p1', machine_id: 'local', agent: 'omp', text: edited }]);
}
