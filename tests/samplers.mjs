import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkSamplers(p, core, requests, shot, waitForPage, catalog) {
  const choice = await core.action('connect', {
    url: 'https://test.invalid/v1',
    name: 'Studio',
    provider: 'llamacpp',
  });
  const button = (name, scope = p) => scope.getByRole('button', { name, exact: true });
  const tap = (name, scope) => button(name, scope).first().tap();
  const page = (name) => p.locator('.window .page[aria-label="' + name + '"]');
  const tab = async (name) => {
    await tap(name, p.locator('.window .pageNames'));
    await waitForPage(name);
  };
  const chat = p.locator('.composer textarea').first();
  const openQuick = async () => {
    await tap('Chat menu');
    await tap('Samplers');
  };
  const openModelSamplers = async () => {
    if (await p.locator('.samplerQuick').count()) await tap('Dismiss');
    await openMobileApp(p, 'System tools', 'Models', 'tap');
    const detail = p.locator('.modelDetail');
    if (!(await detail.count())) {
      await p.locator('.window .page[aria-label="Models"] .results .modelPick').first().tap();
      await detail.waitFor();
    }
    await tab('Core');
  };
  const check = async () => {
    const overflow = await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.window .page:not([inert]),.samplerQuick .page,.samplerFooter,.adjust',
        ),
      ]
        .filter((el) => el.offsetWidth && el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    );
    assert.deepEqual(overflow, []);
  };
  await p.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (v) => (window.copied = v) },
    }),
  );
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await chat.fill('Where did the train stop?');
  await openQuick();
  const quick = p.locator('.samplerQuick');
  await quick.waitFor();
  assert.equal(await quick.locator('.pageNames').count(), 0);
  assert.equal(await p.getByRole('button', { name: 'Open as app', exact: true }).count(), 0);
  assert.ok(
    await quick
      .locator('.samplerFooter')
      .evaluate(
        (el) => el.getBoundingClientRect().bottom <= el.closest('.page').getBoundingClientRect().bottom,
      ),
    'Footer clipped at 390 px',
  );
  assert.equal(await quick.getByLabel('DRY multiplier value', { exact: true }).isVisible(), false);
  assert.equal(await quick.getByLabel('Reasoning budget value', { exact: true }).isVisible(), false);
  assert.equal(await quick.getByLabel('Reasoning message', { exact: true }).isVisible(), false);
  await quick.locator('summary', { hasText: 'Reasoning tokens' }).tap();
  // Hold the full transcript reads that race a settings acknowledgement.
  // A second slider change must use the new revision immediately, without
  // waiting for either the event stream or a large transcript to return.
  // Delay the page's read before dispatch. Firefox can retire a protocol
  // route while it is waiting, leaving no active request to continue.
  await p.evaluate(() => {
    const original = window.fetch;
    const gate = new Promise(resolve => {
      window.releaseThreadReads = () => {
        window.fetch = original;
        delete window.releaseThreadReads;
        resolve();
      };
    });
    window.fetch = async function (request, options) {
      const url = new URL(request instanceof Request ? request.url : request, location.href);
      if (url.pathname === '/api/thread') await gate;
      return original.call(this, request, options);
    };
  });
  try {
    let previous = null;
    for (const amount of [256, 512]) {
      const response = p.waitForResponse(r => r.url().endsWith('/api/branchThinking'), {timeout: 6000});
      await quick.getByLabel('Reasoning budget value', { exact: true }).fill(String(amount));
      const ack = await response;
      assert.equal(ack.request().postDataJSON().revision, previous);
      assert.ok(ack.ok());
      previous = (await ack.json()).revision;
      assert.ok(previous);
    }
  } finally {
    await p.evaluate(() => window.releaseThreadReads());
  }
  await quick.getByLabel('Reasoning message', { exact: true }).fill('Wrap up');
  assert.match(
    await quick.locator('summary', { hasText: 'Reasoning tokens' }).textContent(),
    /512.*Message/,
  );
  assert.ok(
    (await quick
      .getByLabel('Reasoning message', { exact: true })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) < 16,
    'Non-iOS sampler text input should stay compact by default',
  );
  await quick.locator('summary', { hasText: 'DRY' }).tap();
  await quick.getByLabel('DRY multiplier value', { exact: true }).waitFor();
  await check();
  await quick.getByLabel('Temperature value', { exact: true }).fill('0.43');
  assert.ok(
    (await quick
      .getByLabel('Temperature value', { exact: true })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) < 16,
    'Non-iOS sampler numeric input should stay compact by default',
  );
  await p.evaluate(() => document.querySelector('main').setAttribute('data-ios-inputs', 'true'));
  assert.ok(
    (await quick
      .getByLabel('Temperature value', { exact: true })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) >= 16,
    'Phone sampler numeric input below 16px when Prevent iOS input zoom is enabled',
  );
  assert.ok(
    (await quick
      .getByLabel('Reasoning message', { exact: true })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) >= 16,
    'Phone sampler text input below 16px when Prevent iOS input zoom is enabled',
  );
  await check();
  await p.evaluate(() => document.querySelector('main').removeAttribute('data-ios-inputs'));
  await shot('tuning-quick-open');
  await tap('Reset Reasoning budget');
  await tap('Reset Reasoning message');
  await quick.locator('summary', { hasText: 'Reasoning tokens' }).tap();
  await quick.locator('summary', { hasText: 'DRY' }).tap();
  await check();
  await shot('tuning-quick');
  await openModelSamplers();
  assert.equal(await p.locator('.window .pageNames button').count(), 7);
  const field = (name, label) => page(name).getByLabel(label, { exact: true });
  await page('Core').locator('summary', { hasText: 'DRY' }).tap();
  await field('Core', 'DRY multiplier value').fill('0.6');
  await page('Core').locator('summary', { hasText: 'Reasoning tokens' }).tap();
  await field('Core', 'Reasoning budget value').fill('512');
  await field('Core', 'Reasoning message').fill('Wrap up');
  await page('Core').getByText('Temperature', { exact: true }).hover();
  await p.mouse.wheel(390, 0);
  await waitForPage('Custom');
  await tab('Penalties');
  await check();
  assert.equal(await field('Penalties', 'DRY multiplier value').inputValue(), '0.6');
  await field('Penalties', 'Dynamic range value').fill('0.45');
  await field('Penalties', 'Repeat last N value').fill('0');
  await tap('Set order');
  await tap('Move dry up');
  await shot('tuning-order');
  const read = async () => JSON.parse(await page('JSON').locator('pre').textContent());
  await tab('Thinking');
  assert.equal(await field('Thinking', 'Reasoning budget value').inputValue(), '512');
  assert.equal(await field('Thinking', 'Reasoning message').inputValue(), 'Wrap up');
  await tab('JSON');
  assert.equal((await read()).reasoning_budget_tokens, 512);
  assert.equal((await read()).reasoning_budget_message, 'Wrap up');
  await tab('Thinking');
  await tap('Reset Reasoning budget', page('Thinking'));
  await tap('Reset Reasoning message', page('Thinking'));
  await field('Thinking', 'Inference thinking').selectOption('off');
  assert.equal(await field('Thinking', 'Reasoning message').count(), 0);
  await field('Thinking', 'Variable name').fill('style');
  await field('Thinking', 'Variable value').fill('brief');
  await tap('Add', page('Thinking'));
  await field('Thinking', 'System instructions').fill('Write in plain English.');
  await tab('Extras');
  await field('Extras', 'Stop strings').fill('END');
  await tap('Add', page('Extras'));
  await field('Extras', 'Reuse prompt cache').selectOption('off');
  await field('Extras', 'Mirostat').selectOption('2');
  await field('Extras', 'Target entropy value').fill('4.2');
  await field('Extras', 'GBNF grammar').fill('root ::= "ok"');
  await shot('tuning-extras');
  await tab('Core');
  const replyLimit = field('Core', 'Reply limit value');
  assert.equal(await replyLimit.inputValue(), '');
  await replyLimit.fill('4096');
  await field('Core', 'Seed value').fill('2147483647');
  await page('Core').getByPlaceholder('Preset name').fill('Railway');
  await tap('Save preset');
  await tap('Neutralize');
  assert.equal(await field('Core', 'Adaptive target value').inputValue(), '');
  await field('Core', 'Preset').selectOption('Railway');
  await tab('JSON');
  const hidden = await read();
  assert.ok(!hidden.messages);
  assert.equal(hidden.max_tokens, 4096);
  assert.equal(hidden.seed, 2147483647);
  assert.equal(hidden.cache_prompt, false);
  assert.equal(hidden.mirostat_tau, 4.2);
  assert.equal(hidden.dynatemp_range, 0.45);
  assert.equal(hidden.repeat_last_n, 0);
  assert.deepEqual(hidden.stop, ['END']);
  assert.equal(hidden.samplers[0], 'dry');
  assert.deepEqual(hidden.chat_template_kwargs, { enable_thinking: false, style: 'brief' });
  await shot('tuning-json');
  const checked = p.waitForRequest(r => r.url().endsWith('/api/inspect') && r.postDataJSON().workspaceOnly);
  await field('JSON', 'Include messages').check();
  const lookup = (await checked).postDataJSON();
  assert.equal(lookup.text, undefined);
  assert.equal(lookup.image, undefined);
  assert.deepEqual(Object.keys(lookup.profile).sort(), ['connection','model']);
  const shown = await read();
  assert.match(shown.messages[0].content, /Sending device at message time/);
  assert.ok(!JSON.stringify(shown).includes(lookup.workspace.client));
  assert.ok(shown.messages[0].content.includes('Write in plain English.'));
  assert.equal(shown.messages.at(-1).content, 'Where did the train stop?');
  await tap('Copy JSON');
  assert.deepEqual(JSON.parse(await p.evaluate(() => window.copied)), shown);
  assert.equal(requests.length, 0);
  for (const width of [320, 360, 768, 1280, 1920, 390]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await p.waitForTimeout(150);
    await check();
    await shot('json-' + width);
  }
  await tap('Chat');
  assert.equal(await chat.inputValue(), 'Where did the train stop?');
  await tap('Send');
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  assert.deepEqual(requests[0], shown);
  catalog.supported = ['top_p'];
  await core.action('refresh', { id: choice.connection });
  await p.reload();
  await openQuick();
  await quick.getByLabel('Top P value').waitFor();
  assert.equal(await quick.getByLabel('Temperature value').inputValue(), '0.43');
  await shot('tuning-limited');
  await openModelSamplers();
  await tap('Reset Reply limit');
  assert.equal(await field('Core', 'Reply limit value').inputValue(), '');
  await tab('JSON');
  assert.equal((await read()).temperature, 0.43);
  await tap('Chat');
  catalog.supported = undefined;
  await core.action('refresh', { id: choice.connection });
  await p.reload();
  await openQuick();
  assert.equal(await quick.getByLabel('Temperature value').inputValue(), '0.43');
  // Exercise the template file and routing controls with the same base model.
  await tap('Dismiss');
  await core.action('provider', { id: choice.connection, provider: 'vllm' });
  await p.reload();
  await openQuick();
  await openModelSamplers();
  await tab('Thinking');
  const template = '{{ messages[0].content }}';
  await page('Thinking')
    .locator('input[type=file]')
    .setInputFiles({ name: 'train.jinja', mimeType: 'text/plain', buffer: Buffer.from(template) });
  await p.waitForFunction(
    (t) =>
      document
        .querySelector('.samplerFull input[type=file]')
        .closest('.samplerFull')
        .querySelector('textarea').value === t,
    template,
  );
  await shot('tuning-template');
  await tab('JSON');
  assert.equal((await read()).chat_template, template);
  await tap('Chat');
  await core.action('provider', { id: choice.connection, provider: 'openrouter' });
  await p.reload();
  await openQuick();
  await openModelSamplers();
  await tab('Thinking');
  assert.equal(await field('Thinking', 'Reasoning effort').count(), 0);
  assert.equal(await button('Detect levels', page('Thinking')).count(), 1);
  catalog.supported = ['temperature', 'reasoning'];
  await core.action('refresh', { id: choice.connection });
  await field('Thinking', 'Inference thinking').selectOption('on');
  assert.equal(await field('Thinking', 'Reasoning effort').count(), 0, 'No guessed levels for a parameter alone');
  catalog.efforts = ['low', 'high'];
  await core.action('refresh', { id: choice.connection });
  await field('Thinking', 'Reasoning effort').waitFor();
  assert.deepEqual(await field('Thinking', 'Reasoning effort').locator('option').allTextContents(), ['Model default','Low','High']);
  await field('Thinking', 'Reasoning effort').selectOption('low');
  await tab('Extras');
  await field('Extras', 'Provider order').fill('example');
  await tap('Add', page('Extras').locator('form').last());
  await field('Extras', 'Allow fallback providers').selectOption('off');
  await tab('JSON');
  const routed = await read();
  assert.deepEqual(routed.provider, { order: ['example'], allow_fallbacks: false });
  assert.deepEqual(routed.reasoning, { effort: 'low' });
  assert.equal(requests.length, 1);
}
