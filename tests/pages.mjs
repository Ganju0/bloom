import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function checkPages(p, core, shot, waitForPage) {
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  const room = core.state().rooms[0].id;
  const {chat} = await core.action('importChat',{room, title:'Long history',
    messages:Array.from({length:80}, (_,i) => ({role:i%2 ? 'assistant' : 'user',content:'Entry '+i}))});
  const c = await core.action('connect',{url:'http://example.invalid/v1',name:'Studio',provider:'compatible'});
  for (let i=0; i<21; i++) {
    await core.action('generate',{chat,mode:'send',profile:{...c,context:16384,reserve:256,params:{}},
      leaf:core.thread(chat).chat.leaf,text:'Next '+i});
    await new Promise(resolve => setImmediate(resolve));
  }
  const leaf = core.thread(chat).chat.leaf;
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  const earlier = p.locator('.loadEarlier');
  await earlier.waitFor();
  const articles = p.locator('.stream article');
  assert.equal(await articles.count(), 50);
  await earlier.scrollIntoViewIfNeeded();
  await shot('earlier-320');
  const top = () => p.getByText('Entry 72',{exact:true}).first().evaluate(el => el.getBoundingClientRect().top);
  const y = await top();
  await earlier.click();
  await p.waitForFunction(() => document.querySelectorAll('.stream article').length === 100);
  assert.ok(Math.abs(await top() - y) < 3);
  await earlier.click();
  await p.getByText('Entry 0',{exact:true}).first().waitFor();
  assert.equal(await articles.count(), 122);
  assert.equal(core.thread(chat).chat.leaf,leaf);
  await click('Chat menu'); await click('Chats & branches'); await click('Open chat manager');
  await click('Manage & stats'); await waitForPage('Manage & stats');
  const [download] = await Promise.all([p.waitForEvent('download'),click('Export chat')]);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.equal(exported.turns.length, 122);
  assert.equal(exported.runs.filter(r => r.settings).length, 21);
  const settings = p.locator('.runSettings');
  await settings.first().waitFor();
  assert.equal(await settings.count(),20);
  for (const width of [320,390,1280]) {
    await p.setViewportSize({width,height:width === 320 ? 568 : 844});
    const next = p.getByRole('button',{name:'Next page',exact:true}).last();
    await next.scrollIntoViewIfNeeded();
    await shot('stats-'+width);
    assert.ok(await next.evaluate(el => el.getBoundingClientRect().right <= innerWidth + 1 && (innerWidth > 390 || el.offsetHeight >= 44)));
  }
  await p.getByRole('button',{name:'Next page',exact:true}).last().click();
  await p.waitForFunction(() => document.querySelectorAll('.runSettings').length === 1);
  const search = p.getByLabel('Search generation history');
  await search.fill('no matches here');
  await p.getByText('No matches',{exact:true}).first().waitFor();
  await search.fill('done');
  await p.waitForFunction(() => document.querySelectorAll('.runSettings').length === 20);

  // Text beyond the compact preview must still be reachable after hit 200.
  await p.goto('about:blank');
  const late = await core.action('importChat',{room,title:'Many matches',
    messages:Array.from({length:320},(_,i)=>({role:i%2?'assistant':'user',content:'preface '.repeat(30)+'riverbank '+i}))});
  await p.setViewportSize({width:390,height:844});
  await p.addInitScript(({room,chat})=>{
    if (window!==top || location.protocol==='about:') return;
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('bloom-a.active',JSON.stringify({[room]:chat}));
  },{room,chat:late.chat});
  await p.goto('/');
  await p.locator('.composer textarea').first().waitFor();
  await click('Chat menu'); await click('Chats & branches'); await click('Open chat manager');
  await click('Branches'); await waitForPage('Branches');
  const tree=p.locator('.page[aria-label="Branches"]');
  const filter=tree.getByPlaceholder('Search branches');
  await filter.fill('riverbank');
  const pages=tree.getByLabel('Page',{exact:true});
  await tree.locator('option[value="15"]').waitFor({state:'attached'});
  await pages.selectOption('12');
  await tree.locator('.results').getByText(/riverbank 240/).first().waitFor();
  await filter.fill('riverbank 219');
  await tree.locator('.results').getByText(/riverbank 219/).first().waitFor();
  assert.equal(await tree.locator('.treeRow').count(),1);
  assert.equal(core.thread(late.chat).chat.leaf,core.thread(late.chat).turns.at(-1).id);
}
