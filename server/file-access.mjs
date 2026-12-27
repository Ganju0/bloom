import { randomUUID } from 'node:crypto';
import { fileTools, fileGrant } from './app-tools.mjs';
import { isHtmlUpload, isTextDocumentName } from './files.mjs';

export const fileAccessSchema = `
CREATE TABLE IF NOT EXISTS file_grants (
  revision TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  chat TEXT REFERENCES chats ON DELETE CASCADE,
  scope TEXT NOT NULL,
  mode TEXT NOT NULL,
  selection TEXT NOT NULL,
  claimed TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS file_scope ON file_grants(room,coalesce(chat,''));
CREATE TABLE IF NOT EXISTS file_proposals (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  job TEXT NOT NULL,
  turn TEXT NOT NULL,
  name TEXT NOT NULL,
  base_revision TEXT NOT NULL,
  body TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS file_proposals_chat ON file_proposals(chat,at DESC);
CREATE INDEX IF NOT EXISTS file_proposals_job ON file_proposals(job);`;

const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 1024 * 1024;
const unavailable = 'File unavailable or changed. List permitted files again.';
const source = 'Bloom Files';
const htmlHint = 'For HTML, ask the owner to select the upload in Bloom Files and choose Share for next reply.';
const staleHtml = 'The selected upload changed or is unavailable. ' + htmlHint;
const textScope = 'Only UTF-8 .md and .txt documents up to 1 MB. ' + htmlHint;

function requireValue(ok, error) {
  if (!ok) throw Error(error);
}

function validate(schema, args) {
  const { properties, required = [] } = schema.function.parameters;
  return (
    args &&
    typeof args === 'object' &&
    !Array.isArray(args) &&
    required.every((k) => Object.hasOwn(args, k)) &&
    Object.entries(args).every(([key, value]) => {
      if (!Object.hasOwn(properties, key)) return false;
      const field = properties[key];
      if (field.type === 'integer') return Number.isSafeInteger(value) && value >= (field.minimum ?? 0);
      if (field.type === 'string') {
        if (typeof value !== 'string') return false;
        if (field.maxLength && value.length > field.maxLength) return false;
        return true;
      }
      return false;
    })
  );
}

