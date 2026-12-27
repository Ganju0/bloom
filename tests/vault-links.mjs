import { openMobileApp, openMobileCategory } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

const letter=`<!doctype html><title>Sealed letter</title>
<style>body{margin:0;padding:12% 8%;background:#f3e6ca;color:#492815;font:18px/1.45 Georgia}
small{letter-spacing:.12em}button{background:#7c3427;color:white;border:none;border-radius:8px;padding:14px;font:16px system-ui}</style>
<small>12 NOVEMBER · LOW TIDE</small><p>Under the seal, a meeting place in a familiar hand.</p>
<button onclick="bloom.proposeEvent('seal-1','location','Silver harbor','📍')">Break the seal</button>`;
const map=`<!doctype html><title>Coast map</title>
<style>body{background:#173c48;color:#fceac0;font:18px Georgia;padding:8%;margin:0}
small{letter-spacing:.12em}h2{font-weight:400}svg{width:100%;max-height:200px}</style>
<small>THE OUTER ISLES</small><h2 id="place"></h2>
<svg viewBox="0 0 260 136"><path fill="#d7c795" d="M0 0H73L65 16 81 28 54 74 28 79 21 102 0 110ZM260 0H182L210 32 192 60 227 95 231 136H260ZM122 42L143 57 129 81 113 70Z"/>
<circle id="pin" cx="136" cy="60" r="6" stroke="white" fill="#ba4e2e"/></svg>
<p id="voice"></p><script>
function draw(){const port=window.bloom?.links?.location;
 document.querySelector('#place').textContent=port||'No meeting place';
 document.querySelector('#pin').style.display=port?'':'none';}
draw(); addEventListener('bloom:links',draw);
addEventListener('bloom:reply',e=>document.querySelector('#voice').textContent=e.detail.text);
</script>`;

export async function checkLinks(p,core,shot,requests){
  const {room}=core.state().chats[0];
  await core.action('connect',{name:'Test',url:'https://links.invalid/v1'});
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYFgAAACkAKFiNS3oAAAAAElFTkSuQmCC','base64');
  const image=core.uploadMedia(room,'seal.png',pixel,'image/png');
  const illustrated=letter+'<img id="seal" alt="" src="/api/media?id='+image.id+'">';
  for(const [title,html] of [['Sealed letter',illustrated],['Coast map',map]])
    await core.action('vaultSaveApp',{room,title,html});
  const button=name=>p.getByRole('button',{name,exact:true});
  const source=p.frameLocator('.standaloneHtml iframe[title="Sealed letter"]');
  const receiver=p.frameLocator('.standaloneHtml iframe[title="Coast map"]');
  const panel=p.locator('.window:visible .linkPanel');
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await p.locator('.phone').waitFor();
  await openMobileApp(p, 'Room apps', 'Sealed letter', 'tap');
  assert.equal(await source.locator('#seal').evaluate(async img=>{await img.decode();return img.naturalWidth;}),1);
  const offer=async()=>{
    await source.getByText('Break the seal').tap();
    await panel.getByText('"Silver harbor"').waitFor();
    await panel.getByLabel('Receiving app').selectOption({index:1});
    await panel.getByLabel('Launcher icon').selectOption('📍');
  };
  await offer();
  await p.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await offer();
  await panel.getByText('Cancel').tap();
  assert.equal(core.state().rooms.find(r=>r.id===room).vaultApps.some(a=>a.linkCount),false);
  await offer();
  for(const width of [360,768,1280,1920,320]){
    await p.setViewportSize({width,height:width<=360?568:900});
    await panel.getByText('Share once').waitFor();
    await shot('links-review-'+width);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal(await panel.locator('button.primary').count(),1);
  }
  await panel.getByText('Share once').tap();
  await panel.getByText('Open Coast map').waitFor();
  const roomApps = await openMobileCategory(p, 'Room apps', 'tap');
  const launcher = roomApps.getByRole('button', { name: 'Coast map', exact: true });
  await launcher.getByText('📍').waitFor();
  await launcher.scrollIntoViewIfNeeded();
  await shot('links-recents-320');
  await p.reload();
  await p.locator('.phone').waitFor();
  await openMobileCategory(p, 'Room apps', 'tap');
  const openLinks=async label=>{
    await p.locator('.window:visible header button[aria-label="App menu"]').tap();
    await p.locator('.window:visible .vaultMenu').getByRole('menuitem',{name:label}).tap();
  };
  await launcher.tap();
  await receiver.getByText('Silver harbor').waitFor();
  await openLinks('Links (1)');
  await shot('links-received-320');
  await panel.getByText('Ask character').tap();
  const draft=p.getByLabel('Message from app');
  assert.match(await draft.inputValue(),/Silver harbor/);
  assert.equal(requests.length,0);
  await draft.fill('What do we find in Silver harbor?');
  await button('Send & share reply').tap();
  await receiver.getByText('The ferry is waiting.').waitFor();
  assert.equal(await p.locator('.window:visible .vaultChat').count(), 0);
  assert.equal(requests.length,1);
  assert.equal(requests[0].messages.at(-1).content,'What do we find in Silver harbor?');
  await shot('links-reply-320');
  await openLinks('Links (1)');
  await panel.getByText('Undo latest',{exact:true}).tap();
  await receiver.getByText('No meeting place').waitFor();
  await panel.getByText(/No shared values/).waitFor();
  await panel.getByText('Back to app').tap();
  await openMobileCategory(p, 'Room apps', 'tap');
  await launcher.getByText('CM',{exact:true}).waitFor();

  // Changes from another client reach the open app without an iframe reload.
  await launcher.tap();
  await receiver.getByText('No meeting place').waitFor();
  const apps=()=>core.state().rooms.find(r=>r.id===room).vaultApps;
  const from=apps().find(a=>a.title==='Sealed letter');
  async function update(action,name,value) {
    const to=apps().find(a=>a.title==='Coast map');
    await core.action('vaultLinkShare',{room,appId:from.id,version:from.version,
      action,name,value,target:to.id,targetVersion:to.version,expected:to.linkRevision});
  }
  await update('seal-2','location','Whale beach');
  await receiver.getByText('Whale beach').waitFor();
  await update('seal-3','weather','Windy');
  await openLinks('Links (2)');
  await panel.getByText('Clear all changes…').tap();
  await panel.getByText('Keep changes').tap();
  await panel.getByText('Clear all changes…').tap();
  await panel.getByText('Clear all',{exact:true}).tap();
  await receiver.getByText('No meeting place').waitFor();
  await receiver.getByText('The ferry is waiting.').waitFor();
  assert.equal(requests.length,1);
}
