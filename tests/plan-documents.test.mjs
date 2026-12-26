import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planDocuments } from '../server/plan-documents.mjs';
import { prReport } from '../server/pr-report.mjs';

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'bloom-reports-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('Uploads survive reopening, host reports stay read-only and the list omits document contents', (t) => {
  const folder = fixture(t);
  const reports = join(folder, 'reports');
  const events = [];
  const open = () => planDocuments(folder, (...event) => events.push(event), reports);
  const library = open();
  assert.deepEqual(library.list(), []);
  const body = Buffer.from('<h1>Review notes</h1>');
  for (const name of ['../test.html', 'test.txt', '', 'test/test.html', 'test\\test.html']) {
    assert.throws(() => library.save(name, body), /ending/);
  }
  assert.throws(() => library.save('a.html', Buffer.from(' ')), /nonempty/);
  assert.throws(() => library.save('a.html', Buffer.from([0xff])), /UTF-8/);
  assert.throws(() => library.save('a.html', Buffer.alloc(2097153)), /2 MB/);
  const { id } = library.save('Review.html', body);
  assert.throws(() => library.save('Review.html', body), /taken/);
  mkdirSync(reports);
  writeFileSync(join(reports, 'Review.html'), 'Host copy');
  writeFileSync(join(reports, 'hidden.json'), '{}');
  const reopened = open();
  const files = reopened.list();
  assert.equal(files.length, 2);
  assert.ok(!JSON.stringify(files).includes('Review notes'));
  assert.equal(reopened.read(id), body.toString());
  assert.throws(() => reopened.read('upload/../Review.html'), /available/);
  const host = files.find((file) => !file.upload);
  assert.equal(reopened.read(host.id), 'Host copy');
  assert.throws(() => reopened.remove(host.id, host.modified), /changed/);
  assert.throws(() => reopened.remove(id, -1), /changed/);
  reopened.remove(id, files.find((file) => file.upload).modified);
  assert.equal(library.list().length, 1);
  assert.deepEqual(events, [
    ['', 'plan'],
    ['', 'plan'],
  ]);
});

test('PR summary reports shared paths and quotes GitHub text as plain content', (t) => {
  const folder = fixture(t);
  const pulls = [3, 7].map((number) => {
    writeFileSync(join(folder, number + '.paths'), 'a&b.ts\0' + number + '.ts\0');
    writeFileSync(join(folder, number + '.stat'), '2 files changed');
    return {
      number,
      draft: number === 3,
      title: '<script>',
      body: '<b>details</b>',
      head_sha: '0123456789',
      head: 'ref',
      base: 'main',
    };
  });
  writeFileSync(join(folder, 'open.json'), JSON.stringify(pulls));
  assert.match(prReport(folder), /Issue list unavailable/);
  writeFileSync(join(folder, 'issues.json'), JSON.stringify([{number: 8, title:'<image> issue', body:'Private report'}]));
  const html = prReport(folder);
  assert.match(html, /#8 · &lt;image&gt; issue/);
  assert.doesNotMatch(html, /<image>|Private report/);
  assert.match(html, /a&amp;b.ts<\/code> · #3, #7/);
  assert.match(html, /Shared paths · 1/);
  assert.match(html, /Draft/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|<b>details/);
});
