import assert from 'node:assert/strict';

export async function checkSettings(p, shot) {
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  await p.setViewportSize({width: 1280, height: 800});
  await p.goto('https://127.0.0.1:3003/');
  await button(p.locator('nav.taskbar'), 'Apps').click();
  await button(p.locator('.pop'), 'Settings').first().click();
  const win = p.locator('.window').last();
  const tabs = win.locator('.pageNames').first();
  const last = tabs.locator('button').last();
  await last.click();
  await p.waitForFunction(()=>document.querySelector('.window .pageNames button:last-child')?.getAttribute('aria-pressed')==='true');
  await p.waitForTimeout(350);
  for (const width of [1280, 390, 320]) {
    await p.setViewportSize({width, height:width===320?640:800});
    await p.waitForTimeout(220);
    await win.getByLabel('Message page size').click({trial:true});
    assert.ok(await tabs.evaluate(el=>el.scrollWidth <= el.clientWidth + 1), 'All tabs fit at '+width);
    await shot('settings-chat-'+width);
  }
  assert.equal(await last.innerText(), 'Chat defaults');
  assert.equal(await win.getByText(/Model manager|System monitor/).count(),0);
  await win.getByLabel('Message page size').selectOption('25');
  await win.locator('[name=instructions]').fill('test instruction');
  await button(win,'Save instructions').click();
  await button(tabs, 'Theme').click();
  await button(win,'Wallpaper').click({trial:true});
  await button(tabs, 'AI Access').click();
  await win.getByRole('switch',{name:'Desktop styling'}).waitFor();
  await p.waitForTimeout(350);
  await shot('settings-access-320');
  await p.setViewportSize({width:1280,height:850});
  await button(tabs,'Chat defaults').click();
  assert.equal(await win.getByLabel('Message page size').inputValue(), '25');
  await p.reload();
  await button(tabs,'Chat defaults').click();
  assert.equal(await win.locator('[name=instructions]').inputValue(),'test instruction');
}
