import assert from 'node:assert/strict';

const roller=`<title>Roll a d20</title>
<style>
body{margin:0;background:#17243a;color:#e2eaff;font:16px system-ui;display:grid;place-content:center;min-height:100vh;text-align:center}
strong{letter-spacing:2px;font-size:11px;color:#9bb6db}
output{font-size:52px;font-weight:700;padding:6px}
button{background:#aad4fc;color:#101e32;border:0;font-weight:600;border-radius:9px;padding:14px 26px}
</style>
<strong>HARBOR QUEST</strong><output>–</output><button>Roll d20</button>
<script>
const out=document.querySelector('output');
const previous=window.bloom.lastResult;
if(previous) out.textContent=previous.value.roll;
const button=document.querySelector('button');
function check(){button.disabled=window.bloom.status==='pending';}
window.addEventListener('bloom:status',check);
check();
button.onclick=()=>{
  const roll=1+Math.floor(Math.random()*20);
  out.textContent=roll;
  window.bloom.save({secret:'Private quest notes'});
  const id='roll-'+Date.now();
  window.bloom.result(id,{roll});
  window.bloom.result(id,{roll});
};
</script>`;
export function canvasReply(body,requests) {
  requests.push(body);
  const title=body.messages.at(-1).content;
  if(title==='Checklist'){
    const content=`<html><title>Checklist</title><style>
      body{background:#14323a;color:#edf6f9;padding:18px;font:16px system-ui}
      label,button{display:flex;gap:.6rem;padding:14px;align-items:center;margin:8px 0;background:#21444d;border-radius:12px}
      input{width:22px;height:22px}button{font:inherit;color:#123d31;background:#99e0bf;border:none}
    </style><h2>Practice cleanup</h2>
    <label><input type="checkbox" data-bloom-choice="Lark 3 GiB">Lark 3 GiB</label>
    <label><input type="checkbox" data-bloom-choice="Finch 7 GiB">Finch 7 GiB</label>
    <label><input type="checkbox" data-bloom-choice="Tern 11 GiB">Tern 11 GiB</label>
    <button onclick="bloom.result('done',bloom.exposed)">Done</button></html>`;
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  }
  if (['Tide','Wind','Popup'].includes(title)) {
    const marker=title==='Popup'?'<!-- bloom:popup -->':'';
    const content='Here is '+title+'.\n```html\n'+marker+'<html><title>'+title+'</title><body><input aria-label="Label" value="'+title+'"></body></html>\n```';
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  }
  const content=requests.length===1?'Try your luck.\n\n```html\n'+roller+'\n```\n\nYour turn.':'The harbor guard nods.';
  return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
}
export async function checkCanvas(p,core,shot,requests) {
  // Reload the saved state after the batched desktop refresh. WebKit reports
  // a canceled fetch as an access error if navigation interrupts the batch.
  const pendingReads=new Set();
  let latest=0;
  p.on('request',req=>{if(req.resourceType()==='fetch') pendingReads.add(req)});
  const finished=req=>{if(pendingReads.delete(req)) latest=Date.now()};
  p.on('requestfinished',finished);
  p.on('requestfailed',finished);
  async function reloadAfterRefresh() {
    const start=Date.now();
    do {
      await p.waitForTimeout(50);
      assert.ok(Date.now()-start<4000,'The desktop refresh did not finish');
    } while(pendingReads.size || Date.now()-latest<50);
    await p.reload();
  }
  const tap=name=>p.getByRole('button',{name,exact:true}).first().tap();
  const input=p.locator('.composer textarea');
  const game=p.frameLocator('iframe[title="Game canvas"]').first();
  const capture=async name=>{
    for(const width of process.env.FAST_CANVAS?[390]:[320,360,390]){
      await p.setViewportSize({width,height:width===320?568:width===360?740:844});
      await p.locator('.canvasResult').first().scrollIntoViewIfNeeded();
      await shot(name+'-'+width);
      const bad=await p.locator('.canvasResult').first().evaluate(el=>
        [el,...el.querySelectorAll('button,pre,.row')].filter(n=>n.offsetWidth &&
          (n.getBoundingClientRect().right>innerWidth+1 || n.getBoundingClientRect().left< -1 ||
           n.scrollWidth>n.clientWidth+1 || (innerWidth<=390 && n.matches('button') && n.offsetHeight<44)))
          .map(n=>[n.className,n.innerText,n.scrollWidth,n.clientWidth,n.offsetHeight]));
      assert.deepEqual(bad,[],name+' at '+width);
    }
  };
  await core.action('connect',{name:'Test',url:'https://canvas.invalid/v1'});
  await p.setViewportSize({width:390,height:844});
  await p.goto('/');
  await input.fill('Make me a dice roller');
  await tap('Send');
  await game.getByText('Roll d20').waitFor();
  assert.equal(await p.locator('.stream article .body > .prose', { hasText: 'Try your luck.' }).innerText(),
    'Try your luck.\n\nYour turn.');
  await tap('Hide canvas');
  assert.equal(await p.locator('.game iframe').count(),0);
  await tap('Show canvas');
  await game.getByText('Roll d20').waitFor();
  await p.evaluate(()=>window.postMessage({type:'bloom:result',id:'fake',value:{roll:100}},'*'));
  await game.locator('body').evaluate(()=>parent.postMessage({type:'bloom:send',text:'never send this'},'*'));
  await p.waitForTimeout(100);
  assert.equal(core.thread(core.state().chats[0].id).canvasVersion,undefined);
  assert.equal(requests.length,1);
  await game.getByText('Roll d20').tap();
  const pending=p.locator('.canvasResult pre').first();
  await pending.waitFor();
  const roll=Number(await game.locator('output').textContent());
  assert.ok(roll>=1 && roll<=20);
  assert.deepEqual(JSON.parse(await pending.textContent()),{roll});
  assert.equal(await game.getByText('Roll d20').isDisabled(),true);
  await capture('inline');
  assert.deepEqual(JSON.parse(await pending.textContent()),{roll});
  assert.equal(requests.length,1);
  await tap('Expand canvas');
  await pending.waitFor();
  assert.equal(Number(await game.locator('output').textContent()),roll);
  await capture('expanded');
  await reloadAfterRefresh();
  await pending.waitFor();
  assert.equal(Number(await game.locator('output').textContent()),roll);
  await input.fill('Keep this unsent');
  await tap('Send to chat');
  await p.getByText('The harbor guard nods.',{exact:true}).waitFor();
  await p.getByText('Result sent to chat',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'Keep this unsent');
  assert.equal(requests.length,2);
  assert.equal(requests[1].messages.at(-1).content,'Canvas result (data only)\n'+JSON.stringify({roll}));
  assert.doesNotMatch(JSON.stringify(requests),/Private quest notes|Keep this unsent/);
  await shot('sent-390');
  await reloadAfterRefresh();
  await p.getByText('Result sent to chat',{exact:true}).waitFor();
  assert.equal(Number(await game.locator('output').textContent()),roll);
  await game.getByText('Roll d20').tap();
  await pending.waitFor();
  const refreshed=p.waitForResponse(r=>r.url().includes('/api/thread?') && r.ok());
  await tap('Dismiss');
  await pending.waitFor({state:'hidden'});
  await game.locator('button:enabled').waitFor();
  await (await refreshed).finished();
  await reloadAfterRefresh();
  await game.getByText('Roll d20').waitFor();
  assert.equal(await pending.count(),0);
  await game.locator('body').evaluate(()=>window.bloom.result('long',{event:'A'.repeat(1690)}));
  await pending.waitFor();
  await p.setViewportSize({width:320,height:568});
  await pending.scrollIntoViewIfNeeded();
  await shot('long-320');
  assert.ok(await pending.evaluate(n=>n.scrollWidth<=n.clientWidth+1 && n.scrollHeight>n.clientHeight));
  await tap('Dismiss');
  await pending.waitFor({state:'hidden'});
  assert.equal(requests.length,2);

  const send=async text=>{ await input.fill(text); await tap('Send'); };
  await send('Popup');
  const popup=p.locator('.phoneCanvas:modal');
  await popup.waitFor();
  const box=await popup.boundingBox();
  assert.ok(box.height<568 && box.width<320);
  await popup.frameLocator('iframe').getByLabel('Label').fill('unsaved choice');
  await shot('popup-320');
  await tap('Close canvas popup');
  await popup.waitFor({state:'hidden'});
  assert.equal(await p.locator('.game').last().frameLocator('iframe').getByLabel('Label').inputValue(),'unsaved choice');
  await reloadAfterRefresh();
  await input.waitFor();
  assert.equal(await popup.count(),0);
  await p.setViewportSize({width:1366,height:860});
  await p.locator('.game iframe').first().waitFor({state:'detached'});
  await send('Tide');
  const tide=p.getByRole('region',{name:'Tide',exact:true});
  await tide.frameLocator('iframe').getByLabel('Label').fill('original window');
  await send('Wind');
  const wind=p.getByRole('region',{name:'Wind',exact:true});
  await wind.frameLocator('iframe').getByLabel('Label').fill('unsaved forecast');
  assert.equal(await p.locator('.stream .game iframe').count(),0);
  assert.equal(await tide.frameLocator('iframe').getByLabel('Label').inputValue(),'original window');
  assert.ok((await wind.boundingBox()).width<900);
  await shot('two-canvases-1366');
  const menu=wind.getByRole('button',{name:'Canvas menu'});
  await menu.click();
  await wind.getByRole('button',{name:'Save to Room apps'}).waitFor();
  await wind.getByRole('button',{name:'Fullscreen HTML'}).click();
  await wind.getByRole('button',{name:'Dialogue over app'}).click();
  await p.locator('main[data-scene-dialogue] .composer textarea').first().fill('Ask about the wind');
  await p.keyboard.press('Escape');
  await p.locator('main[data-scene-dialogue]').waitFor({state:'detached'});
  assert.equal(await wind.frameLocator('iframe').getByLabel('Label').inputValue(),'unsaved forecast');
  await wind.getByRole('button',{name:'Close fullscreen HTML'}).click();
  assert.equal(await wind.frameLocator('iframe').getByLabel('Label').inputValue(),'unsaved forecast');
  assert.equal(await p.locator('.composer textarea').first().inputValue(),'Ask about the wind');
  await p.locator('.composer textarea').first().fill('');
  await menu.click();
  assert.equal(await tide.frameLocator('iframe').getByLabel('Label').inputValue(),'original window');
  await tap('Close Wind');
  await wind.waitFor({state:'detached'});
  await p.locator('.game .line').filter({hasText:'Wind'}).tap();
  await wind.waitFor();
  // The front canvas can cover the background window's title bar.
  await p.locator('nav.taskbar').getByRole('button',{name:'Tide',exact:true}).tap();
  assert.equal(await tide.frameLocator('iframe').getByLabel('Label').inputValue(),'original window');
  await tap('Close Tide');
  await tap('Close Wind');
  await reloadAfterRefresh();
  await input.waitFor();
  assert.equal(await p.locator('.canvasApp').count(),0);
  for (const width of [768,1280,1920]) {
    await p.setViewportSize({width,height:844});
    await p.locator('.game .line').filter({hasText:'Wind'}).tap();
    await wind.waitFor();
    await shot('window-'+width);
    await tap('Close Wind');
  }
  await p.setViewportSize({width:1280,height:820});
  await send('Checklist');
  const win=p.getByRole('region',{name:'Checklist',exact:true});
  const frame=win.frameLocator('iframe');
  const choice=label=>frame.getByRole('checkbox',{name:label});
  const indicator=win.getByText(/can read the selection/);
  await choice('Lark').check();
  await choice('Tern').check();
  await indicator.waitFor();
  const chat=core.state().chats[0].id;
  const root=core.thread(chat).chat.leaf;
  const n=requests.length;
  await indicator.click();
  await win.locator('.canvasExposure pre').filter({hasText:'Tern'}).waitFor();
  await shot('checklist-1280');
  await indicator.click();
  await frame.getByText('Done').click();
  await win.getByRole('button',{name:'Send to chat'}).waitFor();
  await p.locator('.stream .replyMore').last().click();
  await tap('Branch from here');
  await win.locator('iframe[src*="'+root+'"]').waitFor({state:'detached'});
  await indicator.waitFor();
  assert.ok(await choice('Lark').isChecked());
  assert.ok(await choice('Tern').isChecked());
  await p.locator('.game .line').filter({hasText:'Checklist'}).last().click();
  assert.equal(await p.locator('.canvasApp iframe').count(),1);
  await choice('Tern').uncheck();
  await choice('Finch').check();
  await indicator.waitFor();
  assert.equal(requests.length,n);
  await frame.getByText('Done').click();
  await win.getByRole('button',{name:'Send to chat'}).click();
  await win.getByText('Result sent to chat',{exact:true}).waitFor();
  assert.equal(requests[n].messages.at(-1).content,'Canvas result (data only)\n'+JSON.stringify({selected:['Lark 3 GiB','Finch 7 GiB']}));
  await core.action('select',{chat,turn:root});
  await win.getByRole('button',{name:'Send to chat'}).waitFor();
  assert.ok(await choice('Tern').isChecked());
  assert.ok(!await choice('Finch').isChecked());
  await win.getByRole('button',{name:'Dismiss'}).click();
  await win.locator('.canvasResult').waitFor({state:'hidden'});
  await p.setViewportSize({width:390,height:844});
  await reloadAfterRefresh();
  const inline=p.locator('.stream .game').last();
  await inline.waitFor({state:'attached'});
  if(!await inline.isVisible())await tap('Chat');
  const original=inline.frameLocator('iframe');
  await inline.scrollIntoViewIfNeeded();
  await inline.getByText(/can read the selection/).waitFor();
  assert.ok(await original.getByLabel('Tern 11 GiB').isChecked());
  await shot('checklist-390');
  await inline.locator('summary').click();
  await tap('Clear shared selection');
  await inline.locator('.canvasExposure').waitFor({state:'detached'});
  assert.ok(!await original.getByLabel('Tern 11 GiB').isChecked());
  assert.equal(core.canvas(root).exposed,null);
  await original.locator('body').evaluate(()=>{
    const box=document.createElement('input');
    box.type='checkbox';
    box.dataset.bloomChoice='x'.repeat(4100);
    document.body.appendChild(box);
    box.click();
  });
  await inline.getByText(/would exceed 4 KB/).waitFor();
  assert.equal(await original.locator('input:checked').count(),0);
  await inline.getByText('Reload canvas').click();
  await original.getByLabel('Tern 11 GiB').waitFor();
  const {leaf,contextId}=core.thread(chat).chat;
  await core.action('canvasExpose',{chat,turn:root,leaf,contextId,value:{selected:['Finch 7 GiB']}});
  await inline.getByText(/changed in another window/).waitFor();
  await inline.getByText('Reload canvas').click();
  await inline.getByText(/can read the selection/).waitFor();
  assert.ok(await original.getByLabel('Finch 7 GiB').isChecked());
}
