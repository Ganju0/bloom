import assert from 'node:assert/strict';
import { openMobileApp } from './mobile-launcher.mjs';

// The legacy Ovis fixture is available in Apps but has no default desktop pin.
export async function openOvis(page) {
  const nav = page.locator('main > nav');
  if (await nav.evaluate(el => el.classList.contains('mobile')))
    return openMobileApp(page, 'System tools', 'Ovis');
  await nav.getByRole('button', { name: 'Apps', exact: true }).click();
  await page.locator('.bLauncher .appgrid').getByRole('button', { name: 'Ovis', exact: true }).click();
}

// A cold open has no memory of a successful chat read. The next two opens
// exercise same-tab recovery and a different session in the very same pane.
export async function checkOvisStartup(p, shot, snapshot, conversations) {
  const pane=snapshot.panes[0];
  pane.agent='codex';
  pane.terminal_id='terminal-1';
  pane.agent_session={agent:'codex',kind:'id',value:'private-session-A'};
  snapshot.herdr_lifetime='one-herdr-lifetime';
  const fallback={source:'scrollback',turns:[]};
  conversations.p1=fallback;
  let excerpt=true, sent=0;
  p.on('request',req=>{
    if (/\/api\/ovis\/(send|input|keys)$/.test(req.url())) sent++;
  });
  await p.route('**/api/ovis/read?*',route=>{
    const lines=Number(new URL(route.request().url()).searchParams.get('lines'));
    const text=excerpt && lines>=1000
      ? '› Are we connected?\n• Yes, this is the earlier reply.\n• Ran ls\n  └ private output\n› A draft'
      : '› A draft';
    return route.fulfill({json:{text}});
  });
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  const chat=p.locator('.ovisChat');
  const open=async width=>{
    // Keep same-tab storage while leaving the old layout before the resize.
    // Switching it to desktop would start a new system fetch during unload.
    await p.goto('about:blank');
    await p.setViewportSize({width,height:width<500?844:790});
    await p.goto('/');
    await p.locator('.composer textarea').last().waitFor({state:'attached'});
    const read=p.waitForResponse('**/api/ovis/read?*');
    await openOvis(p);
    await read;
    await chat.waitFor();
  };
  await open(390);
  await chat.getByText('Yes, this is the earlier reply.').waitFor({timeout:3500});
  assert.doesNotMatch(await chat.innerText(),/A draft|private output/);
  await shot('startup-cold');
  excerpt=false;
  const native=(message,id)=>({source:'codex-transcript',history_id:id,turns:[
    {role:'user',ts:null,parts:[{kind:'text',text:'First native question'}]},
    {role:'assistant',ts:null,parts:[
      {kind:'thinking',text:'private thinking'},
      {kind:'tool',name:'Inspect',output:'private tool output'},
      {kind:'text',text:message},
    ]},
  ]});
  conversations.p1=native('Visible before reload','history-a');
  await button('Refresh Ovis').click();
  await chat.getByText('Visible before reload').waitFor();
  await p.locator('.ovisComposer textarea').fill('private draft');
  const preview = () => p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.includes('ovis')).map(k=>sessionStorage.getItem(k)).join(''));
  assert.match(await preview(),/Visible before reload/);
  assert.doesNotMatch(await preview(),/private|A draft|Are we connected/);
  conversations.p1=fallback;
  await open(1272);
  await chat.getByText('Visible before reload').waitFor({timeout:3000});
  await chat.getByText(/Waiting for full history/).waitFor();
  await shot('startup-restored');
  conversations.p1=native('Replaced the preview','history-a');
  await button('Refresh Ovis').click();
  await chat.getByText('Replaced the preview').waitFor();
  assert.doesNotMatch(await chat.innerText(),/Visible before reload|Waiting for full history/);
  conversations.p1=fallback;
  pane.agent_session.value='private-session-B';
  await open(390);
  await chat.getByText(/Waiting for Codex history/).waitFor();
  assert.doesNotMatch(await chat.innerText(),/Replaced the preview|Visible before reload/);
  assert.doesNotMatch(await preview(),/Replaced the preview/);
  // An explicit new history (including /new in the existing process)
  // clears the same-identity preview even without a new session hint.
  conversations.p1=native('Text in session B','history-b');
  await button('Refresh Ovis').click();
  await chat.getByText('Text in session B').waitFor();
  conversations.p1={source:'codex-transcript',history_id:'history-c',turns:[]};
  await button('Refresh Ovis').click();
  await chat.getByText('No messages in this conversation yet.').waitFor();
  assert.doesNotMatch(await preview(),/Text in session B/);
  // No lifetime evidence on an older bridge. Keep its live view in memory.
  delete snapshot.herdr_lifetime;
  conversations.p1=native('Memory only','history-d');
  await open(390);
  await chat.getByText('Memory only').waitFor();
  assert.equal(await preview(),'');
  assert.equal(sent,0);
}
