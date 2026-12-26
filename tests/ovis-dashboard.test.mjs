import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_OVIS_QUICK_ACTIONS,
  MAX_OVIS_QUICK_ACTIONS,
  addQuickAction,
  buildOvisRunLog,
  normalizeQuickActions,
  removeQuickAction,
} from '../src/ovis-dashboard.ts';

test('Ovis chronological Run Log extracts tools, shell commands, tasks, notices, and errors with filters', () => {
  const turns = [
    {
      role: 'assistant',
      ts: '10:01',
      parts: [
        { kind: 'text', text: 'Checking files now.' },
        { kind: 'tool', name: 'read_file', summary: 'server/core.mjs', status: 'ok' },
        { kind: 'shell', command: 'npm test', stdout: '3 passed', stderr: '' },
      ],
    },
    {
      role: 'assistant',
      ts: '10:02',
      parts: [
        { kind: 'shell', command: 'git status', stdout: '', stderr: 'fatal: not a git repository' },
        {
          kind: 'task_result',
          tasks: [
            { id: 't1', title: 'Lint check', status: 'done', result: 'Clean' },
            { id: 't2', title: 'Build step', status: 'failed', result: 'TS2322' },
          ],
        },
        { kind: 'notice', text: 'Context compacted cleanly.' },
      ],
    },
  ];

  const all = buildOvisRunLog(turns, 'all');
  assert.equal(all.length, 6);
  assert.deepEqual(
    all.map((e) => e.kind),
    ['tool', 'shell', 'error', 'task', 'error', 'notice'],
  );
  assert.equal(all[0].title, 'read_file');
  assert.equal(all[2].title, 'git status');
  assert.equal(all[2].status, 'stderr');

  const toolsOnly = buildOvisRunLog(turns, 'tools');
  assert.deepEqual(
    toolsOnly.map((e) => e.title),
    ['read_file', 'npm test', 'Lint check'],
  );

  const errorsOnly = buildOvisRunLog(turns, 'errors');
  assert.deepEqual(
    errorsOnly.map((e) => e.title),
    ['git status', 'Build step'],
  );
});

test('Ovis Quick Actions Dashboard enforces zero shell auto-execution and cap limits', () => {
  assert.ok(DEFAULT_OVIS_QUICK_ACTIONS.length >= 3);
  assert.ok(DEFAULT_OVIS_QUICK_ACTIONS.every((a) => a.autoExecute === false));

  // Even if tampered input sets autoExecute: true, normalizeQuickActions forces false
  const normalized = normalizeQuickActions([
    { id: 'custom-1', label: 'Run check', prompt: 'Check types', autoExecute: true },
    { id: 'custom-1', label: 'Duplicate ID', prompt: 'Should drop' },
    { id: 'empty', label: '   ', prompt: 'No label' },
  ]);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].autoExecute, false);

  let list = addQuickAction(normalized, { label: 'Explain log', prompt: 'Summarize the last error.' });
  assert.equal(list.length, 2);
  assert.equal(list[1].autoExecute, false);

  list = removeQuickAction(list, 'custom-1');
  assert.equal(list.length, 1);
  assert.equal(list[0].label, 'Explain log');

  // Enforce MAX_OVIS_QUICK_ACTIONS cap
  for (let i = 0; i < MAX_OVIS_QUICK_ACTIONS + 5; i++) {
    list = addQuickAction(list, { label: `Action ${i}`, prompt: `Prompt ${i}` });
  }
  assert.equal(list.length, MAX_OVIS_QUICK_ACTIONS);
});

test('Ovis UI wires Quick Actions strictly to draft prefill (never auto-executes shell commands)', () => {
  const src = fs.readFileSync(new URL('../src/ovis.tsx', import.meta.url), 'utf8');
  const idx = src.indexOf('className="ovisQuickBar"');
  assert.ok(idx > 0, 'ovisQuickBar must be rendered in src/ovis.tsx');
  const snippet = src.slice(idx, idx + 1500);
  assert.ok(snippet.includes('draftStore.set(qa.prompt)'), 'Clicking a quick action must prefill the draft');
  assert.equal(snippet.includes('send('), false, 'Quick action click must never auto-send or execute shell commands');
});

test('buildOvisRunLog preserves raw tool input/output and classifies state/error accurately', () => {
  const longOutput = 'line\n'.repeat(100) + 'TAIL_MARKER_999';
  const entries = buildOvisRunLog([
    {
      role: 'assistant',
      ts: '2026-12-25T12:00:00Z',
      parts: [
        { kind: 'tool', name: 'read_file', summary: 'Read config', input: '{"path":"a.json"}', output: longOutput, state: 'completed' },
        { kind: 'tool', name: 'bash', summary: 'Run tests', output: 'Exit 1: assertion failed', state: 'failed' },
      ],
    },
  ]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, 'tool');
  assert.equal(entries[0].status, 'completed');
  assert.ok(entries[0].detail.includes('TAIL_MARKER_999'));
  assert.ok(entries[0].detail.includes('{"path":"a.json"}'));
  assert.equal(entries[1].kind, 'error');
  assert.equal(entries[1].status, 'failed');
  assert.ok(entries[1].detail.includes('Exit 1: assertion failed'));
});
