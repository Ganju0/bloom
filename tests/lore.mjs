import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkLore(p, core, shot, waitForPage) {
  const tap = (name) => p.getByRole('button', { name, exact: true }).first().tap();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters', 'tap');
  await tap('Edit Sakura');
  await tap('Lore');
  await waitForPage('Lore');
  await tap('Add lore entry');
  await p.getByLabel('Entry name').fill('Moon gate');
  await p.getByLabel('Keys · one per line').fill('gate');
  await p.getByLabel('Lore content').fill('The moon gate opens at midnight.');
  await shot('entry');
  await p.getByText('Matching rules', { exact: true }).tap();
  await p.getByLabel('Messages to scan').fill('3');
  await p.getByRole('switch', { name: 'Match case' }).tap();
  await p.getByRole('switch', { name: 'Whole words' }).tap();
  await p.getByRole('combobox', { name: 'Secondary condition' }).selectOption('3');
  await p.getByLabel('Secondary keys · one per line').fill('moon\nnight');
  for (const [width, height] of [[320,568],[360,740],[390,844],[768,960],[1280,800],[1920,1080]]) {
    await p.setViewportSize({ width, height });
    await waitForPage('Lore');
    const pane = p.locator('.cardEditor .page[aria-label="Lore"]');
    await pane.evaluate((el) => el.scrollTop = el.scrollHeight);
    await shot('rules-' + width);
    assert.ok(await p.locator('.cardEditor .pageNames').evaluate((strip) =>
      strip.scrollWidth <= strip.clientWidth + 1
    ), 'All six sections fit at default scale');
    const tabs = p.locator('.cardEditor .pageNames button');
    assert.ok(await tabs.evaluateAll((buttons) => buttons.every((button) =>
      button.scrollWidth <= button.clientWidth + 1 && button.getBoundingClientRect().width >= 44
    )), 'Card section names need room on a ' + width + ' px screen');
    assert.ok(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await waitForPage('Lore');
  await p.getByLabel('Insert lore').selectOption('before_char');
  await p.getByLabel('Insertion order').fill('17');
  await tap('Save');
  await p.getByRole('button', { name: 'Edit Sakura' }).waitFor();
  const room = core.state().rooms.find((r) => r.card.name === 'Sakura');
  const entry = room.card.character_book.entries.at(-1);
  assert.equal(entry.insertion_order, 17);
  assert.equal(entry.position, 'before_char');
  assert.equal(entry.extensions.selectiveLogic, 3);
  assert.equal(entry.extensions.scan_depth, 3);
  assert.equal(entry.extensions.match_whole_words, true);
  const { id: chat, leaf } = core.state().chats.find((c) => c.room === room.id);
  const inspect = async (text) => JSON.stringify(await core.action('inspect', {
    chat, leaf, profile: { context: 8192 }, text,
  }));
  assert.match(await inspect('moon gate at night'), /opens at midnight/);
  for (const text of ['moon Gate at night', 'moon gate', 'moon gateway at night'])
    assert.doesNotMatch(await inspect(text), /opens at midnight/);
  await library(p,core,shot,waitForPage);
}

async function library(p,core,shot,waitForPage) {
  const tap = name=>p.getByRole('button',{name,exact:true}).first().tap();
  await p.reload();
  await openMobileApp(p, 'Workspace', 'Lorebooks', 'tap');
  const widths=[320,360,768,1280,1920,390];
  const capture=async name=>{
    for(const width of widths) {
      await p.setViewportSize({width,height:width===320?568:width===360?740:844});
      if(name==='entries') await waitForPage('Entries');
      const root=p.locator('.bookLibrary, .bookEditor');
      await root.waitFor();
      await p.waitForTimeout(90);
      await shot(name+'-'+width);
      const issues=await root.evaluate(el=>[el,...el.querySelectorAll('.page:not([inert]),.row,.pageNames,.results')].filter(n=>!n.closest('[inert]')&&n.clientWidth&&n.scrollWidth>n.clientWidth+1).map(n=>[n.className,n.scrollWidth,n.clientWidth]));
      assert.deepEqual(issues,[],name+' at '+width);
    }
  };
  await capture('library');
  const upload=(text)=>p.getByLabel('Import lorebook file').setInputFiles({name:'Northern isles.json',mimeType:'application/json',buffer:Buffer.from(text)});
  await upload('{');
  await p.locator('.bookLibrary [role=alert]').waitFor();
  await capture('import-failed');
  await tap('New book');
  await waitForPage('Book');
  await tap('Save');
  await p.getByText(/Enter a book name/).waitFor();
  await p.getByLabel('Book name',{exact:true}).fill('The lunar archive');
  await p.getByLabel('Token budget').fill('220');
  await p.getByRole('switch',{name:'Scan matched entries'}).tap();
  await capture('book');
  await tap('Entries');
  await waitForPage('Entries');
  await tap('Add lore entry');
  await p.getByLabel('Entry name').fill('Moon gate');
  await p.getByLabel('Keywords · one per line',{exact:true}).fill('moon');
  await p.getByLabel('Lore content').fill('A silver key opens the gate.');
  await p.getByLabel('Insert lore').selectOption('4');
  await p.getByLabel('Depth',{exact:true}).fill('1');
  await capture('entries');
  const section=name=>p.getByText(name,{exact:true}).tap();
  const show=async(name,selector)=>{
    for(const width of widths) {
      await p.setViewportSize({width,height:width===320?568:width===360?740:844});
      await waitForPage('Entries');
      await p.locator(selector).evaluate(el=>{
        const page=el.closest('.page');
        page.scrollTop+=el.getBoundingClientRect().top-page.getBoundingClientRect().top-(page.clientHeight-el.clientHeight)/2;
      });
      await p.waitForTimeout(100);
      const rules=p.locator('.bookEditor details[open]');
      assert.equal(await rules.count(),1);
      assert.deepEqual(await rules.evaluate(el=>[...el.querySelectorAll('input,button,select,summary')]
        .filter(n=>n.getBoundingClientRect().right>innerWidth || n.getBoundingClientRect().left<0 ||
          (innerWidth<=390 && n.getBoundingClientRect().height<43)).map(n=>n.outerHTML)),[]);
      await shot(name+'-'+width);
    }
  };
  await section('Matching rules');
  await p.getByRole('switch',{name:'Pattern keys'}).tap();
  const keywords=p.getByRole('textbox',{name:/Keywords · one per line/});
  await keywords.fill('/(?!snow)/');
  await p.getByRole('alert').filter({hasText:'lookarounds'}).waitFor();
  await keywords.fill('/^mo+n$/i');
  await show('patterns','.bookEditor details[open] code');
  await section('Matching rules');
  await section('Activation limits');
  await p.getByLabel('Group',{exact:true}).fill('Weather');
  await p.getByLabel('Weight',{exact:true}).fill('75');
  await p.getByRole('switch',{name:'Priority'}).tap();
  await show('limits','.loreWeight');
  await section('Activation limits');
  await section('Timing');
  await p.getByLabel('Delay',{exact:true}).fill('1');
  await p.getByLabel('Sticky',{exact:true}).fill('2');
  await p.getByLabel('Cooldown',{exact:true}).fill('4');
  await show('timing','.loreTimes');
  await tap('Use in');
  await p.getByText('Included via Sakura').waitFor();
  await waitForPage('Use in');
  await capture('scope');
  const character=p.getByRole('switch',{name:'Sakura',exact:true});
  assert.equal(await character.getAttribute('aria-checked'),'true');
  await character.tap();
  await p.locator('.bookBody .page:not([inert]) .settingRow').last().tap();
  await tap('Save');
  await p.getByRole('button',{name:'Saved',exact:true}).waitFor();
  const saved=core.state().lorebooks[0];
  assert.equal(saved.chats.length,1);
  assert.equal(saved.rooms.length,0);
  const chat=saved.chats[0];
  const report=await core.action('inspect',{chat,leaf:core.thread(chat).chat.leaf,text:'moon',profile:{context:8192}});
  assert.equal(report.messages.at(-2).parts[0].text,'A silver key opens the gate.');
  await tap('Book');
  await waitForPage('Book');
  const download = p.waitForEvent('download');
  await tap('Export');
  assert.equal((await download).suggestedFilename(),'The lunar archive.json');
  await tap('Back to books');
  await upload(JSON.stringify({entries:{7:{uid:7,key:['sea'],content:'The sea is violet.',comment:'Sea',position:0}}}));
  await waitForPage('Book');
  assert.equal(await p.getByLabel('Book name').inputValue(),'Northern isles');
  await p.getByRole('button',{name:'Use in Off',exact:true}).waitFor();
  await tap('Save');
  await p.getByRole('button',{name:'Saved',exact:true}).waitFor();
  const original=await core.action('readLorebook',{id:saved.id});
  const rules=original.book.entries[0].extensions;
  for(const [key,value] of Object.entries({sticky:2,cooldown:4,delay:1,group_weight:75,group_override:true,bloom_patterns:true}))
    assert.equal(rules[key],value);
  await tap('Back to books');
  await capture('saved');
  await p.getByRole('button',{name:/The lunar archive/}).tap();
  await waitForPage('Book');
  await p.getByLabel('Book name').fill('My unsaved changes');
  await core.action('saveLorebook',{...original,book:{...original.book,name:'Another device'}});
  await p.getByText('Changed on another device').waitFor();
  await capture('conflict');
  await tap('Save copy');
  await p.getByRole('button',{name:'Saved',exact:true}).waitFor();
  p.once('dialog',async dialog=>dialog.accept());
  await tap('Delete book');
  await p.locator('.bookLibrary').waitFor();
  assert.equal(core.state().lorebooks.length,2);
}
