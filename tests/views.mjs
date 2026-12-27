import assert from 'node:assert/strict';

const scene={title:'Lantern crossing',layout:'columns',theme:'sea',blocks:[
  {id:'banner',type:'image',source:'wallpaper',wide:true},
  {id:'oil',type:'meter',label:'Lantern oil',value:8,max:10},
  {id:'funds',type:'stat',label:'Silver',text:'24 coins'},
  {id:'place',type:'text',label:'East bank',text:'The last ferry leaves at dusk. A path follows the river north.',wide:true},
  {id:'route',type:'choices',label:'Next move',items:['Board the ferry','Walk along the river'],wide:true},
  {id:'destination',type:'field',label:'Destination',text:'Enter a place',wide:true},
  {id:'map',type:'map',label:'River route',value:1,wide:true,
    points:[{name:'East bank',x:12,y:72},{name:'West bank',x:40,y:44},{name:'The market',x:68,y:54},{name:'Pine Hill',x:96,y:14}]},
]};
const applyUpdate=Promise.withResolvers();
const resume=Promise.withResolvers();
export async function viewReply(body,requests) {
  requests.push(body);
  if(body.tools?.[0]?.function.name==='update_block') {
    await applyUpdate.promise;
    const message={tool_calls:[{id:'helper',type:'function',function:{name:'update_block',arguments:'{"text":"19 coins"}'}}]};
    return Response.json({choices:[{message,finish_reason:'tool_calls'}]});
  }
  const first=requests.length<=2;
  if(!first) await resume.promise;
  const args=first?scene:{revision:1,changes:[
    {id:'oil',value:6},{id:'funds',text:requests.length>4?'17 coins':'21 coins'},{id:'map',value:2},
    {id:'place',label:'West bank',text:'The ferry docks under the willows.'},
    {id:'route',items:['Visit the market','Look for the inn']}]};
  const message=body.messages.at(-1).role==='tool'
    ? {content:first?'A warm light glows across the water. Which way do you go?':'You reach the far shore as the sun sets.'}
    : {tool_calls:[{id:'call-1',type:'function',function:{name:first?'view_create':'view_patch',arguments:JSON.stringify(args)}}]};
  return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
}
export async function checkViews(p,core,shot,requests) {
  const press=process.env.VIEW_MOUSE?'click':'tap';
  const tap=name=>p.getByRole('button',{name,exact:true}).first()[press]();
  const layout=async name=>{
    await tap('Chat layout');
    await p.locator('.bPresentation').getByRole('button',{name,exact:true})[press]();
  };
  const composer=p.locator('.composer textarea').first();
  const pane=p.locator('.liveView').first();
  const field=pane.getByLabel('Destination',{exact:true}).first();
  const access=p.getByRole('switch',{name:'Allow live views'});
  const screen=width=>p.setViewportSize({width,height:width===320?568:width===360?740:844});
  const capture=async(name,selector,widths=[320,360,768,1280,1920,390])=>{
    for(const width of process.env.FAST_VIEWS?[390]:widths) {
      await screen(width);
      await p.locator(selector).first().waitFor();
      if(name==='scene') {
        const view=width<=640?'mobile':'desktop';
        await p.waitForFunction(view=>{
          const image=document.querySelector('.liveView [data-block="banner"] img');
          return image && new URL(image.src).searchParams.get('view')===view;
        },view);
        const src=new URL(await pane.locator('[data-block="banner"] img').evaluate(img=>img.src));
        assert.equal(src.searchParams.get('scope'),'chat');
        assert.equal(src.searchParams.get('chat'),chat.id);
        assert.equal(src.searchParams.get('view'),width<=640?'mobile':'desktop');
      }
      if(name==='map') {
        await p.waitForTimeout(180);
        await pane.locator('.viewScroll').evaluate(el=>el.scrollTop=el.scrollHeight);
      }
      await shot(name+'-'+width);
      const bad=await p.locator(selector).first().evaluate(el=>
        [el,...el.querySelectorAll('.viewScroll,.viewBlock,.row,button,input,select,textarea')].filter(n=>n.offsetWidth &&
          (n.getBoundingClientRect().right>innerWidth+1 || n.getBoundingClientRect().left< -1 ||
           (!n.classList.contains('viewName') && n.scrollWidth>n.clientWidth+1) ||
           (innerWidth<=390 && n.matches('button:not(.viewGrip),input,select,textarea') && n.offsetHeight<44)))
          .map(n=>[n.className,n.innerText,n.scrollWidth,n.clientWidth,n.offsetHeight]));
      assert.deepEqual(bad,[],name+' at '+width);
    }
  };
  const open=async()=>{await tap('Chat menu');await tap('Live view');};
  await core.action('connect',{name:'Test',url:'https://view.invalid/v1'});
  const room=core.state().rooms[0];
  const chat=core.state().chats.find(c=>c.room===room.id);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  const media=core.uploadMedia(room.id,'branch.png',png,'image/png');
  for(const view of ['mobile','desktop'])
    await core.action('wallpaper',{scope:'chat',room:room.id,chat:chat.id,view,mediaId:media.id});
  await screen(390);
  await p.goto('/');
  await tap('Chat menu');
  assert.equal(await p.getByRole('button',{name:'Live view',exact:true}).count(),0,'Live view button must stay hidden in Chat menu when no view is hidden');
  await tap('Restore chat theme');
  await composer.fill('Create a live view of our journey.');
  await tap('Send');
  await pane.waitFor();
  await capture('scene','.liveView');
  // Run CHECK_VIEWS=1 VIEW_MOUSE=1 separately for real pointer drags in Firefox.
  if(process.env.VIEW_MOUSE) {
    const drag=async(el,dx,dy)=>{
      const r=await el.boundingBox();
      const x=r.x+r.width/2,y=r.y+r.height/2;
      await p.mouse.move(x,y);
      await p.mouse.down();
      await p.mouse.move(x+dx,y+dy,{steps:6});
      await p.mouse.up();
    };
    await screen(1280);
    await p.locator('.liveView.beside').waitFor();
    const chatBox=()=>p.locator('[data-pane="first"]').boundingBox();
    const dockedLeft=await chatBox();
    assert.ok((await pane.boundingBox()).x>dockedLeft.x+dockedLeft.width,'view sits beside left dock');
    await layout('Dock right');
    const before=await pane.boundingBox();
    assert.ok(before.x+before.width<(await chatBox()).x,'view sits beside right dock');
    const title=p.locator('.chat > header').first();
    await drag(title,-108,0);
    await p.waitForFunction(x=>Math.abs(document.querySelector('.liveView').getBoundingClientRect().left-x)<2,before.x-108);
    await title.dblclick();
    await layout('Side by side');
    await p.locator('.chat > .liveView.embedded').waitFor();
    await tap('Close split');
    await p.locator('.liveView.beside').waitFor();
    await screen(390);
    const grip=pane.locator('.viewGrip');
    await grip.waitFor();
    // The phone sheet animates to its resting height after leaving desktop.
    await pane.evaluate(el=>Promise.allSettled(el.closest('.chat').getAnimations().map(a=>a.finished)));
    const height=async()=>(await pane.boundingBox()).height;
    const initial=await height();
    await drag(grip,0,-65);
    await p.waitForFunction(h=>document.querySelector('.liveView').getBoundingClientRect().height>h+40,initial);
    const tall=await height();
    await grip.press('ArrowDown');
    await p.waitForFunction(h=>document.querySelector('.liveView').getBoundingClientRect().height<h-10,tall);
  }
  await tap('Choices ↓');
  await shot('choices-390');
  await pane.locator('.viewScroll').evaluate(el=>el.scrollTop=0);
  await tap('Fill chat with view');
  await capture('expanded','.liveView');
  await field.fill('Private destination');
  await composer.fill('My plan');
  await tap('Board the ferry');
  assert.equal(await composer.inputValue(),'My plan\nBoard the ferry');
  assert.equal(requests.length,2);
  await tap('Send');
  const map=await pane.locator('.routePlot').elementHandle();
  await field.focus();
  resume.resolve();
  await pane.getByText('21 coins').waitFor();
  assert.ok(await field.evaluate(el=>document.activeElement===el),'patch keeps field focus');
  assert.equal(await field.inputValue(),'Private destination');
  assert.ok(!JSON.stringify(requests).includes('Private destination'));
  await shot('patched-390');
  assert.ok(await map.evaluate(el=>el.isConnected),'keep map mounted across route updates');
  assert.match(await pane.locator('[aria-current=location]').innerText(),/West bank/);
  await pane.locator('.viewScroll').evaluate(el=>el.scrollTop=el.scrollHeight);
  await capture('map','.liveView');
  await pane.getByRole('button',{name:/Pine Hill/})[press]();
  assert.equal(await pane.locator('.routePlot span[data-selected=true]').innerText(),'4');
  await tap('Add Destination to message');
  assert.equal(await composer.inputValue(),'Destination — Private destination');
  await tap('Show conversation');
  await tap('Hide live view');
  await pane.waitFor({state:'hidden'});
  await open();
  await capture('hidden','.viewPrefs');
  await tap('Automatic');
  await pane.waitFor();
  await p.reload();
  await pane.getByText('21 coins').waitFor();
  assert.equal(await field.inputValue(),'');
  await field.fill('Only this alternative');
  const leaf=()=>core.state().chats.find(c=>c.id===chat.id).leaf;
  const original=leaf();
  await p.getByRole('button',{name:'Regenerate',exact:true}).last()[press]();
  await p.locator('.replyPager').getByText('2 / 2').waitFor();
  const regenerated=await p.locator('.stream article').last().getAttribute('data-turn');
  assert.equal(leaf(),original);
  await pane.getByText('17 coins').waitFor();
  assert.equal(leaf(),original,'preview does not switch the saved scene');
  assert.equal(await field.inputValue(),'');
  assert.equal(await composer.inputValue(),'');
  await tap('Live view settings');
  await p.locator('.viewPrefs').getByText(/Choose a reply or return to your branch/).waitFor();
  assert.equal(await p.getByRole('button',{name:'Update with a helper'}).count(),0);
  await tap('Automatic');
  await tap('Return to branch');
  await pane.getByText('21 coins').waitFor();
  assert.equal(await composer.inputValue(),'Destination — Private destination');
  await tap('Next reply');
  await p.locator('.bPreview').waitFor();
  await p.locator('.stream').getByRole('button',{name:'Message actions'}).last()[press]();
  await tap('Use reply');
  await p.locator('.bPreview').waitFor({state:'hidden'});
  await pane.getByText('17 coins').waitFor();
  assert.equal(leaf(),regenerated);
  assert.equal(await field.inputValue(),'');
  await field.fill('Unshared alternative');
  await tap('Previous reply');
  await p.locator('.bPreview').waitFor();
  await p.locator('.stream').getByRole('button',{name:'Message actions'}).last()[press]();
  await tap('Use reply');
  await p.locator('.bPreview').waitFor({state:'hidden'});
  await pane.getByText('21 coins').waitFor();
  assert.equal(leaf(),original);
  assert.equal(await field.inputValue(),'');
  assert.ok(!JSON.stringify(requests).includes('Only this alternative'));
  await field.fill('Keep this private');
  await tap('Live view settings');
  await tap('Update with a helper');
  const form=p.locator('.viewUpdate');
  const model=form.locator('select').first();
  const control=form.locator('select').last();
  assert.equal(await model.inputValue(),'');
  await model.selectOption({index:1});
  await control.selectOption('funds');
  await form.locator('textarea').fill('Spend two coins');
  await capture('helper','.viewUpdate');
  await screen(process.env.VIEW_MOUSE?1280:320);
  await tap('Update once');
  await p.getByRole('button',{name:'Stop view update'}).waitFor();
  await field.focus();
  const scroll=pane.locator('.viewScroll');
  // Firefox can scroll the focused input into view after focus() resolves.
  // Establish the test position only once layout and focus scrolling settle.
  const position=await scroll.evaluate(async el=>{
    let previous, stable=0;
    for(let frame=0;frame<120;frame++) {
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const layout=[el.scrollTop,el.clientHeight,el.scrollHeight,el.getBoundingClientRect().top].join(',');
      stable=layout===previous ? stable+1 : 0;
      previous=layout;
      if(stable>=3) {
        el.scrollTop=80;
        return el.scrollTop;
      }
    }
    throw Error('Focus scrolling did not settle before the helper response');
  });
  // Fractional viewport pixels can round a requested scroll offset by less than one CSS pixel.
  assert.ok(Math.abs(position-80)<1,'view scrolled to the test position');
  applyUpdate.resolve();
  await pane.getByText('19 coins').waitFor();
  assert.ok(await field.evaluate(el=>document.activeElement===el));
  assert.equal(await field.inputValue(),'Keep this private');
  assert.equal(await scroll.evaluate(el=>el.scrollTop),position);
  assert.equal(await composer.inputValue(),'Destination — Private destination');
  const update=requests.at(-1);
  assert.doesNotMatch(JSON.stringify(update),/private|ferry|Destination|East bank/i);
  assert.equal(JSON.parse(update.messages[1].content).block.id,'funds');
  await p.reload();
  await pane.getByText('19 coins').waitFor();
  await tap('Live view settings');
  await tap('Hide on this device');
  await pane.waitFor({state:'hidden'});
  assert.equal(await composer.inputValue(),'Destination — Private destination');
  assert.equal(requests.length,7);
}
