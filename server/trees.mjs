import { THINKING_LEVELS } from './providers.mjs';
import { validSummaries } from './context.mjs';
import { visibleReply } from './transcript.mjs';
import { extractCanvasHtml, replaceCanvasHtml } from './canvas-html.mjs';
import { randomUUID as uid } from 'node:crypto';

export const DEFAULT_MESSAGE_PAGE_SIZE = 50;
export const MIN_MESSAGE_PAGE_SIZE = 10;
export const MAX_MESSAGE_PAGE_SIZE = 200;

export function clampPageSize(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MESSAGE_PAGE_SIZE;
  return Math.min(MAX_MESSAGE_PAGE_SIZE, Math.max(MIN_MESSAGE_PAGE_SIZE, Math.round(n)));
}

// Existing chats retain their original settings as the baseline for unedited paths.
// Descendants share an immutable revision until the user changes the selected path.
export const treeSchema = `
CREATE TABLE IF NOT EXISTS message_revisions(id TEXT PRIMARY KEY,chat TEXT REFERENCES chats,previous TEXT,content TEXT NOT NULL,thought TEXT NOT NULL,at INTEGER);
CREATE INDEX IF NOT EXISTS revisions_by_chat ON message_revisions(chat);
CREATE TABLE IF NOT EXISTS context_versions(id TEXT PRIMARY KEY, chat TEXT REFERENCES chats, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS turn_context(turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, revision TEXT NOT NULL REFERENCES context_versions);
CREATE INDEX IF NOT EXISTS context_by_chat ON context_versions(chat);
CREATE INDEX IF NOT EXISTS context_by_revision ON turn_context(revision);
CREATE TABLE IF NOT EXISTS generation_settings(job TEXT PRIMARY KEY REFERENCES jobs, data TEXT NOT NULL);
-- An empty turn holds the first choice in a chat without a greeting.
-- These preferences never invalidate context, prompt history or summary previews.
CREATE TABLE IF NOT EXISTS branch_thinking(
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  turn TEXT NOT NULL, model TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(chat,turn,model)
);
CREATE TRIGGER IF NOT EXISTS remove_branch_thinking AFTER DELETE ON turns
BEGIN DELETE FROM branch_thinking WHERE chat=OLD.chat AND turn=OLD.id; END;
CREATE TABLE IF NOT EXISTS branch_labels(turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, name TEXT NOT NULL, starred INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS summary_previews(leaf TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, contextId TEXT REFERENCES context_versions ON DELETE CASCADE, job TEXT REFERENCES jobs, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tree_backups(id TEXT PRIMARY KEY, chat TEXT REFERENCES chats, at INTEGER, size INTEGER, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS backups_by_chat ON tree_backups(chat,at);
CREATE TABLE IF NOT EXISTS backup_images(backup TEXT REFERENCES tree_backups ON DELETE CASCADE, turn TEXT, mime TEXT, bytes BLOB, PRIMARY KEY(backup,turn));
CREATE TABLE IF NOT EXISTS backup_canvas_versions(
  backup TEXT NOT NULL REFERENCES tree_backups ON DELETE CASCADE,
  turn TEXT NOT NULL, position INTEGER NOT NULL, state TEXT, summary TEXT NOT NULL,
  kind TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(backup,turn,position)
);
CREATE TABLE IF NOT EXISTS restored_runs(chat TEXT REFERENCES chats, id TEXT, target TEXT REFERENCES turns ON DELETE SET NULL, data TEXT NOT NULL, PRIMARY KEY(chat,id));
CREATE TABLE IF NOT EXISTS branch_descendants(turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE, leaf TEXT NOT NULL REFERENCES turns ON DELETE CASCADE);
`;