export function fileAccess({ one, all, run, files, isPaused = () => false }) {
  function formatGrant({selection, claimed, ...row}) {
    const selected = JSON.parse(selection);
    if (Array.isArray(selected))
      return {...row, enabled:!claimed, files:selected, all:selected.includes('*')};
    return {...row, enabled:!claimed, files:[selected.name], htmlRevision:selected.htmlRevision, all:false};
  }
  function grants(room) {
    return all("SELECT revision,chat,scope,mode,selection,claimed FROM file_grants WHERE room=? ORDER BY revision",room).map(formatGrant);
  }
  function grantsByRoom() {
    const byRoom = new Map();
    for (const {room, ...row} of all("SELECT room,revision,chat,scope,mode,selection,claimed FROM file_grants ORDER BY revision")) {
      if (!byRoom.has(room)) byRoom.set(room, []);
      byRoom.get(room).push(formatGrant(row));
    }
    return byRoom;
  }

  async function update(chat, { scope, mode = 'propose', files: selected, file, allFiles, expected }) {
    const existing = grants(chat.room);
    if (expected !== undefined) {
      requireValue(
        JSON.stringify(expected) === JSON.stringify(existing.map((g) => g.revision)),
        'Files access changed. Reopen Files access to review the new settings.',
      );
    }
    requireValue(['off', 'once', 'chat', 'room'].includes(scope), 'Choose an access duration.');
    const wildcard = allFiles === true || (Array.isArray(selected) && selected.length === 1 && selected[0] === '*');
    const resolvedMode = wildcard && !['read', 'propose', 'direct'].includes(mode) ? 'direct' : mode;
    requireValue(['read', 'propose', 'direct'].includes(resolvedMode), 'Choose a file permission mode.');
    const old = fileGrant(existing, chat.id);
    let selection = wildcard ? ['*'] : selected;
    const html = Array.isArray(selected) && selected.some(isHtmlUpload);
    if (html && scope === 'off') {
      requireValue(expected !== undefined && !wildcard && selected.length === 1 && old?.chat === chat.id &&
        old.htmlRevision && old.files[0] === selected[0], 'The shared upload changed. Reopen Files to review it.');
    } else if (html) {
      requireValue(expected !== undefined && !wildcard && selected.length === 1 && scope === 'once' && mode === 'read',
        'Share one HTML upload as read-only for the next reply.');
      requireValue(!isPaused(), 'Shared Files is paused. Resume it in Settings before sharing.');
      requireValue(!old?.chat || (old.htmlRevision && old.enabled),
        'This chat already has Files access. Finish or revoke it before sharing HTML.');
      // Pin the actual selected bytes. Deleting and re-uploading a file with
      // the same name must never substitute its replacement on the next turn.
      const doc = files.readHtmlSource(selected[0]);
      requireValue(file?.name === doc.name && file.at === doc.at && file.bytes === doc.bytes,
        'The upload changed. Reopen it in Files before sharing.');
      selection = { name: doc.name, htmlRevision: doc.revision };
    } else if (scope !== 'off' && !wildcard) {
      requireValue(
        Array.isArray(selected) &&
          selected.length > 0 &&
          selected.length <= 50 &&
          new Set(selected).size === selected.length,
        'Select one or more .md or .txt files.',
      );
      for (const name of selected) {
        requireValue(typeof name === 'string' && name.trim().length > 0, 'Select valid .md or .txt files.');
        await files.action('readFile', { name });
      }
      // File validation awaited I/O. Another device may have changed the grant.
      if (expected !== undefined) {
        requireValue(
          JSON.stringify(expected) === JSON.stringify(grants(chat.room).map((g) => g.revision)),
          'Files access changed. Reopen Files access to review the new settings.',
        );
      }
    }
    // The Shared Files switch controls text documents. Restrict access omits
    // allFiles to revoke every grant, including pending HTML in other chats.
    if ((scope === 'room' && allFiles === true) || (scope === 'off' && allFiles === false && expected === undefined)) {
      for (const grant of existing) {
        if (!grant.htmlRevision) run('DELETE FROM file_grants WHERE revision=?', grant.revision);
      }
    } else if (scope === 'room' || (scope === 'off' && expected === undefined)) run('DELETE FROM file_grants WHERE room=?', chat.room);
    else if (old && !(html && old.scope === 'room')) run('DELETE FROM file_grants WHERE revision=?', old.revision);
    if (scope !== 'off') {
      run(
        'INSERT INTO file_grants VALUES(?,?,?,?,?,?,NULL)',
        randomUUID(),
        chat.room,
        scope === 'room' ? null : chat.id,
        scope,
        wildcard ? (mode === 'read' ? 'read' : 'direct') : resolvedMode,
        JSON.stringify(selection),
      );
    }
    return grants(chat.room);
  }

  function grant(chat) {
    const value = fileGrant(grants(chat.room), chat.id);
    return value?.enabled ? value : null;
  }

  function claim(value, job) {
    if (value?.scope === 'once') {
      requireValue(
        run('UPDATE file_grants SET claimed=? WHERE revision=? AND claimed IS NULL', job, value.revision).changes === 1,
        'Files access has expired.',
      );
    }
  }

  function release(job) {
    run('UPDATE file_grants SET claimed=NULL WHERE claimed=?', job);
  }

  function finish(job) {
    run('DELETE FROM file_grants WHERE claimed=?', job);
  }

  function discardJob(job) {
    run("DELETE FROM file_proposals WHERE job=? AND status='pending'", job);
  }

  function pendingProposals(chatId) {
    const now = Date.now();
    return all(
      "SELECT id,chat,job,turn,name,base_revision AS baseRevision,summary,status,at FROM file_proposals WHERE chat=? AND status='pending' AND at >= ? ORDER BY at DESC, rowid DESC LIMIT 20",
      chatId,
      now - PROPOSAL_TTL_MS,
    );
  }

  async function listProposals(chat) {
    const now = Date.now();
    run("UPDATE file_proposals SET status='expired' WHERE chat=? AND status='pending' AND at < ?", chat.id, now - PROPOSAL_TTL_MS);
    const rows = all(
      'SELECT id,room,chat,job,turn,name,base_revision,body,summary,status,at FROM file_proposals WHERE chat=? ORDER BY at DESC, rowid DESC LIMIT 20',
      chat.id,
    );
    const out = [];
    for (const row of rows) {
      let currentBody = null;
      let currentRevision = null;
      if (row.status === 'pending') {
        try {
          const cur = await files.action('readFile', { name: row.name });
          currentBody = cur.body;
          currentRevision = cur.revision;
        } catch {
          currentBody = null;
          currentRevision = null;
        }
      }
      out.push({
        id: row.id,
        chat: row.chat,
        job: row.job,
        turn: row.turn,
        name: row.name,
        baseRevision: row.base_revision,
        summary: row.summary,
        status: row.status,
        at: row.at,
        stale: row.status === 'pending' && currentRevision !== row.base_revision,
        before: currentBody,
        after: row.body,
      });
    }
    return out;
  }

  async function applyProposal(chat, id) {
    requireValue(!isPaused(), 'Scoped Files is paused.');
    const row = one('SELECT * FROM file_proposals WHERE id=? AND chat=? AND room=?', id, chat.id, chat.room);
    requireValue(row && row.status === 'pending', 'This file edit proposal is no longer pending.');
    if (Date.now() - row.at > PROPOSAL_TTL_MS) {
      run("UPDATE file_proposals SET status='expired' WHERE id=?", id);
      throw Error('This file edit proposal has expired.');
    }
    const cur = await files.action('readFile', { name: row.name });
    requireValue(cur.revision === row.base_revision, 'This file changed since the proposal was created. Discard it or ask for a fresh edit.');
    const saved = await files.action('saveFile', {
      name: row.name,
      body: row.body,
      revision: row.base_revision,
    });
    run("UPDATE file_proposals SET status='applied' WHERE id=?", id);
    run(
      'INSERT INTO app_activity VALUES(?,?,?,?,?,?,?,?)',
      chat.id,
      row.job,
      row.turn,
      'files_edit',
      'applied',
      'Applied edit to ' + row.name,
      Date.now(),
      JSON.stringify([{ name: row.name, revision: saved.revision }]),
    );
    return { id, name: row.name, revision: saved.revision };
  }

  function rejectProposal(chat, id) {
    const row = one('SELECT * FROM file_proposals WHERE id=? AND chat=? AND room=?', id, chat.id, chat.room);
    requireValue(row && row.status === 'pending', 'This file edit proposal is no longer pending.');
    run("UPDATE file_proposals SET status='rejected' WHERE id=?", id);
    run(
      'INSERT INTO app_activity VALUES(?,?,?,?,?,?,?,?)',
      chat.id,
      row.job,
      row.turn,
      'files_edit',
      'rejected',
      'Discarded edit proposal for ' + row.name,
      Date.now(),
      JSON.stringify([{ name: row.name }]),
    );
    return { id, status: 'rejected' };
  }

  function session(chat, job, turn, permission, signal) {
    const seen = new Map();
    const log = [];
    const allowAll = Boolean(permission?.all || permission?.files?.includes('*'));
    const tools = permission ? fileTools(permission.mode, allowAll) : [];
    const html = !allowAll && permission?.scope === 'once' && permission.mode === 'read' && permission.htmlRevision;
    const scope = allowAll ? textScope : html ? 'Only the selected HTML source for this reply, read-only.' : 'Only the selected text documents.';
    const permitted = name => allowAll ? isTextDocumentName(name) : permission.files.includes(name);
    async function readPermitted(name) {
      if (!html) return files.action('readFile', { name });
      const doc = files.readHtmlSource(name);
      requireValue(doc.revision === permission.htmlRevision, staleHtml);
      return doc;
    }
    const valid = () =>
      !!permission &&
      !isPaused() &&
      !!one(
        `SELECT 1 FROM file_grants WHERE revision=? AND room=?
          AND (chat IS NULL OR chat=?) AND (scope!='once' OR claimed=?)`,
        permission.revision,
        chat.room,
        chat.id,
        job,
      );

    async function execute(call, args, available) {
      signal.throwIfAborted();
      const fn = call.function.name;
      const schema = tools.find((t) => t.function.name === fn);
      const id = call.id;
      const signature = JSON.stringify([fn, args]);
      const cached = seen.get(id);
      let result;

      if (isPaused()) {
        result = { status: 'blocked', summary: 'Scoped Files is paused', payload: { error: 'Scoped Files is paused.' } };
      } else if (!schema || !available || !valid()) {
        result = { status: 'blocked', summary: 'Files access unavailable', payload: { error: 'Files access unavailable.' } };
      } else if (!id || !validate(schema, args) || (cached && cached.signature !== signature)) {
        result = { status: 'invalid', summary: 'Invalid file request', payload: { error: 'Invalid Files request.' } };
      } else if (cached) {
        return cached.payload;
      } else if (fn === 'files_list') {
        const q = (args.query || '').trim().toLowerCase();
        const offset = args.offset || 0;
        // Filter before paging so unrelated uploads cannot hide text documents.
        const listed = allowAll ? await files.action('listFiles', { query: q, offset, editableOnly: true }) : null;
        const names = listed ? listed.items.map(item => item.name)
          : permission.files.filter(name => !q || name.toLowerCase().includes(q));
        const start = listed ? 0 : offset;
        const page = [];
        let stale = false;
        for (const name of names.slice(start, start + 8)) {
          try {
            const doc = await readPermitted(name);
            page.push({ name: doc.name, bytes: doc.bytes, revision: doc.revision });
          } catch {
            if (html) stale = true;
          }
        }
        result = {
          payload: {
            source, scope, mode: permission.mode,
            ...(allowAll ? { allFiles: true } : {}),
            files: page,
            ...(stale ? { error: staleHtml } : {}),
            ...(offset + 8 < (listed?.total ?? names.length) ? { nextOffset: offset + 8 } : {}),
          },
          status: stale ? 'stale' : 'ok',
          sources: page.map(({ name, revision }) => ({ name, revision })),
          summary: stale ? 'Selected upload changed or unavailable' : 'Listed ' + page.length + ' in Bloom Files',
        };
      } else if (fn === 'files_read') {
        const { name, revision, offset = 0 } = args;
        if (!permitted(name)) {
          result = { payload: { source, error: scope }, status: 'blocked', summary: 'File not permitted' };
        } else {
          try {
            const doc = await readPermitted(name);
            if (doc.revision !== revision || offset > doc.body.length) {
              result = { payload: { source, error: unavailable }, status: 'stale', summary: 'File unavailable or changed' };
            } else {
              let end = Math.min(offset + 2000, doc.body.length);
              if (end < doc.body.length && /[\uD800-\uDBFF]/.test(doc.body[end - 1])) end--;
              const content = doc.body.slice(offset, end);
              result = {
                payload: {
                  source,
                  name,
                  revision,
                  offset,
                  bytes: doc.bytes,
                  content,
                  ...(end < doc.body.length ? { nextOffset: end } : {}),
                },
                sources: [{ name, revision, offset, length: content.length }],
                summary: 'Bloom Files · Read ' + Array.from(content).length + ' characters from ' + name,
              };
            }
          } catch {
            result = { payload: { source, error: html ? staleHtml : unavailable }, status: 'stale', summary: 'File unavailable or changed' };
          }
        }
      } else if (fn === 'files_write') {
        const { name, body } = args;
        if (!allowAll || permission.mode !== 'direct' || !isTextDocumentName(name)) {
          result = { payload: { error: 'Creating or overwriting files directly is not permitted.' }, status: 'blocked', summary: 'File write not permitted' };
        } else if (typeof body !== 'string' || body.includes('\0') || !body.isWellFormed() || Buffer.byteLength(body) > MAX_BODY_BYTES) {
          result = { payload: { error: 'File body must be UTF-8 text up to 1 MB.' }, status: 'invalid', summary: 'Invalid file body' };
        } else {
          try {
            let existing = null;
            try {
              existing = await files.action('readFile', { name });
            } catch {}
            if (signal.aborted || isPaused() || !valid()) {
              result = { status: 'blocked', summary: 'Files access unavailable', payload: { error: 'Files access unavailable.' } };
            } else {
              const saved = await files.action('saveFile', {
                name,
                body,
                ...(existing ? { revision: existing.revision } : {}),
              });
              result = {
                status: 'saved',
                mutated: true,
                summary: (existing ? 'Updated ' : 'Created ') + saved.name,
                sources: [{ name: saved.name, revision: saved.revision }],
                payload: { ok: true, status: existing ? 'updated' : 'created', name: saved.name, revision: saved.revision },
              };
            }
          } catch (e) {
            result = {
              payload: { error: e?.message || 'Could not write file.' },
              status: 'error',
              summary: 'File write failed',
            };
          }
        }
      } else if (fn === 'files_edit') {
        const { name, revision, body, summary = '' } = args;
        if (!permitted(name) || permission.mode === 'read') {
          result = { payload: { error: 'Editing this file is not permitted.' }, status: 'blocked', summary: 'File edit not permitted' };
        } else if (typeof body !== 'string' || body.includes('\0') || !body.isWellFormed() || Buffer.byteLength(body) > MAX_BODY_BYTES) {
          result = { payload: { error: 'File body must be UTF-8 text up to 1 MB.' }, status: 'invalid', summary: 'Invalid file body' };
        } else {
          try {
            const doc = await files.action('readFile', { name });
            if (signal.aborted || isPaused() || !valid()) {
              result = { status: 'blocked', summary: 'Files access unavailable', payload: { error: 'Files access unavailable.' } };
            } else if (doc.revision !== revision) {
              result = { payload: { error: unavailable }, status: 'stale', summary: 'File changed before edit' };
            } else if (permission.mode === 'propose') {
              const propId = randomUUID();
              const cleanSummary = String(summary || '').trim().slice(0, 200) || 'Proposed edit to ' + name;
              run(
                'INSERT INTO file_proposals VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                propId,
                chat.room,
                chat.id,
                job,
                turn,
                name,
                revision,
                body,
                cleanSummary,
                'pending',
                Date.now(),
              );
              result = {
                status: 'proposed',
                summary: 'Proposed edit to ' + name,
                sources: [{ name, revision, proposalId: propId }],
                payload: { ok: true, status: 'proposed', proposalId: propId, name, note: 'Owner review required before applying.' },
              };
            } else {
              // Direct edit mode: saveFile atomically archives the previous version into file_versions
              const saved = await files.action('saveFile', { name, body, revision });
              result = {
                status: 'saved',
                summary: 'Updated ' + name + ' (previous version saved in history)',
                sources: [{ name, revision: saved.revision }],
                payload: { ok: true, status: 'saved', name, revision: saved.revision },
              };
            }
          } catch (e) {
            result = {
              payload: { error: e?.code === 'FILE_CONFLICT' ? unavailable : (e?.message || unavailable) },
              status: 'stale',
              summary: 'File edit failed',
            };
          }
        }
      }

      if (fn === 'files_list' || fn === 'files_read') {
        signal.throwIfAborted();
        if (!valid()) result = { status: 'blocked', summary: 'Files access unavailable', payload: { source, error: 'Files access unavailable.' } };
      }
      if (result && fn !== 'files_write' && (!result.status || ['ok', 'proposed', 'saved'].includes(result.status))) {
        seen.set(id, { signature, payload: result.payload });
      }
      const entry = { tool: schema ? fn : 'files', status: result.status || 'ok', summary: result.summary, mutated: Boolean(result.mutated || result.status === 'saved'), at: Date.now() };
      log.push(entry);
      run(
        'INSERT INTO app_activity VALUES(?,?,?,?,?,?,?,?)',
        chat.id,
        job,
        turn,
        entry.tool,
        entry.status,
        entry.summary,
        entry.at,
        JSON.stringify(result.sources || []),
      );
      return result.payload;
    }

    return { log, valid, execute };
  }

  return {
    grants,
    grantsByRoom,
    update,
    grant,
    claim,
    release,
    finish,
    discardJob,
    pendingProposals,
    listProposals,
    applyProposal,
    rejectProposal,
    session,
  };
}
