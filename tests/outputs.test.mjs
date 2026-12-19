import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCore } from '../server/core.mjs';

async function fixture(t, lastDownload) {
  const directory = mkdtempSync(join(tmpdir(), 'bloom-outputs-'));
  const file = join(directory, 'bloom.db');
  let submissions = 0;
  const fetcher = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/prompt') return Response.json({ prompt_id: 'batch-' + ++submissions });
    if (u.pathname.startsWith('/history/')) {
      const images = ['first.png', 'second.png', 'last.png'].map(filename => ({ filename }));
      return Response.json({ [u.pathname.split('/').pop()]: {
        status: { completed: true, status_str: 'success' }, outputs: { '1': { images } },
      } });
    }
    if (u.pathname === '/view') {
      const name = u.searchParams.get('filename');
      return name === 'last.png' ? lastDownload() : new Response(name, { headers: { 'Content-Type': 'image/png' } });
    }
    return Response.json({});
  };
  let core = createCore(file, { directory, fetcher });
  t.after(async () => {
    await core.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await core.action('comfyConfig', { url: 'http://batch.invalid:8189' });
  const { workflow } = await core.action('comfyImport', {
    name: 'Batch',
    workflowJson: JSON.stringify({ '1': { class_type: 'CLIPTextEncode', inputs: { text: 'test' } } }),
  });
  const chat = core.state().chats[0];
  const request = { workflowId: workflow.id, room: chat.room, chat: chat.id, turn: chat.leaf, setWallpaper: 'mobile' };
  return {
    get core() { return core; },
    get submissions() { return submissions; },
    request,
    job: id => core.thread(chat.id).comfyJobs.find(j => j.id === id),
    async restart(edit) {
      await core.close();
      const db = new DatabaseSync(file);
      try { edit?.(db); } finally { db.close(); }
      core = createCore(file, { directory, fetcher });
    },
  };
}

test('later download failure keeps saved outputs ordered, private and removable across restarts', async t => {
  const f = await fixture(t, () => new Response(null, { status: 503 }));
  const { job } = await f.core.action('comfyRun', f.request);
  for (let i = 0; i < 300 && f.job(job.id).status === 'running'; i++)
    await new Promise(resolve => setTimeout(resolve, 10));
  const failed = f.job(job.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /503/);
  const assets = f.core.state().media.filter(a => a.jobId === job.id);
  assert.equal(assets.length, 2);
  assert.ok(assets.every(a => a.room === job.room && !a.sharedGlobal));
  assert.equal(failed.mediaIds.length, 2);
  assert.deepEqual(failed.mediaIds.map(id => f.core.readMedia(id).bytes.toString()), ['first.png', 'second.png']);
  assert.equal(f.core.state().wallpapers.length, 0);
  await f.restart();
  assert.deepEqual(f.job(job.id).mediaIds, failed.mediaIds);
  await f.core.action('mediaDelete', { id: failed.mediaIds[0] });
  assert.deepEqual(f.job(job.id).mediaIds, failed.mediaIds.slice(1));
  await f.restart();
  assert.deepEqual(f.job(job.id).mediaIds, failed.mediaIds.slice(1));
  assert.equal(f.submissions, 1);
});

test('Stop during a download keeps only committed outputs and respects deletion during the batch', async t => {
  const started = Promise.withResolvers();
  const download = Promise.withResolvers();
  const f = await fixture(t, () => {
    started.resolve();
    return download.promise;
  });
  const { job } = await f.core.action('comfyRun', f.request);
  await started.promise;
  const ids = f.job(job.id).mediaIds;
  assert.equal(ids.length, 2);
  await f.core.action('mediaDelete', { id: ids[0] });
  const stop = f.core.action('comfyStop', { id: job.id });
  download.resolve(new Response('late'));
  await stop;
  assert.equal(f.job(job.id).status, 'stopped');
  assert.deepEqual(f.job(job.id).mediaIds, ids.slice(1));
  assert.equal(f.core.state().media.filter(a => a.jobId === job.id).length, 1);
  assert.equal(f.core.state().wallpapers.length, 0);
});

test('restart repairs only matching output links and leaves pending approvals alone', async t => {
  const f = await fixture(t, () => new Response(null, { status: 503 }));
  const { job } = await f.core.action('comfyRun', f.request);
  for (let i = 0; i < 300 && f.job(job.id).status === 'running'; i++)
    await new Promise(resolve => setTimeout(resolve, 10));
  const ids = f.job(job.id).mediaIds;
  const pending = async () => (await f.core.action('comfyRun', { ...f.request, awaitApproval: true })).job;
  const queued = await pending();
  const approval = await pending();
  const { room } = await f.core.action('room', { name: 'Separate' });
  await f.restart(db => {
    db.prepare("UPDATE comfy_jobs SET status='running',progress=90,media_ids_json='[]' WHERE id=?").run(job.id);
    db.prepare("UPDATE comfy_jobs SET status='queued' WHERE id=?").run(queued.id);
    db.prepare('UPDATE media_assets SET room=? WHERE id=?').run(room, ids[1]);
  });
  assert.deepEqual(f.job(job.id).mediaIds, ids.slice(0, 1));
  assert.equal(f.job(job.id).progress, null);
  assert.equal(f.job(job.id).promptId, 'batch-1');
  assert.equal(f.job(job.id).status, 'interrupted');
  assert.equal(f.job(queued.id).status, 'interrupted');
  assert.equal(f.job(approval.id).status, 'awaiting_approval');
  await f.restart();
  assert.deepEqual(f.job(job.id).mediaIds, ids.slice(0, 1));
  assert.equal(f.submissions, 1);
  assert.equal(f.core.state().wallpapers.length, 0);
});