export function trees({ one, all, run, tests }) {
  function thinking(chat) {
    const rows=all('SELECT model,data FROM branch_thinking WHERE chat=? AND turn=?',chat.id,chat.leaf||'');
    return rows.length?Object.fromEntries(rows.map(r=>[r.model,JSON.parse(r.data)])):undefined;
  }

  function inheritThinking(chat,source,child) {
    run(`INSERT INTO branch_thinking SELECT chat,?,model,data FROM branch_thinking
         WHERE chat=? AND turn=?`,child,chat,source||'');
  }

  function saveThinking(chat,{model,value,revision}) {
    if (typeof model!=='string' || model.length>640 || !model.includes(':')) throw Error('Select a model.');
    const turn=chat.leaf||'';
    const current=one('SELECT data FROM branch_thinking WHERE chat=? AND turn=? AND model=?',chat.id,turn,model);
    if ((current ? JSON.parse(current.data).revision : null)!==revision)
      throw Error('Thinking changed on another device. Review this branch and try again.');
    if (value===null) {
      run('DELETE FROM branch_thinking WHERE chat=? AND turn=? AND model=?',chat.id,turn,model);
      return {revision:null};
    }
    const {thinking,reasoning_effort,reasoning_budget}=value||{};
    if (!['auto','on','off'].includes(thinking) ||
        (reasoning_effort!=='' && !THINKING_LEVELS.includes(reasoning_effort)) ||
        (reasoning_budget!=='' && !(Number.isInteger(reasoning_budget) && reasoning_budget>=-1 && reasoning_budget<=32768)) ||
        (reasoning_effort && (thinking==='off'||reasoning_budget>0)))
      throw Error('Choose a thinking mode and one effort level or token budget.');
    const saved={revision:uid(),value:{thinking,reasoning_effort,reasoning_budget}};
    run('INSERT OR REPLACE INTO branch_thinking VALUES(?,?,?,?)',chat.id,turn,model,JSON.stringify(saved));
    return {revision:saved.revision};
  }

  function labels(chat) {
    const rows = all(
      'SELECT turn,name,starred FROM branch_labels JOIN turns ON turns.id=turn WHERE chat=?',
      chat,
    );
    if (!rows.length) return undefined;
    return Object.fromEntries(
      rows.map(({ turn, name, starred }) => [turn, { name, starred: !!starred }]),
    );
  }

  function label(turn, { name, starred, previous }) {
    const saved = one('SELECT name,starred FROM branch_labels WHERE turn=?', turn);
    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length > 100)
        throw Error('Use up to 100 characters for the branch name.');
      if (previous !== undefined && previous !== (saved?.name || ''))
        throw Error('This branch was renamed. Reopen it to review the new name.');
    }
    if (starred !== undefined && typeof starred !== 'boolean')
      throw Error('Choose whether to star this branch.');
    const title = name?.trim() ?? saved?.name ?? '';
    const star = Number(starred ?? saved?.starred ?? false);
    if (title || star) run('INSERT OR REPLACE INTO branch_labels VALUES(?,?,?)', turn, title, star);
    else run('DELETE FROM branch_labels WHERE turn=?', turn);
  }

  // A unique extension advances the ending. A new sibling starts unlabeled.
  function moveLabel(parent, child, reverse = false) {
    const [from, to] = reverse ? [child, parent] : [parent, child];
    run(
      `UPDATE branch_labels SET turn=? WHERE turn=?
      AND NOT EXISTS(SELECT 1 FROM turns WHERE parent=? AND id<>?)
      AND NOT EXISTS(SELECT 1 FROM branch_labels WHERE turn=?)`,
      to,
      from,
      parent,
      child,
      to,
    );
  }

  function rememberDescendant(chatId, leafId) {
    if (!leafId) return;
    // UNION bounds traversal even if an imported parent chain has a cycle.
    // Only ancestors in this chat can acquire a preferred descendant.
    run(`WITH RECURSIVE path(id,parent) AS (
      SELECT id,parent FROM turns WHERE chat=? AND id=?
      UNION SELECT t.id,t.parent FROM turns t JOIN path p ON p.parent=t.id WHERE t.chat=?
    )
    INSERT INTO branch_descendants(turn,leaf)
      SELECT id,? FROM path WHERE id<>?
      ON CONFLICT(turn) DO UPDATE SET leaf=excluded.leaf WHERE leaf<>excluded.leaf`,
      chatId, leafId, chatId, leafId, leafId);
  }

  function isDescendant(chatId, ancestorId, candidateId) {
    if (!candidateId || candidateId === ancestorId) return false;
    // Validate a remembered leaf inside SQLite. A long branch used to
    // prepare one query per ancestor before even selecting the message.
    return Boolean(one(`WITH RECURSIVE path(id,parent) AS (
      SELECT id,parent FROM turns WHERE chat=? AND id=?
      UNION SELECT t.id,t.parent FROM turns t JOIN path p ON p.parent=t.id WHERE t.chat=?
    ) SELECT 1 FROM path WHERE parent=? LIMIT 1`, chatId, candidateId, chatId, ancestorId));
  }

  function descendantLeaf(chatId, turnId) {
    let cur = turnId;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const saved = one('SELECT leaf FROM branch_descendants WHERE turn=?', cur)?.leaf;
      if (saved && isDescendant(chatId, cur, saved)) {
        cur = saved;
        continue;
      }
      const child = one(
        'SELECT id FROM turns WHERE chat=? AND parent=? ORDER BY at DESC, rowid DESC LIMIT 1',
        chatId,
        cur,
      )?.id;
      if (!child) break;
      cur = child;
    }
    return cur;
  }

  function context(chat) {
    const row = one(
      'SELECT v.id,v.data FROM turn_context t JOIN context_versions v ON v.id=t.revision WHERE turn=? AND v.chat=?',
      chat.leaf,
      chat.id,
    );
    return { ...chat, ...JSON.parse(row?.data || '{}'), contextId: row?.id ?? null };
  }

  function setContext(chat, values) {
    const { persona, personaBio, personaSettings, system, note, depth, edits, revisions, rules, memberContext, voiceCue, voiceCueText, dialogueBudget } = chat;
    values = { persona, personaBio, personaSettings, system, note, depth, edits, revisions, rules, memberContext, voiceCue, voiceCueText, dialogueBudget, ...values };
    if (!chat.leaf) {
      run('UPDATE chats SET persona=?,note=? WHERE id=?', values.persona ?? 'You', values.note ?? '', chat.id);
      run('INSERT OR REPLACE INTO instructions VALUES(?,?,?)', chat.id, values.system ?? '', values.depth ?? 4);
      run('INSERT OR REPLACE INTO persona_details VALUES(?,?)', chat.id, values.personaBio ?? '');
      return;
    }
    if (chat.summaries && !values.summaries)
      values.summaries = validSummaries(chat, values.edits, values.revisions);
    run('DELETE FROM summary_previews WHERE leaf=?', chat.leaf);
    const revision = uid();
    run('INSERT INTO context_versions VALUES(?,?,?)', revision, chat.id, JSON.stringify(values));
    run('INSERT OR REPLACE INTO turn_context VALUES(?,?)', chat.leaf, revision);
    prune(chat.id);
  }

  function prune(chat) {
    run(
      `DELETE FROM context_versions WHERE chat=? AND NOT EXISTS
      (SELECT 1 FROM turn_context WHERE revision=context_versions.id)`,
      chat,
    );
  }

  // Version chains belong to a branch through its context. Shared transcripts
  // keep their original turn IDs, parent links, pictures and generation records.
  function resolve(chat, turn, head = chat.revisions?.[turn.id]) {
    if (!head) return turn;
    const value = one(
      'SELECT content,thought FROM message_revisions WHERE chat=? AND id=?',
      chat.id,
      head,
    );
    if (!value) throw Error('Message version unavailable.');
    return {
      ...turn,
      ...value,
      revision: head,
      ...(!turn.parent && { greetingSource: turn.content }),
    };
  }

  function turnPreview(role, content) {
    const text = role === 'user'
      ? (content || '').trim()
      : (visibleReply(content || '') || (extractCanvasHtml(content || '') ? 'Canvas' : content ? 'No visible text' : 'Writing…'));
    return text.length > 160 ? text.slice(0, 160) : text;
  }

  function transcript(chat, opts = {}) {
    const { compact = false, pageSize = DEFAULT_MESSAGE_PAGE_SIZE, keepIds } = opts;
    const turns = opts.search ? all(
      `SELECT t.id,t.parent,t.role,t.model,t.content,t.thought,
        json_extract(v.data,'$.revisions."' || t.id || '"') AS ownHead
      FROM turns t LEFT JOIN turn_context tc ON tc.turn=t.id
      LEFT JOIN context_versions v ON v.id=tc.revision
      WHERE t.chat=? ORDER BY t.rowid`,
      chat.id,
    ) : all(
      `SELECT t.*, (SELECT data FROM lore_events WHERE turn=t.id) AS loreEvents,
      EXISTS(SELECT 1 FROM pictures WHERE turn=t.id) AS picture,
      json_extract(v.data,'$.revisions."' || t.id || '"') AS ownHead,
      ts.speaker_id AS speakerId, ts.speaker_name AS speakerName, d.leaf=t.id AS chosen
      FROM turns t LEFT JOIN turn_context tc ON tc.turn=t.id
      LEFT JOIN context_versions v ON v.id=tc.revision
      LEFT JOIN branch_descendants d ON d.turn=t.parent
      LEFT JOIN turn_speakers ts ON ts.turn=t.id WHERE t.chat=? ORDER BY t.rowid`,
      chat.id,
    );
    const parents = new Map(turns.map((t) => [t.id, t.parent]));
    const pathList = [];
    const path = new Set();
    for (let id = chat.leaf; id && !path.has(id); id = parents.get(id)) {
      path.add(id);
      pathList.push(id);
    }
    pathList.reverse();
    let hydrate = null;
    if (compact) {
      const limit = clampPageSize(pageSize);
      hydrate = new Set(pathList.slice(-limit));
      if (keepIds) {
        for (const id of keepIds) if (id) hydrate.add(id);
      }
      if (pathList.length > limit && keepIds?.has(pathList[pathList.length - limit - 1])) {
        hydrate.add(pathList[pathList.length - limit - 1]);
      }
    }
    // Only send remembered immediate replies, never an ancestor map for
    // the whole transcript. This also works for branches outside the page.
    const replyTips = [];
    const resolvedTurns = turns.map(({ ownHead, chosen, ...turn }) => {
      if (chosen && turn.role === 'assistant') replyTips.push(turn.id);
      const resolved = resolve(chat, turn, path.has(turn.id) ? chat.revisions?.[turn.id] : ownHead);
      if (!hydrate || hydrate.has(turn.id)) return resolved;
      const fullContent = resolved.content || '';
      const hasCanvas = resolved.role === 'assistant' && !!extractCanvasHtml(fullContent);
      const { greetingSource: _gs, ...rest } = resolved;
      return {
        ...rest,
        content: '',
        thought: '',
        loreEvents: null,
        bodyDeferred: true,
        preview: turnPreview(resolved.role, fullContent),
        bodyChars: (resolved.role === 'assistant' ? replaceCanvasHtml(fullContent) : fullContent).length,
        ...(hasCanvas && { hasCanvas: true }),
      };
    });
    return {turns: resolvedTurns, path, replyTips};
  }

  function turnPage(chat, ids) {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const placeholders = unique.map(() => '?').join(',');
    const rows = all(
      `SELECT t.*, (SELECT data FROM lore_events WHERE turn=t.id) AS loreEvents,
      EXISTS(SELECT 1 FROM pictures WHERE turn=t.id) AS picture,
      json_extract(v.data,'$.revisions."' || t.id || '"') AS ownHead,
      ts.speaker_id AS speakerId, ts.speaker_name AS speakerName
      FROM turns t LEFT JOIN turn_context tc ON tc.turn=t.id
      LEFT JOIN context_versions v ON v.id=tc.revision
      LEFT JOIN turn_speakers ts ON ts.turn=t.id
      WHERE t.chat=? AND t.id IN (${placeholders}) ORDER BY t.rowid`,
      chat.id,
      ...unique,
    );
    if (!rows.length) return [];
    // Branch membership only matters for a turn whose revision can differ.
    // Most page reads need no full path at all.
    const path = new Set();
    if (rows.some(t => t.ownHead || chat.revisions?.[t.id])) {
      const parents = new Map(
        all('SELECT id,parent FROM turns WHERE chat=?', chat.id).map(r => [r.id, r.parent]),
      );
      for (let id = chat.leaf; id && !path.has(id); id = parents.get(id)) path.add(id);
    }
    return rows.map(({ ownHead, ...turn }) =>
      resolve(chat, turn, path.has(turn.id) ? chat.revisions?.[turn.id] : ownHead),
    );
  }

  function turnBodiesBefore(chat, beforeId, limit = DEFAULT_MESSAGE_PAGE_SIZE) {
    const parsedLimit = Math.floor(Number(limit));
    const cap = Math.max(1, Math.min(100, Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : DEFAULT_MESSAGE_PAGE_SIZE));
    if (!beforeId) return {turns: [], hasMore: false, nextBefore: null};
    const ancestors = all(`WITH RECURSIVE page(id,parent,depth) AS (
      SELECT id,parent,0 FROM turns WHERE chat=? AND id=?
      UNION ALL SELECT t.id,t.parent,p.depth+1 FROM page p JOIN turns t ON t.id=p.parent
        WHERE t.chat=? AND p.depth<?
    ) SELECT id FROM page WHERE depth>0 ORDER BY depth`, chat.id, beforeId, chat.id, cap+1);
    const batch = [];
    const seen = new Set([beforeId]);
    let hasMore = false;
    for (const {id} of ancestors) {
      if (seen.has(id)) break;
      if (batch.length === cap) { hasMore = true; break; }
      seen.add(id);
      batch.push(id);
    }
    batch.reverse();
    const turns = batch.length ? turnPage(chat, batch) : [];
    return {
      turns,
      hasMore,
      nextBefore: hasMore && batch.length ? batch[0] : null,
    };
  }

  // The browser already knows the order, nesting, labels and filters. Send
  // the matching IDs once and fetch only the visible excerpts after page one.
  // Older callers still receive up to 200 fully described search results.
  function searchTurns(chat, query, { index = false, ids = undefined } = {}) {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return { total: 0, matches: [] };
    const {turns, path} = ids ? {turns: turnPage(chat, ids), path: null} : transcript(chat, {search:true});
    const labelMap = labels(chat.id) || {};
    const matches = [];
    const remaining = [];
    const limit = index ? 20 : 200;
    let total = 0;
    for (const [i,t] of turns.entries()) {
      // An excerpt page contains arbitrary IDs. Its array positions have
      // no relation to the original message numbers shown in the tree.
      const num = i + 1;
      const visible = t.role === 'user' ? (t.content || '') : visibleReply(t.content || '');
      const fields = [labelMap[t.id]?.name, t.model, visible, t.content, t.thought];
      if (!ids) fields.unshift('#' + num);
      const field = fields.find(value => value && value.toLowerCase().includes(needle));
      if (!field) continue;
      total++;
      if (matches.length >= limit) {
        if (index) remaining.push(t.id);
        continue;
      }
      const source = visible.toLowerCase().includes(needle) ? visible : field;
      const idx = source.toLowerCase().indexOf(needle);
      const from = Math.max(0, idx - 40);
      const to = Math.min(source.length, idx + needle.length + 80);
      const snippet = (from > 0 ? '…' : '') + source.slice(from, to).replace(/\s+/g, ' ').trim() +
        (to < source.length ? '…' : '');
      matches.push(index || ids ? {id:t.id, snippet} : {
        id:t.id, number:num, role:t.role, parent:t.parent, snippet, onActivePath:path.has(t.id),
      });
    }
    return { total, matches, ...(index && {remaining}) };
  }

  function history(chat, turn) {
    return all(
      `WITH RECURSIVE history AS (
      SELECT *,0 AS step FROM message_revisions WHERE chat=? AND id=?
      UNION ALL SELECT r.*,h.step+1 FROM history h JOIN message_revisions r ON r.id=h.previous WHERE r.chat=?
    ) SELECT id,content,thought,at FROM history ORDER BY step`,
      chat.id,
      chat.revisions?.[turn.id] ?? null,
      chat.id,
    );
  }

  function revise(chat, turn, content, thought, preserveEdits = false) {
    function store(previous, body, reasoning, at) {
      const id = uid();
      run(
        'INSERT INTO message_revisions VALUES(?,?,?,?,?,?)',
        id,
        chat.id,
        previous,
        body,
        reasoning,
        at,
      );
      return id;
    }
    const previous = chat.revisions?.[turn.id] ?? store(null, turn.content, turn.thought, turn.at);
    const head = store(previous, content, thought, Date.now());
    const revisions = { ...chat.revisions, [turn.id]: head };
    const edits = { ...chat.edits };
    if (!preserveEdits && edits[turn.id]) {
      const { insert, excluded, pinned, role, order } = edits[turn.id];
      const kept = {
        ...(pinned ? { pinned: true } : {}),
        ...(role ? { role } : {}),
        ...(order !== undefined ? { order } : {}),
        ...(insert ? { insert } : {}),
      };
      if (!excluded && Object.keys(kept).length) edits[turn.id] = kept;
      else delete edits[turn.id];
    }
    setContext(chat, { revisions, ...(chat.edits && { edits }) });
    return head;
  }

  function collect(chat) {
    // A copy may still refer to a removed turn's versions.
    run(
      `WITH RECURSIVE kept(id) AS (
      SELECT j.value FROM context_versions v, json_each(v.data,'$.revisions') j WHERE v.chat=?
      UNION SELECT r.previous FROM message_revisions r JOIN kept k ON k.id=r.id WHERE r.previous IS NOT NULL
    ) DELETE FROM message_revisions WHERE chat=? AND id NOT IN (SELECT id FROM kept)`,
      chat,
      chat,
    );
  }

  function inherit(turn, source, parent, copyFrom) {
    // Branching, rewriting or regenerating earlier in a path must not carry
    // edits to discarded descendants. An exact copy retains its own edit.
    if (source !== parent) {
      const row = one(
        `SELECT chat,data FROM context_versions v JOIN turn_context c
        ON c.revision=v.id WHERE c.turn=? AND (json_type(v.data,'$.edits')='object' OR json_type(v.data,'$.revisions')='object' OR json_type(v.data,'$.summaries')='array')`,
        source,
      );
      if (row) {
        const settings = JSON.parse(row.data);
        const ancestors = new Set(
          all(
            `WITH RECURSIVE path(id) AS (
          SELECT ? UNION SELECT t.parent FROM path p JOIN turns t ON t.id=p.id
        ) SELECT id FROM path`,
            parent,
          ).map((t) => t.id),
        );
        let changed = false;
        for (const key of ['edits', 'revisions']) {
          if (!settings[key]) continue;
          const inherited = {};
          for (const [id, value] of Object.entries(settings[key])) {
            if (ancestors.has(id)) inherited[id] = value;
            else {
              if (id === copyFrom) inherited[turn] = value;
              changed = true;
            }
          }
          settings[key] = inherited;
        }
        if (settings.summaries) {
          // Keep only whole summaries, never carry future facts into a fork.
          settings.summaries = settings.summaries.filter((s) => s.ids.every((id) => ancestors.has(id)));
          changed = true;
        }
        if (changed) {
          setContext({ id: row.chat, leaf: turn }, settings);
          return;
        }
      }
    }
    run('INSERT INTO turn_context SELECT ?,revision FROM turn_context WHERE turn=?', turn, source);
  }

  /** @param {string} chat @param {{compact?: boolean, ids?: string[]}} [options] */
  function runs(chat, { compact = false, ids } = {}) {
    // Comparison cards need seeds and rounds inline. Other settings are read
    // for just the visible page. Backups always use the complete records.
    const settings = compact
      ? "CASE WHEN json_extract(s.data,'$.comparison') IS NOT NULL THEN s.data END"
      : 's.data';
    const filter = ids ? ' AND r.id IN (SELECT value FROM json_each(?))' : '';
    const args = ids ? [chat, JSON.stringify(ids)] : [chat];
    const records = all(
      `SELECT r.*,${settings} AS settings FROM runs r
      LEFT JOIN generation_settings s ON r.id=s.job WHERE r.chat=?${filter} ORDER BY r.at DESC,r.id`,
      ...args,
    );
    for (const record of records) record.settings = JSON.parse(record.settings);
    // Historical copies never enter the jobs table or inflate model-wide usage.
    const data = compact
      ? "CASE WHEN json_extract(data,'$.settings.comparison') IS NULL THEN json_remove(data,'$.settings') ELSE data END"
      : 'data';
    const archived = all(`SELECT id,target,${data} AS data FROM restored_runs r WHERE chat=?${filter}`, ...args);
    if (!archived.length) return records;
    for (const { id, target, data } of archived)
      records.push({ ...JSON.parse(data), chat, id, target, archived: true });
    return records.sort((a, b) => b.at - a.at);
  }

  function list(chat) {
    return all('SELECT id,at,size FROM tree_backups WHERE chat=? ORDER BY at DESC,rowid DESC', chat);
  }

  // Keep images and potentially large save histories outside the JSON parsed by preview.
  function backup(chat) {
    const id = uid();
    const turns = all(
      `SELECT t.id,t.parent,t.role,t.content,t.model,t.thought,t.stats,t.at,g.state,c.revision,
      (SELECT hidden_at FROM canvas_hidden WHERE turn=t.id) AS canvasHiddenAt,
      (SELECT document FROM live_views WHERE turn=t.id) AS liveView,
      (SELECT json_group_array(document) FROM view_updates WHERE turn=t.id) AS viewUpdates,
      (SELECT document FROM display_values WHERE turn=t.id) AS displayValues,
      (SELECT data FROM lore_events WHERE turn=t.id) AS loreEvents,
      ts.speaker_id AS speakerId, ts.speaker_name AS speakerName
      FROM turns t LEFT JOIN games g ON t.id=g.turn
      LEFT JOIN turn_context c ON t.id=c.turn
      LEFT JOIN turn_speakers ts ON ts.turn=t.id WHERE t.chat=? ORDER BY t.rowid`,
      chat.id,
    );
    const data = {
      version: 1,
      comparisons: tests.backup(chat.id),
      lorebooks: all('SELECT book FROM lore_chats WHERE chat=?',chat.id).map(row=>row.book),
      labels: labels(chat.id),
      descendants: all(
        'SELECT d.turn,d.leaf FROM branch_descendants d JOIN turns t ON t.id=d.turn WHERE t.chat=?',
        chat.id,
      ),
      baseline: one(
        `SELECT c.title,c.leaf,c.persona,c.note,d.description,i.system,i.depth FROM chats c
        LEFT JOIN persona_details d ON d.chat=c.id LEFT JOIN instructions i ON i.chat=c.id WHERE c.id=?`,
        chat.id,
      ),
      turns,
      contexts: all(
        `SELECT id,data FROM context_versions WHERE chat=? AND EXISTS
        (SELECT 1 FROM turn_context WHERE revision=context_versions.id)`,
        chat.id,
      ),
      revisions: all('SELECT * FROM message_revisions WHERE chat=?', chat.id),
      thinking: all('SELECT turn,model,data FROM branch_thinking WHERE chat=?',chat.id),
      // A path can still inherit its room baseline without any explicit save.
      // Capture that baseline once per app, even when the value is null.
      branchBases: all(`SELECT a.id AS appId, CASE WHEN s.id IS NULL THEN a.state ELSE s.state END AS state
        FROM vault_apps a LEFT JOIN vault_app_saves s ON s.app_id=a.id AND s.room=a.room
        WHERE a.room=? AND a.deleted_at IS NULL AND a.branch_linked=1`,chat.room),
      branchSaves: all('SELECT app_id AS appId, turn, state, updated_at AS updatedAt FROM vault_app_branch_saves WHERE chat=?', chat.id),
      branchSelections: all(`SELECT app_id AS appId,version,leaf,value FROM vault_app_selections
        WHERE chat=? AND room=? AND world='' AND leaf IS NOT NULL`,chat.id,chat.room),
      canvasSelections: all(`SELECT s.turn,s.revision,s.leaf,s.value FROM canvas_selections s
        JOIN turns t ON t.id=s.turn WHERE t.chat=?`,chat.id),
      canvasCopies: all(`SELECT c.turn,c.original FROM canvas_copies c JOIN turns t ON c.turn=t.id
        WHERE t.chat=?`,chat.id),
      runs: runs(chat.id),
    };
    run(
      'INSERT INTO tree_backups VALUES(?,?,?,?,?)',
      id,
      chat.id,
      Date.now(),
      turns.length,
      JSON.stringify(data),
    );
    run(
      `INSERT INTO backup_images SELECT ?,p.turn,p.mime,p.bytes FROM pictures p
      JOIN turns t ON p.turn=t.id WHERE t.chat=?`,
      id,
      chat.id,
    );
    // Save order within the same millisecond follows the source rowid. The source
    // turn can disappear later, so these rows belong only to the backup.
    run(
      `INSERT INTO backup_canvas_versions(backup,turn,position,state,summary,kind,created_at)
       SELECT ?,v.turn,v.rowid,v.state,v.summary,v.kind,v.created_at FROM turns t
       JOIN canvas_save_versions v ON v.turn=t.id WHERE t.chat=?`,
      id,
      chat.id,
    );
    return { id };
  }

  function snapshot(source, backup) {
    const row = one('SELECT data FROM tree_backups WHERE chat=? AND id=?', source.id, backup);
    if (!row) throw Error('Backup not found in this conversation.');
    const data = JSON.parse(row.data);
    if (data.version !== 1) throw Error('Unsupported backup version.');
    return data;
  }

  function previewBackup(source, backup) {
    const { turns, baseline, contexts, runs, comparisons = [], revisions = [] } = snapshot(source, backup);
    // Count terminal turns across all roots. The selected turn can be an ancestor.
    const parents = new Map(turns.map(t => [t.id, t.parent]));
    const branches = new Set(parents.values());
    let selected = 0;
    for (let id = baseline.leaf; id != null; id = parents.get(id)) {
      if (!parents.has(id) || ++selected > turns.length) throw Error('Incomplete backup.');
    }
    // Only return counts. Saved runs and contexts can contain private inputs.
    return {
      messages: turns.length,
      selected,
      endings: turns.filter(t => !branches.has(t.id)).length,
      images: one('SELECT count(*) AS n FROM backup_images WHERE backup=?', backup).n,
      saves: turns.filter(t => t.state != null).length,
      views: turns.filter(t => t.liveView != null).length,
      contexts: contexts.length,
      revisions: revisions.length,
      generations: runs.length,
      comparisons: comparisons.length,
    };
  }

  function restore(source, backup) {
    const {
      comparisons,
      baseline,
      turns,
      contexts,
      runs,
      labels: savedLabels = {},
      descendants: savedDescendants = [],
      lorebooks = [],
      revisions = [],
      branchBases = [], branchSaves = [], branchSelections = [], canvasSelections = [], canvasCopies = [],
      thinking: savedThinking = [],
    } = snapshot(source, backup);
    const chat = uid();
    const ids = new Map();
    const mapped = (old) => {
      if (old == null) return null;
      if (!ids.has(old)) throw Error('Incomplete backup. No copy was created.');
      return ids.get(old);
    };
    run(
      'INSERT INTO chats(id,room,title,note,persona,updated) VALUES(?,?,?,?,?,?)',
      chat,
      source.room,
      baseline.title.slice(0, 149) + ' · Restored',
      baseline.note,
      baseline.persona,
      Date.now(),
    );
    // Restore chat bindings only for books that still exist. Frozen prompts
    // remain independent of the current library and its live assignments.
    for (const book of lorebooks) {
      if (!one('SELECT 1 FROM lorebooks WHERE id=?',book)) continue;
      run('INSERT INTO lore_chats VALUES(?,?)',book,chat);
      run('UPDATE lorebooks SET revision=? WHERE id=?',uid(),book);
    }
    if (baseline.description != null)
      run('INSERT INTO persona_details VALUES(?,?)', chat, baseline.description);
    if (baseline.depth != null)
      run('INSERT INTO instructions VALUES(?,?,?)', chat, baseline.system, baseline.depth);
    for (const t of turns) ids.set(t.id, uid());
    for (const r of revisions) ids.set(r.id, uid());
    for (const r of revisions)
      run(
        'INSERT INTO message_revisions VALUES(?,?,?,?,?,?)',
        mapped(r.id),
        chat,
        mapped(r.previous),
        r.content,
        r.thought,
        r.at,
      );
    for (const item of contexts) {
      const id = uid();
      ids.set(item.id, id);
      const settings = JSON.parse(item.data);
      for (const s of settings.summaries || []) s.ids = s.ids.map(mapped);
      if (settings.revisions)
        settings.revisions = Object.fromEntries(
          Object.entries(settings.revisions).map(([turn, id]) => [mapped(turn), mapped(id)]),
        );
      if (settings.edits)
        settings.edits = Object.fromEntries(
          Object.entries(settings.edits).map(([key, value]) => [mapped(key), value]),
        );
      run('INSERT INTO context_versions VALUES(?,?,?)', id, chat, JSON.stringify(settings));
    }
    // append() always writes a parent before its children.
    for (const t of turns) {
      const id = mapped(t.id);
      run(
        'INSERT INTO turns(id,chat,parent,role,content,model,thought,stats,at) VALUES(?,?,?,?,?,?,?,?,?)',
        id,
        chat,
        mapped(t.parent),
        t.role,
        t.content,
        t.model,
        t.thought,
        t.stats,
        t.at,
      );
      if (t.revision) run('INSERT INTO turn_context VALUES(?,?)', id, mapped(t.revision));
      if (t.speakerId) run('INSERT INTO turn_speakers VALUES(?,?,?)', id, t.speakerId, t.speakerName || 'Character');
      if (t.liveView) run('INSERT INTO live_views VALUES(?,?)',id,t.liveView);
      for (const document of JSON.parse(t.viewUpdates || '[]'))
        run('INSERT INTO view_updates VALUES(?,?,?)',id,JSON.parse(document).revision,document);
      if (t.displayValues) run('INSERT INTO display_values VALUES(?,?)',id,t.displayValues);
      if (t.loreEvents) run('INSERT INTO lore_events VALUES(?,?)', id, t.loreEvents);
      if (t.state != null) run('INSERT INTO games VALUES(?,?)', id, t.state);
      if (t.canvasHiddenAt != null)
        run('INSERT INTO canvas_hidden(turn,chat,hidden_at) VALUES(?,?,?)', id, chat, t.canvasHiddenAt);
      run(
        'INSERT INTO pictures SELECT ?,mime,bytes FROM backup_images WHERE backup=? AND turn=?',
        id,
        backup,
        t.id,
      );
    }
    // Read one canvas at a time, including cleared games. Legacy backups have no version rows.
    for (const { turn } of all('SELECT DISTINCT turn FROM backup_canvas_versions WHERE backup=?', backup)) {
      const versions = all(
        `SELECT state,summary,kind,created_at FROM backup_canvas_versions
         WHERE backup=? AND turn=? ORDER BY position`,
        backup,
        turn,
      );
      for (const v of versions)
        run(
          'INSERT INTO canvas_save_versions(id,chat,turn,state,summary,kind,created_at) VALUES(?,?,?,?,?,?,?)',
          uid(), chat, mapped(turn), v.state, v.summary, v.kind, v.created_at,
        );
    }
    for (const {turn,model,data} of savedThinking)
      run('INSERT INTO branch_thinking VALUES(?,?,?,?)',chat,turn?mapped(turn):'',model,data);
    for (const [turn, values] of Object.entries(savedLabels)) label(mapped(turn), values);
    for (const { turn, leaf } of savedDescendants) {
      if (ids.has(turn) && ids.has(leaf))
        run('INSERT OR REPLACE INTO branch_descendants(turn,leaf) VALUES(?,?)', mapped(turn), mapped(leaf));
    }
    for (const bs of Array.isArray(branchSaves) ? branchSaves : []) {
      if (!bs || typeof bs !== 'object') continue;
      if (ids.has(bs.turn) && one('SELECT 1 FROM vault_apps WHERE id=? AND room=? AND deleted_at IS NULL', bs.appId, source.room)) {
        run(
          'INSERT OR REPLACE INTO vault_app_branch_saves(app_id,chat,turn,state,updated_at) VALUES(?,?,?,?,?)',
          bs.appId,
          chat,
          mapped(bs.turn),
          bs.state,
          bs.updatedAt || Date.now(),
        );
      }
    }
    for (const base of branchBases) {
      run(`INSERT OR IGNORE INTO vault_app_branch_saves(app_id,chat,turn,state,updated_at)
        SELECT a.id,t.chat,t.id,?,? FROM turns t JOIN vault_apps a ON a.id=?
        WHERE t.chat=? AND t.parent IS NULL AND a.room=? AND a.deleted_at IS NULL`,
        base.state,Date.now(),base.appId,chat,source.room);
    }
    // Only restore the branch's own published values. Neither room-wide
    // selections nor pending requests to send a result follow a backup.
    for (const s of branchSelections) {
      run(`INSERT INTO vault_app_selections(app_id,room,version,world,chat,leaf,value)
        SELECT id,room,version,'',?,?,? FROM vault_apps
        WHERE id=? AND room=? AND version=? AND deleted_at IS NULL AND branch_linked=1 AND world_save_id IS NULL`,
        chat,mapped(s.leaf),s.value,s.appId,source.room,s.version);
    }
    for (const s of canvasSelections) {
      if (s.revision && !ids.has(s.revision)) continue;
      run('INSERT INTO canvas_selections(turn,revision,leaf,value) VALUES(?,?,?,?)',
        mapped(s.turn),s.revision ? mapped(s.revision) : '',mapped(s.leaf),s.value);
    }
    for (const c of canvasCopies) {
      if (ids.has(c.original))
        run('INSERT INTO canvas_copies(turn,original) VALUES(?,?)',mapped(c.turn),mapped(c.original));
    }
    run('UPDATE chats SET leaf=? WHERE id=?', mapped(baseline.leaf), chat);
    const jobs = new Map(runs.map((r) => [r.id, uid()]));
    const restored = tests.restore(chat, comparisons, mapped, jobs);
    for (const record of runs) {
      if (restored.has(record.settings?.comparison))
        record.settings.comparison = restored.get(record.settings.comparison);
      run(
        'INSERT INTO restored_runs VALUES(?,?,?,?)',
        chat,
        jobs.get(record.id),
        mapped(record.target),
        JSON.stringify(record),
      );
    }
    return { chat, room: source.room };
  }

  return {
    rememberDescendant,
    descendantLeaf,
    label,
    labels,
    moveLabel,
    context,
    setContext,
    thinking, saveThinking, inheritThinking,
    prune,
    inherit,
    runs,
    list,
    backup,
    previewBackup,
    restore,
    resolve,
    transcript,
    turnPage,
    turnBodiesBefore,
    searchTurns,
    revise,
    history,
    collect,
  };
}
