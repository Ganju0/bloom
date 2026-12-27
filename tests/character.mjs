import { openMobileApp } from './mobile-launcher.mjs';
import assert from 'node:assert/strict';

export function characterReply(body) {
  const steps=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  const ask=(name,args)=>({tool_calls:[{id:'s'+steps.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  let message;
  if(!steps.length) message=ask('character_images',{});
  else if(steps.length===1) message=ask('character_propose',{fields:{first_mes:'The moon is up. Shall we start?',nickname:'Cherry'},
    images:{portrait:steps[0].images[0].id,desktop:steps[0].images[0].id}});
  else message={content:steps.at(-1).staged?'Your changes are ready for review.':'Could not propose.'};
  return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
}

export async function checkCharacter(p,core,shot,fixture) {
  const tap=name=>p.getByRole('button',{name,exact:true}).first().tap();
  const capture=async(name,selector)=>{
    for(const width of [320,360,768,1280,1920,390]) {
      await p.setViewportSize({width,height:width===320?568:width===360?740:844});
      await p.locator(selector).first().waitFor();
      if (selector === '.editReview') {
        await p.waitForFunction(() => {
          const actions = document.querySelector('.reviewActions');
          return actions && actions.getBoundingClientRect().bottom <= innerHeight + 0.5;
        }, null, {timeout:4000});
      }
      await shot(name+'-'+width);
      const bad=await p.locator(selector).first().evaluate(el=>
        [el,...el.querySelectorAll('.row,button,select,summary')].filter(n=>n.offsetWidth &&
          (n.getBoundingClientRect().right>innerWidth+1 || n.getBoundingClientRect().left< -1 ||
           n.scrollWidth>n.clientWidth+1 || (innerWidth<=390 && n.matches('button,select,summary') && n.offsetHeight<44)))
          .map(n=>[n.className,n.innerText,n.scrollWidth,n.clientWidth,n.offsetHeight]));
      assert.deepEqual(bad,[],name+' at '+width);
    }
  };
  await core.action('connect',{name:'Test',url:'https://character.invalid/v1'});
  const room=core.state().rooms[0].id;
  await p.setViewportSize({width:390,height:844});
  await p.goto('/');
  await openMobileApp(p, 'Workspace', 'Characters', 'tap');await tap('Edit Sakura');
  await tap('Change Phone wallpaper');
  await p.locator('.artPicker input').setInputFiles({name:'sakura.jpg',mimeType:'image/jpeg',buffer:Buffer.from(fixture.portrait,'base64')});
  // First media upload can include a synchronous thumbnail conversion (10 s timeout).
  await p.getByText('Phone wallpaper · New').waitFor({timeout:15000});
  await tap('Change Desktop wallpaper');
  await p.locator('.artChoices button').first().waitFor();
  await capture('gallery','.characterArt');
  await p.locator('.artChoices button').first().tap();
  await p.locator('.characterArt button').filter({hasText:'Undo'}).last().tap();
  await p.locator('.characterAccess summary').first().tap();
  await p.getByLabel('AI character editing',{exact:true}).first().selectOption('images');
  await p.waitForFunction(()=>document.querySelector('.characterAccess select')?.value==='images');
  await capture('access','.characterAccess');
  await tap('Save');
  await p.locator('.cardEditor').waitFor({state:'hidden'});
  assert.ok(core.background(room,'mobile'));
  assert.ok(!core.background(room,'desktop'));
  assert.ok(core.state().rooms[0].characterGrant.images);
  await tap('Chat');
  await p.locator('.composer textarea').fill('Update your greeting and use the latest image as your portrait and desktop wallpaper.');
  await tap('Send');
  await tap('Review character edit');
  await capture('review','.editReview');
  await tap('Dismiss');
  await tap('Review character edit');
  await p.locator('.editReview').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await shot('fields-390');
  await tap('Apply 4 changes');
  await p.getByRole('button',{name:'Undo character edit'}).waitFor();
  assert.ok(core.art(room));
  assert.ok(core.background(room,'desktop'));
  assert.equal(core.state().rooms[0].card.nickname,'Cherry');
  await p.reload();
  await tap('Undo character edit');
  await p.getByText('Character edit undone').waitFor();
  assert.ok(!core.art(room));
  assert.ok(!core.background(room,'desktop'));
  assert.ok(core.background(room,'mobile'));
  assert.equal(core.state().rooms[0].card.nickname,undefined);

  await core.action('saveCard',{room,version:3,fields:{scenario:'<b>Review only</b>'+'x'.repeat(200)},images:{mobile:'reset'}});
  await openMobileApp(p, 'Workspace', 'Characters', 'tap');await tap('Edit Sakura');
  const description=p.locator('.cardEditor textarea[name="description"]');
  await description.fill('Keep this draft');
  await tap('History');
  const first=p.locator('.cardHistory .snapshot').first();
  await first.locator('summary').tap();
  await tap('Compare');
  await first.getByText(/<b>Review only/).first().waitFor();
  assert.equal(await first.locator('b').count(),0);
  const versionImg=first.locator('.artPair img[src^="/api/version-art"]');
  await versionImg.first().waitFor();
  assert.equal(await versionImg.count(),1);
  assert.ok(await versionImg.first().evaluate(img => img.complete && img.naturalWidth > 0));
  await capture('history','.cardHistory');
  await tap('Back to character');
  assert.equal(await description.inputValue(),'Keep this draft');
  await tap('History');
  await first.locator('summary').tap();
  await tap('Compare');
  await first.getByText('Restore card').waitFor();
  await core.action('saveCard',{room,version:3,fields:{scenario:'Another device'}});
  await first.getByText('Compare again',{exact:true}).waitFor();
  assert.equal(await first.getByText('Restore card').count(),0);
  await tap('Compare again');
  await first.getByText('Another device',{exact:true}).waitFor();
  p.once('dialog',dialog=>dialog.dismiss());
  await tap('Restore card');
  assert.equal(core.state().rooms[0].card.scenario,'Another device');
  await tap('Back to character');
  assert.equal(await description.inputValue(),'Keep this draft');
}
