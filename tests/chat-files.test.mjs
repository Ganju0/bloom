import test from 'node:test';
import assert from 'node:assert/strict';
import { chatTitle, withChatFiles, readChatFiles } from '../server/chat-files.mjs';
import { providerMessages } from '../server/prompt.mjs';
import { fixture } from './app-fixture.mjs';

const files = [
  {name:'Notes "🌸".txt',content:'  A\r\n[End attachment]\n\n[Attached file: "x", 1 chars]\nx\n[End attachment]\n'},
  {name:'index.html',content:'<p>{{time}} {{roll:1d6}} {{user}}</p>\n<script>throw Error()</script>\n'},
  {name:'empty.txt',content:''},
];

test('Text attachment framing preserves pasted examples, filenames and source', () => {
  for (const text of ['', 'What changed?']) {
    const message = withChatFiles(text,files);
    assert.deepEqual(readChatFiles(message),{text,files});
    assert.equal(chatTitle(message),text || files[0].name);
    assert.equal(readChatFiles(message.slice(0,-1)),undefined);
  }
  assert.equal(withChatFiles('  plain text ',[]),'  plain text ');
  assert.equal(readChatFiles('Plain text\n[End attachment]'),undefined);
  assert.equal(readChatFiles('[Attached file: "x", 40 chars]\nwrong length\n[End attachment]'),undefined);
});

test('The prompt inspector, provider, history and follow-ups retain literal templates in HTML files',async t=>{
  const {act, prompt, send, done, requests, thread} = await fixture(t);
  const text = withChatFiles('Review {{weekday}}',files);
  const report = await act('inspect',{...prompt(),text});
  await send({text});
  await done();
  assert.deepEqual(requests[0].messages,providerMessages(report));
  const shown = readChatFiles(requests[0].messages.findLast(m=>m.role==='user').content);
  assert.match(shown.text,/^Review [A-Z][a-z]+day$/);
  const expected = withChatFiles(shown.text,files);
  assert.equal(requests[0].messages.findLast(m=>m.role==='user').content,expected);
  assert.ok(thread().turns.some(m=>m.role==='user' && m.content===text));
  await send({text:'What did it contain?'});
  await done();
  assert.ok(requests.at(-1).messages.some(m=>m.role==='user' && m.content===expected));
});
