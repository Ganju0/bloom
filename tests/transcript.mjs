import assert from 'node:assert/strict';

export async function checkTranscript(p, core, shot) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  await p.setViewportSize({width:320,height:568});
  const before = core.state().chats;
  const posts = [];
  p.on('request', r => { if (r.url().endsWith('/api/importChat')) posts.push(r.postDataJSON()); });
  await p.goto('https://127.0.0.1:3003/');
  const open = async () => {
    await click('Chat menu'); await click('Chats & branches'); await click('Open chat manager');
    await click('Import chat');
  };
  await open();
  const file = p.locator('.transcriptImport input[type=file]');
  const choose = raw => file.setInputFiles({name:'chat.json',mimeType:'application/json',buffer:Buffer.from(raw)});
  await choose('[');
  await p.getByText('Choose a valid JSON file.').waitFor();
  const content = JSON.stringify({chat:{leaf:'b',title:'Copy',room:'unrelated',system:'private'},turns:[
    {id:'a',role:'user',parent:null,content:'x'.repeat(300)},
    {id:'b',role:'assistant',parent:'a',content:'Welcome to the copy',thought:'private'},
    {id:'c',role:'assistant',parent:'a',content:'other path'},
  ]});
  await choose(content);
  const confirm = p.getByRole('button',{name:'Import as new chat'});
  await confirm.waitFor();
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width === 320 ? 568 : 844});
    await confirm.scrollIntoViewIfNeeded();
    await shot('preview-'+width);
    assert.ok(await p.locator('.transcriptImport').evaluate(el => el.scrollWidth<=el.clientWidth+1));
  }
  await click('Cancel');
  assert.deepEqual(core.state().chats,before);
  assert.equal(posts.length,0);
  await click('Import chat'); await choose(content);
  await p.getByLabel('New chat title').fill('Reviewed');
  await p.getByLabel('Search preview').fill('Welcome');
  assert.equal(await p.locator('.transcriptMessage').count(),1);
  await confirm.click();
  await p.locator('.stream').getByText('Welcome to the copy',{exact:true}).first().waitFor();
  assert.equal(posts.length,1);
  assert.equal(posts[0].room,before[0].room);
  assert.equal(posts[0].messages.length,2);
  assert.ok(!JSON.stringify(posts).includes('private'));
  assert.equal(core.state().chats[0].title,'Reviewed');
  assert.equal(core.state().chats.length,before.length+1);
}
