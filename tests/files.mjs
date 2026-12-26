import assert from 'node:assert/strict';

export async function checkFiles(p,core,shot) {
  const app=p.locator('.fileApp:visible').last();
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  const tap=name=>app.getByRole('button',{name,exact:true}).tap();
  const text=name=>app.getByLabel(name,{exact:true});
  const capture=async name=>{
    for(const width of process.env.FAST_FILES?[320,390]:[320,360,768,1280,1920,390]){
      await p.setViewportSize({width,height:width===320?568:width===360?700:844});
      await p.waitForTimeout(120);
      await shot(name+'-'+width);
      const broken=await app.evaluate(el=>[el,...el.querySelectorAll('.row,button,input,textarea,select,.results')]
        .filter(n=>n.offsetWidth && (n.getBoundingClientRect().right>innerWidth+1 ||
          n.getBoundingClientRect().left < -1 || (n.matches('.row,.fileApp')&&n.scrollWidth>n.clientWidth+1) ||
          (innerWidth<=390 && n.matches('button,input,select') && (n.offsetHeight<44 || n.offsetWidth<44))))
        .map(n=>[n.className,n.innerText.slice(0,80),n.clientWidth,n.scrollWidth]));
      assert.deepEqual(broken,[],name+' at '+width);
    }
  };
  await p.setViewportSize({width:390,height:844});
  await p.goto('https://127.0.0.1:3003/');
  await button('Home').tap();
  await button('Files').tap();
  await app.getByText(/shared across all rooms/).waitFor();
  await capture('empty');
  const upload=async (name,buffer)=>{
    const [chooser]=await Promise.all([p.waitForEvent('filechooser'),tap('Import')]);
    await chooser.setFiles({name,mimeType:'text/plain',buffer});
  };
  await upload('bad.txt',Buffer.from([0xff]));
  await app.getByRole('alert').waitFor();
  await capture('invalid');
  await tap('New file');
  const body='# Moon gate\n\nBring the **silver key**.\n\n- Open the gate\n- Find the lantern\n\n> The guard is asleep.\n\n<img src="https://invalid.example/x">';
  await text('Filename').fill('Moon gate');
  await text('File contents').fill(body);
  await capture('writing');
  await p.setViewportSize({width:360,height:390});
  await text('File contents').focus();
  await shot('keyboard');
  await tap('Save');
  await app.getByText(/bytes verified on the server/).waitFor();
  assert.equal((await core.action('readFile',{name:'Moon gate.md'})).body,body);
  await capture('saved');
  await tap('Preview');
  assert.equal(await app.locator('article strong').innerText(),'silver key');
  assert.equal(await app.locator('article img').count(),0);
  await capture('preview');
  const download=p.waitForEvent('download');
  await tap('Download file');
  assert.equal((await download).suggestedFilename(),'Moon gate.md');
  await tap('Edit');
  await text('File contents').fill('My second draft');
  await tap('Save');
  await app.getByText(/bytes verified on the server/).waitFor();
  await tap('Version history');
  await app.locator('.results button').first().waitFor();
  await capture('history');
  await app.locator('.results button').first().tap();
  await tap('Use version');
  assert.equal(await text('File contents').inputValue(),body);
  await tap('Save');
  await app.getByText(/bytes verified on the server/).waitFor();
  const doc=await core.action('readFile',{name:'Moon gate.md'});
  await text('File contents').fill('From phone');
  // Transient desktop widths during phone capture() must not pollute saved desktop arrangements.
  const savedArrangements=await p.evaluate(()=>JSON.parse(localStorage.getItem('bloom-a.windowArrangements')||'{}'));
  assert.deepEqual(savedArrangements,{});
  // A second tab uses the same HTTP handlers while the phone holds an edit.
  const laptop=await p.context().newPage();
  laptop.setDefaultTimeout(4000);
  await laptop.setViewportSize({width:1366,height:820});
  await laptop.goto('https://127.0.0.1:3003/');
  await laptop.getByRole('button',{name:'Apps',exact:true}).waitFor();
  if(!await laptop.locator('.fileApp').isVisible()) {
    await laptop.getByRole('button',{name:'Apps',exact:true}).click();
    await laptop.locator('.pop .appgrid').getByRole('button',{name:'Files',exact:true}).click();
  }
  await laptop.locator('.fileApp .results button').filter({hasText:doc.name}).click();
  await laptop.getByLabel('File contents',{exact:true}).fill('From laptop');
  await laptop.locator('.fileApp').getByRole('button',{name:'Save',exact:true}).click();
  await laptop.getByText(/bytes verified on the server/).waitFor();
  await laptop.close();
  await tap('Save');
  await app.getByRole('alert').waitFor();
  assert.equal(await text('File contents').inputValue(),'From phone');
  p.once('dialog',d=>d.dismiss());
  await tap('Reopen');
  assert.equal(await text('File contents').inputValue(),'From phone');
  await capture('conflict');
  await tap('Save a copy');
  await tap('Save');
  await app.getByText(/bytes verified on the server/).waitFor();
  assert.equal((await core.action('readFile',{name:doc.name})).body,'From laptop');
  p.once('dialog',d=>d.accept());
  await tap('Move to trash');
  await tap('Trash');
  await app.locator('.results button').first().tap();
  await capture('recover');
  await tap('Restore');
  await app.getByText(/Restored ·/).waitFor();
  assert.equal(await text('File contents').inputValue(),'From phone');
  await tap('Back');
  await upload('Journey to the harbour.txt',Buffer.from('The lantern is lit.'));
  await tap('Save');
  await app.getByText(/bytes verified on the server/).waitFor();
  await tap('Back');
  await app.getByText('Moon gate.md',{exact:true}).waitFor();
  await capture('library');
  await text('Search files').fill('phone');
  await p.waitForFunction(()=>document.querySelectorAll('.fileApp .results button').length===1);
  await app.locator('.results button').first().tap();
  await text('File contents').fill('Unsaved');
  p.once('dialog',d=>d.dismiss());
  await tap('Back');
  assert.equal(await text('File contents').inputValue(),'Unsaved');
  p.once('dialog',d=>d.accept());
  await tap('Back');
  await text('Search files').fill('');
  const long='An unusually long filename that still fits on disk '.repeat(3)+'.md';
  await upload(long,Buffer.from('## On the way\n\n'+('Line of text\n'.repeat(3000))));
  await tap('Save');
  await app.getByText(/bytes verified on the server/).waitFor();
  await tap('Preview');
  await capture('long');
  await p.setViewportSize({width:1920,height:1080});
  await button('Maximize Files').click();
  await p.waitForFunction(() => document.querySelector('.fileApp').clientWidth > 1000);
  await shot('maximized-preview');
  const preview = await app.locator('article.fileText').evaluate(el => ({
    width: el.clientWidth, scrollWidth: el.scrollWidth, parent: el.parentElement.clientWidth,
  }));
  assert.ok(preview.width < 800 && preview.width < preview.parent, 'Limit wide preview lines');
  assert.equal(preview.width,preview.scrollWidth);
  await button('Restore Files').click();
  await p.setViewportSize({width:390,height:844});
  assert.ok(await app.locator('article').evaluate(el=>el.scrollHeight>el.clientHeight));
  await button('Close Files').tap();
  await button('Home').tap();
  await button('Notes').tap();
  await text('Note title').fill('Places');
  await text('Note text').fill('The bridge');
  await tap('Save');
  await app.getByText('Saved in this room').waitFor();
  await tap('Copy to Files');
  await capture('copy');
  await tap('Copy');
  await app.getByText(/bytes verified/).waitFor();
  await text('Note text').fill('The tower');
  await tap('Save');
  await app.getByText('Saved in this room').waitFor();
  assert.equal((await core.action('readFile',{name:'Places.md'})).body,'The bridge');
  assert.equal(core.state().notes[0].body,'The tower');
}
