import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function branchReply(body) {
  const chapter = body.messages?.at(-1).content;
  if (chapter !== 'Chapter 40' && !body.prompt)
    return Response.json({ choices: [{ text: 'Reply to ' + chapter }] });
  await sleep(12);
  if (body.prompt) return Response.json({ choices: [{ text: ' At sunrise.' }] });
  return Response.json({
    model: 'Studio/Cedar-v2',
    choices: [{ text: '<think>draft reasoning</think>The harbor lights dim.' }],
    usage: { prompt_tokens: 40, completion_tokens: 8 },
  });
}

// The selected reply is near the bottom of a page in both pickers.
async function conversation(core) {
  const chat = core.state().chats[0].id;
  const profile = {
    ...(await core.action('connect', { name: 'Studio', url: 'https://example.invalid/v1' })),
    context: 32000,
    reserve: 1000,
    params: {},
  };
  const current = () => core.thread(chat).chat.leaf;
  async function generate(mode, text) {
    await core.action('generate', { chat, profile, leaf: current(), mode, text });
    for (let i = 0; i < 100 && core.state().jobs[0].status === 'running'; i++) await sleep(5);
    assert.equal(core.state().jobs[0].status, 'done');
    return current();
  }
  for (let i = 1; i <= 40; i++) await generate('send', 'Chapter ' + i);
  const edit = async (i) => {
    await core.action('branch', { chat, turn: current() });
    const sample =
      i === 94
        ? ' ' + 'A long reply with several lines. '.repeat(12)
        : i === 96
          ? '\n```html\n<p>Canvas source</p>\n```'
          : '';
    return core.action('edit', { chat, turn: current(), text: 'Variation ' + i + sample });
  };
  for (let i = 1; i <= 94; i++) await edit(i);
  const selected = await generate('regen');
  await generate('regen');
  await generate('continue');
  for (let i = 95; i <= 218; i++) await edit(i);
  await core.action('disconnect', { id: profile.connection });
  const opening = core.thread(chat).turns[0];
  await core.action('branch', { chat, turn: opening.id });
  await core.action('edit', { chat, turn: current(), text: 'A different opening' });
  await core.action('select', { chat, turn: selected });
  return chat;
}

async function visibleChoice(list) {
  const current = list.locator('button[aria-pressed=true], .replyChoice[data-current]');
  assert.equal(await current.count(), 1);
  assert.ok(
    await current.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const outer = el.closest('.results, .replyList').getBoundingClientRect();
      return box.top >= outer.top - 1 && box.top + Math.min(box.height,outer.height) <= outer.bottom + 1;
    }),
    'The current choice should be visible inside the scrolling list',
  );
}

