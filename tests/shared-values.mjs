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


const broadcastScene = {
  title: 'Broadcast desk',
  theme: 'dusk',
  layout: 'stack',
  blocks: [
    { id: 'signal', type: 'meter', label: 'Signal', value: 20, max: 100, bind: 'signal' },
    { id: 'actions', type: 'choices', label: 'Next cue', items: ['Check mic', 'Cue track', 'Read listener note'] },
  ],
};

const broadcastDecoration = `<style>#desk{color:white;font:16px sans-serif}</style>
<div id="desk"><span id="banner" data-bloom="banner">Off air</span></div>`;

const dashboardScene = {
  title: 'Deploy board',
  theme: 'sea',
  layout: 'stack',
  blocks: [
    { id: 'progress', type: 'meter', label: 'Rollout', value: 10, max: 100, bind: 'rollout' },
    { id: 'ops', type: 'choices', label: 'Release step', items: ['Run smoke test', 'Promote canary'] },
  ],
};

const dashboardDecoration = `<style>#board{color:white;font:16px sans-serif}</style>
<div id="board"><span id="release" data-bloom="release">Idle</span></div>`;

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
  } else if (lastUser.includes('broadcast setup')) {
    if (steps === 0) message = { content: null, tool_calls: [call('view_create', broadcastScene, 'bc-view-1')] };
    else if (steps === 1) {
      message = {
        content: null,
        tool_calls: [call('values_set', { revision: 0, set: { banner: 'On air · Studio A', signal: 72 } }, 'bc-val-1')],
      };
    } else message = { content: 'The studio desk warms up and the signal steadies.' };
  } else if (lastUser.includes('Cue track')) {
    if (steps === 0) {
      message = {
        content: null,
        tool_calls: [call('values_set', { revision: 1, set: { banner: 'Track 4 playing', signal: 88 } }, 'bc-val-2')],
      };
    } else message = { content: 'Track 4 fades in smoothly across the monitor.' };
  } else if (lastUser.includes('dashboard setup')) {
    if (steps === 0) message = { content: null, tool_calls: [call('view_create', dashboardScene, 'db-view-1')] };
    else if (steps === 1) {
      message = {
        content: null,
        tool_calls: [call('values_set', { revision: 0, set: { release: 'v2.4 staging', rollout: 55 } }, 'db-val-1')],
      };
    } else message = { content: 'Canary checks are green on staging.' };
  } else if (lastUser.includes('slow stream')) {
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const chunks = Array.from({ length: 40 }, (_, i) => `segment-${i + 1} `);
        for (const piece of chunks) {
          controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`));
          await new Promise((r) => setTimeout(r, 140));
        }
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`));
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  } else message = { content: 'Ready.' };
  return Response.json({
    choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
  });
}

