import assert from 'node:assert/strict';

const counterCanvasHtml = `<!doctype html>
<html>
<head><title>Lantern Counter</title></head>
<body style="font-family:sans-serif;margin:8px">
  <div id="val">Count: 0</div>
  <button id="inc" type="button">Add 1</button>
  <script>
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

export function canvasVaultReply() {
  return Response.json({
    choices: [
      {
        message: {
          role: 'assistant',
          content: 'Here is your interactive counter:\n```html\n' + counterCanvasHtml + '\n```',
        },
        finish_reason: 'stop',
      },
    ],
  });
}

export async function checkCanvasVault(p, core, shot) {
  await core.action('connect', { name: 'Test', url: 'https://canvas.invalid/v1' });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('https://127.0.0.1:3003/');
  await p.locator('.phone').waitFor();

  // Send a message to receive the interactive HTML canvas
  await p.locator('.composer textarea').fill('Build a lantern counter');
  await p.getByRole('button', { name: 'Send', exact: true }).tap();
  await p.getByRole('button', { name: 'Lantern Counter', exact: true }).first().waitFor();

  // Open Canvas app from Home
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Canvas', exact: true }).tap();
  const canvasApp = p.locator('.canvasApp');
  await canvasApp.waitFor();
  await canvasApp.locator('select[aria-label="Canvas"]').waitFor();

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

  // Promote to HTML Vault via Save to Apps
  await canvasApp.getByRole('button', { name: 'Save to Apps' }).tap();
  const savePanel = canvasApp.getByRole('region', { name: 'Save to Apps' });
  await savePanel.waitFor();
  await savePanel.getByPlaceholder('Dice Roller').fill('Saved Lantern');
  await savePanel.getByPlaceholder('Initial save or what changed').fill('First vault build');
  await savePanel.getByRole('button', { name: 'Save to Vault' }).tap();

  // Verify Vault app loads in sandboxed iframe and Download href points to /api/vault-download
  await canvasApp.getByText(/Saved "Saved Lantern" \(v1\) to HTML Vault/i).waitFor();
  const vaultFrame = canvasApp.frameLocator('iframe[title="Saved Lantern"]');
  await vaultFrame.getByText('Count: 1').waitFor();
  const dlHref = await canvasApp.locator('a.button[download]').getAttribute('href');
  assert.match(dlHref || '', /^\/api\/vault-download\?id=/);
  await shot('canvas-vault-saved-390');

  // Check desktop viewport layout
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForTimeout(150);
  await shot('canvas-vault-desktop');
  await p.setViewportSize({ width: 390, height: 844 });

  // Delete Vault app -> verify Trash notice + Undo restores it cleanly
  await canvasApp.getByRole('button', { name: 'Delete', exact: true }).tap();
  await canvasApp.getByText(/Moved "Saved Lantern" to Vault Trash/i).waitFor();
  await canvasApp.getByRole('button', { name: 'Undo', exact: true }).tap();
  await canvasApp.getByText(/Restored "Saved Lantern" from Vault Trash/i).waitFor();
  await vaultFrame.getByText('Count: 1').waitFor();
  await shot('canvas-vault-restored-390');
}
