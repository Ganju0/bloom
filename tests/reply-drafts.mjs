import assert from 'node:assert/strict';

export async function checkReplyDrafts(page, core, requests) {
  const {id:chat, room} = core.state().chats[0];
  const action = (type, fields = {}) => core.action(type, {chat, ...fields});
  await action('renameChat', {title:'Primary'});
  const original = core.thread(chat).chat.leaf;
  await action('branch', {turn:original});
  const sibling = core.thread(chat).chat.leaf;
  await action('edit', {turn:sibling, text:'Alternative greeting.'});
  const {chat:other} = await core.action('new', {room});
  await core.action('renameChat', {chat:other, title:'Other'});
  const {connection, model} = await core.action('connect', {name:'Fixture', url:'https://example.invalid/v1'});
  await page.addInitScript(({chat, room, other, model}) => {
    const initial = {room, active:{[room]:chat}, tabs:{[room]:[chat,other]}, model};
    for (const [key,value] of Object.entries(initial)) {
      if (!localStorage.getItem('bloom-a.'+key)) localStorage.setItem('bloom-a.'+key, JSON.stringify(value));
    }
  }, {chat, room, other, model:connection+':'+model});

  const first = page.locator('[data-pane=first]');
  const second = page.locator('[data-pane=second]');
  const click = (name, scope = page) => scope.getByRole('button',{name,exact:true}).first().click();
  const waitDraft = (text, pane = 'first') => page.waitForFunction(({text,pane}) =>
    document.querySelector('[data-pane='+pane+'] .composer textarea:enabled')?.value === text, {text,pane});
  const fill = (text, scope = first) => scope.locator('.composer textarea').fill(text);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await fill('Keep this with the other opening');
  await click('Openings · 2',first);
  await click('Preview reply');
  await waitDraft('');
  const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await first.locator('input[aria-label="File attachment"]').setInputFiles([
    {name:'dot.png',mimeType:'image/png',buffer},
    {name:'branch.txt',mimeType:'text/plain',buffer:Buffer.from('Only with the original opening')},
  ]);
  const removeFile = pane => pane.getByRole('button',{name:'Remove branch.txt'});
  await removeFile(first).waitFor();
  await first.getByAltText('Image preview').waitFor();
  await fill('Original with picture');
  await click('Return to branch');
  await waitDraft('Keep this with the other opening');
  await page.reload();
  await waitDraft('Keep this with the other opening');
  assert.equal(await page.getByAltText('Image preview').count(),0);
  assert.equal(await removeFile(first).count(),0);
  await click('Openings · 2',first);
  await click('Resume draft');
  await waitDraft('Original with picture');
  await first.getByAltText('Image preview').waitFor();
  assert.equal(core.thread(chat).chat.leaf, sibling);
  assert.equal(requests.length,0);
  await click('Return to branch');

  // Closing a tab should survive a reload without deleting its branch or draft.
  await waitDraft('Keep this with the other opening');
  const primaryTab = first.locator('.tabs .tab').filter({hasText:'Primary'});
  await click('Close tab',primaryTab);
  await waitDraft('');
  await primaryTab.waitFor({state:'detached'});
  await page.reload();
  await waitDraft('');
  assert.equal(await primaryTab.count(),0);
  await click('Recent chats',first);
  await page.locator('.pop .settingRow').filter({hasText:'Primary'}).click();
  await waitDraft('Keep this with the other opening');
  assert.equal(core.thread(chat).chat.leaf,sibling);

  // Closing the primary tab must not close its pinned branch in a second pane.
  await page.setViewportSize({width:1366,height:820});
  await first.getByRole('button',{name:'Hide chat'}).waitFor();
  await click('Recent chats',first);
  await click('Open chat manager');
  await click('Branches');
  await page.waitForFunction(() => {
    const branchPage = document.querySelector('.page[aria-label="Branches"]:not([inert])');
    return branchPage && branchPage.parentElement.scrollLeft === branchPage.parentElement.clientWidth;
  });
  await click('Options for #1');
  await click('Open branch #1 in split');
  await waitDraft('Original with picture','second');
  await click('Close tab',primaryTab);
  await waitDraft('');
  await primaryTab.waitFor({state:'detached'});
  await waitDraft('Original with picture','second');
  await second.getByAltText('Image preview').waitFor();
  await removeFile(second).waitFor();
  const response = page.waitForResponse('**/api/generate');
  await click('Send',second);
  const sent = await response;
  assert.equal(sent.ok(),true);
  assert.equal(sent.request().postDataJSON().leaf,original);
  await waitDraft('','second');
  await second.getByText('Original with picture',{exact:true}).first().waitFor();
  assert.equal(core.thread(chat).chat.leaf,sibling);
  assert.equal(requests.length,1);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /Alternative greeting/);
  assert.match(requests[0].messages.at(-1).content[0].text, /Only with the original opening/);
  assert.equal(requests[0].messages.at(-1).content[1].image_url.url,'data:image/png;base64,'+buffer.toString('base64'));

  // A new tab in the second pane can also be closed independently.
  await fill('Still in Other');
  await click('New chat',second.locator('.tabs'));
  const newTab = second.locator('.tab[data-active=true]').filter({hasNotText:'Primary'});
  await click('Close tab',newTab);
  await newTab.waitFor({state:'detached'});
  await second.locator('.tab[data-active=true]').filter({hasText:'Primary'}).waitFor();
  await waitDraft('Still in Other');
}
