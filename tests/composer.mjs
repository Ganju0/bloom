import assert from 'node:assert/strict';

export function storyProvider() {
  let controller, pending;
  const encoder = new TextEncoder();
  return {
    hold() {
      let release;
      pending = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    async acknowledge() {
      await pending;
      pending = undefined;
    },
    response(signal) {
      return new Response(
        new ReadableStream({
          start(stream) {
            controller = stream;
            signal.addEventListener('abort', () => stream.error(signal.reason));
          },
        }),
      );
    },
    write(content, reasoning_content) {
      const data = JSON.stringify({ choices: [{ delta: { content, reasoning_content } }] });
      controller.enqueue(encoder.encode('data: ' + data + '\n\n'));
    },
    end() {
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  };
}

export async function checkComposer(p, core, story, requests, shot) {
  const choice = await core.action('connect', {
    url: 'http://example.invalid/v1',
    name: 'Library',
    provider: 'compatible',
  });
  const chat = core.state().chats[0].id;
  const url = '/';
  const viewport = (width, height) => p.setViewportSize({ width, height });
  const input = p.locator('[data-pane=first] .composer textarea');
  const stream = p.locator('[data-pane=first] .stream');
  const gap = () => stream.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  const waitForText = async (text) =>
    p.waitForFunction((text) => {
      const el = document.querySelector('[data-pane=first] .composer textarea');
      return el && !el.disabled && el.value === text;
    }, text);
  const button = (name) => p.getByRole('button', { name, exact: true }).first();
  const pause = () => p.waitForTimeout(160);
  await viewport(390, 844);
  await p.goto(url);
  await input.waitFor();
  await p.getByPlaceholder('Message Sakura…').waitFor();
  const picker = button('Switch model · Qwen4-35B-A3B-Instruct-2507-Q8_0-MTP');
  await picker.waitFor();
  assert.ok(await picker.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth),
    'Long model names must fit alongside the token budget');
  assert.equal(
    (await p.locator('nav.mobile').boundingBox()).height,
    58,
    'Mobile bottom navigation keeps the 58px touch bar',
  );
  const emptyHeight = (await input.boundingBox()).height;
  assert.ok(
    emptyHeight === 44,
    `Empty composer with long model ID must stay one 44px touch row, got ${emptyHeight}px`,
  );
  await input.fill('Line one\nLine two\nLine three');
  const multiHeight = (await input.boundingBox()).height;
  assert.ok(
    multiHeight > emptyHeight + 16,
    `Composer must expand on multi-line text (${emptyHeight}px -> ${multiHeight}px)`,
  );
  await input.fill('');
  assert.equal(
    (await input.boundingBox()).height,
    emptyHeight,
    'Clearing draft must reset composer back to compact single-line height',
  );
  await core.action('generate', {
    chat,
    leaf: core.thread(chat).chat.leaf,
    mode: 'send',
    profile: { ...choice, context: 16384, reserve: 2048, params: {} },
    text: 'Tell me a story',
  });
  const storyText = Array.from(
    { length: 100 },
    (_, i) => 'Chapter ' + (i + 1) + '. The river turned silver as the clouds parted.',
  ).join('\n\n');
  story.write(storyText);
  await p
    .getByText(/Chapter 100/)
    .first()
    .waitFor();
  await pause();
  assert.ok((await gap()) < 5);
  await stream.evaluate((el) => (el.scrollTop = 740));
  await pause();
  await shot('reading');
  await input.tap();
  await viewport(390, 408);
  await shot('keyboard');
  assert.equal(
    await stream.evaluate((el) => el.scrollTop),
    740,
    'Opening the keyboard must preserve earlier text',
  );
  await input.fill('The reader is still here.');
  story.write('\n\nAn owl called in the distance.');
  await p
    .getByText(/An owl called/)
    .first()
    .waitFor();
  await viewport(390, 844);
  await pause();
  assert.equal(
    await stream.evaluate((el) => el.scrollTop),
    740,
    'Closing the keyboard must preserve earlier text',
  );
  // Some phone keyboards shrink only the visual viewport.
  await p.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 400 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await pause();
  assert.equal(await stream.evaluate((el) => el.scrollTop), 740);
  assert.ok((await input.boundingBox()).y < 400);
  // During a toolbar transition the CSS viewport can be a toolbar shorter
  // than the area Firefox reports to the page. A clipped parent loses the bar.
  await viewport(390, 400);
  const stale = await p.addStyleTag({ content: 'html, body, #root { height: 336px }' });
  await pause();
  await shot('moving-toolbar');
  const edges = async (top, bottom) => {
    const bounds = await p.evaluate(() => {
      const nav = document.querySelector('nav.mobile');
      const chat = document.querySelector('.chat.full');
      const r = nav.getBoundingClientRect();
      const draft = chat.querySelector('.composer').getBoundingClientRect();
      return [chat.getBoundingClientRect().top, r.bottom, draft.bottom <= r.top + 1,
        nav.contains(document.elementFromPoint(innerWidth/2, r.bottom - 1))];
    });
    assert.deepEqual(bounds, [top, bottom, true, true], 'Chat and taskbar follow the visible phone area');
    assert.equal(await stream.evaluate(el => el.scrollTop), 740);
    assert.equal(await input.inputValue(), 'The reader is still here.');
  };
  await edges(0,400);
  await stale.evaluate(el => el.remove());
  await viewport(390, 844);
  // A keyboard pan or toolbar can change visual position without resizing the window.
  for (const top of [52, 18, 0]) {
    await p.evaluate(y => {
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: y });
      visualViewport.dispatchEvent(new Event('scroll'));
    }, top);
    await pause();
    await edges(top,400+top);
  }
  await p.evaluate(() => {
    delete visualViewport.offsetTop;
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await pause();
  assert.equal(await stream.evaluate((el) => el.scrollTop), 740);
  await button('Home').tap();
  await p.waitForTimeout(300);
  await button('Chat').tap();
  await p.waitForTimeout(300);
  assert.equal(
    await stream.evaluate((el) => el.scrollTop),
    740,
    'Returning from Home keeps the reading position',
  );
  await stream.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await pause();
  await viewport(390, 390);
  await pause();
  story.write('\n\nThe end.');
  story.end();
  await button('Stop reply').waitFor({ state: 'hidden' });
  await pause();
  assert.ok((await gap()) < 5, 'Follow the stream while already at the end');
  await viewport(390, 844);
  const text = 'A draft with two lines.\nWhere did the owl go?';
  const posted = [];
  p.on('request', (r) => {
    if (r.method() === 'POST') posted.push(r.url());
  });
  await input.fill(text);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const attach = () =>
    p
      .locator('input[aria-label="Image attachment"]')
      .setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
  await attach();
  const preview = p.getByAltText('Image preview');
  await preview.waitFor();
  await p.reload();
  await waitForText(text);
  await preview.waitFor();
  await shot('draft-restored');
  assert.ok(
    (await gap()) < 5,
    'Restoring a multiline draft and image should leave the last reply visible. Gap ' + (await gap()),
  );
  assert.deepEqual(posted, []);
  assert.equal(requests.length, 1);
  await button('Chat menu').tap();
  await p.getByRole('dialog').getByRole('button',{name:'New chat',exact:true}).tap();
  await waitForText('');
  assert.equal(await preview.count(), 0);
  await input.fill('A second chat');
  await viewport(1280, 800);
  await button('Side by side').click();
  const second = p.locator('[data-pane=second] .composer textarea');
  await second.waitFor();
  await pause();
  assert.equal(await input.inputValue(), 'A second chat');
  assert.equal(await second.inputValue(), text);
  await p.locator('[data-pane=second]').getByRole('button', { name: 'Remove image' }).click();
  await preview.waitFor({ state: 'hidden' });
  await p.reload();
  await waitForText('A second chat');
  await button('Side by side').click();
  await second.waitFor();
  await pause();
  assert.equal(await second.inputValue(), text);
  assert.equal(await preview.count(), 0);
  await button('Close split').click();
  await viewport(360, 640);
  await button('Send').tap();
  await p.getByText('Sakura waves.', { exact: true }).waitFor();
  await waitForText('');
  await p.reload();
  await input.waitFor();
  await pause();
  assert.equal(await input.inputValue(), '');

  // A provider request may be accepted after the writer has moved on.
  await input.fill('First attempt');
  await attach();
  await preview.waitFor();
  await p.route(
    '**/api/generate',
    (route) => route.fulfill({ status: 409, json: { error: 'Review the changed branch.' } }),
    { times: 1 },
  );
  await button('Send').tap();
  await p.getByText('Review the changed branch.').waitFor();
  assert.equal(await input.inputValue(), 'First attempt');
  await p.reload();
  await waitForText('First attempt');
  await preview.waitFor();
  const release = story.hold();
  const incoming = p.waitForRequest('**/api/generate');
  await button('Send').tap();
  await incoming;
  await input.fill('A different thought');
  release();
  await p.getByText('My second reply.', { exact: true }).waitFor();
  await pause();
  assert.equal(await input.inputValue(), 'A different thought');
  await p.reload();
  await waitForText('A different thought');
  assert.equal(
    requests.at(-1).messages.at(-1).content[1].image_url.url,
    'data:image/png;base64,' + png.toString('base64'),
  );
  assert.equal(await preview.count(), 0);

  await shot('delayed-response');
  // Simulate an independent writer in another tab with a newer saved version.
  const other = await p.context().newPage();
  other.setDefaultTimeout(4000);
  await other.goto(url);
  const otherInput = other.locator('.composer textarea');
  await other.waitForFunction(
    () => document.querySelector('.composer textarea')?.value === 'A different thought',
  );
  await otherInput.fill('Newer words in a different tab');
  await other.reload();
  await other.waitForFunction(
    () => document.querySelector('.composer textarea')?.value === 'Newer words in a different tab',
  );
  await input.fill('Keep the stale edit visible');
  await p.getByText(/Another tab changed/).waitFor();
  await shot('draft-conflict');
  assert.equal(await input.inputValue(), 'Keep the stale edit visible');
  await other.close();
  await p.reload();
  await waitForText('Newer words in a different tab');
  await input.fill('');
  await p.reload();
  await waitForText('');
  // Navigate in the same task as the last keystroke, before IndexedDB can finish.
  const reloaded = p.waitForEvent('domcontentloaded');
  await input.evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, 'Instant reload');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    location.reload();
  });
  await reloaded;
  await waitForText('Instant reload');
  await input.fill('');
  await p.reload();
  await input.waitFor();
  await pause();
  assert.equal(await input.inputValue(), '');

  await p.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('disabled');
      },
    }),
  );
  await p.reload();
  await input.fill('In this tab');
  await p.getByText(/Draft recovery is unavailable/).waitFor();
  await shot('draft-blocked');
  assert.equal(await input.inputValue(), 'In this tab');
  await button('Send').tap();
  await waitForText('');
  assert.equal(await p.getByText(/Draft recovery is unavailable/).count(), 0);
}
