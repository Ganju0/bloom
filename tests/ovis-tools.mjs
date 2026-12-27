import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkOvisTools(p, shot, snapshot, conversations) {
  const assistant = (...parts) => ({role:'assistant',ts:null,parts});
  const text = text => ({kind:'text', text});
  const tool = i => ({kind:'tool',name:'Read '+i,summary:'Review canvas',
    output:'Review output '+i+'\n'+'0123456789'.repeat(700),error:i===3});
  snapshot.panes[0].agent='codex';
  const turns = [
    {role:'user',ts:null,parts:[text('Can you check the canvas?')]},
    assistant(text('I’ll check the files.'), tool(1), tool(2)),
    assistant({kind:'thinking',text:'Check the file'},tool(3)),
    assistant({kind:'shell',command:'ls',stdout:'app.html'}),
    assistant(text('One read failed. I’ll retry.')),
    ...Array.from({length:240},(_,i)=>assistant(tool(i+4))),
    assistant(text('The review is ready.')),
  ];
  conversations.p1={source:'codex-transcript',turns};
  await p.setViewportSize({width:390,height:844});
  await p.goto('/');
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  await openMobileApp(p, 'System tools', 'Ovis');
  const chat=p.locator('.ovisChat');
  await chat.getByText('The review is ready.').waitFor();
  await shot('tool-chat');
  const editor=p.locator('.ovisComposer textarea');
  const sends = [];
  p.on('request', req=>{
    if (/\/api\/ovis\/(send|input|keys)$/.test(req.url())) sends.push(req.url());
  });
  await chat.locator('..').getByRole('button',{name:'Status summary',exact:true}).click();
  assert.match(await editor.inputValue(),/Summarize current workspace/);
  await editor.fill('');
  await editor.evaluate(el=>{
    const latencies=[];
    el.addEventListener('input',()=>{
      const start=performance.now();
      requestAnimationFrame(()=>latencies.push(performance.now()-start));
    });
    window.sampleFrames=latencies;
  });
  const sentence='Normal typing during a long series of tool calls. '.repeat(2);
  await editor.pressSequentially(sentence,{delay:23});
  await p.waitForTimeout(110);
  assert.equal(await editor.inputValue(),sentence);
  assert.deepEqual(sends,[],'Quick actions and typing never send input on their own');
  const latency=await p.evaluate(()=>window.sampleFrames.sort((a,b)=>a-b));
  console.log('Input samples, p95, DOM elements',latency.length,latency[Math.ceil(latency.length*.95)-1],await chat.locator('*').count());
  const sets=chat.locator('details.ovisActivity');
  assert.equal(await sets.count(),2,'one disclosure per stretch of activity');
  assert.equal(await chat.locator('pre').count(),0,'closed tool output stays out of the DOM');
  await chat.getByText('I’ll check the files.').waitFor();
  assert.match(await sets.first().innerText(),/4 tool calls.*1 failed/);
  assert.match(await sets.last().innerText(),/240 tool calls/);
  await sets.first().locator('> summary').click();
  await sets.first().getByText('Read 3',{exact:false}).click();
  await sets.first().getByText('Review output 3',{exact:false}).waitFor();
  assert.equal(await chat.locator('pre').count(),1);
  await shot('tool-open');
  turns.at(-1).parts[0].text='The updated review is ready.';
  await button('Refresh Ovis').click();
  await chat.getByText('The updated review is ready.').waitFor();
  assert.ok(await sets.first().evaluate(el=>el.open),'expanded details survive polling');
  await sets.first().locator('> summary').click();
  await chat.locator('pre').waitFor({state:'detached'});
  await p.setViewportSize({width:1280,height:800});
  await shot('tool-wide');
  await button('Run log').click();
  await p.locator('.ovisRunLogItem').first().waitFor();
  await button('Show chat').click();
  await chat.getByText('The updated review is ready.').waitFor();
}