export async function checkValues(p, core, shot) {
  const press = 'tap';
  const tap = (name) => p.getByRole('button', { name, exact: true }).first()[press]();
  const layout = async (name) => {
    await tap('Chat layout');
    await p.locator('.bPresentation').getByRole('button', { name, exact: true }).tap();
  };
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
  await p.goto('/');
  await p.waitForSelector('.composer textarea');
  // A fresh tab offers previously saved chat HTML without auto-launching it.
  assert.equal(await p.locator('iframe.decoration').count(),0);
  await tap('Chat menu');
  await tap('Restore chat theme');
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
  await p.locator('article', { hasText: earlier.content }).getByRole('button', { name: 'Message actions' }).tap();
  await tap('Reply from here');
  await waitFor(() => viewText('status', 'p'), 'Evening');
  await waitFor(() => decoText('label'), 'Evening');
  await waitFor(() => decoText('level'), '4');
  assert.equal(core.thread(chat.id).chat.leaf, latest, 'local preview keeps the selected reply');
  await tap('Return to branch');
  await waitFor(() => decoText('label'), '<b>Midnight</b>');
  await waitFor(() => viewText('status', 'p'), '<b>Midnight</b>');
  assert.equal(await deco.evaluate(() => window.__token), token, 'preview uses the existing decoration frame');

  // A saved branch change from another client also updates both displays.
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

  // --- Compact desktop chat fixture 1 (Broadcast desk: decoration text + panel-only meter & choices) ---
  await screen(1280);
  // The room frame survives a chat switch. Its values must not.
  await core.action('desktopDecoration',{room:room.id,scope:'room',html:decorationHtml});
  await core.action('desktopDecoration',{room:room.id,chat:chat.id,scope:'chat',html:null});
  await p.locator('iframe.decoration[src*="scope=room"]').waitFor();
  await waitFor(() => decoText('level'), '12');
  const roomFrame = await frame();
  const roomToken = await roomFrame.evaluate(() => window.__token);
  const beforeBcIds = new Set(core.state().chats.map((c) => c.id));
  await tap('New chat');
  await waitFor(() => core.state().chats.length, beforeBcIds.size + 1);
  await waitFor(() => decoText('label'), 'Waiting');
  await waitFor(() => decoText('level'), '0');
  assert.equal(await roomFrame.evaluate(() => window.__token),roomToken);
  const bcChat = { chat: core.state().chats.find((c) => !beforeBcIds.has(c.id)).id };
  await core.action('desktopDecoration', {
    room: room.id,
    chat: bcChat.chat,
    scope: 'chat',
    html: broadcastDecoration,
  });
  await p.waitForTimeout(150);

  await composer.fill('Please broadcast setup.');
  await tap('Send');
  await pane.waitFor();
  await waitFor(() => pane.locator('[data-block="signal"] progress').getAttribute('value'), '72');
  const bcFrame = async () => {
    for (let i = 0; i < 150; i++) {
      const found = p.frames().find((f) => f.url().includes('/api/decoration'));
      if (found) {
        const hasBanner = await found.evaluate(() => !!document.querySelector('#banner')).catch(() => false);
        if (hasBanner) return found;
      }
      await p.waitForTimeout(20);
    }
    throw Error('Broadcast decoration frame did not load.');
  };
  await waitFor(async () => (await bcFrame()).locator('#banner').textContent(), 'On air · Studio A');

  // Step 1 baseline check: Toggle chat hides full chat & LiveView while decoration remains
  await tap('Toggle chat');
  assert.equal(await p.locator('.chat').count(), 0, 'Toggle chat hides full chat');
  assert.equal(await p.locator('.liveView').count(), 0, 'Toggle chat unmounts full live view');
  assert.equal(await (await bcFrame()).locator('#banner').textContent(), 'On air · Studio A');
  await tap('Toggle chat');
  await p.waitForSelector('.composer textarea');

  // Dialogue keeps the decoration inert and exposes the latest reply, meter and choices.
  await layout('Dialogue');
  await p.locator('.chat.compact').waitFor();
  assert.equal(await p.locator('.chat.compact .streamWrap').count(), 0, 'compact mode hides full transcript');
  assert.equal(await p.locator('.liveView').count(), 0, 'compact mode does not render full LiveView overlay');
  assert.equal(await p.locator('.decoration').evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
  await waitFor(() => p.locator('.compactReply').textContent(), 'The studio desk warms up and the signal steadies.');
  assert.equal(await p.locator('.compactView [data-block="signal"] progress').getAttribute('value'), '72');
  await shot('compact-desktop-1280');

  // Choice appends to existing draft without sending
  const turnsBeforeChoice = core.thread(bcChat.chat).turns.length;
  await composer.fill('Note:');
  await p.locator('.compactView .viewChoices button', { hasText: 'Cue track' }).tap();
  assert.equal(await composer.inputValue(), 'Note:\nCue track');
  await p.waitForTimeout(150);
  assert.equal(core.thread(bcChat.chat).turns.length, turnsBeforeChoice, 'choice click must not auto-send');

  // Submit once -> single delivery, updates reply, meter, and decoration
  await tap('Send');
  await waitFor(() => p.locator('.compactReply').textContent(), 'Track 4 fades in smoothly across the monitor.');
  await waitFor(() => p.locator('.compactView [data-block="signal"] progress').getAttribute('value'), '88');
  await waitFor(async () => (await bcFrame()).locator('#banner').textContent(), 'Track 4 playing');
  assert.equal(core.thread(bcChat.chat).turns.length, turnsBeforeChoice + 2, 'one user action produces one exchange');
  assert.equal(await composer.inputValue(), '');

  // Hide on this device is respected in compact view, then re-enabled via Chat menu -> Live view
  await p.locator('.compactView .viewName').tap();
  await p.getByRole('button', { name: 'Hide on this device' }).tap();
  assert.equal(await p.locator('.compactView').count(), 0, 'Hide on this device hides compact live view');
  await tap('Chat menu');
  await p.getByRole('button', { name: 'Live view' }).tap();
  await p.getByRole('button', { name: 'Auto' }).tap();
  if (await p.locator('.pop').count()) await p.keyboard.press('Escape');
  await p.locator('.compactView').waitFor();

  // Desktop Hide -> Toggle chat preserves Compact mode
  await layout('Hide chat');
  assert.equal(await p.locator('.chat.compact').count(), 0, 'Hide chat hides compact pane');
  await p.locator('.taskbar button[aria-label="Toggle chat"]').tap();
  await p.locator('.chat.compact').waitFor();

  // Active stream survives switching between Compact and Full chat, and Stop truly aborts the running job
  const turnsBefore = await p.evaluate(async () => {
    const st = await (await fetch('/api/state')).json();
    const chatId = st.chats[0].id;
    const th = await (await fetch('/api/thread?id=' + encodeURIComponent(chatId))).json();
    return th.turns.length;
  });
  await composer.fill('Run slow stream now.');
  await tap('Send');
  await p.locator('.composer button.stopCompose').waitFor();
  const runningJobId = await p.evaluate(async () => {
    const st = await (await fetch('/api/state')).json();
    return st.jobs.find((j) => j.status === 'running')?.id || '';
  });
  assert.ok(runningJobId, 'stream job is running before Stop');
  await tap('Full chat');
  await p.locator('.streamWrap').waitFor();
  assert.ok(await p.locator('.composer button.stopCompose').isVisible(), 'active stream survives compact -> full');
  await layout('Dialogue');
  await p.locator('.chat.compact').waitFor();
  assert.ok(await p.locator('.composer button.stopCompose').isVisible(), 'active stream survives full -> compact');
  await p.locator('.composer button.stopCompose').tap();
  await p.locator('.composer button.stopCompose').waitFor({ state: 'detached' });
  const afterStop = await p.evaluate(async (jobId) => {
    const st = await (await fetch('/api/state')).json();
    const chatId = st.chats[0].id;
    const th = await (await fetch('/api/thread?id=' + encodeURIComponent(chatId))).json();
    const job = (st.jobs || []).find((j) => j.id === jobId) || (th.runs || []).find((r) => r.id === jobId);
    return {
      running: st.jobs.some((j) => j.status === 'running'),
      jobStatus: job?.status || '',
      turnCount: th.turns.length,
    };
  }, runningJobId);
  assert.equal(afterStop.running, false, 'job is no longer running after Stop');
  assert.equal(afterStop.jobStatus, 'stopped', 'target job transitioned to stopped');
  assert.equal(afterStop.turnCount, turnsBefore + 2, 'Stop produced exactly one user + one assistant turn (no duplicate)');

  // Phone viewports: 320px portrait, 390px portrait, short landscape 667x375
  for (const [vw, vh, label] of [
    [320, 660, 'compact-phone-320'],
    [390, 844, 'compact-phone-390'],
    [667, 375, 'compact-landscape'],
  ]) {
    await p.setViewportSize({ width: vw, height: vh });
    await p.waitForTimeout(120);
    assert.equal(await p.locator('.chat.compact').count(), 1, `compact mode persists without fallback at ${label}`);
    assert.ok(await p.locator('.compactView').isVisible(), `compactView visible at ${label}`);
    assert.ok(await composer.isVisible(), `composer visible at ${label}`);
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      false,
      `no horizontal overflow at ${label}`,
    );
    await shot(label);
  }

  // Return to full chat and clear desktop (peek) on phone
  await p.setViewportSize({ width: 390, height: 844 });
  await tap('Full chat');
  await p.locator('.streamWrap').waitFor();
  await layout('Dialogue');
  await p.locator('.chat.compact').waitFor();
  await layout('Hide chat');
  await p.locator('.chat.peek').waitFor();
  await tap('Chat');
  await p.locator('.chat.compact').waitFor();

  // --- Compact desktop chat fixture 2 (Deploy board: unrelated fixture + draft isolation + reference pane + reload) ---
  await screen(1280);
  if (await p.locator('.chat.compact').count()) await tap('Full chat');
  const beforeDbIds = new Set(core.state().chats.map((c) => c.id));
  await tap('New chat');
  await waitFor(() => core.state().chats.length, beforeDbIds.size + 1);
  const dbChat = { chat: core.state().chats.find((c) => !beforeDbIds.has(c.id)).id };
  await core.action('desktopDecoration', {
    room: room.id,
    chat: dbChat.chat,
    scope: 'chat',
    html: dashboardDecoration,
  });
  await p.waitForTimeout(150);

  await composer.fill('Please dashboard setup.');
  await tap('Send');
  await pane.waitFor();
  await waitFor(() => pane.locator('[data-block="progress"] progress').getAttribute('value'), '55');
  await layout('Dialogue');
  await p.locator('.chat.compact').waitFor();
  await composer.fill('Draft for dashboard only');
  await p.locator('.compactView .viewChoices button', { hasText: 'Promote canary' }).tap();
  assert.equal(await composer.inputValue(), 'Draft for dashboard only\nPromote canary');
  await shot('compact-dashboard-1280');

  // Switch back to full + open reference pane (Side by side) and verify no cross-chat draft leak
  await tap('Full chat');
  await layout('Side by side');
  const secondComposer = p.locator('[data-pane="second"] .composer textarea');
  await secondComposer.waitFor();
  assert.notEqual(await secondComposer.inputValue(), 'Draft for dashboard only\nPromote canary');
}
