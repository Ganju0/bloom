import assert from 'node:assert/strict';

export async function checkChatTrash(p, core, shot, waitForPage) {
  const room=core.state().rooms[0].id;
  const {id:chat}=core.state().chats.find(c=>c.room===room);
  const title='Late Night Frequency';
  await core.action('renameChat',{chat,title});
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  const active=async id=>p.waitForFunction(({room,id})=>JSON.parse(localStorage.getItem('bloom-a.active'))?.[room]===id,{room,id});
  const manager=async()=>{
    await button('Chat menu').click();
    await button('Chats & branches').click();
    await button('Open chat manager').click();
  };
  const archive=async()=>{
    await manager();
    await button('Manage & stats').click();
    await waitForPage('Manage & stats');
    await button('Delete chat').click();
    await button('Move to Trash').click();
    await p.locator('.window .memoryForm').waitFor({state:'detached'});
    const replacement=core.state().chats.find(c=>c.room===room);
    assert.notEqual(replacement.id,chat);
    await active(replacement.id);
  };
  const openTrash=async()=>{
    await manager();
    await waitForPage('Chats');
    await button('Trash · 1').click();
    await p.locator('.chatTrash').getByText(title,{exact:true}).waitFor();
    await button('Restore and open').waitFor();
    assert.ok(await p.locator('.chatTrash').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  };

  await p.setViewportSize({width:320,height:660});
  await p.goto('/');
  await active(chat);
  const input=p.locator('.composer textarea');
  await input.fill('Keep this frequency');
  await archive();
  assert.equal(await input.inputValue(),'');
  await openTrash();
  await shot('chat-trash-320');
  await button('Delete permanently').click();
  await button('Cancel').click();
  await button('Restore and open').click();
  await active(chat);
  await p.locator('.chatTrash').waitFor({state:'detached'});
  assert.equal(core.state().trashedChats.length,0);
  assert.equal(await input.inputValue(),'Keep this frequency');
  await p.setViewportSize({width:1280,height:800});
  await archive();
  await openTrash();
  await button('Delete permanently').click();
  await shot('chat-trash-confirm-1280');
  await button('Delete forever').click();
  await p.getByText('Trash is empty.').waitFor();
  assert.deepEqual(core.state().trashedChats,[]);
  await button('Back to chats').click();
  await button('Trash · 0').waitFor();
  await button('Close Chats').click();
  await button('Settings').click();
  const settings=await button('Close Settings').elementHandle();
  const sole=core.state().chats.find(c=>c.room===room);
  await core.action('renameChat',{chat:sole.id,title:'Afternoon broadcast'});
  const next=await core.action('deleteChat',{chat:sole.id});
  await active(next.chat);
  assert.equal(await settings.evaluate(e=>e.isConnected),true,'Remote archive must preserve mounted windows');
  await core.action('restoreChat',core.state().trashedChats[0]);
  await manager();
  await waitForPage('Chats');
  await p.locator('.window .page[aria-label="Chats"] .results button').filter({hasText:'Afternoon broadcast'}).first().click();
  await waitForPage('Branches');
  const tree=p.locator('.window .branchBrowser');
  await tree.getByText('Afternoon broadcast',{exact:true}).waitFor();
  await active(next.chat);
  await tree.getByRole('button',{name:/Jump to message/}).first().click();
  await active(sole.id);
  assert.equal(await settings.evaluate(e=>e.isConnected),true);
  await input.fill('Ready after remote restore');
  assert.equal(await input.inputValue(),'Ready after remote restore');

  // A still-running older server can serve the newly built client before
  // it restarts. It only knows the permanent command. Disable it entirely.
  await p.route('**/api/state', route=>{
    const {trashedChats, ...legacy}=core.state();
    return route.fulfill({json:legacy});
  });
  await p.reload();
  await manager();
  await p.getByText('Restart the Bloom server to enable Chat Trash.').waitFor();
  await button('Manage & stats').click();
  await waitForPage('Manage & stats');
  assert.ok(await button('Delete chat').isDisabled());
}
