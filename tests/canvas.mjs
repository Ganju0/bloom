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
  const content=requests.length===1?'Try your luck.\n```html\n'+roller+'\n```':'The harbor guard nods.';
  return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
}
export async function checkCanvas(p,core,shot,requests) {
  const tap=name=>p.getByRole('button',{name,exact:true}).first().tap();
  const input=p.locator('.composer textarea');
  const game=p.frameLocator('iframe[title="Game canvas"]').first();
  const capture=async name=>{
    for(const width of process.env.FAST_CANVAS?[390]:[320,360,768,1280,1920,390]){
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
  await p.goto('https://127.0.0.1:3003/');
  await input.fill('Make me a dice roller');
  await tap('Send');
  await tap('Roll a d20');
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
  await p.reload();
  await tap("Chat");
  await tap('Roll a d20');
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
  await p.reload();
  await tap('Roll a d20');
  await p.getByText('Result sent to chat',{exact:true}).waitFor();
  assert.equal(Number(await game.locator('output').textContent()),roll);
  await game.getByText('Roll d20').tap();
  await pending.waitFor();
  await tap('Dismiss');
  await pending.waitFor({state:'hidden'});
  await game.locator('button:enabled').waitFor();
  await p.reload();
  await tap('Roll a d20');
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
}
