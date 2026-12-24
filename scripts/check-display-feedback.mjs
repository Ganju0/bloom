// Offline observation of Bloom's model-facing requests. Uses a temporary database,
// scripted replies and fake credentials from the test fixture. No live API calls.
import { fixture, call, tools, results, reply } from '../tests/app-fixture.mjs';

const cleanup = [];
try {
  const f = await fixture({ after: fn => cleanup.push(fn) });
  async function turn(script) {
    const start = f.requests.length;
    f.script(body => script(results(body), body));
    await f.send({ text: 'Update the workshop display.' });
    await f.done();
    const requests = f.requests.slice(start);
    return { requests, results: results(requests.at(-1)) };
  }

  await f.act('desktopDecoration', {
    scope: 'chat', room: f.room, chat: f.chat, html: '<div data-bloom="label">Standby</div>',
  });
  await turn(r => r.length ? reply : tools(
    call('view_create', { title: 'Workshop', blocks: [
      { id: 'status', type: 'text', text: 'Standby', bind: 'label' },
      { id: 'meter', type: 'meter', label: 'Level', value: 5, max: 100, bind: 'level' },
    ] }, 'panel'),
    call('values_set', { revision: 0, set: { label: 'Running', level: 63 } }, 'set'),
  ));
  const reads = await turn(r => r.length ? reply : tools(
    call('view_read', {}, 'view'), call('values_read', {}, 'values'),
  ));
  const tooLong = 'x'.repeat(201);
  const failed = await turn(r => r.length ? reply : tools(
    call('values_set', { revision: 1, set: { label: tooLong, level: 99 } }, 'overlength'),
  ));
  const next = await turn(() => reply);
  const error = failed.results[0]?.error;
  const receipt = f.thread().recentActions.find(a => a.tool === 'values_set');
  const calls = await turn((r, body) => {
    if (!body.tools?.length || r.length >= 5) return reply;
    return tools(call('values_read', {}, 'read-' + r.length));
  });

  console.log(JSON.stringify({
    nextTurn: {
      replayedToolMessages: reads.requests[0].messages.filter(m => m.role === 'tool').length,
      includesCurrentLabel: JSON.stringify(reads.requests[0].messages).includes('Running'),
    },
    readResults: reads.results,
    rejectedWrite: {
      sameReplyResult: failed.results[0],
      latestReceipt: { status: receipt?.status, summary: receipt?.summary },
      currentValues: f.thread().displayValues.values,
      exactErrorInNextPrompt: error ? JSON.stringify(next.requests[0].messages).includes(error) : null,
    },
    budget: {
      offeredToolsEachPass: calls.requests.map(r => !!r.tools?.length),
      lastResult: calls.results.at(-1),
      finalMessage: calls.requests.at(-1).messages.at(-1),
    },
  }, null, 2));
} finally {
  for (const close of cleanup.reverse()) await close();
}
