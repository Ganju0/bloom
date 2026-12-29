import { openMobileApp, openMobileCategory } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';
import { checkAppDesktop } from './app-desktop.mjs';

const counterCanvasHtml = `<!doctype html>
<html>
<head><title>Lantern Counter</title></head>
<body style="font-family:sans-serif;margin:8px">
  <div id="val">Count: 0</div>
  <button id="inc" type="button">Add 1</button>
  <label><input type="checkbox" id="share" data-bloom-choice="North beacon">North beacon</label>
  <button id="ask" onclick="window.bloom.propose('Light the lantern')">Ask</button>
  <button id="task" onclick="window.bloom.proposeTask('Name the port')">Name port</button>
  <div id="port">Unnamed</div>
  <div id="scene">Idle</div>
  <script>
    window.addEventListener('bloom:task',({detail})=>{
      document.querySelector('#port').textContent=detail.text;
    });
    window.addEventListener('bloom:reply',({detail})=>{
      document.querySelector('#scene').textContent=detail.status+' '+detail.text;
    });
    let count = (window.bloom && window.bloom.state && window.bloom.state.count) || 0;
    const el = document.getElementById('val');
    const render = () => { el.textContent = 'Count: ' + count; };
    render();
    document.getElementById('inc').addEventListener('click', () => {
      count += 1;
      render();
      if (window.bloom && window.bloom.save) window.bloom.save({ count });
    });
  </script>
</body>
</html>`;

let finish, requests = 0, taskCalls = 0;
export function canvasVaultReply(request) {
  if (request.messages.at(-1).content==='A slow task') return new Promise(()=>{});
  if (request.messages.at(-1).content==='A failed task')
    return new Response('Private failure text',{status:500});
  if (request.messages.at(-1).content === 'Name the island') {
    taskCalls++;
    assert.deepEqual(request.messages,[{role:'user',content:'Name the island'}]);
    assert.equal(request.max_tokens,64);
    assert.equal(request.tools,undefined);
    return Response.json({choices:[{message:{content:'<think>private</think>Driftwood'}}],
      usage:{prompt_tokens:9,completion_tokens:4}});
  }
  if (request.messages.some((m) => typeof m.content === 'string' && m.content.includes('Shorten the box'))) {
    const edited = counterCanvasHtml.replace("'Count: ' + count", "'Compact: ' + count");
    return Response.json({
      choices: [{ message: { content: '```html\n' + edited + '\n```' } }],
      usage: { prompt_tokens: 40, completion_tokens: 25 },
    });
  }
  if (request.messages.at(-1).content === 'Light the lantern') {
    requests++;
    return new Response(new ReadableStream({
      start(controller) {
        const send = content => controller.enqueue(new TextEncoder().encode('data: '+
          JSON.stringify({choices:[{delta:{content}}]})+'\n\n'));
        send('<think>private</think>The lantern');
        finish = () => {
          send(' glows.');
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          controller.close();
        };
      },
    }),{headers:{'content-type':'text/event-stream'}});
  }
  const wallpaper = request.messages.at(-1).content === 'Set a live wallpaper';
  const html = wallpaper ? `<!-- bloom:wallpaper --><title>Night sky</title>
    <style>body{background:linear-gradient(140deg,#251443,#054256);color:white}</style>
    <body><script>document.body.textContent = window.bloom ? 'Preview' : 'Night sky'</script></body>`
    : request.messages.at(-1).content === 'Make a standalone app'
      ? '<!-- bloom:app -->' + counterCanvasHtml : counterCanvasHtml;
  return Response.json({
    choices: [
      {
        message: {
          role: 'assistant',
          content: request.messages.at(-1).content === 'Make a standalone app'
            ? 'Here is the counter.\n\n' + html + '\n\nTry adding one.'
            : '```html\n' + html + '\n```',
        },
        finish_reason: 'stop',
      },
    ],
  });
}

