import assert from 'node:assert/strict';

// Exercise the real transition from a recent pane excerpt to native history
// mid-draft. The existing editor benchmark starts after the history is ready.
export async function checkOvisArrival(p, shot, snapshot) {
  snapshot.panes[0].agent = 'codex';
  const text = text=>({kind:'text',text});
  const history = Array.from({length:640},(_,i)=>({
    role:i%2 ? 'assistant' : 'user', ts:null, parts:[text(i%2 ?
      '## Answer '+i+'\n\nHere is **sample Markdown** with `code`.\n\n- one\n- two\n\n> notes\n\n```js\nconst n = '+i+';\n```' :
      'Question '+i)],
  }));
  history.push({role:'assistant',ts:null,parts:Array.from({length:100},(_,i)=>({
    kind:'tool',name:'Test '+i,output:'example'.repeat(500),
  }))},{role:'assistant',ts:null,parts:[text('The reply is ready.')]});
  let full = false;
  await p.route('**/api/ovis/read?*',route=>route.fulfill({json:{text:'› Are we ready?\n• Still working.'}}));
  await p.route('**/api/ovis/conversation?*',route=>route.fulfill({json:full ?
    {source:'codex-transcript',turns:history} : {source:'scrollback',turns:[]}}));
  const chat = p.locator('.ovisChat');
  const editor = p.locator('.ovisComposer textarea');
  const button = name=>p.getByRole('button',{name,exact:true}).first();
  const start = async width=>{
    full = false;
    await p.setViewportSize({width,height:width===390?844:761});
    await p.goto('https://127.0.0.1:3003/');
    if (width===390) await button('Home').click();
    await button('Ovis').click();
    await chat.getByText('Still working.').waitFor();
    await editor.fill('Keep this draft');
    await editor.evaluate(el=>el.setSelectionRange(5,9));
    await chat.evaluate(el=>{
      new MutationObserver((_,observer)=>{
        if (!el.querySelector('.ovisActivity')) return;
        observer.disconnect();
        requestAnimationFrame(()=>{window.arrivalMs=performance.now()-window.start;});
      }).observe(el,{childList:true,subtree:true});
    });
    full = true;
    await p.evaluate(()=>{window.start=performance.now();});
    await button('Refresh Ovis').click();
    await chat.getByText('The reply is ready.').waitFor();
    await p.waitForFunction(()=>window.arrivalMs>0);
    assert.equal(await editor.inputValue(),'Keep this draft');
    assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),[5,9]);
    const sample=await chat.evaluate(el=>({
      arrivalMs:window.arrivalMs, elements:el.querySelectorAll('*').length,
      rows:el.querySelectorAll('.ovisTurn').length,
      bottom:el.scrollHeight-el.clientHeight-el.scrollTop,
    }));
    console.log('Native history',width,JSON.stringify(sample));
    await shot('arrival-'+width);
    assert.ok(sample.bottom<3);
    await chat.getByText('100 tool calls').waitFor();
    return sample;
  };
  for (const width of [1272,390]) {
    const sample=await start(width);
    assert.ok(sample.rows<=40 && sample.elements<400,'mounted the entire transcript');
    const rows=chat.locator('.ovisTurn');
    // Prepending must not move the visible text. Simulate a scroll near the
    // beginning and check the position of the first previously mounted row.
    const previous = await rows.first().elementHandle();
    const before = await chat.evaluate((el,row)=>{
      el.scrollTop=35;
      return row.getBoundingClientRect().top;
    },previous);
    await rows.nth(50).waitFor({state:'attached'});
    const after=await previous.evaluate(el=>el.getBoundingClientRect().top);
    assert.ok(Math.abs(after-before)<2,'the reader moved while loading earlier messages');
    // Firefox can update scrollTop asynchronously when the panel grows.
    // Check the same message's position on screen, not the scroll offset.
    history.push({role:'assistant',ts:null,parts:[text('Another reply.')]});
    await button('Refresh Ovis').click();
    await chat.getByText('Another reply.').waitFor();
    const afterReply=await previous.evaluate(el=>el.getBoundingClientRect().top);
    assert.ok(Math.abs(afterReply-before)<2,'a new reply moved the reader');
    history.pop();
    const more=chat.getByRole('button',{name:'Show earlier messages'});
    // Direct activation should also work and all history should be reachable.
    await more.evaluate(el=>el.click());
    await rows.nth(80).waitFor({state:'attached'});
    await shot('earlier-'+width);
    for (let page=0;page<20 && await more.count();page++) {
      await more.evaluate(el=>el.click());
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    }
    await chat.getByText('Question 0',{exact:true}).waitFor({state:'attached',timeout:3000});
    assert.equal(await more.count(),0);
    await chat.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await p.waitForFunction(()=>document.querySelectorAll('.ovisTurn').length <= 40,null,{timeout:2000});
    assert.ok(await chat.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3));
    assert.equal(await editor.inputValue(),'Keep this draft');
  }

  // Leave the phone's editor focused as ordinary polling replaces an excerpt.
  full=false;
  await p.goto('https://127.0.0.1:3003/');
  await button('Home').click();
  await button('Ovis').click();
  await chat.getByText('Still working.').waitFor();
  await editor.focus();
  const keys = 'Typing while Codex history arrives. '.repeat(4);
  full=true;
  await p.keyboard.type(keys,{delay:20});
  await chat.getByText('The reply is ready.').waitFor();
  assert.equal(await editor.inputValue(),keys);
  assert.ok(await editor.evaluate(el=>document.activeElement===el));
}
