import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { installProbe } from './typing-probe.mjs';

// Use the real API, session DB, long poll and Codex adapter. Only the CLI peer
// is synthetic. The timing numbers are observations, not CI speed thresholds.
export async function checkAgentTyping(p, shot, fixture) {
  const button = name => p.getByRole('button', { name, exact: true }).first();
  const app = p.locator('.agentApp');
  const editor = app.locator('.ovisComposer textarea');
  await p.addInitScript(installProbe);
  await p.setViewportSize({width:390, height:844});
  await p.goto('/');
  await openMobileApp(p, 'System tools', 'Agents');
  await button('Review the keyboard layout').click();
  await app.getByText('Reply 48', { exact: true }).waitFor();
  for (let i = 0; i < 8 && !await app.getByText('Question 1', {exact:true}).count(); i++) {
    await app.locator('.ovisChat').evaluate(el => {el.scrollTop = 0;});
    const earlier = app.locator('.agentMore:visible');
    if (await earlier.count()) await earlier.click();
    await p.waitForTimeout(180);
  }
  await app.getByText('Question 1', {exact:true}).waitFor();
  await editor.fill('Exercise the typing fixture');
  await button('Send').click();
  await app.getByText('4 tool calls').waitFor();
  const peer = fixture.library.active;
  peer.text('\n\n'+('Here is **progress** on this long simulated task.\n\n').repeat(100));
  await app.getByText(/long simulated task/).first().waitFor();
  let bytes = 0, patches = 0, full = 0, suffixes = 0, largest = 0;
  p.on('response', async response => {
    if (!response.url().includes('/api/agents/sync?')) return;
    try {
      const text = await response.text();
      const value = JSON.parse(text);
      if (value.patch) {
        patches++;
        const size = Buffer.byteLength(text);
        bytes += size;
        largest = Math.max(largest, size);
        if (value.patch.prefix > 0) suffixes++;
      }
      if (value.turns && !value.delta) full++;
    } catch { /* Navigation can close the last pending poll. */ }
  });
  let index = 0;
  const timer = setInterval(() => peer.text(' update-'+(++index)), 90);
  try {
    // Keep the first keystrokes after rotation separate from typing at a
    // stable desktop size. Record both, including any missed WebKit frames.
    for (const [phase,width] of [['phone',390],['resize',1280],['desktop',1280]]) {
      await p.setViewportSize({width,height:width === 390 ? 844 : 800});
      await editor.waitFor();
      const keys = 'Please keep the changes in the current branch and check the results.';
      await editor.fill('');
      await editor.focus();
      const before = patches;
      await editor.evaluate((field, text) => window.beginTyping(field, text), keys);
      await p.keyboard.type(keys, {delay:22});
      await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const result = await p.evaluate(() => window.endTyping());
      console.log('AGENTS', JSON.stringify({phase,width,patches:patches-before,averagePatchBytes:Math.round(bytes/patches),full,...result}));
      assert.ok(patches > before, 'No incremental agent update arrived during typing');
      assert.ok(suffixes > 0, 'Expected an append to reuse the existing paragraph');
      assert.ok(largest < 3500, 'The growing paragraph was resent during typing');
      assert.ok(result.exact);
      assert.equal(result.samples, keys.length);
      assert.equal(result.wrong + result.rewrites, 0);
      assert.equal(result.oldTurns + result.repeatTurns + result.repeatLists, 0);
      assert.equal(full, 0);
      await editor.evaluate(field => field.setSelectionRange(4, 12));
      const position = index;
      await app.getByText('update-'+(position+2), {exact:false}).last().waitFor();
      assert.deepEqual(await editor.evaluate(field => [field.selectionStart, field.selectionEnd]), [4,12]);
      await shot('agents-typing-'+phase);
    }
  } finally {
    clearInterval(timer);
    peer.finish();
  }
}
