import assert from 'node:assert/strict';

export async function checkWindowDrag(page, pane, mode, shot) {
  const mouse = page.mouse;
  const note = page.locator('.window[data-surface=notes]');
  const bar = note.locator(':scope > header');
  const rect = async el => {
    const box = await el.boundingBox();
    assert.ok(box, 'Expected a visible frame');
    return [box.x, box.y, box.width, box.height].map(Math.round);
  };
  const grab = async el => {
    const [x,y,w,h] = await rect(el);
    const point = [x+Math.floor(w/2), y+Math.floor(h/2)];
    await mouse.move(...point);
    await mouse.down();
    return point;
  };
  const drag = async (el, dx, dy) => {
    const [x,y] = await grab(el);
    await mouse.move(x+dx,y+dy,{steps:2});
    await mouse.up();
  };
  await page.evaluate(() => document.addEventListener('pointerdown', e => {
    window.dragPointer = e.pointerId;
  }, { capture:true }));

  // A release outside the document may only be observable on the next move.
  const interrupt = async (frame, handle, reason) => {
    const [x,y] = await grab(handle);
    await mouse.move(x+12,y+10);
    const resting = await rect(frame);
    await handle.evaluate((el,reason) => {
      if (reason === 'blur') window.dispatchEvent(new Event('blur'));
      else if (reason === 'lostpointercapture') el.releasePointerCapture(window.dragPointer);
      else el.dispatchEvent(new PointerEvent(reason,{
        pointerId:window.dragPointer, pointerType:'mouse', buttons:0, clientX:600, clientY:300, bubbles:true
      }));
    },reason);
    await mouse.move(x+78,y+115);
    await mouse.up();
    if (reason === 'pointermove') await shot('released-window');
    assert.deepEqual(await rect(frame),resting,reason+' must end the gesture');
  };
  await interrupt(note,bar,'pointermove');
  await interrupt(note,note.locator(':scope > .edge.l'),'blur');

  // The embedded page intercepts the release if capture is lost.
  const [startX] = await rect(note);
  const [sx,sy] = await grab(note.locator(':scope > .edge.l'));
  await page.evaluate(([x,y]) => {
    const frame = document.createElement('iframe');
    frame.id = 'release-target';
    frame.srcdoc = '<button>Embedded app</button>';
    frame.setAttribute('sandbox','');
    frame.style.cssText = 'position:fixed; z-index:999; width:80px; height:80px; left:'+x+'px; top:'+y+'px';
    document.body.append(frame);
  },[sx+15,sy-40]);
  await mouse.move(sx+50,sy,{steps:4});
  await mouse.up();
  const afterFrame = await rect(note);
  assert.equal(afterFrame[0],startX+50,'Resize must continue across embedded content');
  assert.equal(await page.evaluate(([x,y]) => document.elementFromPoint(x,y)?.id,[sx+50,sy]),'release-target');
  await mouse.move(sx-10,sy);
  assert.deepEqual(await rect(note),afterFrame,'Moving off an embedded app must not resume a drag');
  await page.locator('#release-target').evaluate(el=>el.remove());

  const [snapX] = await grab(bar);
  await mouse.move(snapX,5);
  await page.locator('.snap').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await mouse.up();
  assert.equal(await page.locator('.snap').count(),0);
  assert.deepEqual((await rect(note)).slice(2),afterFrame.slice(2),'An interrupted drag must not snap');
  await drag(bar,0,afterFrame[1]);

  const resize = async frame => {
    for (const side of ['l','r','t','b','tl','tr','bl','br']) {
      const handle = frame.locator(':scope > .edge.'+side);
      const [x,y,w,h] = await rect(frame);
      const dx = side.includes('l') ? 8 : side.includes('r') ? -8 : 0;
      const dy = side.includes('t') ? 8 : side.includes('b') ? -8 : 0;
      await drag(handle,dx,dy);
      // WebKit can acknowledge mouse.up before React paints the final pointer move.
      await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.deepEqual(await rect(frame),[x+Math.max(0,dx),y+Math.max(0,dy),w-Math.abs(dx),h-Math.abs(dy)],
        'Resize '+side+' without shifting the opposite edge');
    }
  };
  await resize(note);
  await mode('Dock right');
  const rightHandle = pane.getByRole('separator',{name:'Chat width'});
  const [x,y,w,h] = await rect(pane);
  assert.ok((await rect(rightHandle))[0]<x+10);
  await drag(rightHandle,-20,0);
  assert.deepEqual(await rect(pane),[x-20,y,w+20,h]);
  await rightHandle.press('ArrowRight');
  assert.deepEqual(await rect(pane),[x,y,w,h]);
  await mode('Window');
  await interrupt(pane,pane.locator('.bChatHead'),'pointercancel');
  await interrupt(pane,pane.locator(':scope > .edge.r'),'lostpointercapture');
  await resize(pane);
  const [fx,fy,fw,fh] = await rect(pane);
  await drag(pane.locator(':scope > .edge.r'),62,0);
  assert.deepEqual(await rect(pane),[fx,fy,fw+62,fh],'Floating chat grows from the right edge');
  await shot('resized-chat');
  await mode('Side by side');
  const second = page.locator('[data-pane=second]');
  await second.locator('.composer textarea').waitFor();
  await drag(pane.locator(':scope > .edge.l'),-100,0);
  for (const width of [1280,768,641]) {
    await page.setViewportSize({width,height:800});
    await page.waitForTimeout(180);
    const [x2,,w2] = await rect(second);
    const [x1,,w1] = await rect(pane);
    await shot('split-'+width);
    assert.ok(x2>=0 && x2+w2+5 <= x1 && x1+w1<=width, 'The chat frames must fit side by side at '+width);
  }
  await second.getByRole('button',{name:'Close split'}).click();

  // Cancelling a phone swipe must restore the prior sheet size and release the grip.
  await page.setViewportSize({width:390,height:844});
  const grip = pane.locator('.grip');
  await grip.waitFor();
  await page.waitForTimeout(300);
  const resting = await rect(pane);
  await grip.evaluate(el => {
    const fire = (type, clientY) => el.dispatchEvent(new PointerEvent(type, {
      pointerId:42, pointerType:'touch', isPrimary:true, buttons:type==='pointercancel'?0:1, clientY, bubbles:true,
    }));
    fire('pointerdown',400);
    fire('pointermove',200);
    if (!el.parentElement.classList.contains('moving')) throw new Error('Swipe did not start');
    fire('pointercancel',200);
  });
  await page.waitForTimeout(300);
  assert.deepEqual(await rect(pane),resting);
  assert.equal(await page.locator('html[data-window-drag], .chat.moving').count(),0);

  // Also test the browser's touch-to-pointer delivery where available.
  if (page.context().browser().browserType().name()==='chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true});
    const touch = (type,x,y) => cdp.send('Input.dispatchTouchEvent',{
      type, touchPoints:x===undefined?[]:[{x,y}],
    });
    for (let i=0; i<2; i++) {
      const [gx,gy,gw] = await rect(grip);
      const x=gx+Math.floor(gw/2), y=gy+4;
      const peek = await pane.evaluate(el=>el.classList.contains('peek'));
      await touch('touchStart',x,y);
      await touch('touchMove',x,y+(peek?-200:200));
      await touch('touchEnd');
      await page.waitForTimeout(340);
      assert.ok(await pane.evaluate((el,next)=>el.classList.contains(next),peek?'full':'peek'),
        'Swipe must change the sheet exactly once');
      assert.equal(await page.locator('html[data-window-drag], .chat.moving').count(),0);
    }
    await cdp.detach();
  }
}
