import assert from 'node:assert/strict';

export async function checkChatReading(p, core, story, shot, requests) {
  const chat = core.state().chats[0].id;
  await core.action('connect', { url: 'http://local.invalid/v1', name: 'Local', provider:'compatible' });
  await core.action('renameChat', {chat, title:'After the last ferry'});
  const pane = p.locator('[data-pane=first]');
  const input = pane.locator('.composer textarea');
  const stream = pane.locator('.stream');
  const button = (name, scope=pane) => scope.getByRole('button', { name, exact:true });
  const resize = async (width, height=width === 320 ? 568 : 844) => {
    await p.setViewportSize({width, height});
    await p.waitForTimeout(220);
  };
  const font = async size => {
    await p.evaluate(size => {
      const key = 'bloom-a.chatTextSize';
      localStorage.setItem(key, String(size));
      window.dispatchEvent(new StorageEvent('storage', {key}));
    }, size);
    await p.waitForFunction(size => document.querySelector('main').style.getPropertyValue('--size') === size+'px',size);
  };
  const measure = () => input.evaluate(el => {
    const style=getComputedStyle(el);
    return {width:el.clientWidth, height:el.clientHeight, content:el.scrollHeight,
      padding: parseFloat(style.paddingTop)+parseFloat(style.paddingBottom),
      line: parseFloat(style.lineHeight), pane:el.closest('.chat').clientWidth};
  });
  await resize(390);
  await p.goto('/');
  await input.fill('What did you find at the old lighthouse?');
  await button('Send').tap();
  await button('Stop reply').waitFor();
  story.write('The light was already on.','Check the notes from the harbor.');
  await stream.getByText(/already on/).waitFor();
  await shot('stream-390');
  await resize(1280);
  await shot('stream-1280');
  await resize(390);
  story.write(' *Sakura unfolds a map and smooths the damp paper with her palm.*\n\n“Someone drew a second shoreline. See where the ink changes color? That road should be underwater at high tide.”\n\nShe traces the thin blue line all the way back to the pier. “We have about twenty minutes. Want to see where it goes?”');
  story.end();
  await button('Send').waitFor();
  await stream.locator('.thinkingBlock summary').click();
  await stream.getByText('Check the notes from the harbor.').waitFor();
  await stream.locator('.thinkingBlock summary').click();
  const undersized=[];
  for (const width of [320,360,768,1280,1920,390]) {
    await resize(width);
    await shot('reading-'+width);
    if (width<=390) {
      const sizes=await pane.locator('button:visible,textarea:visible,summary:visible').evaluateAll(nodes=>nodes.map(n=>{
        const {width,height}=n.getBoundingClientRect();
        return [n.getAttribute('aria-label')||n.textContent,width,height];
      }));
      undersized.push(...sizes.filter(([,w,h])=>w<43.9 || h<43.9));
    }
    assert.ok(await pane.evaluate(el => [...el.querySelectorAll('.stream,.composer,.bChatHead,.bInputMeta,.replyTools')].every(n=>n.scrollWidth<=n.clientWidth+1)));
  }
  const duplicates=[];
  for (const width of [1280,390]) {
    await resize(width);
    await button('Chat menu').tap();
    await shot('menu-'+width);
    duplicates.push(await p.getByRole('dialog').getByRole('button',{
      name:/^(Switch model|Prompt inspector|New chat|Chats & branches)$/,
    }).count());
    await p.keyboard.press('Escape');
  }
  await font(8);
  await input.fill('One line');
  const one = await measure();
  await input.fill('Check the tide table.\nBring the blue map.\nMeet me at the pier.');
  const three = await measure();
  await shot('small-390');
  await input.fill('Bring a lantern and meet me by the steps. '.repeat(5));
  await resize(320);
  await shot('small-320');
  const narrow = await measure();
  await resize(1280);
  const wide = await measure();
  await shot('small-1280');
  await font(14);
  await input.fill('Follow the second shoreline. What do you see?');
  await button('Send').click();
  await button('Stop reply').waitFor();
  const passage = [
    'On the far side of the salt marsh, a row of chimneys pokes out of the reeds. The tide has gone out far enough to leave a path between the houses.',
    'The footprints in the silt are fresh. A pair of boots, one much smaller than the other, heads toward a green door with a brass number seven.',
    '“Listen.” *She lifts a hand.* From somewhere beneath the street comes the sound of someone tuning a piano.',
    'We climb the steps and try the door. The latch turns easily. A heap of letters lies on the tiles, all addressed to the lighthouse keeper.',
    '“That’s odd. These are dated tomorrow.”',
    'One envelope has already been opened. Inside is a small card, the kind you might find tucked into a bouquet.',
    '*She reads it twice.* “Thank you for keeping the light on.”',
    'The piano stops. Before either of us can speak, the mail slot swings open and another envelope slides across the tiles.',
    'I look out through the gap. The water has risen halfway up the steps. Beyond it, on the far side of the marsh, a little red boat is making its way toward us.',
    '“You did say the last ferry had gone, didn’t you?”',
  ].join('\n\n');
  story.write(passage,'Check the tide and the markings on the map.');
  await stream.getByText(/salt marsh/).waitFor();
  story.end();
  await button('Send').waitFor();
  for (const width of [1280,390]) {
    await resize(width);
    await shot('long-'+width);
    assert.ok(await stream.evaluate(el => el.scrollHeight > el.clientHeight*2 && el.scrollWidth<=el.clientWidth+1));
    await stream.evaluate(el=>{el.scrollTop=0});
    await button('Scroll to bottom').waitFor();
    await button('Scroll to bottom').click();
    await p.waitForFunction(()=>{const el=document.querySelector('.stream');return el.scrollHeight-el.scrollTop-el.clientHeight<3});
  }
  await font(22);
  const draft = 'The door is open. '.repeat(100).trimEnd();
  await input.fill(draft);
  await resize(360,390);
  await shot('keyboard');
  const tall = await measure();
  assert.ok(tall.content > tall.height && tall.height <= 120);
  assert.ok((await stream.boundingBox()).height > 90);
  await button('Chat menu').tap();
  await button('Switch model',p.getByRole('dialog')).waitFor();
  await button('Prompt inspector',p.getByRole('dialog')).waitFor();
  // Opening the sheet may also dismiss the keyboard. The tapped commands must stay put.
  await resize(390);
  await button('Switch model',p.getByRole('dialog')).waitFor();
  await p.keyboard.press('Escape');
  await pane.locator('.bInputMeta .model').waitFor();
  assert.equal(await input.inputValue(),draft);
  assert.ok((await measure()).height>tall.height);
  await input.fill('');
  await font(8);
  assert.equal((await measure()).height,one.height);
  console.log({one,three,narrow,wide});
  assert.equal(three.height, one.height, 'Use available padding before growing');
  assert.equal(one.padding,three.padding,'Keep the first line in place as the draft grows');
  assert.ok(narrow.width >= narrow.pane * .6, 'Give the draft the majority of even a narrow pane');
  assert.ok(wide.height <= narrow.height && wide.content<=wide.height+1, 'Rewrap the draft on resize');
  assert.equal(await stream.locator('.replyModel, .user .identity').count(),0);
  assert.deepEqual(duplicates,[0,0]);
  assert.deepEqual(undersized,[]);

  await font(14);
  await resize(390,390);
  await input.fill('I have one, I was looking for another example.');
  await shot('short-draft');
  const box = await measure();
  assert.ok(box.width >= box.pane*.65);
  assert.equal(await pane.locator('.composer .chatMenuButton').count(),0);
  assert.equal(await pane.locator('.composer button[aria-label="Attach file"] use').getAttribute('href'),'/icons.svg#Plus');
  assert.equal(await pane.locator('.composer .bSend use').getAttribute('href'),'/icons.svg#ArrowUp');
  assert.equal(await input.evaluate(el=>getComputedStyle(el).textAlign),'left');
  const longDraft = 'I found the chart under a stack of shipping records.\n\n'
    + 'Can you compare the red line on the chart with the road we took to the lighthouse? '
    + 'Some of the houses seem to be on the wrong side of the river.\n'
    + 'I marked the pier in the notes.\nWhere does the other road go?';
  await resize(390);
  await input.fill(longDraft);
  const grown = await measure();
  assert.ok(grown.height>box.height && grown.height<=grown.line*6+11 && grown.content>grown.height,'Grow to six lines');
  await input.evaluate(el=>el.setSelectionRange(12,17));
  await button('Expand editor').tap();
  const editor = pane.getByRole('dialog',{name:'Expanded message'});
  const large = editor.getByRole('textbox');
  assert.equal(await large.inputValue(),longDraft);
  assert.equal(await large.evaluate(el=>getComputedStyle(el).textAlign),'left');
  const selection = el => [el.selectionStart,el.selectionEnd];
  assert.deepEqual(await large.evaluate(selection),[12,17]);
  await large.press('End');
  await large.press('Enter');
  assert.ok((await large.inputValue()).length===longDraft.length+1,'Newline without send');
  await large.fill(longDraft);
  await resize(390,390);
  assert.ok((await large.boundingBox()).height>240);
  await shot('expanded-keyboard');
  await resize(390);
  await shot('expanded-390');
  await resize(1280);
  await shot('expanded-1280');
  await large.evaluate(el=>el.setSelectionRange(7,12));
  await button('Collapse editor').click();
  await editor.waitFor({state:'hidden'});
  assert.equal(await input.inputValue(),longDraft);
  assert.deepEqual(await input.evaluate(selection),[7,12]);
  await button('Expand editor').click();
  await large.fill('Compare the chart and these notes.');
  await large.press('Escape');
  await editor.waitFor({state:'hidden'});
  assert.equal(await input.inputValue(),'Compare the chart and these notes.');
  const end = (await input.inputValue()).length;
  assert.deepEqual(await input.evaluate(selection),[end,end]);

  const choose = async files => {
    const chooser = p.waitForEvent('filechooser');
    await button('Attach file').click();
    await (await chooser).setFiles(files);
  };
  const textFile=(name,mimeType,source)=>({name,mimeType,buffer:Buffer.from(source)});
  const html='<section id="chart">{{time}} 🌊</section>\n<script>window.ranSource=true</script>\n';
  const note='The pier is on the west side.\n';
  await choose([textFile('chart.html','text/html',html),textFile('tide.txt','text/plain',note)]);
  await button('Remove tide.txt').waitFor();
  await choose([textFile('wrong.txt','text/plain','\0')]);
  await pane.getByText(/Could not read wrong.txt/).waitFor();
  await button('Dismiss file error').click();
  await choose([textFile('too-large.txt','text/plain','x'.repeat(200001))]);
  await pane.getByText(/200,000 character/).waitFor();
  await button('Dismiss file error').click();
  await button('Expand editor').click();
  const chooser = p.waitForEvent('filechooser');
  await button('Attach file',editor).click();
  await (await chooser).setFiles([textFile('omit.md','text/markdown','Do not send this file')]);
  await button('Remove omit.md',editor).click();
  await button('Remove omit.md',editor).waitFor({state:'hidden'});
  await button('Collapse editor').click();
  await p.reload();
  await button('Remove tide.txt').waitFor();
  await button('Remove chart.html').waitFor();
  await shot('attachments-1280');
  await resize(390);
  await shot('attachments-390');
  await button('Expand editor').tap();
  assert.match(await editor.innerText(),/chart.html/);
  await editor.getByRole('button',{name:'Send',exact:true}).click();
  await button('Stop reply').waitFor();
  const sent=requests.at(-1).messages.findLast(m=>m.role==='user').content;
  assert.ok(sent.includes(html) && sent.includes(note) && sent.startsWith('Compare the chart'));
  assert.doesNotMatch(sent,/omit.md/);
  story.write('The pier is west of the lighthouse.');
  story.end();
  await button('Send').waitFor();
  await stream.locator('.sentDocument summary').first().click();
  assert.equal(await stream.locator('.sentDocument pre').first().textContent(),html);
  assert.equal(await p.evaluate(()=>window.ranSource),undefined);
  assert.equal(await input.inputValue(),'');
  await shot('source-390');
  await choose([textFile('tide.txt','text/plain',note)]);
  await button('Remove tide.txt').waitFor();
  await button('Send').click();
  await button('Stop reply').waitFor();
  assert.ok(requests.at(-1).messages.findLast(m=>m.role==='user').content.includes(note));
  story.write('It is on the west side.');
  story.end();
  await button('Send').waitFor();
}
