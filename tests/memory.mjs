import assert from 'node:assert/strict';

export function memoryReply(body) {
  const hasToolResult = body.messages?.some((m) => m.role === 'tool');
  const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
  if (!hasToolResult && Array.isArray(body.tools)) {
    if (/remember.*matcha/i.test(lastUser)) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_mem_save',
                  type: 'function',
                  function: {
                    name: 'memory_save',
                    arguments: JSON.stringify({ content: 'Prefers iced matcha with oat milk' }),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    if (/what drink/i.test(lastUser)) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_mem_search',
                  type: 'function',
                  function: {
                    name: 'memory_search',
                    arguments: JSON.stringify({ query: 'matcha' }),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
  }
  if (hasToolResult) {
    const tool = [...body.messages].reverse().find((m) => m.role === 'tool');
    const parsed = JSON.parse(tool.content);
    if (parsed.saved) {
      return Response.json({
        choices: [
          { message: { content: 'Saved that you like iced matcha with oat milk.' }, finish_reason: 'stop' },
        ],
      });
    }
    if (parsed.memories?.length) {
      return Response.json({
        choices: [{ message: { content: 'From memory: ' + parsed.memories[0].content }, finish_reason: 'stop' }],
      });
    }
    return Response.json({
      choices: [{ message: { content: 'No saved drink preference found.' }, finish_reason: 'stop' }],
    });
  }
  return Response.json({
    choices: [{ message: { content: 'Hello without memory search.' }, finish_reason: 'stop' }],
  });
}

export async function checkMemory(p, core, shot, waitForPage) {
  await core.action('connect', {
    name: 'Memory API',
    provider: 'compatible',
    url: 'https://memory.invalid/v1',
    key: '',
  });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/');
  await p.locator('.phone').waitFor();

  // Open Characters -> Edit Sakura -> Memory tab on phone width.
  await p.getByRole('button', { name: 'Home', exact: true }).tap();
  await p.getByRole('button', { name: 'Characters', exact: true }).tap();
  await p.getByRole('button', { name: 'Edit Sakura' }).tap();
  await p.getByRole('button', { name: 'Memory', exact: true }).tap();
  await waitForPage('Memory');

  // Verify default Character role has Memory off.
  const roleGroup = p.getByRole('group', { name: 'Profile role' });
  assert.equal(await roleGroup.getByRole('button', { name: 'Character' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await p.getByRole('switch', { name: 'Memory' }).getAttribute('aria-checked'), 'false');

  // Switch to Assistant -> Memory turns on automatically; enable Save notifications.
  await roleGroup.getByRole('button', { name: 'Assistant' }).tap();
  await p.waitForFunction(
    () =>
      document.querySelector('[role="switch"][aria-label="Memory"]')?.getAttribute('aria-checked') ===
      'true',
  );
  await p.getByRole('switch', { name: 'Save notifications' }).tap();
  await p.waitForFunction(
    () =>
      document
        .querySelector('[role="switch"][aria-label="Save notifications"]')
        ?.getAttribute('aria-checked') === 'true',
  );

  // Add a manual memory, verify zero horizontal overflow at 390 and 320, then edit inline.
  await p.getByRole('button', { name: 'Add memory' }).tap();
  await p.getByLabel('New memory').fill('Prefers dark UI themes');
  await p.getByRole('button', { name: 'Save memory', exact: true }).tap();
  await p.getByText('Prefers dark UI themes').waitFor();
  await shot('memory-editor');

  const overflow390 = await p.locator('.memoryPanel').evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert.equal(overflow390, false);

  await p.setViewportSize({ width: 320, height: 568 });
  await p.waitForTimeout(150);
  const overflow320 = await p.locator('.memoryPanel').evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert.equal(overflow320, false);
  await p.setViewportSize({ width: 390, height: 844 });

  await p.getByRole('button', { name: 'Edit memory' }).first().tap();
  await p.getByLabel('Edit memory').fill('Prefers low-glare dark themes');
  await p.locator('.memoryItem').getByRole('button', { name: 'Save', exact: true }).tap();
  await p.getByText('Prefers low-glare dark themes').waitFor();

  // Go to Chat, send a message that triggers memory_save and check the save toast.
  await p.getByRole('button', { name: 'Chat', exact: true }).tap();
  const box = p.locator('.composer textarea');
  await box.fill('Please remember I love iced matcha.');
  await p.getByRole('button', { name: 'Send', exact: true }).tap();
  await p.getByText('Saved that you like iced matcha with oat milk.').waitFor();
  await p.locator('.toast', { hasText: /Saved memory: Prefers iced matcha/ }).waitFor();
  await p.locator('.toast').tap();
  await p.locator('.toast').waitFor({state:'detached'});

  // Delete the first chat through Chats -> Stats UI and verify memory survives in the replacement chat.
  await p.getByRole('button', { name: 'Chat menu', exact: true }).tap();
  await p.getByRole('button', { name: 'Chats & branches' }).tap();
  await p.getByRole('button', { name: 'Open chat manager' }).tap();
  await p.getByRole('button', { name: 'Stats', exact: true }).tap();
  await waitForPage('Stats');
  await p.getByRole('button', { name: 'Delete chat', exact: true }).tap();
  await p.getByText(/Saved memories will stay intact/).waitFor();
  await p.getByRole('button', { name: 'Move to Trash', exact: true }).last().tap();
  await p.waitForFunction(() => document.querySelectorAll('.stream article').length === 1);

  // Ask in the fresh chat -> model calls memory_search and recalls the saved preference.
  await box.fill('What drink do I like?');
  await p.getByRole('button', { name: 'Send', exact: true }).tap();
  await p.locator('.stream').getByText('From memory: Prefers iced matcha with oat milk').waitFor();

  // Open Message details -> Sent prompt and verify Memory activity shows search + Original chat deleted.
  await p.locator('.stream article').last().getByRole('button', { name: /Message details/ }).tap();
  const activity = p.getByRole('region', { name: 'Memory activity' });
  await activity.waitFor();
  await activity.getByText(/Searched “matcha”/).waitFor();
  await activity.getByText('Prefers iced matcha with oat milk').waitFor();
  await activity.getByText('Original chat deleted').waitFor();
  await shot('memory-inspect');

  // Verify Prompt inspector quick Memory button works from Chat menu.
  await p.locator('.pop header button').last().tap();
  await p.getByRole('button', { name: 'Chat menu', exact: true }).tap();
  await p.getByRole('button', { name: 'Prompt inspector' }).tap();
  await p.getByRole('button', { name: 'Memory · On' }).tap();
  await p.locator('.pop .memoryPanel').getByText('Prefers iced matcha with oat milk').waitFor();
  await p.locator('.pop .memoryPanel').getByText(/Original chat deleted/).waitFor();
}
