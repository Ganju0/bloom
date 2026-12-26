// @ts-check
import { randomUUID as uid } from 'node:crypto';
import { clean, ensure } from './validation.mjs';

export function notesCommands({ transaction, memory, one, run, getRoom, all, eventRules, publish }) {
  function changeMemory(p, type) {
    return publish(p, transaction(() => {
      memory.checkReviewed(p.room, p.id, p.expectedUpdated);
      return type === 'memoryDelete'
        ? memory.remove(p.room, p.id)
        : { entry: memory.update(p.room, p.id, p.content) };
    }));
  }
  return {
    memoryProfile: p => publish(p, { memory: transaction(() => memory.setProfile(p.room, p)) }),
    memoryAdd(p) {
      return publish(p, { entry: transaction(() => memory.save(p.room, { content: p.content })).entry });
    },
    memoryUpdate: changeMemory,
    memoryDelete: changeMemory,
    note(p) {
      let result = {};
      const id = p.id || uid();
      const title = clean(p.title,160), body = String(p.body ?? '');
      result = transaction(() => {
        if (p.id) {
          const before = one('SELECT * FROM notes WHERE id=? AND room=?',id,p.room);
          ensure(before && before.title === p.base?.title && before.body === p.base?.body,
            'This note changed. Reopen it or save a copy.');
          run('UPDATE notes SET title=?,body=? WHERE id=?',title,body,id);
        } else run('INSERT INTO notes VALUES(?,?,?,?)',id,p.room,title,body);
        const note = one('SELECT * FROM notes WHERE id=? AND room=?',id,p.room);
        ensure(note?.title === title && note.body === body,'Could not verify this note.');
        return note;
      });
      return publish(p, result);
    },
    deleteNote(p) {
      let result = {};
      const id = typeof p.id === 'string' ? p.id.trim() : '';
      const room = typeof p.room === 'string' ? p.room.trim() : '';
      ensure(id && id.length <= 120 && room && room.length <= 120, 'Choose a saved note to delete.');
      getRoom(room);
      result = transaction(() => {
        const before = one('SELECT * FROM notes WHERE id=? AND room=?', id, room);
        ensure(before, 'Note not found in this room.');
        ensure(
          before.title === p.base?.title && before.body === p.base?.body,
          'This note changed. Reopen it before deleting.',
        );
        run('INSERT INTO note_trash VALUES(?,?,?,?,?)', uid(), room, before.title, before.body, Date.now());
        const removed = run('DELETE FROM notes WHERE id=? AND room=?', id, room);
        ensure(
          removed.changes === 1 && !one('SELECT 1 FROM notes WHERE id=? AND room=?', id, room),
          'Could not delete this note.',
        );
        for (const grant of all("SELECT revision,selection FROM app_grants WHERE room=? AND app='notes'", room)) {
          const list = JSON.parse(grant.selection);
          if (Array.isArray(list) && list.includes(id)) {
            const next = list.filter((item) => item !== id);
            if (next.length) run('UPDATE app_grants SET selection=? WHERE revision=?', JSON.stringify(next), grant.revision);
            else run('DELETE FROM app_grants WHERE revision=?', grant.revision);
          }
        }
        return { deleted: true, id, room };
      });
      return publish(p, result);
    },
    restoreNote(p) {
      let result = {};
      getRoom(p.room);
      result = transaction(() => {
        ensure(typeof p.token === 'string', 'Choose a note in Trash.');
        const saved = one('SELECT * FROM note_trash WHERE room=? AND token=?', p.room, p.token);
        ensure(saved, 'Note no longer in this room’s Trash.');
        // Fresh identity prevents restoring a stale grant, edit or receipt.
        const id = uid();
        run('INSERT INTO notes VALUES(?,?,?,?)', id, saved.room, saved.title, saved.body);
        run('DELETE FROM note_trash WHERE token=?', saved.token);
        return one('SELECT * FROM notes WHERE id=?', id);
      });
      return publish(p, result);
    },
    eventRuleCreate: p => publish(p, eventRules.create(p)),
    eventRuleUpdate: p => publish(p, eventRules.update(p.id, p)),
    eventRulePause: p => publish(p, eventRules.setPaused(p.id, Boolean(p.paused))),
    eventRuleResetBudget: p => publish(p, eventRules.resetBudget(p.id)),
    eventRuleDelete: p => publish(p, eventRules.remove(p.id)),
    eventRuleFire: p => publish(p, eventRules.fire(p)),
    eventRuleTick: p => publish(p, eventRules.tickTimers(p.now)),
  };
}
