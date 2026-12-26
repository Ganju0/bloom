import assert from 'node:assert/strict';

export async function checkNoteDrafts(p,core,shot) {
  const [first] = core.state().rooms;
  const note = await core.action('note',{room:first.id,title:'Map',body:'Saved text'});
  const secondNote = await core.action('note',{room:first.id,title:'River',body:'Saved text B'});
  const click = name => p.getByRole('button',{name,exact:true}).first().click();
  const app = p.locator('.fileApp:visible');
  const body = app.getByLabel('Note text');
  const select = app.getByLabel('Notes',{exact:true});
  const title = app.getByLabel('Note title');
  const open = async () => {
    await click('Home');
    await p.locator('main.phone[data-sheet="peek"] .homegrid').getByRole('button',{name:'Notes',exact:true}).click();
    await body.waitFor();
  };
  const enter = async room => {
    await click('Home');
    await click('Characters');
    await click('Open '+room.card.name);
    await p.locator('.grip').getByText(room.card.name,{exact:true}).waitFor();
    await open();
  };
  let sent = false;
  p.on('request',request => {
    if (request.postData()?.includes('Tab only')) sent=true;
  });
  await p.setViewportSize({width:320,height:568});
  await p.goto('/');
  await open();
  await select.selectOption(note.id);
  const settle = () => p.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const position = () => body.evaluate(el => [el.selectionStart,el.selectionEnd,el.selectionDirection,el.scrollTop]);
  const firstDraft = 'Tab only draft. '.repeat(1400);
  await body.fill(firstDraft);
  await click('Keep draft');
  // Scroll independently of the caret after Firefox has revealed the selection.
  await body.evaluate(el => { el.focus(); el.setSelectionRange(230,250,'backward'); });
  await settle();
  await body.evaluate(el => { el.scrollTop=780; });
  await settle();
  const firstPosition = [230,250,'backward',780];
  assert.deepEqual(await position(),firstPosition);
  await select.selectOption(secondNote.id);
  await body.fill('Tab only draft B. '.repeat(1400));
  await click('Keep draft');
  await body.evaluate(el => el.setSelectionRange(12,19,'forward'));
  await settle();
  await body.evaluate(el => { el.scrollTop=320; });
  await select.selectOption(note.id);
  await settle();
  assert.equal(await body.inputValue(),firstDraft);
  assert.deepEqual(await position(),firstPosition);
  await click('Preview');
  await click('Edit');
  await settle();
  assert.deepEqual(await position(),firstPosition);
  await select.selectOption(secondNote.id);
  await settle();
  assert.deepEqual(await position(),[12,19,'forward',320]);
  await click('Close Notes');
  await open();
  await settle();
  assert.deepEqual(await position(),[12,19,'forward',320]);
  for(const id of [secondNote.id,note.id]){
    await select.selectOption(id);
    p.once('dialog',dialog=>dialog.accept());
    await click('Discard');
  }
  await body.fill('Tab only draft');
  await click('Keep draft');
  await app.getByText(/Kept in this tab/).waitFor();
  await body.fill('Tab only update');
  for (const width of [320,390,1280,320]) {
    await p.setViewportSize({width,height:width===320?568:844});
    await p.waitForFunction(width => {
      const el = document.querySelector('.fileApp');
      if (!el || innerWidth !== width || !!el.closest('main.phone') !== (width<=390)) return false;
      return [el,...el.querySelectorAll('.row,button,input,select,textarea')]
        .every(child=>child.getBoundingClientRect().right<=innerWidth+1 &&
          (!child.matches('.row') || child.scrollWidth<=child.clientWidth+1) &&
          (innerWidth>390 || !child.matches('button') || child.offsetHeight>=44));
    }, width);
    await shot('note-draft-'+width);
  }
  p.once('dialog',dialog=>dialog.dismiss());
  await click('Close Notes');
  assert.equal(await body.inputValue(),'Tab only update');
  await click('Update draft');
  await body.fill(note.body);
  p.once('dialog',dialog=>dialog.dismiss());
  await click('Close Notes');
  assert.equal(await body.inputValue(),note.body);
  await body.fill('Tab only update');
  await click('New note');
  await title.fill('Unfinished');
  await body.fill('Tab only new');
  await click('Keep draft');
  await click('Close Notes');
  const {room} = await core.action('room',{name:'Other room',greeting:'A new room'});
  const second = core.state().rooms.find(r=>r.id===room);
  await enter(second);
  assert.equal(await body.inputValue(),'');
  assert.doesNotMatch(await select.innerText(),/Draft/);
  await body.fill('Tab only second');
  await click('Keep draft');
  assert.equal(await p.evaluate(()=>[localStorage,sessionStorage].some(s=>JSON.stringify(s).includes('Tab only'))),false);
  await core.action('note',{...note,base:note,body:'Saved elsewhere'});
  await enter(first);
  assert.equal(await body.inputValue(),'Tab only new');
  assert.equal(await title.inputValue(),'Unfinished');
  await select.selectOption(note.id);
  assert.equal(await body.inputValue(),'Tab only update');
  await app.getByText('Changed elsewhere').waitFor();
  assert.ok(await app.getByRole('button',{name:'Save',exact:true}).isDisabled());
  await shot('note-draft-conflict');
  assert.equal(sent,false);
  await click('Save a copy');
  await app.getByText('Saved in this room').waitFor();
  const notes=core.state().notes;
  assert.equal(notes.find(n=>n.id===note.id).body,'Saved elsewhere');
  assert.ok(notes.some(n=>n.room===first.id && n.id!==note.id && n.body==='Tab only update'));
  await click('New note');
  assert.equal(await body.inputValue(),'Tab only new');
  p.once('dialog',dialog=>dialog.dismiss());
  await click('Discard');
  assert.equal(await body.inputValue(),'Tab only new');
  p.once('dialog',dialog=>dialog.accept());
  await click('Discard');
  assert.equal(await body.inputValue(),'');
  assert.doesNotMatch(await select.innerText(),/Draft/);
  await enter(second);
  assert.equal(await body.inputValue(),'Tab only second');
  p.once('dialog',dialog=>dialog.accept());
  await p.reload();
  await open();
  assert.equal(await body.inputValue(),'');
  assert.ok(!core.state().notes.some(n=>n.body==='Tab only second'));

  // Deleting a saved room note: stale-edit protection, confirmation cancel/accept, draft cleanup, and room isolation
  const keepInSecond = await core.action('note',{room:second.id,title:'Second room note',body:'Stay intact'});
  const doomed = await core.action('note',{room:first.id,title:'Delete me',body:'Original body'});
  p.removeAllListeners('dialog');
  await click('Close Notes');
  await enter(first);
  await select.selectOption(doomed.id);
  const deleteBtn = app.getByRole('button',{name:'Delete note',exact:true});
  assert.equal(await deleteBtn.isDisabled(),false);

  // Stale edit disables Delete note until reopened
  await core.action('note',{...doomed,base:doomed,body:'Changed elsewhere body'});
  await app.getByText('Changed elsewhere').waitFor();
  assert.equal(await deleteBtn.isDisabled(),true);
  await click('Reopen');
  assert.equal(await body.inputValue(),'Changed elsewhere body');
  assert.equal(await deleteBtn.isDisabled(),false);

  // Kept draft for the note is preserved when canceling delete, then cleared when confirming delete
  await body.fill('Unsaved before delete');
  await click('Keep draft');
  await app.getByText(/Kept in this tab/).waitFor();
  p.once('dialog',dialog=>dialog.dismiss());
  await deleteBtn.click();
  assert.ok(core.state().notes.some(n=>n.id===doomed.id));
  assert.equal(await body.inputValue(),'Unsaved before delete');

  p.once('dialog',dialog=>dialog.accept());
  await deleteBtn.click();
  await app.getByText('Moved to Trash').waitFor();
  assert.ok(!core.state().notes.some(n=>n.id===doomed.id));
  assert.doesNotMatch(await select.innerText(),/Delete me/);
  assert.doesNotMatch(await select.innerText(),/Draft/);
  await select.selectOption('trash');
  await app.getByLabel('Notes in Trash').waitFor();
  await shot('note-trash');
  await click('Restore');
  await app.getByText('Restored Delete me').waitFor();
  assert.equal(await body.inputValue(),'Changed elsewhere body');
  assert.equal(await app.getByLabel('Notes in Trash').count(),0);
  assert.ok(core.state().notes.some(n=>n.id===keepInSecond.id && n.room===second.id && n.body==='Stay intact'));
}
