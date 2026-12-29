import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { checkWindowDrag } from './window-drag.mjs';

export async function checkBloomB(page, core, story, requests, shot) {
  const { id: chat, room } = core.state().chats[0];
  await core.action('renameChat', { chat, title:'Last ferry' });
  const { chat: other } = await core.action('new', { room });
  await core.action('renameChat', { chat:other, title:'Engine room' });
  const { connection, model } = await core.action('connect', { name:'Local', url:'https://sample.invalid/v1' });
  await core.action('saveCustomModel', { name:'Night watch', connection, model, tuning:{ temperature:0.65 } });
  await page.addInitScript(({ chat, room, other, model }) => {
    if (window.top !== window) return;
    const prefs = {room, active:{[room]:chat}, tabs:{[room]:[chat,other]}, model};
    for (const [key,value] of Object.entries(prefs)) {
      if (!localStorage.getItem('bloom-a.'+key)) localStorage.setItem('bloom-a.'+key, JSON.stringify(value));
    }
  }, { chat, room, other, model:connection+':'+model });

  const pane = page.locator('[data-pane="first"]');
  const input = pane.locator('.composer textarea');
  const click = (name, scope=page) => scope.getByRole('button', { name, exact:true }).first().click();
  const mode = async (name) => {
    await click('Chat layout',pane);
    await click(name,page.locator('.bPresentation'));
  };
  const size = async (width,height) => {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(350);
  };
  const visible = async () => {
    await input.waitFor();
    await input.click({trial:true});
    const box = await input.boundingBox();
    const parent = await pane.boundingBox();
    assert.ok(parent.height >= 100 && parent.x>=0 && parent.x + parent.width<=page.viewportSize().width+1);
    assert.ok(box.height>=35 && box.y>=parent.y && box.y+box.height<=parent.y+parent.height+1);
    assert.ok(await input.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
    }), 'Composer must be usable');
  };
  await size(1280,800);
  await page.goto('/');
  await visible();
  assert.ok((await pane.boundingBox()).x<20);
  const width=await pane.getByRole('separator',{name:'Chat width'}).boundingBox();
  const originalWidth=(await pane.boundingBox()).width;
  await page.mouse.move(width.x+2,width.y+60);
  await page.mouse.down();
  await page.mouse.move(width.x+62,width.y+60,{steps:4});
  await page.mouse.up();
  assert.equal((await pane.boundingBox()).width,originalWidth+60);
  const handle=pane.getByRole('separator',{name:'Chat width'});
  for(let i=0;i<3;i++) await handle.press('ArrowLeft');
  assert.equal((await pane.boundingBox()).width,originalWidth);
  await input.fill('Keep my place.');
  await click('Chat layout',pane);
  await shot('positions');
  await click('Dock right');
  assert.ok((await pane.boundingBox()).x>600);
  await mode('Window');
  const frame = await pane.boundingBox();
  assert.ok(frame.x>100 && frame.x<600);
  await page.waitForTimeout(280);
  const head = await pane.locator('.bChatHead').boundingBox();
  await page.mouse.move(head.x+head.width/2,head.y+18);
  await page.mouse.down();
  await page.mouse.move(head.x+head.width/2+65,head.y+22,{steps:4});
  await page.mouse.up();
  await page.waitForTimeout(180);
  assert.ok((await pane.boundingBox()).x>frame.x+50,'Floating chat can move');
  await mode('Dock left');
  await mode('Side by side');
  await page.locator('[data-pane="second"] .composer textarea').waitFor();
  await shot('split');
  await click('Close split',page.locator('[data-pane="second"]'));
  await mode('Dialogue');
  await visible();
  assert.equal(await input.inputValue(),'Keep my place.');
  assert.equal(requests.length,0);
  await input.fill('Look for the brass key.');
  await click('Send',pane);
  await pane.getByRole('button',{name:'Stop reply',exact:true}).waitFor();
  const thought = 'Check the coat pocket. ';
  story.write('', thought);
  const reply=pane.locator('.compactReply');
  const disclosure = pane.locator('.thinkingBlock');
  const font = locator => locator.first().evaluate(el=>{
    const style = getComputedStyle(el);
    return [style.fontFamily, style.fontSize];
  });
  const matchReply = async (reply, ...others) => {
    const expected = await font(reply);
    for (const item of others) assert.deepEqual(await font(item), expected, String(item));
  };
  await disclosure.locator('summary').waitFor();
  await shot('dialogue-thinking');
  await disclosure.locator('summary').click();
  assert.equal(await disclosure.locator('.prose').textContent(), thought);
  story.write('I found it in the lining of your coat.', 'Check the label.');
  await reply.getByText(/lining/).waitFor();
  await disclosure.getByText(/Check the label/).waitFor();
  assert.ok(await disclosure.evaluate(el=>el.open));
  await matchReply(reply.locator('.compactReplyBody'), input, disclosure.locator('.prose'));
  await disclosure.locator('summary').click();
  await shot('dialogue-writing');
  await mode('Chat');
  await pane.locator('.stream').getByText(/lining/).waitFor();
  assert.equal(await disclosure.count(),1);
  await mode('Dialogue');
  // Exercise scrolling without triggering the repeated-output guard.
  story.write(' The tag says “engine room”.' + ' We should check the ship’s log.'.repeat(20),
    Array.from({length:60}, (_, i) => ' Check room ' + (i + 1) + ' against the map.').join(''));
  await reply.getByText(/tag says/).waitFor();
  story.end();
  await pane.getByRole('button',{name:'Send',exact:true}).waitFor();
  assert.equal(requests.length,1);
  await shot('dialogue');
  await size(390,844);
  await visible();
  await disclosure.locator('summary').click();
  await disclosure.getByText(/Check the label/).waitFor();
  assert.ok(await disclosure.locator('.prose').evaluate(el=>el.scrollHeight>el.clientHeight));
  await matchReply(reply.locator('.compactReplyBody'), input, disclosure.locator('.prose'));
  await shot('phone-thought');
  await input.fill('Can we take a different way back?');
  await size(360, 360);
  await visible();
  assert.ok(await disclosure.evaluate(el=>el.scrollHeight <= el.clientHeight+1),
    'Thinking must never need a second scroll to expose the text pane');
  for (const region of [disclosure.locator('.prose'),reply]) {
    assert.ok(await region.evaluate(el=>el.clientHeight >= 40 && el.scrollHeight>el.clientHeight));
    await region.evaluate(el=>{el.scrollTop=0});
    await page.waitForFunction(el=>el.hasAttribute('data-more-below') && !el.hasAttribute('data-more-above'),
      await region.elementHandle(), {timeout:2000});
    await region.evaluate(el=>{el.scrollTop=el.scrollHeight});
    await page.waitForFunction(el=>el.hasAttribute('data-more-above') && !el.hasAttribute('data-more-below'),
      await region.elementHandle(), {timeout:2000});
  }
  await shot('phone-thought-keyboard');
  assert.ok(await disclosure.locator('summary').evaluate(el=>{
    const box=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x+12, box.y+box.height/2));
  }));
  await disclosure.locator('summary').click();
  assert.equal(await input.inputValue(),'Can we take a different way back?');
  await input.fill('');
  await size(390,844);
  await shot('phone-dialogue');
  await click('Full chat',pane);
  await shot('phone-chat');
  await visible();
  await input.fill('A note to myself');
  await openMobileApp(page, 'Workspace', 'Notes');
  const note = page.getByLabel('Note text');
  await note.fill('Check the compass.');
  await click('Chat',page.locator('nav.mobile'));
  await visible();
  assert.equal(await input.inputValue(),'A note to myself');
  await click('Chat',page.locator('nav.mobile'));
  assert.equal(await note.inputValue(),'Check the compass.');
  await click('Chat',page.locator('nav.mobile'));
  await mode('Studio');
  await visible();
  await shot('phone-studio');
  await click('Samplers',pane);
  await page.locator('.pop').getByText('Samplers',{exact:true}).first().waitFor();
  await page.keyboard.press('Escape');
  await click('Prompt',pane);
  await page.locator('.pop').getByText('Prompt inspector',{exact:true}).first().waitFor();
  await page.keyboard.press('Escape');
  await click('Compare models',pane);
  await page.locator('.bChoices label').filter({hasText:'Night watch'}).click();
  await shot('phone-compare');
  await click('Use 2 models');
  assert.equal(requests.length,1);
  await input.fill('Which way to the radio?');
  await click('Send to 2',pane);
  const pair = pane.locator('.studioRound').last();
  await pair.getByText(/loose board/).waitFor();
  await pair.getByText(/old radio/).waitFor();
  assert.equal(await page.locator('.replySheet').count(),0);
  assert.equal(await pair.locator('[data-reply]').count(),2);
  assert.equal(await pair.getByText('Night watch', {exact:true}).count(),1);
  const boxes = () => pair.locator('[data-reply]').evaluateAll(rows => rows.map(row=>row.getBoundingClientRect().toJSON()));
  const [upper,lower] = await boxes();
  assert.ok(upper.bottom <= lower.top && upper.x === lower.x, 'Stack the two answers on phones');
  assert.equal(requests.length,3);
  await shot('phone-replies');
  await size(320,568);
  await visible();
  await shot('small-studio');
  await size(812,375);
  await visible();
  await shot('landscape');
  await size(1280,800);
  await visible();
  await shot('studio');
  const [left,right] = await boxes();
  assert.ok(left.right <= right.left && left.y === right.y, 'Align both model answers across a wide pane');
  await mode('Chat');
  await shot('desktop');
  assert.equal(await pane.getByRole('button',{name:'Send',exact:true}).count(),1);
  await mode('Dialogue');
  assert.equal(await pane.getByRole('button',{name:'Send',exact:true}).count(),1);
  await mode('Studio');
  assert.equal(await pane.getByRole('button',{name:'Send to 2',exact:true}).count(),1);
  assert.equal(requests.length,3);
  await mode('Chat');
  await checkWindowDrag(page,pane,mode,shot);

  // Small text must change the rendered replies as well as the slider number.
  if (await page.locator('.chat.peek').isVisible()) await click('Chat',page.locator('nav.mobile'));
  await visible();
  const px = locator => locator.first().evaluate(el=>getComputedStyle(el).fontSize);
  const assistant = pane.locator('.stream article:not(.user) .body > .prose');
  const user = pane.locator('.stream article.user .body > .prose');
  const reasoning = pane.locator('.thinkingBlock > .prose');
  await matchReply(assistant, user, input, reasoning);
  const sharedLook = core.state().desktopAppearances;
  const sharedWrites = [];
  page.on('request', r => {
    if (r.url().endsWith('/api/desktopAppearance')) sharedWrites.push(r.url());
  });
  await input.fill('Keep this draft.\nThis is line two.\nOne more line.');
  await click('Chat menu',pane);
  await click('Appearance');
  await click('Framing & text');
  const slider = page.locator('.pop').getByRole('slider', {name:/Text size/});
  assert.equal(await slider.getAttribute('min'), '8');
  await slider.fill('22');
  await matchReply(assistant, user, input, reasoning);
  const tallDraft = (await input.boundingBox()).height;
  for (const value of ['10','9','8']) {
    await slider.fill(value);
    assert.equal(await px(assistant), value+'px');
    await matchReply(assistant, user, input, reasoning);
  }
  assert.ok((await input.boundingBox()).height < tallDraft);
  assert.match(await input.inputValue(), /One more line/);
  await shot('phone-size-control');
  await click('Dismiss');
  await input.fill('');
  await shot('phone-small-text');
  await mode('Studio');
  assert.equal(await px(pair.locator('.prose')), '8px');
  await matchReply(pair.locator('.studioAnswer > .prose'), input, reasoning);
  await mode('Dialogue');
  assert.equal(await px(pane.locator('.compactReplyBody')), '8px');
  await matchReply(pane.locator('.compactReplyBody'), input);
  await mode('Chat');
  await size(1280,800);
  await page.reload();
  await assistant.first().waitFor();
  assert.equal(await px(assistant), '8px');
  await matchReply(assistant, user, input, reasoning);
  await shot('desktop-small-text');
  assert.deepEqual(sharedWrites, []);
  assert.deepEqual(core.state().desktopAppearances, sharedLook);

  // A second browser profile shares the conversation but has its own reading
  // size. A second tab of the original profile follows changes and resets.
  const phone = await page.context().browser().newPage({
    ignoreHTTPSErrors:true, hasTouch:true, viewport:{width:320,height:660},
  });
  const tab = await page.context().newPage();
  const baseSize = p => p.locator('main').evaluate(el=>getComputedStyle(el).getPropertyValue('--size').trim());
  const waitSize = (p, size) => p.waitForFunction(value=>
    document.querySelector('main')?.style.getPropertyValue('--size') === value, size, {timeout:5000});
  try {
    await core.action('desktopAppearance', {scope:'room', room, look:{size:12, font:'JetBrains Mono'}});
    const theme = core.state().desktopAppearances;
    await phone.context().addCookies(await page.context().cookies());
    await phone.addInitScript(({room,chat})=>{
      localStorage.setItem('bloom-a.active',JSON.stringify({[room]:chat}));
      localStorage.setItem('bloom-a.ui', JSON.stringify({iosInputs:true}));
    },{room,chat});
    phone.setDefaultTimeout(5000);
    await Promise.all([phone.goto(page.url()),tab.goto(page.url())]);
    await waitSize(tab,'8px');
    await waitSize(phone,'12px');
    await phone.locator('.stream article.user').getByText('Look for the brass key.').waitFor();
    const phoneInput = phone.locator('.composer textarea');
    const phoneReply = phone.locator('.stream article:not(.user) .body > .prose');
    assert.equal(await px(phoneInput),'16px');
    assert.equal(await px(phoneReply),'12px');
    assert.match((await font(phoneInput))[0], /JetBrains Mono/);
    for (const name of ['Chat menu','Appearance','Framing & text']) {
      await phone.getByRole('button',{name,exact:true}).first().tap();
    }
    const phoneSlider = phone.getByRole('slider', {name:'Text size'});
    await phoneSlider.fill('17');
    await matchReply(phoneReply,phoneInput,phone.locator('.thinkingBlock > .prose'));
    assert.equal(await baseSize(phone),'17px');
    assert.equal(await baseSize(page),'8px');
    assert.ok(await phone.locator('.pop .page[aria-label="Framing & text"]').evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    if (process.env.SHOTS) await phone.screenshot({path:process.env.SHOTS+'/phone-size-320.png'});
    await phone.reload();
    await waitSize(phone,'17px');
    await click('Chat menu',pane);
    await click('Appearance');
    await click('Framing & text');
    await slider.fill('10');
    await waitSize(tab,'10px');
    await click('Reset text size to theme');
    await waitSize(tab,'12px');
    assert.equal(await px(assistant),'12px');
    await matchReply(assistant, user, input, reasoning);
    assert.match((await font(input))[0], /JetBrains Mono/);
    assert.equal(await baseSize(phone),'17px');
    assert.deepEqual(core.state().desktopAppearances,theme);
    assert.deepEqual(sharedWrites, []);
  } finally {
    await phone.close();
    await tab.close();
  }
}
