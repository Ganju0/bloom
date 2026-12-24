import assert from 'node:assert/strict';

const scene = {
  title: 'Workshop panel',
  theme: 'room',
  layout: 'stack',
  blocks: [
    { id: 'status', type: 'text', label: 'Status', text: 'Waiting', bind: 'label' },
    { id: 'level', type: 'meter', label: 'Level', value: 1, max: 10, bind: 'level' },
  ],
};

const decorationHtml = `<style>#box{color:white;font:16px sans-serif}</style>
<header id="box"><span id="label" data-bloom="label">Waiting</span> <i id="level" data-bloom="level">0</i></header>
<script>
window.__boots=(window.__boots||0)+1;
window.__token=Math.random();
window.addEventListener('message',function(event){
  if(event.data&&event.data.type==='bloom:values')window.__payload=event.data;
});
</script>`;

const call = (name, args, id) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

export async function valuesReply(body, requests) {
  requests.push(body);
  const steps = body.messages.filter((message) => message.role === 'tool').length;
  const lastUser = [...body.messages].reverse().find((message) => message.role === 'user')?.content || '';
  let message;
  if (lastUser.includes('first turn')) {
    if (steps === 0) message = { content: null, tool_calls: [call('view_create', scene, 'view-1')] };
    else if (steps === 1) {
      message = {
        content: null,
        tool_calls: [
          call('values_set', { revision: 0, set: { label: 'Evening', level: 4, hidden: 'Secret' } }, 'values-1'),
        ],
      };
    } else message = { content: 'The lights settle.' };
  } else if (lastUser.includes('second turn')) {
    if (steps === 0) {
      message = {
        content: null,
        tool_calls: [call('values_set', { revision: 1, set: { label: '<b>Midnight</b>', level: 12 } }, 'values-2')],
      };
    } else message = { content: 'They dim.' };
  } else message = { content: 'Ready.' };
  return Response.json({
    choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
  });
}

export async function checkValues(p, core, shot) {
  const press = 'tap';
  const tap = (name) => p.getByRole('button', { name, exact: true }).first()[press]();
  const screen = (width) => p.setViewportSize({ width, height: width === 320 ? 660 : 820 });
  const composer = p.locator('.composer textarea').first();
  const pane = p.locator('.liveView').first();
  const frame = async () => {
    for (let i = 0; i < 150; i++) {
      const found = p.frames().find((f) => f.url().includes('/api/decoration'));
      if (found) {
        await found.waitForFunction(() => document.readyState !== 'loading' && !!document.querySelector('#label'));
        return found;
      }
      await p.waitForTimeout(20);
    }
    throw Error('Decoration frame did not load.');
  };
  const waitFor = async (read, expected) => {
    for (let i = 0; i < 200; i++) {
      try {
        if ((await read()) === expected) return;
      } catch {}
      await p.waitForTimeout(20);
    }
    assert.equal(await read(), expected);
  };
  const viewText = (block, selector) =>
    pane.locator(`[data-block="${block}"] ${selector}`).first().textContent();
  const decoText = async (name) => (await frame()).locator(`[data-bloom="${name}"]`).first().textContent();

  await core.action('connect', { name: 'Test', url: 'https://values.invalid/v1' });
  const room = core.state().rooms[0];
  const chat = core.state().chats.find((c) => c.room === room.id);
  await core.action('desktopDecoration', { room: room.id, chat: chat.id, scope: 'chat', html: decorationHtml });
  await screen(320);
  await p.goto('https://127.0.0.1:3003/');
  await p.waitForSelector('.composer textarea');
  const deco = await frame();

  // First reply creates a bound panel and sets two values plus one unbound name.
  await composer.fill('Please first turn.');
  await tap('Send');
  await pane.waitFor();
  await waitFor(() => viewText('status', 'p'), 'Evening');
  await waitFor(() => decoText('label'), 'Evening');
  await waitFor(() => decoText('level'), '4');
  const token = await deco.evaluate(() => window.__token);
  assert.ok(token, 'decoration frame loaded');
  assert.equal(await deco.evaluate(() => window.__boots), 1);
  const payload = await deco.evaluate(() => window.__payload);
  assert.equal(payload?.type, 'bloom:values');
  assert.equal(payload.room, room.id);
  assert.equal(payload.scope, 'chat');
  assert.equal(payload.chat, chat.id);
  assert.equal(payload.revision, 1);
  assert.deepEqual(Object.keys(payload.values).sort(), ['label', 'level'], 'unbound names are never delivered to the frame');
  assert.equal('hidden' in payload.values, false);
  assert.equal(await pane.locator('[data-block="level"] progress').getAttribute('value'), '4');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no overflow at 320px');
  await shot('values-320');

  // A later reply updates the same bindings in place: no iframe reload, literal markup as text.
  await composer.fill('Please second turn.');
  await tap('Send');
  await waitFor(() => viewText('status', 'p'), '<b>Midnight</b>');
  await waitFor(() => decoText('label'), '<b>Midnight</b>');
  await waitFor(() => decoText('level'), '12');
  assert.equal(await pane.locator('[data-block="status"] b').count(), 0, 'panel renders literal markup as text');
  assert.equal(await deco.locator('#label b').count(), 0, 'decoration renders literal markup as text');
  // The native meter clamps to its range; the decoration shows the raw bound value.
  assert.equal(await pane.locator('[data-block="level"] progress').getAttribute('value'), '10');
  assert.equal(await deco.evaluate(() => window.__token), token, 'value changes never replace the decoration frame');
  assert.equal(await deco.evaluate(() => window.__boots), 1);
  assert.equal((await deco.evaluate(() => window.__payload)).revision, 2);

  // Selecting the earlier reply shows that branch's values without touching the other branch.
  const latest = core.state().chats.find((c) => c.id === chat.id).leaf;
  const path = core.thread(chat.id).turns;
  const earlier = path.find((turn) => turn.role === 'assistant' && turn.content.includes('lights settle'));
  assert.ok(earlier);
  await core.action('select', { chat: chat.id, turn: earlier.id });
  await waitFor(() => viewText('status', 'p'), 'Evening');
  await waitFor(() => decoText('label'), 'Evening');
  await waitFor(() => decoText('level'), '4');
  assert.equal(await deco.evaluate(() => window.__token), token);
  assert.equal(await pane.locator('[data-block="level"] progress').getAttribute('value'), '4');

  // Returning to the newer reply restores its own values in both displays.
  await core.action('select', { chat: chat.id, turn: latest });
  await waitFor(() => decoText('label'), '<b>Midnight</b>');
  await waitFor(() => viewText('status', 'p'), '<b>Midnight</b>');
  assert.equal(await deco.evaluate(() => window.__token), token);

  // Desktop width keeps the combined display working and the iframe mounted.
  await screen(1280);
  await p.locator('.liveView').first().waitFor();
  await waitFor(() => decoText('label'), '<b>Midnight</b>');
  assert.equal(await deco.evaluate(() => window.__token), token);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no overflow at 1280px');
  await shot('values-1280');

  // Reloading re-creates the frame and the handshake delivers the current branch values again.
  await p.reload();
  await p.waitForSelector('.composer textarea');
  await waitFor(() => decoText('label'), '<b>Midnight</b>');
  await waitFor(() => decoText('level'), '12');
  await waitFor(() => viewText('status', 'p'), '<b>Midnight</b>');
  const reloaded = await (await frame()).evaluate(() => window.__boots);
  assert.equal(reloaded, 1);
  assert.equal(await composer.inputValue(), '');
}
