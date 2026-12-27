import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export async function checkOvisStatus(p,shot,snapshot,conversations) {
  const pane = snapshot.panes[0];
  pane.agent='codex';
  pane.agent_status='working';
  conversations.p1.source='codex-transcript';
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  const state=p.locator('.ovisAgentState');
  const reads=[];
  p.on('request',req=>{
    if (req.url().includes('/api/ovis/read?')) reads.push(req.url());
  });
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await openMobileApp(p, 'System tools', 'Ovis');
  await p.locator('.ovisChat').getByText('Done already.').waitFor();
  await p.locator('.ovisStatusQuota').getByText(/Codex · 5h/).waitFor();
  await shot('status-320');
  await state.getByText('Working',{exact:true}).waitFor({timeout:1800});
  const fit=async()=>assert.ok(await p.locator('.ovisStatus').evaluate(el=>
    el.scrollWidth<=el.clientWidth+1 && Array.from(el.querySelectorAll('.ovisAgentState,.ovisStatusQuota'))
      .every(s=>s.scrollWidth<=s.clientWidth+1)));
  await fit();
  const baseline=reads.length;
  await p.waitForResponse('**/api/ovis/prompt?*',{timeout:4000});
  assert.equal(reads.length,baseline,'routine native poll pulled terminal text');
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.setViewportSize({width:390,height:844});
  pane.agent_status='blocked';
  await button('Refresh Ovis').click();
  await state.getByText('Needs input',{exact:true}).waitFor();
  await fit();
  await shot('status-blocked');
  pane.agent_status='done';
  await button('Refresh Ovis').click();
  await state.waitFor({state:'detached'});
  await p.setViewportSize({width:1272,height:761});
  pane.agent='agy';
  conversations.p1={source:'agy-transcript',activity:'thinking',turns:conversations.p1.turns};
  await button('Refresh Ovis').click();
  await state.getByText('Thinking',{exact:true}).waitFor();
  await shot('status-agy');
  await fit();
  conversations.p1.activity='idle';
  await button('Refresh Ovis').click();
  await state.waitFor({state:'detached'});
  await button('Show terminal').click();
  await p.locator('.ovisTerminal').getByText('agent terminal').waitFor();
}