export async function checkBranches(p, core, shot, waitForPage) {
  const id = await conversation(core);
  const thread = () => core.thread(id);
  const { runs } = thread();
  assert.equal(runs.length, 43);
  const usage = core.state().modelStats;
  const draft = p.locator('.composer textarea');
  const tap = (name) => p.getByRole('button', { name, exact: true }).tap();
  const counter = p.getByRole('button', { name: 'Compare 221 replies' });
  const dialog = p.getByRole('dialog', { name: 'Compare replies' });
  const results = dialog.locator('.replyList');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  const toStudio = async () => {
    await tap('Chat layout');
    await p.locator('.bPresentation').getByRole('button',{name:'Studio',exact:true}).tap();
  };
  await p.locator('.replyPager').getByText('96 / 221').waitFor();
  assert.equal(await p.locator('.alternates, .alternatesBottom, .altFoot').count(), 0);
  assert.equal(await p.locator('.stream > article').last().locator('.replyCompare').count(), 0);
  await toStudio();
  await counter.waitFor();
  await draft.fill('Keep the lantern lit');
  await counter.tap();
  await shot('alternatives-390');
  await visibleChoice(results);
  const saved = results.locator('.replyChoice[data-current]');
  assert.match(await saved.innerText(), /Studio\/Cedar-v2/);
  assert.match(await saved.locator('.replyRate').innerText(), /^\d+\.\d tok\/s$/);
  const thinking = saved.locator('.thinkingBlock');
  assert.equal(await thinking.evaluate(el => el.open), false);
  assert.doesNotMatch(await saved.innerText(), /draft reasoning/);
  await thinking.locator('summary').tap();
  await thinking.getByText('draft reasoning', { exact: true }).waitFor();
  await thinking.locator('summary').tap();
  const continued = results.locator('.replyChoice', { hasText: /At sunrise/ });
  assert.match(await continued.innerText(), /Qwen-27B/);
  assert.match(await continued.innerText(), /~\d+\.\d tok\/s/);
  assert.doesNotMatch(await results.locator('.replyChoice',{hasText:'Variation 94'}).innerText(), /tok\/s/);
  assert.doesNotMatch(await results.innerText(), /Canvas source/);
  const search = dialog.getByLabel('Search replies');
  await search.fill('cedar');
  assert.equal(await results.locator('.replyChoice').count(), 3);
  await search.fill('Variation 217');
  assert.equal(await results.locator('.replyChoice').count(), 1);
  await search.fill('');
  await visibleChoice(results);
  await tap('Previous page');
  assert.equal(await saved.count(), 0);
  await tap('Back to #96');
  await visibleChoice(results);
  for (const [width, height] of [
    [320, 568],
    [360, 390],
    [768, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await shot('alternatives-' + width);
    await visibleChoice(results);
    assert.ok(await dialog.locator('.interior').evaluate((el) => el.scrollWidth <= el.clientWidth));
    if (height === 390) {
      await continued.scrollIntoViewIfNeeded();
      assert.ok(await continued.evaluate(el => el.getBoundingClientRect().top < innerHeight));
    }
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await tap('Dismiss');

  await tap('Chat menu');
  await tap('System prompt & author’s note');
  await p
    .getByRole('dialog', { name: 'System prompt & author’s note' })
    .getByText(/Only this branch of this chat/)
    .waitFor();
  await shot('branch-prompt');
  await tap('Dismiss');
  await tap('Chat menu');
  await tap('Chats & branches');
  await tap('Open chat manager');
  await tap('Branches');
  const tree = p.locator('.page[aria-label="Branches"]');
  const branches = tree.locator('.results');
  await waitForPage('Branches');
  await visibleChoice(branches);
  assert.ok(
    await branches.evaluate((el) => el.scrollWidth <= el.clientWidth),
    'Branch previews must fit the results column',
  );
  const filter = tree.getByPlaceholder('Search branches');
  await filter.fill('Chapter 1');
  await filter.fill('');
  await visibleChoice(branches);
  await tree.getByLabel('Previous page').tap();
  await shot('browse-390');
  await tap('Back to #176');
  await visibleChoice(branches);
  await tree.getByLabel('Page', { exact: true }).selectOption('0');
  await tap('Collapse #1');
  assert.equal(await branches.locator('.treeRow').count(), 2);
  await tap('Back to #176');
  await visibleChoice(branches);
  await shot('tree-390');
  const regens = branches.locator('button.otherReplies').last();
  await regens.scrollIntoViewIfNeeded();
  assert.match(await regens.innerText(), /220 regens/);
  const before = thread().chat.leaf;
  await regens.tap();
  await branches.locator('button.otherReplies[aria-expanded=true]').waitFor();
  await shot('tree-regens');
  assert.equal(thread().chat.leaf, before);
  await regens.tap();
  await filter.fill('Variation 94');
  await branches.getByRole('button', {name:/Read full message/}).first().tap();
  await branches.locator('.treeText .prose').getByText(/A long reply with several lines/).waitFor();
  assert.equal(thread().chat.leaf, before);
  await filter.fill('');
  await visibleChoice(branches);
  const named = thread().chat.leaf;
  await tap('Options for #176');
  const star = tree.getByRole('switch', { name: 'Star branch #176', exact: true });
  await star.tap();
  await tree.locator('[aria-label="Star branch #176"][aria-checked="true"]').waitFor();
  await tap('Name branch #176');
  await p.getByLabel('Branch name', { exact: true }).fill('Midnight crossing');
  await shot('branch-name');
  await tap('Save name');
  await tree.getByText('Midnight crossing', { exact: true }).waitFor();
  assert.deepEqual(thread().labels[named], { name: 'Midnight crossing', starred: true });
  assert.equal(thread().chat.leaf, named);
  await filter.fill('midnight');
  assert.equal(await branches.locator('.treeRow').count(), 1);
  await filter.fill('');
  await tree.getByRole('switch', { name: 'Starred', exact: true }).tap();
  assert.equal(await branches.locator('.treeRow').count(), 1);
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await shot('branch-star-' + width);
    assert.ok(
      await tree.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          [...el.querySelectorAll('.treeRow,.branchFilters')].every(
            (n) => n.scrollWidth <= n.clientWidth,
          ),
      ),
    );
    await visibleChoice(branches);
  }
  await tree.getByRole('switch', { name: 'Starred', exact: true }).tap();
  await tree.getByText('Midnight crossing', { exact: true }).waitFor();
  await shot('tree-named');
  await tree.getByRole('switch', { name: 'Endings only' }).tap();
  await visibleChoice(branches);
  await filter.fill('draft reasoning');
  assert.equal(await branches.locator('button').count(), 0);
  await filter.fill('At sunrise');
  await branches.locator('.treeRow', {hasText: 'At sunrise'}).getByRole('button', {name:/Jump to message/}).tap();
  await p.locator('.stream').getByText(/At sunrise/).waitFor();
  // Choosing a branch dismisses the manager. A return to this chat keeps its search.
  await tap('Chat menu');
  await tap('Chats & branches');
  await tap('Open chat manager');
  await waitForPage('Branches');
  assert.equal(await filter.inputValue(), 'At sunrise');
  assert.equal(await tree.getByRole('switch', { name: 'Endings only' }).getAttribute('aria-checked'), 'true');
  await branches.locator('.treeRow', {hasText: 'At sunrise'}).getByRole('button', {name:/Jump to message/}).tap();
  await tree.waitFor({state:'hidden'});
  assert.equal(await draft.inputValue(), '');
  await counter.tap();
  await visibleChoice(results);
  await search.fill('midnight crossing');
  await results
    .getByText(/Midnight crossing/)
    .first()
    .waitFor();
  assert.equal(await results.locator('.replyChoice').count(), 1);
  await results.getByText('Keep the lantern lit',{exact:false}).waitFor();
  await search.fill('Variation 217');
  await results.getByRole('button', { name: 'Use reply' }).tap();
  const last = p.locator('.stream article').last();
  await last.getByText('Variation 217', { exact: true }).waitFor();
  await tap('Chat layout');
  await p.locator('.bPresentation').getByRole('button',{name:'Chat',exact:true}).tap();
  assert.equal(await draft.inputValue(), '');
  await p.reload();
  await last.getByText('Variation 217', { exact: true }).waitFor();
  // Reload starts at the newest page. Bring the greeting back before switching openings.
  assert.equal(await p.locator('.stream article').count(), 50);
  await p.getByRole('button', { name: /Load earlier messages/ }).tap();
  await p.locator('.loadEarlier').waitFor({state:'detached'});
  const start = p.locator('.stream article').first();
  await start.getByRole('button', { name: 'Openings · 2' }).tap();
  const openings = p.getByRole('dialog', {name:'Openings'});
  await openings.getByText('A different opening').waitFor();
  await openings.getByRole('button',{name:'Dismiss'}).tap();
  await openings.waitFor({ state: 'hidden' });
  await last.getByText('Variation 217', { exact: true }).waitFor();
  const arrows = last.locator('.replyTools button');
  assert.ok(
    await arrows.evaluateAll(
      (buttons) =>
        buttons.length === 4 && buttons.every((b) => b.offsetWidth >= 44 && b.offsetHeight >= 44),
    ),
  );
  await toStudio();
  for (const width of [1280, 1920]) {
    await p.setViewportSize({ width, height: 850 });
    await counter.click();
    await visibleChoice(results);
    await dialog.getByLabel('Previous page').click();
    await dialog.getByRole('button', { name: 'Back to #220' }).press('Enter');
    assert.ok(await saved.evaluate((el) => el === document.activeElement));
    await search.fill('Cedar');
    await shot('alternatives-' + width);
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(thread().runs, runs);
  assert.deepEqual(core.state().modelStats, usage);
  await inspectOtherChat(p, core, shot, waitForPage, id);
}

// The library lists conversations. Looking inside another conversation
// is read-only until a message's Jump button is pressed.
async function inspectOtherChat(p, core, shot, waitForPage, original) {
  const {room} = core.thread(original).chat;
  const {chat} = await core.action('importChat', {
    room, title:'The missing passenger', messages:[
      {role:'user',content:'Where did the passenger go?'},
      {role:'assistant',content:'A torn ticket lies on the pier. The lighthouse is still lit.'},
      {role:'user',content:'Follow the footprints to the lighthouse.'},
      {role:'assistant',content:'The keeper opens the door. '+ 'Someone has pencilled a route through the islands on the chart. '.repeat(8)},
    ],
  });
  const get = () => core.thread(chat);
  const [,, prompt, ending] = get().turns;
  await core.action('branch',{chat,turn:prompt.id});
  const other = get().chat.leaf;
  await core.action('edit',{chat,turn:other,text:'Ask the captain to check the ferry log.'});
  await core.action('select',{chat,turn:ending.id});
  await p.setViewportSize({width:390,height:844});
  await p.reload();
  const button = name => p.getByRole('button',{name,exact:true}).first();
  const draft = p.locator('.composer textarea').first();
  await draft.fill('Keep the map on my desk');
  await button('Chat menu').tap();
  await button('Chats & branches').tap();
  await button('Open chat manager').tap();
  await waitForPage('Chats');
  const entry = p.locator('.chatLibrary .results button',{hasText:'The missing passenger'});
  assert.equal(await entry.count(),1);
  await shot('conversation-list');
  await entry.tap();
  await waitForPage('Branches');
  const tree = p.locator('.window .branchBrowser');
  await tree.getByText('The missing passenger',{exact:true}).waitFor();
  const rows = tree.locator('.results .treeRow');
  assert.equal(await rows.count(),5);
  assert.equal(await tree.getByText(/A torn ticket/).count(),1);
  await tree.getByText('2 branches').tap();
  assert.equal(await rows.count(),2);
  await tree.getByText('2 branches').tap();
  assert.equal(await rows.count(),5);
  await shot('conversation-fork');
  const read = tree.getByRole('button',{name:'Read full message #4'});
  await read.tap();
  await tree.locator('.treeText .prose').getByText(/keeper opens the door/).waitFor();
  await tree.getByRole('button',{name:'Collapse message #4'}).tap();
  assert.equal(get().chat.leaf, ending.id);
  assert.equal(await p.evaluate(room=>JSON.parse(localStorage.getItem('bloom-a.active'))[room],room),original);
  assert.equal(await draft.inputValue(),'Keep the map on my desk');
  await tree.getByRole('button',{name:'Jump to message #5'}).tap();
  await p.locator('.stream').getByText(/Ask the captain/).waitFor();
  assert.equal(get().chat.leaf,other);
  await button('Branches · 2').tap();
  const choices = p.locator('.branchChoice');
  assert.equal(await choices.count(),2);
  await shot('conversation-switch');
  await choices.filter({hasText:'keeper opens'}).tap();
  await p.locator('.stream').getByText(/keeper opens/).waitFor();
  assert.equal(get().chat.leaf,ending.id);
  await p.locator('.chat .tabs .tab').first().getByRole('button').first().tap();
  await p.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='Keep the map on my desk');
}
