import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function checkTextExport(p,core,shot,waitForPage) {
  const room = core.state().rooms[0].id;
  const {chat} = await core.action('importChat',{room,title:'Private title',note:'Private note',
    persona:'Private persona',messages:[
      {role:'user',content:'First line\nSecond line'},
      {role:'assistant',content:'Sibling answer',thought:'Secret reasoning',model:'Private model'},
    ]});
  const original = core.thread(chat).chat.leaf;
  await core.action('branch',{chat,turn:original});
  const turn = core.thread(chat).chat.leaf;
  const edit = text => core.action('edit',{chat,turn,text});
  await edit('Selected 🌱 {{user}}<think>Hidden</think>');
  const {leaf,contextId} = core.thread(chat).chat;
  await core.action('contextEdits',{chat,leaf,contextId,edits:{[turn]:{text:'Private override'}}});
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  let downloads = 0;
  p.on('download',()=>downloads++);
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Chats'); await click('Manage & stats'); await waitForPage('Manage & stats');
  const row = p.locator('.window:visible .chatExports');
  const dialog = p.getByRole('dialog',{name:'Export path as text'});
  const preview = dialog.getByLabel('Text to download');
  const open = () => click('Export path as text');
  await open();
  const expected = 'User\nFirst line\nSecond line\n\nAssistant\nSelected 🌱 {{user}}\n';
  assert.equal(await preview.inputValue(),expected);
  await click('Cancel');
  assert.equal(downloads,0);
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await row.scrollIntoViewIfNeeded();
    assert.ok(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot('export-options-'+width);
    await open();
    await shot('export-text-'+width);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await dialog.getByRole('button',{name:'Download .txt'}).evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight;
    }));
    await p.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  }
  await open();
  await edit('Updated elsewhere');
  await p.getByText('Updated elsewhere',{exact:true}).first().waitFor({state:'attached'});
  assert.equal(await preview.inputValue(),expected);
  const [file] = await Promise.all([p.waitForEvent('download'),click('Download .txt')]);
  assert.equal(file.suggestedFilename(),'conversation.txt');
  assert.equal(readFileSync(await file.path(),'utf8'),expected);
  await open();
  assert.match(await preview.inputValue(),/Updated elsewhere/);
  await click('Cancel');
  const [json] = await Promise.all([p.waitForEvent('download'),click('Export chat')]);
  const full = JSON.parse(readFileSync(await json.path(),'utf8'));
  assert.equal(full.turns.length,3);
  assert.equal(full.chat.note,'Private note');
  assert.equal(downloads,2);
}