export async function checkCanvasVault(p, core, shot) {
  await core.action('connect', { name: 'Test', url: 'https://canvas.invalid/v1' });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await p.locator('.phone').waitFor();
  const canvasApp = p.locator('.canvasApp');
  await p.locator('.composer textarea').fill('Keep this draft');
  await openMobileApp(p, 'Workspace', 'Canvas', 'tap');
  await canvasApp.getByRole('button',{name:'Open chat'}).tap();
  await p.locator('.composer textarea').waitFor();
  assert.equal(await p.locator('.composer textarea').inputValue(),'Keep this draft');

  // Send a message to receive the interactive HTML canvas
  await p.locator('.composer textarea').fill('Build a lantern counter');
  await p.getByRole('button', { name: 'Send', exact: true }).tap();
  await p.frameLocator('.game iframe').getByText('Count: 0').waitFor();

  // Open Canvas from the Workspace category
  await openMobileApp(p, 'Workspace', 'Canvas', 'tap');
  await canvasApp.waitFor();
  await canvasApp.locator('select[aria-label="Canvas"]').waitFor();
  const more = canvasApp.getByRole('button', {name: 'More canvas actions'});
  await more.tap();
  assert.match(await canvasApp.locator('a[download]').getAttribute('href'), /^\/api\/canvas-download\?id=/);
  await canvasApp.getByRole('button', {name: 'Hide from list', exact: true}).tap();
  await canvasApp.getByRole('button',{name:'Undo',exact:true}).tap();
  await canvasApp.locator('.canvasPicker').waitFor();
  assert.equal(await canvasApp.locator('.canvasMore').count(), 0);

  // Interact inside the Canvas iframe to save two distinct versions
  const frame = canvasApp.frameLocator('iframe[title="Game canvas"]');
  await frame.locator('#val').waitFor();
  assert.equal(await frame.locator('#val').textContent(), 'Count: 0');
  await frame.locator('#inc').click();
  await frame.getByText('Count: 1').waitFor();
  await p.waitForTimeout(200);
  await frame.locator('#inc').click();
  await frame.getByText('Count: 2').waitFor();
  await p.waitForTimeout(250);

  // Open Versions drawer and verify 2 saves + Undo last restores Count: 1
  await canvasApp.getByRole('button', { name: /Versions/i }).tap();
  const verSection = canvasApp.getByRole('region', { name: 'Canvas save versions' });
  await verSection.waitFor();
  await verSection.getByRole('button', { name: 'Restore' }).first().waitFor();
  await shot('canvas-vault-versions-390');

  // Verify zero horizontal overflow at 320px width with Versions drawer open
  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(150);
  assert.equal(
    await canvasApp.evaluate((el) => el.scrollWidth > el.clientWidth + 1),
    false,
    'Canvas app overflowed at 320px with Versions open',
  );
  await shot('canvas-vault-320');
  await p.setViewportSize({ width: 390, height: 844 });

  // Tap Undo last and verify iframe reloads with Count: 1
  await verSection.getByRole('button', { name: 'Undo last' }).tap();
  await canvasApp.getByText(/Undid last canvas save/i).waitFor();
  await frame.getByText('Count: 1').waitFor();

  // The chat overlay is a host surface, so it must preserve both the live frame and its draft.
  const overlay = p.locator('main[data-scene-dialogue] [data-layout=dialogue]');
  const overlayDraft = overlay.locator('.composer textarea');
  const dialogueButton = p.getByRole('button', {name:'Dialogue over app',exact:true});
  await canvasApp.getByRole('button',{name:'Fullscreen HTML'}).tap();
  await p.frameLocator('.window.fullscreen .canvasApp iframe').getByText('Count: 1').waitFor();
  await dialogueButton.tap();
  await overlayDraft.fill('A lantern for the road');
  await shot('canvas-dialogue-phone');
  await overlay.getByRole('button',{name:'Hide dialogue'}).tap();
  await p.getByRole('button',{name:'Close fullscreen HTML'}).tap();
  await frame.getByText('Count: 1').waitFor();

  // Promote to HTML Apps via Save to Room apps -> notice offers Open app directly
  await canvasApp.getByRole('button', { name: 'Save to Room apps' }).tap();
  const savePanel = canvasApp.getByRole('region', { name: 'Save to Room apps' });
  await savePanel.waitFor();
  await p.setViewportSize({width:320,height:568});
  await p.waitForTimeout(200);
  const saveAction = await savePanel.getByRole('button', { name: 'Save app' }).boundingBox();
  const viewport = await canvasApp.boundingBox();
  assert.ok(saveAction.y+saveAction.height <= viewport.y+viewport.height+1, 'Save should fit on a short phone');
  await shot('canvas-save-320');
  await p.setViewportSize({width:390,height:844});
  // Another device cannot silently change the version this form would replace.
  const room = core.state().chats[0].room;
  const {app:otherApp} = await core.action('vaultSaveApp',{room,title:'Harbor',html:'<p>Morning</p>'});
  const destination = savePanel.getByLabel('Room app destination');
  await destination.selectOption(otherApp.id);
  await core.action('vaultSaveApp',{room,appId:otherApp.id,expectedVersion:otherApp.version,title:'Harbor',html:'<p>Dusk</p>'});
  await destination.locator('option:checked').filter({hasText:'App changed'}).waitFor({state:'attached'});
  assert.ok(await savePanel.getByRole('button',{name:'Save new version'}).isDisabled());
  await destination.selectOption('');
  assert.equal(await savePanel.getByPlaceholder('Dice Roller').inputValue(),'Lantern Counter');
  await core.action('vaultDeleteApp',{room,appId:otherApp.id,permanent:true});
  await savePanel.getByPlaceholder('Dice Roller').fill('Saved Lantern');
  await savePanel.getByPlaceholder('Initial save or what changed').fill('First vault build');
  await savePanel.getByRole('button', { name: 'Save app' }).tap();

  await canvasApp.getByText(/Saved “Saved Lantern” to Room apps/i).waitFor();
  await canvasApp.locator('.canvasPicker optgroup[label="Room apps"] option').filter({hasText:'Saved Lantern'}).waitFor({state:'attached'});
  await canvasApp.getByRole('button', { name: 'Open app', exact: true }).tap();

  // Standalone HTML app opens cleanly with left hamburger menu (Versions, Download HTML, Delete)
  const launched = p.frameLocator('.standaloneHtml iframe[title="Saved Lantern"]');
  await launched.getByText('Count: 1').waitFor();
  // Both standalone apps can remain mounted in the same desktop workspace.
  let title = 'Saved Lantern';
  const openMenu = (clickMode = false) => {
    const btn = p.getByRole('region',{name:title,exact:true}).locator('header button[aria-label="App menu"]');
    return clickMode ? btn.click() : btn.tap();
  };
  await openMenu();
  const menu = p.locator('.window:visible .vaultMenu');
  await menu.waitFor();
  const dlHref = await menu.locator('a[download]').getAttribute('href');
  assert.match(dlHref || '', /^\/api\/vault-download\?id=/);
  await shot('canvas-vault-saved-390');
  await menu.getByRole('menuitem', { name: /Versions/i }).tap();
  await p.locator('.window:visible .vaultVersions').getByText(/v1 \(current\)/).waitFor();
  await p.locator('.window:visible .vaultVersions').getByRole('button', { name: 'Back to app' }).tap();

  // Check desktop viewport layout (single compact chrome bar, no second toolbar row) + Full screen toggle
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForTimeout(150);
  await shot('canvas-vault-desktop');
  await openMenu(true);
  await menu.getByRole('menuitem', { name: 'Full screen' }).click();
  await p.locator('.window.fullscreen').waitFor();
  const fsBox = await p.locator('.window.fullscreen').boundingBox();
  assert.ok(fsBox && fsBox.x === 0 && fsBox.y === 0 && fsBox.width === 1280 && fsBox.height === 800);
  await shot('canvas-vault-fullscreen-desktop');
  const liveFrame = p.locator('.window.fullscreen iframe').first();
  await liveFrame.evaluate(el => { el.dataset.original='yes'; });
  await dialogueButton.click();
  await overlayDraft.waitFor();
  assert.equal(await overlayDraft.inputValue(),'A lantern for the road');
  await overlayDraft.click();
  await shot('vault-dialogue-desktop');
  await p.keyboard.press('Escape');
  await overlay.waitFor({state:'hidden'});
  assert.equal(await liveFrame.getAttribute('data-original'),'yes');
  await p.locator('.vaultFsBar button[aria-label="Exit full screen"]').click();
  await p.locator('.window.fullscreen').waitFor({ state: 'detached' });
  await p.setViewportSize({ width: 390, height: 844 });
  await openMenu();
  await menu.getByRole('menuitem', { name: 'Full screen' }).tap();
  await p.locator('.window.fullscreen').waitFor();
  const fsPhone = await p.locator('.window.fullscreen').boundingBox();
  assert.ok(fsPhone && fsPhone.x === 0 && fsPhone.y === 0 && Math.abs(fsPhone.width-390)<0.5 && Math.abs(fsPhone.height-844)<0.5);
  await dialogueButton.tap();
  await overlayDraft.waitFor();
  assert.equal(await overlayDraft.inputValue(),'A lantern for the road');
  await overlayDraft.fill('');
  await shot('vault-dialogue-phone');
  await p.locator('.vaultFsBar button[aria-label="Exit full screen"]').tap();
  await overlay.waitFor({state:'hidden'});
  await p.locator('.window.fullscreen').waitFor({ state: 'detached' });

  // Delete standalone app from its hamburger menu -> restore cleanly from Canvas Trash
  await openMenu();
  await menu.getByRole('menuitem', { name: 'Delete app' }).tap();
  await p.getByText(/Moved "Saved Lantern" to Trash/i).tap();
  await openMobileApp(p, 'Workspace', 'Canvas', 'tap');
  await more.tap();
  await canvasApp.getByRole('button', { name: /Trash/i }).tap();
  await canvasApp.getByRole('region', { name: 'Canvas Trash' }).getByRole('button', { name: 'Restore' }).tap();
  await canvasApp.getByText(/Restored “Saved Lantern” to Room apps/i).waitFor();
  await canvasApp.getByRole('button', { name: 'Open app', exact: true }).tap();
  await launched.getByText('Count: 1').waitFor();
  await shot('canvas-vault-restored-390');

  const button = name => p.getByRole('button', { name, exact:true });
  await launched.locator('#inc').click();
  await launched.getByText('Count: 2').waitFor();
  await button('Home').tap();
  await button('Recents').tap();
  await p.locator('.recents').getByRole('button',{name:'Saved Lantern',exact:true}).tap();
  await launched.getByText('Count: 2').waitFor();
  const selection=p.locator('.standaloneHtml .canvasExposure');
  await launched.locator('#share').tap();
  await selection.getByText(/can read the selection/).waitFor();
  await button('Close app').tap();
  await openMobileApp(p, 'Room apps', 'Saved Lantern', 'tap');
  await launched.getByText('Count: 2').waitFor();
  await selection.getByText(/can read the selection/).tap();
  assert.equal(await launched.locator('#share').isChecked(),true);
  await selection.getByText('North beacon',{exact:true}).waitFor();
  await selection.getByRole('button',{name:'Clear shared selection'}).tap();
  await selection.waitFor({state:'detached'});
  assert.equal(await launched.locator('#share').isChecked(),false);
  await launched.getByText('Count: 2').waitFor();
  // A competing write sends a scope-only event. Leave local inputs intact
  // until the owner explicitly reloads this frame.
  const saved=core.state().rooms.flatMap(r=>r.vaultApps).find(a=>a.title==='Saved Lantern');
  const chat=core.state().chats.find(c=>c.room===saved.room);
  await core.action('vaultExpose',{appId:saved.id,room:saved.room,version:saved.version,
    chat:chat.id,leaf:chat.leaf,contextId:chat.contextId,value:{selected:['North beacon']}});
  await selection.getByText(/changed in another window/).waitFor();
  assert.equal(await launched.locator('#share').isChecked(),false);
  await selection.getByRole('button',{name:'Reload app'}).tap();
  await selection.getByText(/can read the selection/).waitFor();
  assert.equal(await launched.locator('#share').isChecked(),true);
  await launched.getByText('Count: 2').waitFor();
  assert.equal(requests,0);
  await button('Chat').tap();
  await p.locator('.composer textarea').fill('Make a standalone app');
  await button('Send').tap();
  const reply = p.locator('.stream article').filter({hasText:'Here is the counter.'});
  await reply.getByText(/Try adding one/).waitFor({state:'attached'});
  assert.doesNotMatch(await reply.innerText(), /<script>|bloom:app|<!doctype/i);
  assert.equal(await reply.getByText('Install app').count(),0);
  title = 'Lantern Counter';
  const standalone = p.locator('.standaloneHtml iframe[title="Lantern Counter"]');
  await standalone.waitFor();
  assert.equal(await standalone.getAttribute('sandbox'), 'allow-scripts');
  await shot('standalone-html-phone');
  const host = p.locator('.window:visible .vaultChat');
  const viewer = p.frameLocator('.standaloneHtml iframe[title="Lantern Counter"]');
  const panel = p.locator('.window:visible .taskPanel');
  await viewer.locator('#task').tap();
  await panel.getByLabel('Task input').waitFor();
  assert.equal(await panel.getByLabel('Task input').inputValue(),'Name the port');
  await panel.getByRole('button',{name:'Cancel'}).tap();
  assert.equal(taskCalls,0);
  await viewer.locator('#task').tap();
  await panel.getByLabel('Task input').fill('Name the island');
  await panel.getByLabel('Output limit (tokens)').fill('64');
  await p.setViewportSize({width:320,height:568});
  for(const width of [360,768,1280,1920,320]){
    await p.setViewportSize({width,height:width<=360?568:900});
    await panel.getByRole('button',{name:'Run once'}).waitFor();
    await shot('task-review-'+width);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal(await panel.locator('button.primary').count(),1);
  }
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await panel.getByRole('button',{name:'Run once'}).tap();
  await viewer.getByText('Driftwood',{exact:true}).waitFor();
  await panel.getByText(/9 input · 4 output tokens/).waitFor();
  await panel.getByText('Driftwood',{exact:true}).waitFor();
  await shot('task-done-320');
  await panel.getByRole('button',{name:'Back to app'}).tap();
  assert.equal(taskCalls,1);
  await viewer.getByText('Idle',{exact:true}).waitFor();
  await p.setViewportSize({width:320,height:568});
  // Direct send on real user interaction creates a dedicated blank chat for the app (no greeting, separate from maker chat).
  await viewer.locator('#ask').tap();
  const draft = host.getByLabel('Message from app');
  assert.equal(await draft.count(),0);
  await viewer.getByText('running The lantern',{exact:true}).waitFor();
  assert.equal(await host.count(),0);
  await shot('app-chat-streaming-320');
  await viewer.locator('#ask').tap();
  assert.equal(requests,1);
  // Maker chat stays clean; opening the app's bound chat shows the live reply with zero greeting message.
  await openMenu();
  await menu.getByRole('menuitem',{name:'Open app chat'}).tap();
  await p.locator('.stream .prose').getByText('The lantern',{exact:true}).waitFor();
  assert.equal(await p.locator('.stream article').count(), 2);
  await button('Recents').tap();
  await p.locator('.recents').getByRole('button',{name:'Lantern Counter',exact:true}).tap();
  await viewer.getByText('running The lantern',{exact:true}).waitFor();
  finish();
  await viewer.getByText('done The lantern glows.',{exact:true}).waitFor();
  assert.equal(await host.count(),0);
  assert.equal(requests,1);
  await p.setViewportSize({width:390,height:844});
  await openMenu();
  await menu.getByRole('menuitem',{name:'Share a reply',exact:true}).tap();
  await host.getByText('Share current reply').tap();
  await host.waitFor({state:'detached'});
  await viewer.getByText('done The lantern glows.',{exact:true}).waitFor();
  assert.equal(requests,1);
  assert.equal(await p.locator('.window:visible header button[aria-label*="Manage"]').count(), 0);
  await button('Chat').tap();
  await p.locator('.composer textarea').fill('Set a live wallpaper');
  await button('Send').tap();
  await p.locator('.game').last().frameLocator('iframe').getByText('Preview').waitFor();
  await p.locator('.htmlActions button.suggested').filter({hasText:'Set wallpaper'}).tap();
  await shot('wallpaper-action-390');
  await button('Both').tap();
  const wall = p.locator('iframe.wall');
  await wall.waitFor();
  assert.equal(await wall.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await wall.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
  await p.frameLocator('iframe.wall').getByText('Night sky').waitFor();
  await p.reload();
  await wall.waitFor();
  await p.setViewportSize({width:1280,height:800});
  await p.locator('iframe.wall[src*="view=desktop"]').waitFor();
  await button('Apps').click();
  await p.locator('.pop .shortcut').filter({hasText:'Lantern Counter'}).click();
  await standalone.waitFor();
  await button('Maximize Lantern Counter').click();
  await button('Restore Lantern Counter').click();
  await viewer.getByText('Unnamed',{exact:true}).waitFor();
  await openMenu(true);
  await menu.getByRole('menuitem',{name:'Model task'}).click();
  await panel.getByRole('button',{name:'Share result'}).click();
  await viewer.getByText('Driftwood',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'New task'}).click();
  await shot('task-desktop');
  await panel.getByRole('button',{name:'Cancel'}).click();
  assert.equal(taskCalls,1);
  // Background/scripted propose without a fresh user gesture falls back to the review bar (anti-loop guard).
  await viewer.locator('body').evaluate(() => window.bloom.propose('Background ping'));
  await draft.waitFor();
  assert.equal(await draft.inputValue(),'Background ping');
  await shot('standalone-html-desktop');
  await host.getByText('Cancel').click();
  assert.equal(requests,1);
  await core.action('appPause',{id:'builtin-canvas',paused:true});
  await p.getByRole('region',{name:'Lantern Counter',exact:true}).getByText('Chat sharing paused in Settings → Apps').waitFor();
  await viewer.locator('#ask').click();
  assert.equal(await draft.count(),0);
  assert.equal(requests,1);
  await core.action('appPause',{id:'builtin-canvas',paused:false});
  await openMenu(true);
  await menu.getByRole('menuitem',{name:'Share a reply',exact:true}).waitFor();
  await openMenu(true);
  assert.equal(await draft.count(),0);
  await button('Apps').click();
  await button('Wallpaper').click();
  await button('Reset wallpaper').click();
  await wall.waitFor({state:'detached'});
  await p.setViewportSize({width:320,height:568});
  await p.locator('iframe.wall[src*="view=mobile"]').waitFor();

  const roomApps = await openMobileCategory(p, 'Room apps', 'tap');
  const lanternShortcut = roomApps.getByRole('button',{name:'Lantern Counter',exact:true});
  await lanternShortcut.tap();
  await openMenu();
  await menu.getByRole('menuitem',{name:'Model task'}).tap();
  await panel.getByText('Driftwood',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'New task'}).tap();
  await panel.getByLabel('Task input').fill('A slow task');
  await panel.getByRole('button',{name:'Run once'}).tap();
  await panel.getByText('Running',{exact:true}).waitFor();
  await shot('task-running-320');
  await panel.getByRole('button',{name:'Back to app'}).tap();
  await openMenu();
  await menu.getByRole('menuitem',{name:'Task running'}).tap();
  await panel.getByRole('button',{name:'Stop'}).tap();
  await panel.getByText('Cancelled',{exact:true}).waitFor();
  await shot('task-cancelled-320');
  await panel.getByRole('button',{name:'New task'}).tap();
  await panel.getByLabel('Task input').fill('A failed task');
  await panel.getByRole('button',{name:'Run once'}).tap();
  await panel.getByText(/No result/).waitFor();
  assert.doesNotMatch(await panel.innerText(),/Private failure text/);
  await shot('task-failed-320');
  await panel.getByRole('button',{name:'Back to app'}).tap();

  // Isolated Edit app runs outside chat history, previews, and applies as v2 without adding chat turns.
  await openMenu();
  await menu.getByRole('menuitem',{name:'Edit app'}).tap();
  const editPanel = p.locator('.window:visible .vaultEditPanel');
  await editPanel.getByLabel('Edit instruction').fill('Shorten the box');
  await editPanel.getByRole('button',{name:'Generate edit'}).tap();
  await editPanel.getByRole('button',{name:'Apply v2'}).waitFor();
  await editPanel.getByRole('button',{name:'Preview'}).tap();
  await editPanel.frameLocator('iframe.vaultEditPreview').getByText('Compact: 0').waitFor();
  const previewUrl = new URL(await editPanel.locator('iframe.vaultEditPreview').getAttribute('src'), p.url());
  assert.equal((await p.request.get(previewUrl.href)).status(), 200);
  previewUrl.searchParams.set('room', 'unrelated-room');
  assert.equal((await p.request.get(previewUrl.href)).status(), 404);
  previewUrl.searchParams.delete('room');
  assert.equal((await p.request.get(previewUrl.href)).status(), 404);
  await editPanel.getByRole('button',{name:'Apply v2'}).tap();
  await editPanel.waitFor({state:'detached'});
  await viewer.getByText('Compact: 0').waitFor();
  await openMenu();
  await menu.getByRole('menuitem',{name:/Versions/i}).tap();
  await p.locator('.window:visible .vaultVersions').getByText(/v2 \(current\)/).waitFor();
  await p.locator('.window:visible .vaultVersions').getByRole('button',{name:'Back to app'}).tap();

  // Removing the interface on another device leaves its reviewed conversation intact.
  const removed = core.state().rooms.flatMap(r=>r.vaultApps).find(a=>a.title==='Lantern Counter');
  assert.ok(removed);
  await core.action('vaultDeleteApp',{room:removed.room,appId:removed.id});
  await openMobileCategory(p, 'Room apps', 'tap');
  await lanternShortcut.waitFor({state:'detached'});
  await button('Dismiss').tap();
  await button('Chat').tap();
  const transcript = p.locator('.stream');
  await transcript.getByText('Light the lantern',{exact:true}).waitFor();
  await transcript.getByText('The lantern glows.',{exact:true}).waitFor();
  assert.equal(requests,1);
  await shot('app-chat-recovered-320');
  await checkAppDesktop(p, core, shot);
}
