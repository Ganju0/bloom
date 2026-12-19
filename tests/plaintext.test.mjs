import test from 'node:test';
import assert from 'node:assert/strict';
import { textTranscript } from '../server/transcript.mjs';

test('plain text uses only speaker and message, with literal placeholders and line breaks', () => {
  const metadata = { id:'private-id', model:'private-model', thought:'private thought',
    stats:'private stats', greetingSource:'old greeting', picture:1 };
  assert.equal(textTranscript([
    { ...metadata, role:'user', content:'Two lines\n  keep indentation' },
    { ...metadata, role:'assistant', content:'Hello {{user}} 🌱\n{{char}}' },
  ]),'User\nTwo lines\n  keep indentation\n\nAssistant\nHello {{user}} 🌱\n{{char}}\n');
});

test('assistant text follows chat visibility for reasoning, hidden links and Canvas blocks', () => {
  const assistant = content => ({ role:'assistant', content });
  assert.equal(textTranscript([
    assistant('<THINK>secret</THINK>Open[](#hidden)\n```html\n<script>hidden</script>\n```'),
    assistant('Before<think>unfinished'),
    assistant('```html\n<p>unfinished'),
  ]),'Assistant\nOpen\n\nAssistant\nBefore\n\nAssistant\n[No visible text]\n');
});

test('long paths preserve order and do not insert branch metadata', () => {
  const path = Array.from({length:10000},(_,i)=>({role:'user',content:'Line '+i,chat:'private'}));
  const lines = textTranscript(path).trimEnd().split('\n\n');
  assert.equal(lines.length,10000);
  for (let i=0;i<lines.length;i++) assert.equal(lines[i],'User\nLine '+i);
});
