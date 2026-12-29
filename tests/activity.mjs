import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

export function activityReply(body, requests, signal) {
  requests.push(body);
  if (requests.length === 4)
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const message =
    body.messages.at(-1).role === 'tool'
      ? { content: 'Trip planned.', reasoning: 'The route is ready.' }
      : {
          reasoning: 'Check the route and the saved preferences.',
          tool_calls: [
            ['notes_list', { query: 'private query' }],
            ['memory_search', { query: 'private query' }],
            ['character_read', { field: 'creator_notes' }],
            ['view_read', {}],
          ].map(([name, args], i) => ({
            id: 'call-' + i,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })),
        };
  return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
}

export async function checkActivity(p, core, shot, requests) {
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  const panel = p.getByRole('region', { name: 'Chat activity' });
  const draft = p.locator('.composer textarea').first();
  const capture = async (name) => {
    for (const width of [320, 360, 768, 1280, 1920, 390]) {
      await p.setViewportSize({ width, height: width === 320 ? 568 : width === 768 ? 390 : 844 });
      await panel.waitFor();
      await shot(name + '-' + width);
      const bad = await panel.evaluate((el) =>
        [el, ...el.querySelectorAll('button,select,summary,li,strong')]
          .filter(
            (n) =>
              n.offsetWidth &&
              ((n.clientWidth && n.scrollWidth > n.clientWidth + 1) ||
                n.getBoundingClientRect().right > innerWidth + 1 ||
                n.getBoundingClientRect().left < -1 ||
                (innerWidth <= 390 && n.matches('button,select,summary') && (n.offsetHeight < 44 || n.offsetWidth < 44))),
          )
          .map((n) => [n.innerText, n.offsetHeight, n.scrollWidth, n.clientWidth]),
      );
      assert.deepEqual(bad, [], name + ' at ' + width);
    }
  };

  await core.action('connect', { name: 'Test', url: 'https://activity.invalid/v1' });
  const { id: chat, room } = core.state().chats[0];
  const note = await core.action('note', { room, title: 'Private note', body: 'private query' });
  await core.action('notesAccess', { chat, room, scope: 'once', notes: [note.id], expected: [] });
  await core.action('memoryProfile', { room, enabled: true });
  await core.action('viewAccess', { chat, enabled: true, expected: null });
  await core.action('characterAccess', { room, mode: 'images', expected: null });
  await core.action('comfyGrant', { room, enabled: true, confirm: true });

  await p.setViewportSize({ width: 320, height: 568 });
  await p.goto('/');
  await openMobileApp(p, 'System tools', 'Settings', 'tap');

  // Inspect active tools directly on Settings -> AI Access (no circular read-only duplicate Permissions screen)
  const aiPage = p.locator('.page[aria-label="AI Access"]:visible').first();
  await aiPage.waitFor();
  const web = 'HTML Apps';
  const host = 'Pi Agent & shell';
  const switchFor = (name, checked) => aiPage.getByRole('switch', { name, exact:true, checked });
  const toggle = async (name, checked) => {
    await switchFor(name, !checked).tap();
    await switchFor(name, checked).waitFor();
  };
  const activeTools = () => aiPage.locator('.toolNames code').textContent();
  await toggle(web, true);
  await switchFor(host, false).waitFor();
  assert.match(await activeTools(), /pi_build_webapp/);
  assert.doesNotMatch(await activeTools(), /pi_bash|pi_task|\bpi_(read|write|edit)\b/);
  for (const width of [320, 360, 390, 412]) {
    await p.setViewportSize({width,height:width === 320 ? 568 : 844});
    await switchFor(web, true).scrollIntoViewIfNeeded();
    for (const toggle of [switchFor(web, true),switchFor(host, false)]) {
      assert.ok(await toggle.evaluate(el => el.offsetHeight >= 44 && el.scrollWidth <= el.clientWidth + 1 &&
        el.getBoundingClientRect().right <= innerWidth + 1), 'Phone permission row fits at ' + width);
    }
    await shot('web-app-access-' + width);
  }
  await p.setViewportSize({width:320,height:568});
  await toggle(host, true);
  await toggle(web, false);
  assert.match(await activeTools(), /pi_task/);
  assert.doesNotMatch(await activeTools(), /pi_build_webapp/);
  await toggle(host, false);
  assert.doesNotMatch(await activeTools(), /\bpi_/);
  await aiPage.locator('summary').filter({ hasText: /Tools active for next reply/ }).tap();
  const tools = await aiPage.locator('code').innerText();
  assert.match(tools, /notes_read/);
  assert.doesNotMatch(tools, /comfy_set_wallpaper/);

  // Open Chat activity directly
  await tap('Chat activity');
  await panel.getByText('No tool activity in this chat yet.').waitFor();
  assert.equal(requests.length, 0);
  await capture('overview');
  await tap('Back to AI Access');
  await tap('Chat');

  await draft.fill('Plan a trip');
  await tap('Send');
  await p.getByText('Trip planned.', { exact: true }).waitFor();
  const thinking = p.locator('.chat .thinkingBlock').last();
  await thinking.locator('summary').tap();
  assert.match(await thinking.innerText(), /Check the route[\s\S]*List room notes[\s\S]*Search memories[\s\S]*The route is ready/);
  assert.doesNotMatch(await thinking.innerText(), /Unknown action|Private note|private query|creator_notes/);
  for (const width of [320,360,390,768,1280,1920]) {
    await p.setViewportSize({width,height:844});
    await thinking.scrollIntoViewIfNeeded();
    await shot('reply-steps-'+width);
    if (process.env.SHOTS) writeFileSync(process.env.SHOTS+'/reply-steps-'+width+'.json',
      JSON.stringify(await thinking.locator('summary, .replyStep, .stepAction').evaluateAll(nodes =>
        nodes.map(el => {
          const {x,y,width,height} = el.getBoundingClientRect();
          return [el.innerText, x,y,width,height];
        }))));
    assert.ok(await thinking.evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
      Array.from(el.querySelectorAll('.stepAction')).every(row=>row.scrollWidth<=row.clientWidth+1)));
  }
  await p.setViewportSize({width:320,height:568});
  await thinking.locator('summary').tap();
  await draft.fill('Unsent draft');
  await tap('Chat menu');
  await tap('Activity');
  await panel.getByText('Read live view').waitFor();
  assert.equal(await panel.locator('li').count(), 4);
  assert.equal(await panel.locator('.actionGroup').count(), 1);
  assert.equal(tools, requests[0].tools.map((t) => t.function.name).join(', '));
  assert.doesNotMatch(await panel.innerText(), /Private note|private query|Unsent draft/);
  await capture('activity');

  await p.setViewportSize({ width: 320, height: 568 });
  const headerStyle = await panel.locator('.activityHeader strong').first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      whiteSpace: cs.whiteSpace,
      textOverflow: cs.textOverflow,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    };
  });
  assert.notEqual(headerStyle.whiteSpace, 'nowrap');
  assert.notEqual(headerStyle.textOverflow, 'ellipsis');
  assert.ok(headerStyle.scrollWidth <= headerStyle.clientWidth + 1);

  await panel.getByLabel('Filter by app').selectOption('memory');
  assert.equal(await panel.locator('li').count(), 1);
  await panel.getByLabel('Filter by app').selectOption('');

  const answer = core.thread(chat).chat.leaf;
  await core.action('select', { chat, turn: core.thread(chat).turns.find((t) => t.id === answer).parent });
  await panel.getByText(/Other branch/).first().waitFor();
  await panel.getByLabel('Filter by branch').selectOption('current');
  await panel.getByText('No recent matches.').waitFor();
  await core.action('select', { chat, turn: answer });
  await panel.getByText('Read live view').waitFor();
  await tap('Back to chat menu');
  await tap('Dismiss');
  assert.equal(await draft.inputValue(), 'Unsent draft');
  assert.equal(requests.length, 2);

  await p.setViewportSize({ width: 320, height: 568 });
  await tap('Send');
  await tap('Chat menu');
  await tap('Activity');
  await panel.getByText('Reply running').waitFor();
  await panel.getByRole('button', { name: 'Stop reply' }).tap();
  await panel.getByText('Reply stopped').waitFor();
  await panel.getByText('Message unavailable').waitFor();
  assert.equal(core.thread(chat).recentActions[0].reply, 'stopped');
  assert.equal(requests.length, 4);
}
