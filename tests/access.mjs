import assert from 'node:assert/strict';

export function notesReply(body){
  const replies=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  const ask=(name,args)=>({tool_calls:[{id:'step'+replies.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  let message;
  if(!replies.length) message=ask('notes_list',{query:'Moon'});
  else if(replies.length===1){
    const {id,revision}=replies[0].notes[0];
    message=ask('notes_read',{id,revision});
  } else message={content:replies[1].content==='Silver key'?'Found the silver key.':'Wrong note.'};
  return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
}

export async function checkAccess(p,core,shot,waitForPage){
  const tap=name=>p.getByRole('button',{name,exact:true}).first().tap();
  const panel=p.locator('.notesAccess');
  const capture=async name=>{
    for(const width of process.env.FAST_ACCESS?[320,390]:[320,360,768,1280,1920,390]){
      await p.setViewportSize({width,height:width===320?568:width===360?740:844});
      await waitForPage('Apps');
      await shot(name+'-'+width);
      const bad=await p.locator('.page[aria-label="Apps"]:visible').first().evaluate(el=>
        [el,...el.querySelectorAll('.row,button,select,input,summary')].filter(n=>n.offsetWidth &&
          (n.getBoundingClientRect().right>innerWidth+1 || n.getBoundingClientRect().left< -1 ||
           (n.matches('.row,.page') && n.scrollWidth>n.clientWidth+1) ||
           (innerWidth<=390 && n.closest('.notesAccess') && n.matches('button,input,select,summary') && n.offsetHeight<44)))
          .map(n=>[n.className,n.innerText,n.scrollWidth,n.clientWidth]));
      assert.deepEqual(bad,[],name+' at '+width);
    }
  };
  await core.action('connect',{name:'Test',url:'https://notes.invalid/v1'});
  const room=core.state().rooms[0].id;
  const chat=core.state().chats.find(c=>c.room===room).id;
  await core.action('hordeConfig',{enabled:true,skipCheck:true,baseUrl:'https://horde.invalid/api/v2'});
  await p.setViewportSize({width:390,height:844});
  await p.goto('https://127.0.0.1:3003/');
  await tap('Home');await tap('Settings');await waitForPage('Apps');
  await capture('settings');
  const horde=p.getByRole('switch',{name:'AI Horde tools'});
  assert.equal(await horde.getAttribute('aria-checked'),'false');
  await horde.tap();
  await p.locator('[aria-label="AI Horde tools"][aria-checked=true]').waitFor();
  assert.equal(core.state().rooms.find(r=>r.id===room).comfy.horde,true);
  await horde.tap();
  await p.locator('[aria-label="AI Horde tools"][aria-checked=false]').waitFor();
  const unlimited=p.getByRole('switch',{name:'Unlimited tool calls'});
  assert.equal(await unlimited.getAttribute('aria-checked'),'false');
  await unlimited.tap();
  await p.locator('[aria-label="Unlimited tool calls"][aria-checked=true]').waitFor();
  assert.ok(core.state().rooms.find(r=>r.id===room).unlimitedTools);
  await p.setViewportSize({width:320,height:568});
  await waitForPage('Apps');
  await unlimited.scrollIntoViewIfNeeded();
  await shot('permissions-320');
  await p.setViewportSize({width:390,height:844});
  await waitForPage('Apps');
  await unlimited.tap();
  await p.locator('[aria-label="Unlimited tool calls"][aria-checked=false]').waitFor();
  const visible=p.getByRole('switch',{name:'Notes',exact:true});
  await visible.tap();
  await tap('Notes access');
  await panel.getByText(/Save a note/).waitFor();
  await capture('empty');
  const target=await core.action('note',{room,title:'Moon gate',body:'Silver key'});
  for(let i=0;i<14;i++) await core.action('note',{room,title:'Travel journal, chapter '+i,body:'Private note'});
  const search=p.getByLabel('Find notes');
  await search.fill('moon');
  await panel.getByRole('checkbox',{name:'Moon gate'}).tap();
  await capture('selected');
  await tap('Allow reading');
  await p.getByText('Access saved',{exact:true}).waitFor();
  assert.equal(await visible.getAttribute('aria-checked'),'false');
  await tap('Chat');
  await p.locator('.composer textarea').fill('Please look up the moon gate');
  await tap('Send');
  await p.getByText('Found the silver key.',{exact:true}).waitFor();
  assert.equal(core.state().rooms[0].noteGrants.length,0);
  assert.equal(core.thread(chat).appActivity.length,2);
  await tap('Home');await tap('Settings');await tap('Notes access');
  await tap('Activity');
  await panel.getByText('Read 10 characters').waitFor();
  await panel.getByText('Listed 1 title').waitFor();
  await panel.getByRole('button',{name:'View',exact:true}).first().tap();
  await panel.getByText('Silver key',{exact:true}).waitFor();
  await capture('activity');
  await tap('Access');
  await core.action('notesAccess',{chat,room,scope:'chat',expected:[],notes:[target.id]});
  await panel.getByRole('alert').waitFor();
  await capture('changed');
  await tap('Review access');
  await search.fill('Moon');
  await capture('allowed');
  await tap('Revoke');
  await p.getByText('Access revoked',{exact:true}).waitFor();
  assert.equal(core.state().rooms[0].noteGrants.length,0);
  const other=(await core.action('new',{room})).chat;
  await core.action('renameChat',{chat:other,title:'Side story'});
  await core.action('notesAccess',{chat:other,room,scope:'once',notes:[target.id],expected:[]});
  await p.getByText('Off here · Active in other chats').waitFor();
  await tap('Notes access');
  await panel.locator('summary').tap();
  await tap('Revoke access for Side story');
  await p.getByText('Access revoked',{exact:true}).waitFor();
  assert.equal(core.state().rooms[0].noteGrants.length,0);
}
