import assert from 'node:assert/strict';
// One second of synthetic shapes fading against a blue background (VP8).
const clip=Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAQLEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggPi7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIz1e09Ob5fCmcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QJ7yGq4JCwgaC6gVqagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WIz1e09Ob5fClnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QjnngQCjvYEAAIBQBQCdASqgAFoAAEcIhYWIhYSIAgIABigPCHVUmu4h1VJruIdVSa7iHVUmu4h1VJruIbwA/v+rUICj/oEApwAxCAAFEKwAGA1G/Df8SF+PzMg3koDPaL/AASRot9/AqaaUmtf2/OEKj82B4N5NzJwAMvd5DnrsCqjdggvWpzf0e0eSAP7t7Wcq9XmVfGE0ksrX87m44EbIBo+JhehSQ3K92a752SPUocezb4dXujlMVb5vGJd/iTR8AKNAq4EBTQBRCQAREKwAGAfp3hRyB2wPP/hMSal/wmhZOufFrAALeBaH/DSfABPjchrwaXrEhMHj1lAUQ2nIl0rvCSHx9QqGfjGbSXicmyKyu552QP7uJx8ptxPn3qexx2zqt9TOqPTZZYP6bMKeZH7XVvXZ/XEPhf8vTbaAMoU8P79H0WP89OqPVGUngcI+Tpw+/trRyB9HnD5kNB9b7i1hRx+UfJNoAUTP3olMgKOcgQH0AJECABEQrAAYABhY1/QAHaBoMw51ApYAAKNAgIECm4BQCACdASqgAFoACAcIhYWIhYSIFYIDOk8N/ynZTvlxLiXBgD8D+Hy2kLVCH4j8qm602kCUo2E95fJRdYIL/gz62uZ/DtUoslxLiWcA/u+axtlAnrf2GEwRhNcqdILwBsCLx7vn/5BJxpqTKqutCytDEZzu+LJV5eyragAAo6aBA0EAcQMAIBCsABgAGLf0DAAAFYAKwAVgArABWACsAFXg/va5ABxTu2uku4+zgQC3iveBAfGCAaPwgQO7kbOCApu3i/eBAfGCAaPwggGO','base64');
export async function checkStage(p,core,shot,waitForPage,requests) {
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  const panel=p.locator('.stageEditor');
  const play=p.locator('.roomStage video');
  const waitClip=async selector=>p.waitForFunction(selector=>{
    const video=document.querySelector(selector);
    if (video?.error) throw Error(video.error.message);
    return video?.videoWidth>0 && video.readyState>=2;
  },selector);
  await core.action('connect',{name:'Stage test',url:'https://stage.invalid/v1',provider:'compatible'});
  await p.setViewportSize({width:320,height:640});
  await p.goto('https://127.0.0.1:3003/');
  await button('Home').click();
  await button('Media Studio').click();
  await button('Gallery').click();
  await waitForPage('Gallery');
  await button('Reactions').click();
  await panel.getByText(/Choose a Gallery video/).waitFor();
  await shot('stage-empty-320');
  await button('Choose video').click();
  await p.getByLabel('Import reaction video').setInputFiles({name:'test.webm',mimeType:'video/webm',buffer:clip});
  await waitClip('.stageEditor video');
  await panel.getByLabel('Play when').selectOption('reply');
  await panel.getByPlaceholder('Word or phrase').fill('Welcome');
  await panel.getByLabel('Loop prompt').fill('A train returns home.');
  await panel.getByRole('button',{name:/Draft with Ask/}).click();
  await p.waitForFunction(()=>document.querySelector('.stageEditor textarea')?.value==='The lantern sways in a loop.');
  assert.equal(requests.length,1);
  assert.match(requests[0].messages.at(-1).content,/A train returns home/);
  assert.doesNotMatch(JSON.stringify(requests[0]),/Welcome to Bloom|webm/);
  assert.equal(requests[0].tools,undefined);
  for(const width of [320,390,1280]) {
    await p.setViewportSize({width,height:width===320?568:800});
    await panel.waitFor();
    await shot('stage-preview-'+width);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await button('Save to stage').click();
  await panel.getByText('Saved to stage',{exact:true}).waitFor();
  await waitClip('.roomStage video');
  await p.waitForFunction(()=>document.querySelector('.roomStage video')?.currentTime>0);
  assert.ok(await play.evaluate(v=>v.muted&&v.loop&&v.autoplay&&v.hasAttribute('playsinline')));
  await shot('stage-saved-1280');
  await p.emulateMedia({reducedMotion:'reduce'});
  await play.waitFor({state:'detached'});
  await panel.getByText(/Reduced motion/).waitFor();
  await panel.getByRole('button',{name:/Reply contains/}).click();
  assert.equal(await panel.locator('video').evaluate(v=>v.autoplay),false);
  await panel.getByLabel('Loop prompt').fill('Unsaved edit');
  await button('Hide').click();
  await panel.getByText('Hidden from stage').waitFor();
  await p.emulateMedia({reducedMotion:'no-preference'});
  assert.equal(await play.count(),0);
  await panel.getByRole('button',{name:/Reply contains/}).click();
  assert.equal(await panel.getByLabel('Loop prompt').inputValue(),'The lantern sways in a loop.');
  await panel.getByLabel('Saved versions').selectOption({index:1});
  await button('Save to stage').click();
  await waitClip('.roomStage video');
  await p.reload();
  await waitClip('.roomStage video');
  assert.equal(core.state().reactions.length,1);
  assert.equal(requests.length,1);
  await shot('stage-reload-1280');
}
